#!/usr/bin/env node
/**
 * The token jobs: find the token contracts among the stored contract creations and keep the
 * transfers, holders and supply of every token up to date.
 *
 *   npm run tokens                               run the jobs on their timers (the worker does)
 *   npm run tokens -- --once                     run every job once and exit
 *   npm run tokens -- --rescan                   look at every stored contract creation again
 *   npm run tokens -- --update-all-vrc20         transfers and holders of the VRC-20 and LP tokens
 *   npm run tokens -- --update-all-vrc721        transfers and holders of the VRC-721 tokens
 *   npm run tokens -- --update-single <address>  the same for one token
 *   npm run tokens -- --recompute-holders        holders and supply of every token from its stored transfers
 *   npm run tokens -- --sync-lp-tokens           the pairs of the DEX factory as LP tokens
 *   npm run tokens -- --sync-launchpad           the tokens of the Launchpad factories
 *   npm run tokens -- --sync-erc1155             VRC-1155 transfers up to the confirmed head
 *
 * Everything follows the stored chain: contract creations come from the stored transactions and
 * the internal transaction index, transfers are read up to the confirmed stored head, and each
 * token keeps the block it was read to (`tokens.transfersScannedTo`). A reorg that replaces
 * blocks removes their transfers and rewinds the markers (lib/sync/reorg.ts).
 */
import '../lib/env'; // .env / .env.local before any other module reads process.env
import { numberToHex } from 'viem';
import mongoose from 'mongoose';
import { requireDb } from '../lib/db/get-db';
import {
  connectDB,
  ensureIndexesOnStartup,
  Block,
  Contract,
  InternalTransaction,
  Token,
  Transaction,
  type IToken,
  type Plain,
} from '../models/index';
import { loadConfig, getFeatures } from '../lib/config';
import { ERC_CODES, ERC721_INTERFACE_ID } from '../lib/contract/erc';
import { syncLaunchpadTokens } from '../lib/launchpad/sync';
import { hiddenFields } from '../lib/security/display-name';
import { calculateNftOwnership, DEAD_ADDR, ZERO_ADDR } from '../lib/services/nft.service';
import {
  createErc1155Node,
  syncErc1155ToConfirmedHead,
  type Erc1155Node,
} from '../lib/sync/erc1155';
import {
  claimRange,
  completeRange,
  loadRangeScan,
  nextStoredRange,
  resetRangeScan,
} from '../lib/sync/range-scan';
import { dbHeadNumber, resolveSyncSettings } from '../lib/sync/reorg';
import {
  DEPOSIT_TOPIC,
  TRANSFER_TOPIC,
  WITHDRAWAL_TOPIC,
  erc20TransferFromLog,
  legacyNftTransferFilter,
  nftTransferFromLog,
  storeErc20Transfers,
  wrappedCoinTransferLog,
  type Erc20TransferDoc,
  type NftTransferDoc,
  type TransferLog,
} from '../lib/sync/token-transfers';
import { callContract, getClient, nodeGaveNoAnswer, nodeIsAway } from '../lib/web3/provider';

const MINUTE = 60_000;
/** A contract that refused totalSupply() is asked again after this long (storeSupply()). */
const SUPPLY_RETRY_MS = 24 * 60 * MINUTE;
/** Stored blocks per query when looking for contract creations. */
const CREATION_SCAN_RANGE = 100_000;
/** The creation scan's range marker (scan_progress). */
const CREATION_SCAN = 'tokens';
const LP_TOKEN_TYPES = ['LP', 'SLP', 'SLP-V2', 'UNI-V2', 'CAKE-LP'];

/**
 * The two kinds of token whose Transfer events this file reads (a VRC-1155 token has events of
 * its own, lib/sync/erc1155.ts): the stored `type` strings of each kind.
 */
const TOKEN_TYPES = {
  fungible: ['VRC-20', 'ERC20', ...LP_TOKEN_TYPES],
  nft: ['VRC-721', 'ERC721', 'VRC721'],
};
type Kind = keyof typeof TOKEN_TYPES;
const LABEL: Record<Kind, string> = { fungible: 'VRC-20', nft: 'VRC-721' };

const ABI = [
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
  'function tokenURI(uint256 tokenId) view returns (string)',
  'function supportsInterface(bytes4 interfaceId) view returns (bool)',
  // a pair and its factory (Uniswap V2 style)
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function allPairsLength() view returns (uint256)',
  'function allPairs(uint256) view returns (address)',
] as const;

