/**
 * Reorg-aware block writes shared by tools/sync.ts (live listener) and
 * tools/repair-chain.ts (orphan repair).
 *
 * Principles:
 * - Blocks are upserted by `number`, transactions by `hash` (never insertMany,
 *   never "ignore E11000"): a transaction re-included in another block has its
 *   blockNumber / blockHash / transactionIndex / timestamp overwritten
 * - replaceBlock() swaps a height atomically enough for an explorer: hold the
 *   height and rewind the range indexers that covered it
 *   (lib/sync/range-scan.ts), delete what is stored at the height and is not the
 *   node's block (transactions, their token transfers, logs and internal
 *   transactions), upsert the canonical transactions, rewind the indexers again
 *   and upsert the block (with its uncle issuance, lib/sync/uncle-rewards.ts):
 *   the stored block is what says that the height is done. Then the hold goes.
 *   A rewrite that stops on the way leaves its hold, and finishReplacements()
 *   writes the height again. Same hash → nothing is written.
 * - findCommonAncestor() walks back (at most maxDepth) to the last height
 *   where DB and node hashes agree; when none is found the range is recorded
 *   in scan_progress ('reorg-pending') for the repair tool.
 */

import {
  Block,
  InternalTransaction,
  Log,
  ScanProgress,
  Token,
  TokenTransfer,
  Transaction,
} from '../../models/index';
import { logger } from '../logger';
import {
  blockTransactionObjects,
  normalizeBlock,
  normalizeTransaction,
  toHex,
  type BlockDoc,
  type ChainNode,
  type RawBlock,
  type RawReceipt,
  type TransactionDoc,
} from './normalize';
import { fetchUncleReward } from './uncle-rewards';
import {
  forgetSkipped,
  heldHeights,
  holdHeight,
  releaseHold,
  releaseHoldsUpTo,
  rewindRangeScans,
} from './range-scan';

export const DEFAULT_CONFIRMATIONS = 12;
export const DEFAULT_MAX_REORG_DEPTH = 64;
const RECEIPT_CONCURRENCY = 5;
/** A height held for longer than this is one whose rewrite nobody came back to (finishReplacements()). */
export const REPLACEMENT_TAKEOVER_MS = 2 * 60_000;

export interface SyncSettings {
  /** Heights below the head that are re-verified against the node on every poll. */
  confirmations: number;
  /** How far back a common ancestor is searched before giving up. */
  maxReorgDepth: number;
}

export interface ContractCreation {
  address: string;
  creator: string;
  transactionHash: string;
  blockNumber: number;
}

export interface ReorgDeps {
  /** Called for every contract-creating transaction written (sync registers the contract). */
  onContractCreated?: (creation: ContractCreation) => void | Promise<void>;
  quiet?: boolean;
}

export interface ReplaceBlockResult {
  height: number;
  replaced: boolean;
  oldHash: string | null;
  newHash: string;
  deletedTransactions: number;
  deletedTokenTransfers: number;
  deletedInternalTransactions: number;
  deletedLogs: number;
  addedTransactions: number;
  /** Range markers (internal transactions, VRC-1155, logs, token scan) sent back below this height. */
  rewoundScans: number;
}

