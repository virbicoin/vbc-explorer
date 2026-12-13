/**
 * Progress markers of the jobs that go over the stored chain range by range
 * (scan_progress 'internal-transactions', 'erc1155', 'logs' and 'tokens'), and
 * the stored transactions of a range that they read.
 *
 * A job reads its marker, announces the range it works on (`inFlightTo`), goes
 * over the range and then moves the marker on, all conditional on the marker's
 * `generation`. replaceBlock() (lib/sync/reorg.ts) bumps the generation and
 * rewinds the marker below the height it rewrites whenever that height is at
 * or below the marker or the announced range, so a range that was read before
 * a reorganisation is never recorded as done: the job reads the marker again
 * and goes over the heights once more. Blocks above the announced range (the
 * live head) leave the marker alone.
 *
 * While replaceBlock() rewrites a height it also holds it (scan_progress
 * 'replacing'): no range that contains a held height is handed out or claimed.
 * The rewinds alone left a gap: between the delete of an orphan's transactions
 * and the write of the canonical ones a job could read the height as empty and
 * record it as done, and when the rewrite stopped there (a failed write, the
 * process dying) nothing rewound the marker again. A hold stays until the
 * process that placed it gets to the end of a rewrite of the height; the
 * listener finishes what nobody came back to (finishReplacements(),
 * lib/sync/reorg.ts).
 *
 * A reader that answers from an index by its marker (Etherscan `getLogs`) reads
 * `lastScannedBlock` and `generation` before its query and again after it: a
 * generation that changed says that rows it counted on may have been deleted
 * meanwhile. That is why replaceBlock() rewinds before it deletes.
 */

import { randomBytes } from 'node:crypto';
import { Block, ScanProgress, Transaction } from '../../models/index';
import { logger } from '../logger';

export const RANGE_SCAN_TYPES = ['internal-transactions', 'erc1155', 'logs', 'tokens'] as const;
export type RangeScanType = (typeof RANGE_SCAN_TYPES)[number];

export interface RangeScanState {
  /** Last block done; -1 before the first run. */
  lastScannedBlock: number;
  generation: number | null;
}

export interface SkippedTransaction {
  blockNumber: number;
  transactionHash: string;
  /** The block the transaction was in when it was given up on (loadSkipped()). */
  blockHash?: string;
  reason: string;
}

interface MarkerDoc {
  lastScannedBlock?: number;
  generation?: number | null;
  skipped?: Array<SkippedTransaction & { at?: Date }>;
}

const markers = () => ScanProgress.collection;

// ---------------------------------------------------------------------------
// Heights being rewritten

/** scan_progress document with the heights replaceBlock() is rewriting (`pending`). */
const REPLACING = 'replacing';

/**
 * This process, in the holds it places. The listener and `repair-chain -- --fix` are two
 * processes that can rewrite the same height: neither may take the other's hold away while the
 * other is between its deletes and its block.
 */
const WRITER = `${process.pid}-${randomBytes(6).toString('hex')}`;

interface Hold {
  height: number;
  at: Date;
  owner?: string;
}

/** The holds of the document without this process's hold on `height`. */
const withoutMine = (height: number) => ({
  $filter: {
    input: { $ifNull: ['$pending', []] },
    cond: {
      $not: [{ $and: [{ $eq: ['$$this.height', height] }, { $eq: ['$$this.owner', WRITER] }] }],
    },
  },
});

/**
 * Say that `height` is being rewritten. Until releaseHold() no range that contains the height is
 * handed out (nextStoredRange()) or claimed (claimRange()). One hold a height and process: an
 * attempt that failed left its hold, and the next attempt renews it.
 */
export async function holdHeight(height: number): Promise<void> {
  const at = new Date();
  await markers().updateOne(
    { scanType: REPLACING },
    [
      {
        $set: {
          pending: {
            $concatArrays: [withoutMine(height), [{ $literal: { height, at, owner: WRITER } }]],
          },
          lastUpdateTime: at,
        },
      },
    ],
    { upsert: true }
  );
}

