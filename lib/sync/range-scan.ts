/**
 * Progress markers of the indexers that rewrite whole block ranges
 * (scan_progress 'internal-transactions', 'erc1155' and 'logs'), and the
 * stored transactions of a range that they read.
 *
 * An indexer reads its marker, announces the range it works on (`inFlightTo`),
 * rewrites the range and then moves the marker on, all conditional on the
 * marker's `generation`. replaceBlock() (lib/sync/reorg.ts) bumps the
 * generation and rewinds the marker below the height it rewrote whenever that
 * height is at or below the marker or the announced range, so a range that was
 * read before a reorganisation is never recorded as done: the indexer reads the
 * marker again and goes over the heights once more. Blocks above the announced
 * range (the live head) leave the marker alone.
 */

import { Block, ScanProgress, Transaction } from '../../models/index';
import { logger } from '../logger';

export const RANGE_SCAN_TYPES = ['internal-transactions', 'erc1155', 'logs'] as const;
export type RangeScanType = (typeof RANGE_SCAN_TYPES)[number];

export interface RangeScanState {
  /** Last block done; -1 before the first run. */
  lastScannedBlock: number;
  generation: number | null;
}

export interface SkippedTransaction {
  blockNumber: number;
  transactionHash: string;
  reason: string;
}

interface MarkerDoc {
  lastScannedBlock?: number;
  generation?: number | null;
  skipped?: Array<SkippedTransaction & { at?: Date }>;
}

const markers = () => ScanProgress.collection;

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

/** Announce that blocks up to `to` are being rewritten. False when the marker moved meanwhile. */
export async function claimRange(
  scanType: RangeScanType,
  state: RangeScanState,
  to: number
): Promise<boolean> {
  const result = await markers().updateOne(unchanged(scanType, state), {
    $set: { inFlightTo: to },
  });
  return result.matchedCount === 1;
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
 * Called by replaceBlock() after it rewrote `height`: rewinds every range
 * marker that covers the height, or whose announced range does. Returns the
 * number of markers rewound.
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
 */
export async function resetRangeScan(scanType: RangeScanType, fromBlock: number): Promise<void> {
  await markers().updateOne(
    { scanType },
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
    { upsert: true }
  );
}

/** Transactions given up on so far (they count as having nothing to index). */
export async function loadSkipped(scanType: RangeScanType): Promise<Set<string>> {
  const doc = (await markers().findOne({ scanType })) as MarkerDoc | null;
  return new Set((doc?.skipped ?? []).map((entry) => entry.transactionHash));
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

/**
 * The next range of a range indexer: from its marker towards the confirmed head (stored head −
 * `confirmations` − 1), at most `rangeBlocks` long and never past a block that is not stored
 * (storedRange). Null when there is nothing to do now. `firstBlock` is where this explorer's
 * history starts (config.json `startBlock`).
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
  const range = await storedRange(from, Math.min(from + options.rangeBlocks - 1, confirmedHead));
  if (range) {
    waiting.delete(scanType);
    return range;
  }
  // The sync fills the block in (a backfill under way, or the next start of the sync job).
  // Say so when it takes long: nothing above this height is indexed until then.
  const now = Date.now();
  const entry = waiting.get(scanType);
  if (!entry || entry.height !== from) {
    waiting.set(scanType, { height: from, since: now, logged: 0 });
  } else if (
    now - entry.since >= WAIT_BEFORE_WARNING_MS &&
    now - entry.logged >= WAIT_BEFORE_WARNING_MS
  ) {
    entry.logged = now;
    logger.warn('Range scan: waiting for a block that is not stored', {
      scanType,
      block: from,
      storedHead: head,
      minutes: Math.round((now - entry.since) / 60_000),
    });
  }
  return null;
}

/** Remember a transaction that was given up on (newest 100 are kept). */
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