const read = (address: string, fn: string, args: unknown[] = []) =>
  callContract(ABI, address, fn, args);
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A node call again after a connection error (three tries, 1 s and 2 s apart). */
async function retried<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      const { code, message: text = '' } = error as { code?: string; message?: string };
      const dropped =
        ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED'].includes(code ?? '') ||
        text.includes('socket hang up') ||
        text.includes('timeout');
      if (!dropped || attempt === 3) throw error;
      console.log(`⏳ Retry ${attempt}/3 after ${attempt} s...`);
      await sleep(attempt * 1000);
    }
  }
}

/** The stored head minus the sync confirmations: the blocks up to it no longer change. */
async function confirmedStoredHead(): Promise<number> {
  const head = (await Block.findOne().sort({ number: -1 }).select('number').lean()) as {
    number: number;
  } | null;
  const { confirmations } = resolveSyncSettings(loadConfig().sync);
  return (head?.number ?? -1) - confirmations - 1;
}

// ---------------------------------------------------------------------------
// Transfers, holders and supply of the known tokens
// ---------------------------------------------------------------------------

type TransferDoc = Erc20TransferDoc | NftTransferDoc;

/**
 * The DEX's wrapped native coin (config.json, else read from the chain), whose deposits and
 * withdrawals are its mints and burns (wrappedCoinTransferLog()).
 */
const wrappedCoin = () => loadConfig().dex?.wrappedNative?.address?.toLowerCase();

/**
 * The Transfer events of a token in the blocks from..to (one eth_getLogs call), with the time of
 * their stored block; for the wrapped coin (`wrapped`) also its deposits and withdrawals, as mints
 * and burns. Null when they could not be read or a block is not stored yet: the caller keeps its
 * marker and tries again in the next round.
 */
async function readTransfers(
  address: string,
  kind: Kind,
  fromBlock: number,
  toBlock: number,
  wrapped: boolean
): Promise<TransferDoc[] | null> {
  try {
    const logs = await retried(
      () =>
        getClient().request({
          method: 'eth_getLogs',
          params: [
            {
              address,
              topics: [
                wrapped ? [TRANSFER_TOPIC, DEPOSIT_TOPIC, WITHDRAWAL_TOPIC] : TRANSFER_TOPIC,
              ],
              fromBlock: numberToHex(fromBlock),
              toBlock: numberToHex(toBlock),
            },
          ],
        } as never) as Promise<TransferLog[]>
    );
    if (logs.length === 0) return [];
    const heights = [...new Set(logs.map((log) => Number(log.blockNumber)))];
    const blocks = (await Block.find({ number: { $in: heights } })
      .select({ number: 1, timestamp: 1, _id: 0 })
      .lean()) as Array<{ number: number; timestamp: number }>;
    const timeOf = new Map(blocks.map((block) => [block.number, block.timestamp]));
    if (timeOf.size < heights.length) return null;
    const time = (log: TransferLog) => Number(timeOf.get(Number(log.blockNumber)));
    const fromLog = kind === 'nft' ? nftTransferFromLog : erc20TransferFromLog;
    return (
      logs
        // null: not a transfer of this kind (fewer than three topics)
        .map((log) => fromLog(wrapped ? wrappedCoinTransferLog(log) : log, address, time(log)))
        .filter((transfer) => transfer !== null)
    );
  } catch (error) {
    console.error(`❌ Error reading the transfers of ${LABEL[kind]} token ${address}:`, error);
    return null;
  }
}

/**
 * Reads the Transfer events of a token after its marker (`transfersScannedTo`) up to `toBlock`
 * and recomputes its holders and supply from every stored transfer when there are new ones, or
 * when a reorganisation removed some (`reorgedTransfers`, set by replaceBlock()).
 */