/** This process's rewrite of `height` got to its end. */
export async function releaseHold(height: number): Promise<void> {
  await markers().updateOne({ scanType: REPLACING }, [
    { $set: { pending: withoutMine(height), lastUpdateTime: '$$NOW' } },
  ]);
}

/**
 * The holds placed on `height` at or before `upTo` go, whoever placed them: for
 * finishReplacements(), once it has rewritten a height that nobody came back to.
 */
export async function releaseHoldsUpTo(height: number, upTo: Date): Promise<void> {
  const left = { $and: [{ $eq: ['$$this.height', height] }, { $lte: ['$$this.at', upTo] }] };
  await markers().updateOne({ scanType: REPLACING }, [
    {
      $set: {
        pending: {
          $filter: { input: { $ifNull: ['$pending', []] }, cond: { $not: [left] } },
        },
        lastUpdateTime: '$$NOW',
      },
    },
  ]);
}

/** The heights being rewritten, lowest first; with `before`, those held at or before that time. */
export async function heldHeights(before?: Date): Promise<number[]> {
  const doc = (await markers().findOne({ scanType: REPLACING })) as { pending?: Hold[] } | null;
  const heights = (doc?.pending ?? [])
    .filter((hold) => !before || hold.at <= before)
    .map((hold) => hold.height);
  return [...new Set(heights)].sort((a, b) => a - b);
}

/** The lowest of the held heights within [from, to]; null when none is. */
function firstHeldWithin(held: number[], from: number, to: number): number | null {
  return held.find((height) => height >= from && height <= to) ?? null;
}

// ---------------------------------------------------------------------------
// Markers

/** The marker, created at -1 when missing. */
export async function loadRangeScan(scanType: RangeScanType): Promise<RangeScanState> {
  await markers().updateOne(
    { scanType },
    { $setOnInsert: { lastScannedBlock: -1, lastUpdateTime: new Date(), meta: null } },
    { upsert: true }
  );
  const doc = (await markers().findOne({ scanType })) as MarkerDoc | null;
  return {
    lastScannedBlock: typeof doc?.lastScannedBlock === 'number' ? doc.lastScannedBlock : -1,
    generation: typeof doc?.generation === 'number' ? doc.generation : null,
  };
}

const unchanged = (scanType: RangeScanType, state: RangeScanState) => ({
  scanType,
  lastScannedBlock: state.lastScannedBlock,
  // equality with null also matches a marker that never had a generation
  generation: state.generation,
});

/**
 * Announce that blocks `from`..`to` are being gone over (`from`: the block after the marker
 * unless given). False when the marker moved meanwhile, or when a height of the range is being
 * rewritten: read the marker and ask for the next range again.
 *
 * The announcement comes first, the look at the holds second. A hold placed before the look is
 * seen here. One placed after it is followed by replaceBlock()'s rewind, which finds the
 * announcement and bumps the generation, so completeRange() refuses the range. Either way
 * nothing read while a height of the range was being rewritten is recorded as done.
 *
 * An announcement does not lower the one that stands. The job and its CLI (`--once`, `--from`)
 * can go over the same marker at once, each with a range of its own; until 2026-12-13 the later
 * announcement replaced the earlier one, and a rewrite of a height above the later range no
 * longer reached the reader of the earlier one.
 */
export async function claimRange(
  scanType: RangeScanType,
  state: RangeScanState,
  to: number,
  from: number = state.lastScannedBlock + 1
): Promise<boolean> {
  const result = await markers().updateOne(unchanged(scanType, state), {
    $max: { inFlightTo: to },
  });
  if (result.matchedCount !== 1) return false;
  return firstHeldWithin(await heldHeights(), from, to) === null;
}

/**
 * Record blocks up to `committedTo` as done and clear the announcement. False
 * when replaceBlock() touched the range meanwhile: nothing is recorded and the
 * caller starts again from the rewound marker.
 */
export async function completeRange(
  scanType: RangeScanType,
  state: RangeScanState,
  committedTo: number
): Promise<boolean> {
  const result = await markers().updateOne(unchanged(scanType, state), {
    $set: {
      lastScannedBlock: Math.max(committedTo, state.lastScannedBlock),
      inFlightTo: null,
      lastUpdateTime: new Date(),
    },
  });
  return result.matchedCount === 1;
}