function parseIntSetting(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/** CONFIRMATIONS / MAX_REORG_DEPTH: env (`SYNC_CONFIRMATIONS`, `SYNC_MAX_REORG_DEPTH`) > config.json `sync` > defaults. */
export function resolveSyncSettings(
  configSync: { confirmations?: unknown; maxReorgDepth?: unknown } | undefined,
  env: Record<string, string | undefined> = process.env
): SyncSettings {
  const fromConfig = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
  return {
    confirmations: parseIntSetting(
      env.SYNC_CONFIRMATIONS,
      fromConfig(configSync?.confirmations, DEFAULT_CONFIRMATIONS)
    ),
    maxReorgDepth: parseIntSetting(
      env.SYNC_MAX_REORG_DEPTH,
      fromConfig(configSync?.maxReorgDepth, DEFAULT_MAX_REORG_DEPTH)
    ),
  };
}

// ---------------------------------------------------------------------------
// Writes

export async function upsertBlocks(docs: BlockDoc[]): Promise<number> {
  if (docs.length === 0) return 0;
  const result = await Block.bulkWrite(
    docs.map((doc) => ({
      updateOne: {
        filter: { number: doc.number },
        // A block without uncles must not keep the uncle issuance of a block it replaced.
        // A block with uncles but no computed amount keeps the stored one (the backfill owns it).
        update:
          doc.uncles.length === 0 ? { $set: doc, $unset: { uncleReward: '' } } : { $set: doc },
        upsert: true,
      },
    })),
    { ordered: false }
  );
  return result.upsertedCount + result.modifiedCount;
}

export async function upsertTransactions(docs: TransactionDoc[]): Promise<number> {
  if (docs.length === 0) return 0;
  const result = await Transaction.bulkWrite(
    docs.map((doc) => ({
      updateOne: { filter: { hash: doc.hash }, update: { $set: doc }, upsert: true },
    })),
    { ordered: false }
  );
  return result.upsertedCount + result.modifiedCount;
}

/**
 * The heights of `docs` (the transactions of blocks about to be stored) that are not to be stored
 * now: one of their transactions is in another of these blocks too, or is stored as a transaction
 * of the block stored at another height. A transaction is in one block of a chain, so one of the
 * two blocks is of a branch the node has left since, and nothing here tells which.
 *
 * A row at another height that the block stored there does not hold (the height has no block, or
 * a block with another hash) is what an interrupted write left: the transaction moves, as before.
 */
async function contestedHeights(docs: TransactionDoc[]): Promise<Set<number>> {
  const contested = new Set<number>();
  const incoming = new Map<string, number>();
  for (const doc of docs) {
    const hash = toHex(doc.hash);
    const other = incoming.get(hash);
    if (other !== undefined && other !== doc.blockNumber) {
      contested.add(other).add(doc.blockNumber);
    }
    incoming.set(hash, doc.blockNumber);
  }
  if (incoming.size === 0) return contested;

  const rows = (await Transaction.find({ hash: { $in: [...incoming.keys()] } })
    .select({ hash: 1, blockNumber: 1, blockHash: 1, _id: 0 })
    .lean()) as Array<{ hash: string; blockNumber: number; blockHash?: string | null }>;
  const elsewhere: Array<{ height: number; storedAt: number; blockHash: string }> = [];
  for (const row of rows) {
    const height = incoming.get(toHex(row.hash));
    if (height !== undefined && height !== row.blockNumber) {
      elsewhere.push({ height, storedAt: row.blockNumber, blockHash: toHex(row.blockHash) });
    }
  }
  if (elsewhere.length === 0) return contested;

  const blocks = (await Block.find({ number: { $in: elsewhere.map((row) => row.storedAt) } })
    .select({ number: 1, hash: 1, _id: 0 })
    .lean()) as Array<{ number: number; hash: string }>;
  const stored = new Map(blocks.map((block) => [block.number, toHex(block.hash)]));
  for (const row of elsewhere) {
    if (stored.get(row.storedAt) === row.blockHash) contested.add(row.height);
  }
  return contested;
}

/**
 * Store blocks that were not stored, with their transactions (the bulk import of tools/sync.ts).
 *
 * A height that holds a block by now is left as it is, with its transactions. The import asks
 * which heights are missing before it fetches a batch, and the listener (at the head) or the
 * repair tool may have stored one of them since: a block fetched before the node changed its
 * mind would go over the newer one here, with none of the steps of replaceBlock().
 *
 * A block one of whose transactions belongs to another block (contestedHeights()) is left for
 * the next pass, which fetches it again. Until 2026-12-13 a transaction was written by its hash
 * wherever it was stored: a block fetched before the node changed its mind took the transaction
 * from the stored block that holds it, and the transaction went for good when that stale block
 * was replaced (the block that holds it has the right hash, so nobody writes it again).
 *
 * The range markers next. The range indexers stay below blocks that are not stored, so these
 * heights are above them; one that is past them after all (an older version let it, or this is a
 * range synced by hand below what was stored) is rewound, waits at the first of these heights
 * until its block is stored, and reads them then. Until 2026-12-13 the rewind came after the
 * block write, and a process that ended in between left the indexer past blocks it never read.
 *
 * Then the transactions an interrupted write left at these heights for another block (the
 * listener writes a block's transactions before the block; when the node has another block at
 * the height by the time it is filled in here, they would stay there as transactions of a block
 * that was never stored). The delete itself names the height and the block, so a transaction
 * that went into a block at another height in the meantime is not touched. Then the
 * transactions, and the blocks last: a stored block says that its transactions are stored.
 */
export async function storeNewBlocks(
  blocks: BlockDoc[],
  transactions: TransactionDoc[]
): Promise<void> {
  if (blocks.length === 0) return;
  const stored = (await Block.find({ number: { $in: blocks.map((block) => block.number) } })
    .select({ number: 1, _id: 0 })
    .lean()) as Array<{ number: number }>;
  const taken = new Set(stored.map((row) => row.number));
  const missing = new Set(
    blocks.map((block) => block.number).filter((height) => !taken.has(height))
  );
  if (taken.size > 0) {
    logger.info('Heights that hold a block by now left as they are', {
      blocks: taken.size,
      heights: [...taken].slice(0, 20),
    });
  }
  const contested = await contestedHeights(
    transactions.filter((doc) => missing.has(doc.blockNumber))
  );
  if (contested.size > 0) {
    logger.warn('Blocks left for the next pass: a transaction of theirs is in another block', {
      blocks: contested.size,
      heights: [...contested].sort((a, b) => a - b).slice(0, 20),
    });
  }
  const fresh = blocks.filter((block) => missing.has(block.number) && !contested.has(block.number));
  if (fresh.length === 0) return;

  const hashes = new Map(fresh.map((block) => [block.number, toHex(block.hash)]));
  let lowest = fresh[0].number;
  let highest = lowest;
  for (const height of hashes.keys()) {
    lowest = Math.min(lowest, height);
    highest = Math.max(highest, height);
  }
  await rewindRangeScans(lowest);
  const left = await Transaction.deleteMany({
    $or: [...hashes].map(([blockNumber, hash]) => ({ blockNumber, blockHash: { $ne: hash } })),
  });
  if ((left.deletedCount ?? 0) > 0) {
    logger.warn('Transactions of blocks that were never stored removed', {
      transactions: left.deletedCount,
      fromBlock: lowest,
      toBlock: highest,
    });
  }
  await upsertTransactions(transactions.filter((doc) => hashes.has(doc.blockNumber)));
  await upsertBlocks(fresh);
}

/**
 * Receipts for a block's transactions, fetched in small parallel chunks. null for a transaction
 * the node does not know (stored as status unknown). A lookup that got no answer throws, so that
 * the block is not stored and is asked for again: until 2026-12-13 it became null too, and a
 * node restart in the middle of a block left its transactions without status, gas or created
 * contract for good.
 */
export async function fetchReceipts(
  node: ChainNode,
  hashes: string[]
): Promise<Map<string, RawReceipt | null>> {
  const receipts = new Map<string, RawReceipt | null>();
  for (let i = 0; i < hashes.length; i += RECEIPT_CONCURRENCY) {
    const chunk = hashes.slice(i, i + RECEIPT_CONCURRENCY);
    const results = await Promise.all(chunk.map((hash) => node.getTransactionReceipt(hash)));
    chunk.forEach((hash, index) => receipts.set(hash, results[index]));
  }
  return receipts;
}

/** Normalized block + transaction documents for a raw block (receipts fetched from the node). */
export async function buildBlockDocuments(
  node: ChainNode,
  raw: RawBlock,
  deps: ReorgDeps = {}
): Promise<{ block: BlockDoc; transactions: TransactionDoc[] }> {
  const block = normalizeBlock(raw);
  const txObjects = blockTransactionObjects(raw);
  const receipts = await fetchReceipts(
    node,
    txObjects.map((tx) => toHex(tx.hash))
  );
  const transactions: TransactionDoc[] = [];
  for (const tx of txObjects) {
    const hash = toHex(tx.hash);
    const receipt = receipts.get(hash) ?? null;
    const doc = normalizeTransaction(tx, receipt, raw);
    transactions.push(doc);
    if (doc.creates && doc.from && deps.onContractCreated) {
      try {
        await deps.onContractCreated({
          address: doc.creates,
          creator: doc.from,
          transactionHash: doc.hash,
          blockNumber: doc.blockNumber,
        });
      } catch (error) {
        logger.warn('Contract registration hook failed', {
          address: doc.creates,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
  return { block, transactions };
}

/**
 * What is stored at `height` and is not the node's block `newHash`: the Transaction documents of
 * the height in another block (`left`), and their hashes together with those the stored block
 * lists (`hashes`: what was indexed for them at this height goes with them). Until 2026-12-13
 * only the transactions of the stored block's hash were looked for, and only when a block was
 * stored: the transactions of a first candidate at the head, written before a failure kept its
 * block out, stayed at the height when the node had another block there on the next attempt.
 * Every lookup and delete names the height: the collections are indexed by block number, not by
 * block hash, and a hash alone made each of them a scan of the whole collection.
 */
async function staleTransactions(
  storedBlock: { transactions?: string[] } | null,
  height: number,
  newHash: string
): Promise<{ left: number; hashes: string[] }> {
  const docs = (await Transaction.find({ blockNumber: height, blockHash: { $ne: newHash } })
    .select('hash')
    .lean()) as Array<{ hash?: string }>;
  const left = docs.flatMap((doc) => (doc.hash ? [toHex(doc.hash)] : []));
  const listed = (storedBlock?.transactions ?? []).map((hash) => toHex(hash));
  return { left: left.length, hashes: [...new Set([...listed, ...left])] };
}

export interface ReplaceBlockOptions {
  /**
   * Write the height again even when the stored block has the node's hash (finishReplacements():
   * the block of a height whose rewrite stopped on the way says nothing about its transactions).
   */
  finish?: boolean;
}

/**
 * Make height `height` match `nodeBlock`. Removes what is stored at the height for another block
 * (its transactions and what was indexed for them), upserts the canonical transactions and block,
 * and rewinds the token positions and the range markers so the height is indexed again. The
 * height is held meanwhile (lib/sync/range-scan.ts), and stays held when a step fails. No-op
 * when the DB already holds the same hash.
 */
export async function replaceBlock(
  node: ChainNode,
  height: number,
  nodeBlock: RawBlock,
  deps: ReorgDeps = {},
  options: ReplaceBlockOptions = {}
): Promise<ReplaceBlockResult> {
  const newHash = toHex(nodeBlock.hash);
  const existing = (await Block.findOne({ number: height }).select('hash transactions').lean()) as {
    hash?: string;
    transactions?: string[];
  } | null;
  const oldHash = existing?.hash ? toHex(existing.hash) : null;

  if (oldHash === newHash && !options.finish) {
    return {
      height,
      replaced: false,
      oldHash,
      newHash,
      deletedTransactions: 0,
      deletedTokenTransfers: 0,
      deletedInternalTransactions: 0,
      deletedLogs: 0,
      addedTransactions: 0,
      rewoundScans: 0,
    };
  }

  // Everything the node has to say comes before any delete: a failed uncle or receipt lookup
  // must not leave the height half replaced (the orphan without its transactions).
  const uncleReward = await fetchUncleReward(node, nodeBlock);
  const { block, transactions } = await buildBlockDocuments(node, nodeBlock, deps);
  const stale = await staleTransactions(existing, height, newHash);

  let deletedTransactions = 0;
  let deletedTokenTransfers = 0;
  let deletedInternalTransactions = 0;
  let deletedLogs = 0;
  let rewoundScans = 0;
  let held = false;
  if (oldHash || stale.left > 0 || options.finish) {
    // First of all the height is held, and the range markers stop counting it as done. The hold
    // keeps the indexers from reading the height while its transactions go and come: with the
    // rewinds alone one could read it as empty after the delete below and record it as done,
    // and when this function stopped before its second rewind, nothing told it otherwise. The
    // rewind is for whoever reads an index by its marker (getLogs): the height must not count
    // as indexed while its rows are going. Until 2026-12-13 the markers moved only after the
    // block was written.
    await holdHeight(height);
    held = true;
    rewoundScans = await rewindRangeScans(height);
    await forgetSkipped(height);
    const { hashes } = stale;
    if (hashes.length > 0) {
      // The tokens that lose transfers here get their holders computed again, also when the
      // canonical block has no transfer of theirs (then nothing else would trigger it and the
      // holders of the orphaned transfers stayed). Marked before the delete: a crash in
      // between costs one recomputation, not a stale list. And once more after it: the token
      // job can take the first mark while the transfers are still there, compute the holders
      // with them and clear it. Only what was indexed at this height goes: a transaction of the
      // orphan may sit in a canonical block at another height already, with its transfers,
      // logs and internal transactions indexed there.
      const gone = { transactionHash: { $in: hashes }, blockNumber: height };
      const tokens = (await TokenTransfer.distinct('tokenAddress', gone)) as string[];
      const markForRecount = async () => {
        if (tokens.length === 0) return;
        await Token.updateMany({ address: { $in: tokens } }, { $inc: { reorgedTransfers: 1 } });
      };
      await markForRecount();
      const transfers = await TokenTransfer.deleteMany(gone);
      deletedTokenTransfers = transfers.deletedCount ?? 0;
      await markForRecount();
    }
    // What was indexed at this height for another block, and for the transactions above (when
    // a rewrite that stopped on the way is finished, those are the node's block's own: the
    // height is indexed from nothing).
    const notOfTheNodesBlock = {
      blockNumber: height,
      $or: [
        { blockHash: { $ne: newHash } },
        ...(hashes.length > 0 ? [{ transactionHash: { $in: hashes } }] : []),
      ],
    };
    const internal = await InternalTransaction.deleteMany(notOfTheNodesBlock);
    deletedInternalTransactions = internal.deletedCount ?? 0;
    const logs = await Log.deleteMany(notOfTheNodesBlock);
    deletedLogs = logs.deletedCount ?? 0;
    const txs = await Transaction.deleteMany({ blockNumber: height, blockHash: { $ne: newHash } });
    deletedTransactions = txs.deletedCount ?? 0;
  }

  if (uncleReward !== undefined) block.uncleReward = uncleReward;
  // The block goes in last: a stored block says that the height is done. Written before its
  // transactions, a failure between the two writes left the block without them; written before
  // the markers below moved, it left the height's logs, internal transactions and token transfers
  // deleted and never read again. Either way the next attempt found the hash it expected and
  // took the height for done (processNewBlock, verifyConfirmationWindow).
  await upsertTransactions(transactions);
  // VRC-20 / LP tokens read their Transfer events again from the replaced height
  await Token.updateMany(
    { transfersScannedTo: { $gte: height } },
    { $set: { transfersScannedTo: height - 1 } }
  );
  // A height the range markers already covered (a reorg, or a gap filled by repair-chain) must
  // be gone over again; the live head is above their ranges and leaves them alone. The token
  // scan is one of them: until 2026-12-13 its marker was rewound only for a stored orphan, and
  // before the canonical transactions were written, so a scan in between passed the height
  // without them. After a reorg this is the second rewind. With the height held nothing comes to
  // cover it between the two; it stays for a marker moved without a claim (a reset from the
  // command line).
  rewoundScans = Math.max(rewoundScans, await rewindRangeScans(height));
  await upsertBlocks([block]);
  // Only now. A failure anywhere above leaves the hold, and the height is written again (by the
  // next attempt, or by finishReplacements()) before an indexer reads it.
  if (held) await releaseHold(height);

  const result: ReplaceBlockResult = {
    height,
    replaced: true,
    oldHash,
    newHash,
    deletedTransactions,
    deletedTokenTransfers,
    deletedInternalTransactions,
    deletedLogs,
    addedTransactions: transactions.length,
    rewoundScans,
  };
  if (oldHash && oldHash !== newHash) {
    logger.warn('Reorg: block replaced', { ...result });
  } else if (held) {
    // the same block again, or a height without a block that held another block's transactions
    logger.warn('Block written over what an interrupted write left', { ...result });
  } else if (!deps.quiet) {
    logger.info('Block written', { height, hash: newHash, transactions: transactions.length });
  }
  return result;
}

/**
 * Write again the heights whose rewrite nobody came back to: those with a hold that is older
 * than REPLACEMENT_TAKEOVER_MS (a write failed in the middle and the height was not tried again,
 * or the process died; a rewrite at work holds its height for a few database writes, and one that
 * is tried again renews its hold). Each gets the node's block of now, also when the stored block
 * already has that hash: an orphan's transactions may be gone while its block is still stored,
 * and when the node has gone back to that block meanwhile, the hashes match and nothing else
 * would write the transactions again. Then the old holds on the height go, whoever placed them.
 * Lowest height first; a height the node has no block for ends the pass, and the next one tries
 * again. Returns the heights written.
 *
 * The listener calls it on every poll. Whether the block builds on the one stored below is not
 * asked here: the height has to leave its half-written state whatever its neighbours are, and
 * the listener and repair-chain look after those as they do for any height.
 */
export async function finishReplacements(
  node: ChainNode,
  deps: ReorgDeps = {},
  now: number = Date.now()
): Promise<number[]> {
  const leftBefore = new Date(now - REPLACEMENT_TAKEOVER_MS);
  const finished: number[] = [];
  for (const height of await heldHeights(leftBefore)) {
    const nodeBlock = await node.getBlock(height);
    if (!nodeBlock) break;
    await replaceBlock(node, height, nodeBlock, deps, { finish: true });
    await releaseHoldsUpTo(height, leftBefore);
    finished.push(height);
  }
  return finished;
}

// ---------------------------------------------------------------------------
// Detection

/**
 * True when the block stored at `height - 1` is the one `parentHash` names, or when none is
 * stored there (nothing to compare with). The node answers one request at a time and can move
 * to another branch between two of them: a block that does not build on the one just compared
 * or written below it comes from such a move, and storing it would put blocks of two branches on
 * top of each other, each matching what the node said when it was asked.
 */
async function buildsOnStored(height: number, parentHash: unknown): Promise<boolean> {
  if (height <= 0) return true;
  const below = (await Block.findOne({ number: height - 1 })
    .select('hash')
    .lean()) as { hash?: string } | null;
  return !below?.hash || toHex(below.hash) === toHex(parentHash);
}

/**
 * Highest height ≤ `fromHeight` (searching at most `maxDepth` heights down)
 * where the DB block hash equals the node's; null when none is found.
 */
export async function findCommonAncestor(
  node: ChainNode,
  fromHeight: number,
  maxDepth: number
): Promise<number | null> {
  const lowest = Math.max(0, fromHeight - maxDepth);
  const dbBlocks = (await Block.find({ number: { $gte: lowest, $lte: fromHeight } })
    .select('number hash')
    .lean()) as Array<{ number: number; hash?: string }>;
  const dbHashes = new Map(dbBlocks.map((b) => [b.number, toHex(b.hash ?? '')]));
  for (let h = fromHeight; h >= lowest; h--) {
    const dbHash = dbHashes.get(h);
    if (!dbHash) continue; // gap in the DB: cannot confirm this height, keep walking
    const header = await node.getBlockHeader(h);
    if (header && toHex(header.hash) === dbHash) return h;
  }
  return null;
}

/**
 * Record a reorg the live sync could not resolve (deeper than maxReorgDepth) for
 * tools/repair-chain.ts. The one marker covers every such reorg: its range widens to take in the
 * new one (it used to be overwritten, forgetting the earlier range).
 */
export async function recordReorgPending(fromHeight: number, toHeight: number, reason: string) {
  await ScanProgress.collection.updateOne(
    { scanType: 'reorg-pending' },
    [
      {
        $set: {
          lastUpdateTime: new Date(),
          'meta.fromHeight': { $min: [{ $ifNull: ['$meta.fromHeight', fromHeight] }, fromHeight] },
          'meta.toHeight': { $max: [{ $ifNull: ['$meta.toHeight', toHeight] }, toHeight] },
          'meta.reason': { $literal: reason },
        },
      },
      { $set: { lastScannedBlock: '$meta.toHeight' } },
    ],
    { upsert: true }
  );
}

export interface ReorgResult {
  resolved: boolean;
  ancestor: number | null;
  replaced: number[];
}

/**
 * The DB diverges from the node somewhere at or below `fromHeight`: find the
 * common ancestor and replace every height above it up to `fromHeight`.
 */
export async function handleReorg(
  node: ChainNode,
  fromHeight: number,
  settings: SyncSettings,
  deps: ReorgDeps = {}
): Promise<ReorgResult> {
  const ancestor = await findCommonAncestor(node, fromHeight, settings.maxReorgDepth);
  if (ancestor === null) {
    const lowest = Math.max(0, fromHeight - settings.maxReorgDepth);
    logger.error('Reorg deeper than maxReorgDepth; left for repair-chain', {
      fromHeight,
      searchedDownTo: lowest,
      maxReorgDepth: settings.maxReorgDepth,
    });
    await recordReorgPending(lowest, fromHeight, 'no common ancestor within maxReorgDepth');
    return { resolved: false, ancestor: null, replaced: [] };
  }

  const replaced: number[] = [];
  for (let h = ancestor + 1; h <= fromHeight; h++) {
    const nodeBlock = await node.getBlock(h);
    // The node moved under us (its own reorganisation): the caller tries the height again. This
    // used to stop here and still report the reorganisation as resolved.
    if (!nodeBlock)
      throw new Error(`the node has no block ${h} while replacing ${ancestor + 1}..${fromHeight}`);
    // The same when its block is not built on what was compared or written one height down
    // (until 2026-12-13 it was stored on top of it).
    if (!(await buildsOnStored(h, nodeBlock.parentHash)))
      throw new Error(
        `block ${h} of the node does not build on the stored block ${h - 1} while replacing ${ancestor + 1}..${fromHeight}`
      );
    const result = await replaceBlock(node, h, nodeBlock, deps);
    if (result.replaced) replaced.push(h);
  }
  logger.warn('Reorg handled', {
    fromHeight,
    ancestor,
    depth: fromHeight - ancestor,
    replaced: replaced.length,
  });
  return { resolved: true, ancestor, replaced };
}

export type NewBlockStatus = 'missing' | 'unchanged' | 'inserted' | 'replaced';

export interface NewBlockResult {
  height: number;
  status: NewBlockStatus;
  reorg?: ReorgResult;
  transactions: number;
}

/**
 * Ingest height `height` from the node. If its parentHash does not match the
 * DB block below, a reorg is resolved first; a block that already exists with
 * a different hash is replaced, never skipped.
 */
export async function processNewBlock(
  node: ChainNode,
  height: number,
  settings: SyncSettings,
  deps: ReorgDeps = {}
): Promise<NewBlockResult> {
  const nodeBlock = await node.getBlock(height);
  if (!nodeBlock) return { height, status: 'missing', transactions: 0 };

  let reorg: ReorgResult | undefined;
  if (height > 0) {
    const parent = (await Block.findOne({ number: height - 1 })
      .select('hash')
      .lean()) as {
      hash?: string;
    } | null;
    if (parent?.hash && toHex(parent.hash) !== toHex(nodeBlock.parentHash)) {
      logger.warn('Reorg detected: parent hash mismatch', {
        height,
        dbParentHash: toHex(parent.hash),
        nodeParentHash: toHex(nodeBlock.parentHash),
      });
      reorg = await handleReorg(node, height - 1, settings, deps);
      // The parent is what the node has now. A block that does not build on it (it was asked
      // for before the parent was replaced) says that the node changed its branch in between:
      // the height is asked for again on the next poll, where until 2026-12-13 the block was
      // stored on top of it. Not after a reorganisation deeper than maxReorgDepth: that one is
      // recorded for repair-chain, and the chain is followed all the same.
      if (reorg.resolved && !(await buildsOnStored(height, nodeBlock.parentHash)))
        throw new Error(
          `block ${height} of the node does not build on block ${height - 1} as replaced; the node changed its branch meanwhile`
        );
    }
  }

  const existing = (await Block.findOne({ number: height }).select('hash').lean()) as {
    hash?: string;
  } | null;
  if (existing?.hash && toHex(existing.hash) === toHex(nodeBlock.hash)) {
    return { height, status: 'unchanged', reorg, transactions: 0 };
  }
  const result = await replaceBlock(node, height, nodeBlock, deps);
  return {
    height,
    status: result.oldHash ? 'replaced' : 'inserted',
    reorg,
    transactions: result.addedTransactions,
  };
}

/**
 * Compare the DB hashes of `head - confirmations .. head` with the node and
 * replace every mismatch (catches reorgs that happened between polls). When the
 * lowest height of the window differs, the fork may go further down: the stored
 * block below is compared with the parent the node's block names, and
 * handleReorg() replaces down to the common ancestor (within maxReorgDepth,
 * else reorg-pending) before the window itself is touched. In the other order a
 * failure on the way down would leave those heights orphaned behind a window
 * that matches again on the next poll, with nothing looking below it any more.
 * (Until 2026-12-13 the window did not look below its lowest height at all.)
 * Heights missing from the DB are left to the listener / backfill (a fork is
 * not followed below a missing lowest height or a missing block under it).
 * The heights are compared from the lowest up, and nothing is replaced above a
 * height that could not be compared, or with a block that is not built on the
 * stored height below it.
 */
export async function verifyConfirmationWindow(
  node: ChainNode,
  head: number,
  settings: SyncSettings,
  deps: ReorgDeps = {}
): Promise<number[]> {
  const lowest = Math.max(0, head - settings.confirmations);
  const dbBlocks = (await Block.find({ number: { $gte: lowest, $lte: head } })
    .select('number hash')
    .lean()) as Array<{ number: number; hash?: string }>;
  const replaced: number[] = [];
  for (const dbBlock of dbBlocks.sort((a, b) => a.number - b.number)) {
    // A height the node has no header or block for right now (it is reorganising itself, or is
    // behind) ends the pass: the next poll starts again from the lowest height. Skipping it
    // and going on replaced the heights above on top of a height nobody had compared, and when
    // that height was the lowest of the window, the window had moved above it by the next poll
    // and matched: the orphan stayed, with nothing looking at it again.
    const header = await node.getBlockHeader(dbBlock.number);
    if (!header) break;
    if (toHex(header.hash) === toHex(dbBlock.hash ?? '')) continue;
    const nodeBlock = await node.getBlock(dbBlock.number);
    if (!nodeBlock) break;
    let follows = await buildsOnStored(dbBlock.number, nodeBlock.parentHash);
    if (!follows && dbBlock.number === lowest) {
      // the fork goes below the window
      const reorg = await handleReorg(node, lowest - 1, settings, deps);
      replaced.push(...reorg.replaced);
      // Deeper than maxReorgDepth, it is recorded for repair-chain and the window is followed
      // all the same. Resolved, the block has to build on what is stored below it now.
      follows = !reorg.resolved || (await buildsOnStored(lowest, nodeBlock.parentHash));
    }
    // The height below was compared or written a moment ago, and the node's block is not built
    // on it: the node changed its branch between two answers. The next poll starts over (until
    // 2026-12-13 the block was stored on top of it).
    if (!follows) break;
    const result = await replaceBlock(node, dbBlock.number, nodeBlock, deps);
    if (result.replaced) replaced.push(dbBlock.number);
  }
  if (replaced.length > 0) {
    logger.warn('Confirmation window: blocks replaced', {
      head,
      confirmations: settings.confirmations,
      replaced,
    });
  }
  return replaced;
}

// ---------------------------------------------------------------------------
// Persistent listener state (scan_progress, scanType 'sync')

export async function loadSyncState(): Promise<number | null> {
  const doc = (await ScanProgress.findOne({ scanType: 'sync' }).lean()) as {
    lastScannedBlock?: number;
  } | null;
  return typeof doc?.lastScannedBlock === 'number' ? doc.lastScannedBlock : null;
}

export async function saveSyncState(lastProcessedBlock: number): Promise<void> {
  await ScanProgress.updateOne(
    { scanType: 'sync' },
    { $set: { lastScannedBlock: lastProcessedBlock, lastUpdateTime: new Date() } },
    { upsert: true }
  );
}

/** Highest block number stored in the DB, or null when empty. */
export async function dbHeadNumber(): Promise<number | null> {
  const doc = (await Block.findOne({}, { number: 1 }).sort({ number: -1 }).lean()) as {
    number?: number;
  } | null;
  return typeof doc?.number === 'number' ? doc.number : null;
}