async function updateToken(tokenAddress: string, kind: Kind, toBlock: number): Promise<void> {
  const address = tokenAddress.toLowerCase();
  try {
    const token = (await Token.findOne({ address })
      .select('transfersScannedTo reorgedTransfers wrappedDepositsScanned')
      .lean()) as Pick<
      Plain<IToken>,
      'transfersScannedTo' | 'reorgedTransfers' | 'wrappedDepositsScanned'
    > | null;
    const marker = token?.transfersScannedTo;
    const reorged = token?.reorgedTransfers ?? 0;
    const wrapped = kind === 'fungible' && address === wrappedCoin();
    const collection = requireDb().collection('tokentransfers');
    let fromBlock = (marker ?? -1) + 1;
    // VRC-721 transfers stored before the log index was kept (two transfers of an id to the same
    // recipient in one block were one document): the whole history is read once more
    if (kind === 'nft' && fromBlock > 0) {
      if (await collection.findOne(legacyNftTransferFilter(address), { projection: { _id: 1 } })) {
        fromBlock = 0;
      }
    }
    // A wrapped coin's balances come from its deposits only. With none of its mints stored, its
    // deposits and withdrawals were not read (the job read Transfer events only until 2026-12-10):
    // the whole history is read once more. Only once: a round that reads them sets
    // `wrappedDepositsScanned`, so a coin that nobody has wrapped yet (no mint to find) is read on
    // from its marker, not from block 0 every round
    if (wrapped && fromBlock > 0 && !token?.wrappedDepositsScanned) {
      const mint = { tokenAddress: address, from: ZERO_ADDR };
      if (!(await collection.findOne(mint, { projection: { _id: 1 } }))) fromBlock = 0;
    }
    if (fromBlock > toBlock && reorged === 0) return;
    const transfers = await readTransfers(address, kind, fromBlock, toBlock, wrapped);
    if (!transfers) {
      console.warn(`⚠️ Transfers of ${LABEL[kind]} token ${address} not read; trying again later`);
      return;
    }
    if (transfers.length > 0) {
      // from block 0 the list is the whole history: documents stored without a log index go
      await storeErc20Transfers(collection, address, transfers, {
        complete: fromBlock === 0,
        nft: kind === 'nft',
      });
    }
    if (transfers.length > 0 || reorged > 0) await recomputeHolders(address, kind);
    if (kind === 'fungible') await storeSupply(address);
    // Only when no reorganisation touched the token meanwhile: replaceBlock() rewinds the marker
    // and counts the transfers it removed, and writing over that would skip the heights again.
    const moved = await Token.updateOne(
      {
        address,
        transfersScannedTo: marker ?? null,
        reorgedTransfers: reorged === 0 ? { $in: [null, 0] } : reorged,
      },
      {
        $set: {
          transfersScannedTo: Math.max(toBlock, marker ?? -1),
          reorgedTransfers: 0,
          // its deposits and withdrawals are read up to the marker (from block 0, or on from a
          // marker whose earlier rounds read them, as its stored mints show)
          ...(wrapped && { wrappedDepositsScanned: true }),
        },
      }
    );
    if (moved.matchedCount === 0) {
      console.log(
        `↻ ${LABEL[kind]} ${address}: a reorganisation touched it meanwhile; read again next round`
      );
    }
  } catch (error) {
    console.error(`❌ Error updating ${LABEL[kind]} token ${address}:`, error);
  }
}

/**
 * The supply of a fungible token is what its contract answers: Transfer events alone miss a
 * wrapped coin's deposits and withdrawals, and the liquidity a pair locks at the zero address.
 * When the call fails, the sum recomputeHolders() stored stays. A contract that refused the call
 * (the node answered: a revert, an opcode the chain does not have yet, no code) is asked again a
 * day later (`supplyRefusedAt`), not every round: its answer does not change from one block to
 * the next, and each refusal is a warning in the node's log.
 */
async function storeSupply(address: string): Promise<void> {
  const refusedSince = new Date(Date.now() - SUPPLY_RETRY_MS);
  if (await Token.exists({ address, supplyRefusedAt: { $gt: refusedSince } })) return;
  let supply: string;
  try {
    supply = String(await read(address, 'totalSupply'));
  } catch (error) {
    // a node that is away was not asked: the next round asks
    if (!(await nodeIsAway(error))) {
      await Token.updateOne({ address }, { $set: { supplyRefusedAt: new Date() } });
    }
    return;
  }
  await Token.updateOne(
    { address, $or: [{ supply: { $ne: supply } }, { supplyRefusedAt: { $ne: null } }] },
    { $set: { supply, totalSupply: supply, updatedAt: new Date() }, $unset: { supplyRefusedAt: 1 } }
  );
}

/**
 * Holders, holder count and supply of a token from its stored transfers. A VRC-721 transfer
 * moves one token; the supply of a collection is the number of ids that exist now. For a fungible
 * token the sum of what its holders have is stored until storeSupply() has the contract's answer.
 * The dead address keeps its row (it does hold the tokens) but is not counted as a holder, as the
 * pages show it.
 */