/**
 * Called by replaceBlock() around its rewrite of `height` (before it deletes
 * what was indexed for an orphan, and again before it stores the block):
 * rewinds every range marker that covers the height, or whose announced range
 * does. Returns the number of markers rewound.
 *
 * The announcement goes with the bump: the job that made it is told by the
 * generation, once. Until 2026-12-13 it stayed, and every later rewrite of a
 * height below it bumped the marker again (its own second rewind included)
 * until the job announced or completed its next range.
 */
export async function rewindRangeScans(height: number): Promise<number> {
  const result = await markers().updateMany(
    {
      scanType: { $in: [...RANGE_SCAN_TYPES] },
      $or: [{ lastScannedBlock: { $gte: height } }, { inFlightTo: { $gte: height } }],
    },
    [
      {
        $set: {
          lastScannedBlock: { $min: ['$lastScannedBlock', height - 1] },
          generation: { $add: [{ $ifNull: ['$generation', 0] }, 1] },
          inFlightTo: null,
          lastUpdateTime: '$$NOW',
        },
      },
    ]
  );
  return result.modifiedCount;
}

/**
 * Start the next run at `fromBlock` (CLI `--from`). Transactions given up on at or after that
 * block are forgotten too, so the run tries them again (they would otherwise stay excluded).
 *
 * `backOnly`: only a marker that has read block `fromBlock` − 1 is moved (back, or not at all),
 * and none is created. The update itself looks at the marker, so one that is rewound between a
 * look at it and the reset is not put past blocks it has not read. False when nothing was moved.
 */
export async function resetRangeScan(
  scanType: RangeScanType,
  fromBlock: number,
  options: { backOnly?: boolean } = {}
): Promise<boolean> {
  const result = await markers().updateOne(
    options.backOnly ? { scanType, lastScannedBlock: { $gte: fromBlock - 1 } } : { scanType },
    [
      {
        $set: {
          lastScannedBlock: fromBlock - 1,
          inFlightTo: null,
          generation: { $add: [{ $ifNull: ['$generation', 0] }, 1] },
          skipped: {
            $filter: {
              input: { $ifNull: ['$skipped', []] },
              cond: { $lt: ['$$this.blockNumber', fromBlock] },
            },
          },
          lastUpdateTime: '$$NOW',
        },
      },
    ],
    { upsert: !options.backOnly }
  );
  return result.matchedCount === 1 || result.upsertedCount === 1;
}

/**
 * The block number after `name` in a tool's arguments (`--from <block>`); undefined when the
 * flag is not there. Decimal digits only. Until 2026-12-13 the tools read it with parseInt:
 * `0x64` was block 0 (the whole history again), `100abc` was block 100, and a flag that came
 * last, without its value, was passed over.
 */
export function blockArgument(args: string[], name: string): number | undefined {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const value = args[at + 1] ?? '';
  const block = /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(block)) throw new Error(`${name} needs a block number`);
  return block;
}

/**
 * The entries that still stand: those whose transaction is stored in the block the entry names
 * (`blockHash`; an entry written before 2026-12-13 has the height only, and stands while the
 * transaction is stored at that height). An entry says nothing about the same transaction in
 * another block, and nothing once the transaction is gone.
 */
async function standing<T extends SkippedTransaction>(entries: T[]): Promise<T[]> {
  if (entries.length === 0) return [];
  const rows = (await Transaction.find({
    hash: { $in: entries.map((entry) => entry.transactionHash) },
  })
    .select('hash blockNumber blockHash')
    .lean()) as StoredTransaction[];
  const stored = new Map(rows.map((row) => [row.hash.toLowerCase(), row]));
  return entries.filter((entry) => {
    const row = stored.get(entry.transactionHash.toLowerCase());
    if (!row) return false;
    return entry.blockHash
      ? (row.blockHash ?? '').toLowerCase() === entry.blockHash.toLowerCase()
      : row.blockNumber === entry.blockNumber;
  });
}