async function recomputeHolders(address: string, kind: Kind): Promise<void> {
  const db = requireDb();
  const stored = db.collection('tokentransfers');
  const transfers = await (
    kind === 'nft'
      ? // in the order of the events: the block, then the position in it
        stored
          .find({ tokenAddress: address, tokenId: { $exists: true } })
          .sort({ blockNumber: 1, logIndex: 1 })
      : stored.find({
          tokenAddress: address,
          tokenId: { $exists: false },
          logIndex: { $exists: true },
        })
  )
    .project<{ from: string; to: string; value?: string; tokenId?: number | string }>({
      from: 1,
      to: 1,
      value: 1,
      tokenId: 1,
      _id: 0,
    })
    .toArray();

  const balances = new Map<string, bigint>();
  for (const { from, to, value } of transfers) {
    const amount = kind === 'nft' ? 1n : BigInt(value || '0');
    // a mint comes from the zero address and a burn goes to it: neither is a holder
    if (from !== ZERO_ADDR) balances.set(from, (balances.get(from) ?? 0n) - amount);
    if (to !== ZERO_ADDR) balances.set(to, (balances.get(to) ?? 0n) + amount);
  }
  const held = [...balances].filter(([, balance]) => balance > 0n);
  const total = held.reduce((sum, [, balance]) => sum + balance, 0n);
  const holders = held
    .sort(([, a], [, b]) => (b > a ? 1 : b < a ? -1 : 0))
    .map(([holderAddress, balance], index) => ({
      tokenAddress: address,
      holderAddress,
      balance: balance.toString(),
      percentage: total > 0n ? Number((balance * 10000n) / total) / 100 : 0,
      rank: index + 1,
    }));

  for (let i = 0; i < holders.length; i += 200) {
    await db.collection('tokenholders').bulkWrite(
      holders.slice(i, i + 200).map((holder) => ({
        updateOne: {
          filter: { tokenAddress: address, holderAddress: holder.holderAddress },
          update: { $set: holder },
          upsert: true,
        },
      }))
    );
  }
  await db.collection('tokenholders').deleteMany({
    tokenAddress: address,
    holderAddress: { $nin: holders.map((holder) => holder.holderAddress) },
  });
  // an NFT collection's supply is the ids that exist now (the rule of the token pages: the last
  // receiver of an id is no burn address), not every id ever minted
  const supply = String(kind === 'nft' ? calculateNftOwnership(transfers).totalSupply : total);
  const counted = holders.filter((holder) => holder.holderAddress !== DEAD_ADDR).length;
  await db
    .collection('tokens')
    .updateOne(
      { address },
      { $set: { supply, totalSupply: supply, holders: counted, updatedAt: new Date() } }
    );
  console.log(
    `✅ ${LABEL[kind]} ${address}: ${transfers.length} transfers, ${holders.length} holders`
  );
}

/** Every token of a kind, each read on from its marker up to the confirmed stored head. */
async function updateTokens(kind: Kind): Promise<void> {
  const tokens = (await Token.find({ type: { $in: TOKEN_TYPES[kind] } })
    .select('address')
    .lean()) as Array<{ address: string }>;
  const toBlock = await confirmedStoredHead();
  for (const token of tokens) await updateToken(token.address, kind, toBlock);
}

// ---------------------------------------------------------------------------
// New tokens
// ---------------------------------------------------------------------------

interface ProbedToken {
  type: 'VRC-20' | 'VRC-721';
  name: string;
  symbol: string;
  decimals: number;
  totalSupply: bigint;
}

/**
 * What the contract is as a token, asked from the contract itself; null when it is none. A
 * fungible token answers name, symbol and decimals. An NFT says so through ERC-165, or at least
 * has tokenURI.
 */
async function probeToken(address: string): Promise<ProbedToken | null> {
  // A call that fails is the contract's "no" (a revert, no answer to give), and the callers
  // record it for good. A node that is away has not been asked: that is thrown, and the caller
  // keeps its marker
  const unlessAway = async (error: unknown) => {
    if (await nodeIsAway(error)) throw error;
  };
  try {
    const name = (await read(address, 'name')) as string;
    const symbol = (await read(address, 'symbol')) as string;
    const decimals = Number(await read(address, 'decimals'));
    // totalSupply may fail on an EVM older than the contract's compiler target (SELFBALANCE, ...)
    const totalSupply = (await read(address, 'totalSupply').catch(async (error) => {
      await unlessAway(error);
      console.log(`⚠️ Could not get totalSupply for ${name} (${message(error)}); taking 0`);
      return 0n;
    })) as bigint;
    return { type: 'VRC-20', name, symbol, decimals, totalSupply };
  } catch (error) {
    await unlessAway(error);
    // the normal answer of a contract that is no fungible token
    if (!loadConfig().quiet) console.log(`↪ ${address} is not an ERC-20 token (${message(error)})`);
  }
  try {
    if (!(await read(address, 'supportsInterface', [ERC721_INTERFACE_ID]))) {
      await read(address, 'tokenURI', [1]);
    }
  } catch (error) {
    await unlessAway(error);
    return null;
  }
  try {
    const name = String((await read(address, 'name')) ?? '');
    const symbol = String((await read(address, 'symbol')) ?? '');
    return { type: 'VRC-721', name, symbol, decimals: 0, totalSupply: 0n };
  } catch (error) {
    await unlessAway(error);
    console.error(`❌ Error fetching details for VRC-721 token ${address}:`, error);
    return null;
  }
}

/**
 * Registers the token at `contractAddress` (VRC-20 or VRC-721) in `tokens`, and in `Contract`
 * when the sync has not registered the contract yet, unless it is known or no token. Used for
 * contracts created by a transaction (scanForTokens) and by another contract
 * (adoptContractsCreatedByContracts).
 */
async function registerTokenContract(
  contractAddress: string,
  blockNumber: number,
  known: Set<string>
): Promise<'created' | 'exists' | 'none'> {
  const address = contractAddress.toLowerCase();
  if (known.has(address) || (await Token.exists({ address }))) return 'exists';
  const token = await probeToken(address);
  if (!token) return 'none';

  const { type, name, symbol, decimals } = token;
  const supply = token.totalSupply.toString();
  await Token.create({
    name,
    symbol,
    address,
    decimals,
    totalSupply: supply,
    type,
    holders: 0,
    supply,
    ...hiddenFields({ name, symbol }),
  });
  await Contract.updateOne(
    { address },
    {
      $setOnInsert: {
        contractName: name,
        tokenName: name,
        symbol,
        ...hiddenFields({ name, symbol }),
        decimals,
        totalSupply: Number(token.totalSupply),
        ERC: type === 'VRC-20' ? ERC_CODES.ERC20 : ERC_CODES.ERC721,
        verified: false,
        blockNumber,
      },
    },
    { upsert: true }
  ).catch((error: unknown) =>
    console.warn(`⚠️ Failed to add contract ${address} to Contract collection:`, error)
  );
  known.add(address);
  console.log(`${type === 'VRC-20' ? '🪙' : '🎨'} Found ${type} token: ${name} (${symbol})`);
  return 'created';
}

/**
 * Registers the tokens among the contracts transactions created since the last scan. The
 * creations come from the stored transactions (`creates`, written by the sync), so the scan
 * follows the stored chain like the other jobs that read it range by range
 * (lib/sync/range-scan.ts): up to the confirmed stored head, never past a block that is not
 * stored or is being rewritten, and a range counts as looked at only when no block of it was
 * replaced meanwhile.
 *
 * Until 2026-12-13 it went up to the stored head itself, across blocks that were not stored yet,
 * and wrote its position without a condition. Creations of a block that was filled in later
 * below that position, or that was replaced while its range was being read, were never looked
 * at: their tokens were registered only by `--rescan`.
 */