/**
 * Transactions given up on in the block they are stored in (they count as having nothing to
 * index). Until 2026-12-13 an entry applied to the hash wherever it turned up, so a transaction
 * given up on in an orphan stayed left out of the canonical block that held it too.
 *
 * To be read after claimRange(): a block replaced before the claim is then what this reads,
 * and one replaced after it makes completeRange() refuse the range.
 *
 * The hashes are in lower case, whatever an entry spells: that is how the indexers look a
 * transaction up.
 */
export async function loadSkipped(scanType: RangeScanType): Promise<Set<string>> {
  const doc = (await markers().findOne({ scanType })) as MarkerDoc | null;
  const entries = await standing(doc?.skipped ?? []);
  return new Set(entries.map((entry) => entry.transactionHash.toLowerCase()));
}

/**
 * The heights of [from, to] with a transaction of `entries` (a marker's `skipped`) that still
 * stands, lowest first: what the index holds for those blocks is not all of it.
 */
export async function skippedHeights(
  entries: SkippedTransaction[],
  from: number,
  to: number
): Promise<number[]> {
  const within = entries.filter((entry) => entry.blockNumber >= from && entry.blockNumber <= to);
  const heights = (await standing(within)).map((entry) => entry.blockNumber);
  return [...new Set(heights)].sort((a, b) => a - b);
}

/**
 * Called by replaceBlock() for the height it rewrites: what was given up on there was given up
 * on in a block that is going. The marker's position is not asked for: an entry can name the
 * height while the marker stands below it.
 */
export async function forgetSkipped(height: number): Promise<void> {
  await markers().updateMany(
    { scanType: { $in: [...RANGE_SCAN_TYPES] }, 'skipped.blockNumber': height },
    [
      {
        $set: {
          skipped: {
            $filter: { input: '$skipped', cond: { $ne: ['$$this.blockNumber', height] } },
          },
        },
      },
    ]
  );
}

/**
 * The part of [from, wanted] whose blocks are all stored, starting at `from`: an indexer of stored
 * data may cover it. Null while `from` itself is not stored.
 *
 * The highest stored block says nothing about the heights below it: with `syncAll` off the
 * listener stores the head while the history is still being filled in, and any bulk pass leaves
 * out the blocks the node did not serve. The indexers went by the highest block, recorded ranges
 * as done whose blocks and transactions arrived later, and never read them: no logs and no
 * internal transactions for what was added afterwards.
 */
export async function storedRange(
  from: number,
  wanted: number
): Promise<{ from: number; to: number } | null> {
  if (wanted < from) return null;
  const within = { number: { $gte: from, $lte: wanted } };
  const stored = await Block.countDocuments(within);
  if (stored === wanted - from + 1) return { from, to: wanted };
  if (stored === 0) return null;
  // some are missing: stop before the first of them
  let next = from;
  const numbers = Block.find(within)
    .select({ number: 1, _id: 0 })
    .sort({ number: 1 })
    .lean()
    .cursor();
  try {
    for await (const block of numbers) {
      if ((block as { number: number }).number !== next) break;
      next++;
    }
  } finally {
    await numbers.close();
  }
  return next === from ? null : { from, to: next - 1 };
}