async function scanForTokens(): Promise<void> {
  try {
    const { confirmations } = resolveSyncSettings(loadConfig().sync);
    let known: Set<string> | null = null;
    let created = 0;
    let scannedTo: number | null = null;
    for (;;) {
      const head = await dbHeadNumber();
      if (head === null) break;
      const state = await loadRangeScan(CREATION_SCAN);
      const range = await nextStoredRange(CREATION_SCAN, state, head, {
        confirmations,
        rangeBlocks: CREATION_SCAN_RANGE,
        firstBlock: loadConfig().startBlock,
      });
      if (!range) break;
      // false: the marker moved, or a block of the range is being rewritten (ask again)
      if (!(await claimRange(CREATION_SCAN, state, range.to, range.from))) continue;
      if (scannedTo === null) {
        console.log(`🚀 Scanning stored blocks from ${range.from} for contract creations`);
      }
      known ??= new Set(
        ((await Token.find({}).select('address').lean()) as Array<{ address: string }>).map(
          (token) => token.address.toLowerCase()
        )
      );
      const creations = (await Transaction.find({
        creates: { $ne: null },
        blockNumber: { $gte: range.from, $lte: range.to },
      })
        .select('creates blockNumber')
        .sort({ blockNumber: 1 })
        .lean()) as Array<{ creates: string; blockNumber: number }>;
      for (const { creates, blockNumber } of creations) {
        if ((await registerTokenContract(creates, blockNumber, known)) === 'created') created++;
      }
      if (!(await completeRange(CREATION_SCAN, state, range.to))) {
        console.warn(
          `⚠️ Token scan: a block of ${range.from}-${range.to} was replaced meanwhile; looking at the range again`
        );
        continue;
      }
      scannedTo = range.to;
    }
    if (scannedTo !== null) {
      console.log(`📊 Token scan up to ${scannedTo}: ${created} new token(s)`);
    }
  } catch (error) {
    if (nodeGaveNoAnswer(error)) {
      // the marker stays before the range with the creation that could not be checked
      console.warn(`⏳ Token scan stopped: the node did not answer (${message(error)})`);
    } else {
      console.error('❌ An error occurred during token scanning:', error);
    }
  }
}

/** Contracts created by contracts that were checked and are no token (per process). */
const probedCreatedContracts = new Set<string>();

/**
 * Tokens a contract (a factory) deployed: the scan above only sees contracts a transaction
 * created. The creations come from the internal transaction index (tools/internal-txs.ts). A
 * created pair (token0 / token1) is registered as an LP token, as syncLpTokens() does.
 */
async function adoptContractsCreatedByContracts(): Promise<void> {
  const created = (await InternalTransaction.find({
    createdContract: { $exists: true },
    reverted: false,
    // created by a contract: a top-level creation is the scan's
    'traceAddress.0': { $exists: true },
  })
    .select('createdContract blockNumber')
    .lean()) as Array<{ createdContract: string; blockNumber: number }>;
  if (created.length === 0) return;
  const known = new Set(
    (
      (await Token.find({ address: { $in: created.map((c) => c.createdContract) } })
        .select('address')
        .lean()) as Array<{ address: string }>
    ).map((token) => token.address.toLowerCase())
  );

  let registered = 0;
  for (const { createdContract, blockNumber } of created) {
    const address = createdContract.toLowerCase();
    if (known.has(address) || probedCreatedContracts.has(address)) continue;
    probedCreatedContracts.add(address);
    try {
      if ((await registerTokenContract(address, blockNumber, known)) !== 'created') continue;
      registered++;
      await markPair(address);
    } catch (error) {
      if (nodeGaveNoAnswer(error)) {
        // not checked: this one and the rest are looked at in the next round
        probedCreatedContracts.delete(address);
        console.warn(
          `⏳ Contracts created by contracts: the node did not answer (${message(error)})`
        );
        break;
      }
      console.warn(`⚠️ Could not check ${address} (created by a contract):`, message(error));
    }
  }
  if (registered > 0) console.log(`🏭 Registered ${registered} token(s) created by contracts`);
}

// ---------------------------------------------------------------------------
// LP tokens of the DEX, Launchpad tokens, VRC-1155
// ---------------------------------------------------------------------------

/** Name and symbol of a pair after its two tokens ("WETH-USDT LP"); null when it is no pair. */
async function pairName(pair: string): Promise<{ name: string; symbol: string } | null> {
  let tokens: string[];
  try {
    tokens = (await Promise.all([read(pair, 'token0'), read(pair, 'token1')])).map(String);
  } catch {
    return null;
  }
  const [symbol0, symbol1] = await Promise.all(
    tokens.map((token) => read(token, 'symbol').then(String, () => 'UNKNOWN'))
  );
  return { name: `${symbol0}-${symbol1} LP`, symbol: `${symbol0}-${symbol1}` };
}

/** A pair contract (token0 / token1) is an LP token named after its two tokens. */
async function markPair(address: string): Promise<void> {
  const pair = await pairName(address);
  if (pair) {
    await Token.updateOne({ address }, { $set: { type: 'LP', ...pair, ...hiddenFields(pair) } });
  }
}

/**
 * Registers the pairs of the DEX factory as LP tokens named after their two tokens: the same
 * record whether this job, the token scan or adoptContractsCreatedByContracts() finds a pair first.
 */
async function syncLpTokens(): Promise<void> {
  try {
    const factory = loadConfig().dex?.factory;
    // a plain block explorer has no DEX; config.example.json ships it with zero addresses
    if (!getFeatures().dex || !factory || /^0x0{40}$/i.test(factory)) return;
    const pairs = Number(await read(factory, 'allPairsLength'));
    for (let index = 0; index < pairs; index++) {
      try {
        const address = String(await read(factory, 'allPairs', [index])).toLowerCase();
        const existing = (await Token.findOne({ address }).select('type name symbol').lean()) as {
          type?: string;
          name?: string;
          symbol?: string;
        } | null;
        if (existing) {
          // found by the token scan first: it is an LP token, named after its two tokens
          if (!LP_TOKEN_TYPES.includes(existing.type ?? '')) {
            await Token.updateOne({ address }, { $set: { type: 'LP' } });
          }
          const generic =
            ['SLP-V2', 'UNI-V2'].includes(existing.symbol ?? '') ||
            ['Simple LP Token V2', 'Uniswap V2'].includes(existing.name ?? '');
          const pair = generic ? await pairName(address) : null;
          if (pair) await Token.updateOne({ address }, { $set: pair });
          continue;
        }
        if ((await registerTokenContract(address, 0, new Set())) === 'created') {
          await markPair(address);
          console.log(`✅ Registered LP token: ${address}`);
        }
      } catch (error) {
        console.error(`❌ Error processing pair ${index}:`, message(error));
      }
    }
  } catch (error) {
    console.error('❌ Error syncing LP tokens from factory:', error);
  }
}

/** Tokens the Launchpad factories know and the database does not (lib/launchpad/sync.ts). */
async function syncLaunchpad(): Promise<void> {
  // a plain block explorer has no Launchpad (launchpad.enabled in config.json)
  if (!getFeatures().launchpad) return;
  try {
    const result = await syncLaunchpadTokens();
    console.log(
      `✅ Launchpad sync: ${result.factories} factories, ${result.total} tokens, ${result.registered} registered, ${result.updated} updated, ${result.errors} errors`
    );
  } catch (error) {
    console.error('❌ Error syncing Launchpad tokens:', error);
  }
}

/** One JSON-RPC client for the process (the explorer's own node). */
let erc1155Node: Erc1155Node | null = null;

/** VRC-1155 transfers up to the confirmed head (lib/sync/erc1155.ts). */
async function syncErc1155(): Promise<void> {
  try {
    const { confirmations } = resolveSyncSettings(loadConfig().sync);
    erc1155Node ??= createErc1155Node();
    const result = await syncErc1155ToConfirmedHead(erc1155Node, {
      confirmations,
      firstBlock: loadConfig().startBlock,
    });
    if (result.ranges > 0) {
      console.log(
        `🧩 VRC-1155: ${result.transfers} transfer(s) in ${result.ranges} range(s), up to block ${result.lastScannedBlock}` +
          (result.registered.length > 0 ? `; new tokens: ${result.registered.join(', ')}` : '')
      );
    }
  } catch (error) {
    console.error('❌ VRC-1155 sync failed:', message(error));
  }
}

// ---------------------------------------------------------------------------

/** The jobs in the order one round runs them, with the minutes between two runs of each. */
const JOBS: Array<{ name: string; minutes: number; run: () => Promise<void> }> = [
  { name: 'LP tokens of the DEX factory', minutes: 60, run: syncLpTokens },
  { name: 'Launchpad tokens', minutes: 60, run: syncLaunchpad },
  {
    name: 'new token contracts',
    minutes: 15,
    run: async () => {
      await scanForTokens();
      await adoptContractsCreatedByContracts();
    },
  },
  { name: 'VRC-1155 transfers', minutes: 1, run: syncErc1155 },
  { name: 'VRC-20 and LP transfers', minutes: 5, run: () => updateTokens('fungible') },
  { name: 'VRC-721 transfers', minutes: 15, run: () => updateTokens('nft') },
];

/**
 * The token jobs: one-off work with a flag, else every job once and then on its timer. The
 * worker calls it with no arguments; errors are thrown to the caller (the worker starts the job
 * again, the command line exits with 1). Resolves to true when the jobs stay on their timers.
 */