/** The lowest height of [from, to] that is not stored (null: all of them are). */
export async function firstMissingBlock(from: number, to: number): Promise<number | null> {
  if (to < from) return null;
  const stored = (a: number, b: number) => Block.countDocuments({ number: { $gte: a, $lte: b } });
  if ((await stored(from, to)) === to - from + 1) return null;
  let low = from;
  let high = to; // the first missing height is in [low, high]
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((await stored(low, middle)) === middle - low + 1) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Since when each indexer has been waiting for the same block, and when that was last logged. */
const waiting = new Map<RangeScanType, { height: number; since: number; logged: number }>();
const WAIT_BEFORE_WARNING_MS = 10 * 60_000;

/** Nothing to do at `height` for now. Says so when it takes long: nothing above it is indexed until then. */
function waitAt(scanType: RangeScanType, height: number, head: number, message: string): null {
  const now = Date.now();
  const entry = waiting.get(scanType);
  if (!entry || entry.height !== height) {
    waiting.set(scanType, { height, since: now, logged: 0 });
  } else if (
    now - entry.since >= WAIT_BEFORE_WARNING_MS &&
    now - entry.logged >= WAIT_BEFORE_WARNING_MS
  ) {
    entry.logged = now;
    logger.warn(message, {
      scanType,
      block: height,
      storedHead: head,
      minutes: Math.round((now - entry.since) / 60_000),
    });
  }
  return null;
}

/**
 * The next range of a range indexer: from its marker towards the confirmed head (stored head −
 * `confirmations` − 1), at most `rangeBlocks` long, never past a block that is not stored
 * (storedRange) and never into a height that is being rewritten (heldHeights). Null when there
 * is nothing to do now. `firstBlock` is where this explorer's history starts (config.json
 * `startBlock`).
 */
export async function nextStoredRange(
  scanType: RangeScanType,
  state: RangeScanState,
  head: number,
  options: { confirmations: number; rangeBlocks: number; firstBlock?: number }
): Promise<{ from: number; to: number } | null> {
  const confirmedHead = head - options.confirmations - 1;
  const from = Math.max(state.lastScannedBlock + 1, options.firstBlock ?? 0);
  if (from > confirmedHead) {
    waiting.delete(scanType);
    return null;
  }
  let wanted = Math.min(from + options.rangeBlocks - 1, confirmedHead);
  // the same question claimRange() asks of the range it is given
  const held = firstHeldWithin(await heldHeights(), from, wanted);
  if (held === from) {
    // replaceBlock() is at work on it, or the listener finishes it (finishReplacements())
    return waitAt(scanType, from, head, 'Range scan: waiting for a block that is being replaced');
  }
  if (held !== null) wanted = held - 1;
  const range = await storedRange(from, wanted);
  if (range) {
    waiting.delete(scanType);
    return range;
  }
  // the sync fills the block in (a backfill under way, or the next start of the sync job)
  return waitAt(scanType, from, head, 'Range scan: waiting for a block that is not stored');
}

/** Remember a transaction that was given up on in its block (newest 100 are kept). */
export async function recordSkipped(
  scanType: RangeScanType,
  entry: SkippedTransaction
): Promise<void> {
  await ScanProgress.updateOne(
    { scanType },
    { $push: { skipped: { $each: [{ ...entry, at: new Date() }], $slice: -100 } } }
  );
  logger.error('Range scan: transaction skipped', { scanType, ...entry });
}

/** A stored transaction as the range indexers read it. */
export interface StoredTransaction {
  hash: string;
  blockNumber: number;
  blockHash?: string;
  transactionIndex?: number;
  timestamp?: number;
}

/** Transactions of [from, to] in block order, cut after whole blocks at `maxTransactions`. */
export async function loadRangeTransactions(from: number, to: number, maxTransactions: number) {
  const rows = (await Transaction.find({ blockNumber: { $gte: from, $lte: to } })
    .select('hash blockNumber blockHash transactionIndex timestamp')
    .sort({ blockNumber: 1, transactionIndex: 1 })
    .limit(maxTransactions + 1)
    .lean()) as StoredTransaction[];
  if (rows.length <= maxTransactions) return { rows, to };
  // Over the cap: stop before the block of the first transaction past it, unless that
  // block is the first one (a single block is never split)
  const cutBlock = rows[maxTransactions].blockNumber;
  if (cutBlock > from) {
    return { rows: rows.filter((row) => row.blockNumber < cutBlock), to: cutBlock - 1 };
  }
  const whole = (await Transaction.find({ blockNumber: from })
    .select('hash blockNumber blockHash transactionIndex timestamp')
    .sort({ transactionIndex: 1 })
    .lean()) as StoredTransaction[];
  return { rows: whole, to: from };
}

/** Block timestamps by height, for transactions stored without one. */
export async function blockTimes(heights: number[]): Promise<Map<number, number>> {
  if (heights.length === 0) return new Map();
  const blocks = (await Block.find({ number: { $in: heights } })
    .select('number timestamp')
    .lean()) as Array<{ number: number; timestamp?: number }>;
  return new Map(blocks.map((block) => [block.number, Number(block.timestamp) || 0]));
}