async function main(args: string[] = process.argv.slice(2)): Promise<boolean> {
  if (args.includes('--help')) {
    console.log(
      `Token jobs (npm run tokens -- <option>)

  (none)                     run the jobs on their timers:
${JOBS.map((job) => `                               ${job.name}: every ${job.minutes} min`).join('\n')}
  --once                     run every job once and exit
  --rescan                   look at every stored contract creation again
  --update-all-vrc20         transfers and holders of the VRC-20 and LP tokens
  --update-all-vrc721        transfers and holders of the VRC-721 tokens
  --update-single <address>  the same for one token
  --recompute-holders        holders and supply of every token again, from its stored transfers
  --sync-lp-tokens           the pairs of the DEX factory as LP tokens, then their transfers
  --sync-launchpad           the tokens of the Launchpad factories
  --sync-erc1155             VRC-1155 transfers up to the confirmed head`
    );
    return false;
  }

  // run alone, the DEX settings config.json leaves out are read here (the worker reads them first)
  if (getFeatures().dex) {
    const { loadDexSettingsFromChain } =
      require('../lib/dex/cache-service') as typeof import('../lib/dex/cache-service');
    await loadDexSettingsFromChain({ onlyIfMissing: true });
  }
  // connectDB() reports a failed connection without throwing: the caller starts the job again
  await connectDB();
  if (mongoose.connection.readyState !== 1) throw new Error('No database connection');
  // create any schema-declared index that is still missing (never drops, never throws)
  await ensureIndexesOnStartup('tokens');

  const single = args.indexOf('--update-single');
  const oneOff: Array<[boolean, () => Promise<void>]> = [
    [
      single !== -1,
      async () => {
        const address = (args[single + 1] ?? '').toLowerCase();
        const token = (await Token.findOne({ address }).select('type').lean()) as {
          type?: string;
        } | null;
        const kind = (Object.keys(TOKEN_TYPES) as Kind[]).find((name) =>
          TOKEN_TYPES[name].includes(token?.type ?? '')
        );
        if (!kind) throw new Error(`No VRC-20, LP or VRC-721 token stored at "${address}"`);
        await updateToken(address, kind, await confirmedStoredHead());
      },
    ],
    [args.includes('--update-all-vrc721'), () => updateTokens('nft')],
    [
      args.includes('--recompute-holders'),
      async () => {
        for (const kind of Object.keys(TOKEN_TYPES) as Kind[]) {
          const tokens = (await Token.find({ type: { $in: TOKEN_TYPES[kind] } })
            .select('address')
            .lean()) as Array<{ address: string }>;
          for (const { address } of tokens) {
            // a token without stored transfers keeps what its registration wrote
            const stored = await requireDb()
              .collection('tokentransfers')
              .findOne({ tokenAddress: address }, { projection: { _id: 1 } });
            if (!stored) continue;
            await recomputeHolders(address, kind);
            if (kind === 'fungible') await storeSupply(address);
          }
        }
      },
    ],
    [args.includes('--update-all-vrc20'), () => updateTokens('fungible')],
    [
      args.includes('--sync-lp-tokens'),
      async () => {
        await syncLpTokens();
        await updateTokens('fungible');
      },
    ],
    [args.includes('--sync-launchpad'), syncLaunchpad],
    [args.includes('--sync-erc1155'), syncErc1155],
  ];
  const chosen = oneOff.find(([asked]) => asked);
  if (chosen) {
    await chosen[1]();
    await mongoose.disconnect();
    return false;
  }

  if (args.includes('--rescan')) {
    // only the token scan: the listener, repair and the other range indexers keep their markers
    await resetRangeScan(CREATION_SCAN, 0);
    console.log('🔄 Token scan reset: every stored contract creation is looked at again');
  }
  for (const job of JOBS) await job.run();
  if (args.includes('--once')) {
    await mongoose.disconnect();
    return false;
  }
  for (const job of JOBS) {
    // a run that is still going when its timer fires again is not started twice
    let running = false;
    setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await job.run();
      } catch (error) {
        console.error(`❌ ${job.name}:`, error);
      } finally {
        running = false;
      }
    }, job.minutes * MINUTE);
  }
  return true;
}

export { main };

if (require.main === module) {
  process.on('SIGINT', async () => {
    console.log('🛑 Caught interrupt signal. Shutting down gracefully.');
    await mongoose.disconnect();
    process.exit(0);
  });
  main().then(
    // a one-off run is over; the caches and the node client would keep the process alive
    (running) => running || process.exit(0),
    (error) => {
      console.error('💥', message(error));
      process.exit(1);
    }
  );
}
