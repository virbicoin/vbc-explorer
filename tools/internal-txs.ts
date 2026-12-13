#!/usr/bin/env node
/**
 * Internal transaction indexer (pm2 app `internal-txs`).
 *
 * Traces every stored transaction through the node's `trace_transaction` and
 * keeps `InternalTransaction` in step with the chain (lib/sync/internal-transactions.ts).
 * It follows the confirmed part of the chain only (the stored head minus
 * `sync.confirmations`), so the live listener's reorg handling and this
 * indexer do not work on the same heights; deeper reorganisations rewind its
 * marker (lib/sync/range-scan.ts) and the heights are indexed again.
 * Contracts created by contracts are registered in `Contract` like the ones
 * a transaction creates (lib/sync/contracts.ts).
 *
 * Usage:
 *   npm run internal-txs                    # follow the chain
 *   npm run internal-txs -- --once          # index up to the confirmed head, then exit
 *   npm run internal-txs -- --from <block>  # start again at <block> (combine with --once)
 *   npm run internal-txs -- --status        # marker, documents, skipped transactions
 *
 * Source: `traces.url` in config.json or TRACE_RPC_URL (IPC socket path or URL).
 */

import '../lib/env'; // .env / .env.local before any other module reads process.env
import mongoose from 'mongoose';
import {
  connectDB,
  ensureIndexesOnStartup,
  InternalTransaction,
  ScanProgress,
  Transaction,
} from '../models/index';
import { getTraceSourceUrl, getWeb3ProviderURL, readConfig } from '../lib/config';
import { logger } from '../lib/logger';
import {
  createTraceSource,
  describeTraceSource,
  indexInternalTransactions,
  TraceFailedError,
  type IndexRangeFailure,
  type TraceSource,
} from '../lib/sync/internal-transactions';
import {
  blockArgument,
  claimRange,
  completeRange,
  nextStoredRange,
  loadRangeScan,
  loadSkipped,
  recordSkipped,
  resetRangeScan,
} from '../lib/sync/range-scan';
import { dbHeadNumber, resolveSyncSettings } from '../lib/sync/reorg';
import { registerContract } from '../lib/sync/contracts';

const SCAN = 'internal-transactions' as const;
const POLL_MS = 15_000;
const RETRY_MS = 60_000;
const IDLE_MS = 60 * 60 * 1000;
const RANGE_BLOCKS = 20_000;
/**
 * A transaction that cannot be traced is skipped (and recorded) only after it failed this many
 * cycles, over at least MIN_FAILING_MS, while the node still traces the stored transaction next
 * to it. Until 2026-12-13 three quick cycles were enough (about 30 s), so a node that restarted
 * or fell behind cost transactions their internal transactions; and a node that cannot trace at
 * all (no state for old blocks, traces turned on late) would have had every transaction skipped.
 */
const MAX_ATTEMPTS = 3;
const MIN_FAILING_MS = 10 * 60 * 1000;

/** The failed attempts of a transaction in one block, and since when it has been failing. */
export interface TraceAttempts {
  blockNumber: number;
  /** In another block the transaction counts from the start. */
  blockHash?: string;
  count: number;
  since: number;
}

export interface IndexToHeadResult {
  ranges: number;
  transactions: number;
  internalTransactions: number;
  createdContracts: number;
  lastScannedBlock: number;
  /** The transaction that stopped this run (it is retried on the next one). */
  pending: IndexRangeFailure | null;
}

export interface IndexToHeadOptions {
  confirmations: number;
  /** Where this explorer's history starts (config.json `startBlock`). */
  firstBlock?: number;
  concurrency?: number;
  /** Failed attempts per transaction hash, kept across runs by the caller. */
  attempts?: Map<string, TraceAttempts>;
  /** The clock (tests). */
  now?: () => number;
  /** Called for every contract a contract created (best effort). */
  onContractCreated?: (created: {
    address: string;
    creator: string;
    transactionHash: string;
    blockNumber: number;
  }) => Promise<void>;
  /** Stop after this many ranges (tests). */
  maxRanges?: number;
}

/**
 * True when the node traces the stored transaction nearest below `blockNumber` (above it when
 * there is none below) that was not given up on: the node can trace transactions of that age,
 * so the failing one is the problem. Errors other than a failed trace are thrown.
 */
async function nodeTracesNeighbour(
  source: TraceSource,
  blockNumber: number,
  skipped: ReadonlySet<string>
): Promise<boolean> {
  const nearest = async (below: boolean) => {
    const rows = await Transaction.collection
      .find(
        { blockNumber: below ? { $lt: blockNumber } : { $gt: blockNumber } },
        { projection: { hash: 1, _id: 0 } }
      )
      .sort(
        below ? { blockNumber: -1, transactionIndex: -1 } : { blockNumber: 1, transactionIndex: 1 }
      )
      .limit(20)
      .toArray();
    return rows.map((row) => String(row.hash).toLowerCase()).find((hash) => !skipped.has(hash));
  };
  const neighbour = (await nearest(true)) ?? (await nearest(false));
  if (!neighbour) return false;
  try {
    const traces = await source.traceTransaction(neighbour);
    return Boolean(traces && traces.length > 0);
  } catch (error) {
    if (error instanceof TraceFailedError) return false;
    throw error;
  }
}

/**
 * Index every stored transaction up to the confirmed head
 * (stored head − confirmations − 1), and not past a block that is not stored yet (a backfill
 * under way). Connection errors are thrown.
 */
export async function indexToConfirmedHead(
  source: TraceSource,
  options: IndexToHeadOptions
): Promise<IndexToHeadResult> {
  const attempts = options.attempts ?? new Map<string, TraceAttempts>();
  const now = options.now ?? Date.now;
  const total: IndexToHeadResult = {
    ranges: 0,
    transactions: 0,
    internalTransactions: 0,
    createdContracts: 0,
    lastScannedBlock: -1,
    pending: null,
  };

  for (;;) {
    if (options.maxRanges !== undefined && total.ranges >= options.maxRanges) break;
    const head = await dbHeadNumber();
    const state = await loadRangeScan(SCAN);
    total.lastScannedBlock = state.lastScannedBlock;
    if (head === null) break;
    const range = await nextStoredRange(SCAN, state, head, {
      confirmations: options.confirmations,
      rangeBlocks: RANGE_BLOCKS,
      firstBlock: options.firstBlock,
    });
    if (!range) break;
    const { from, to } = range;
    // false: the marker moved, or a block of the range is being rewritten (ask again)
    if (!(await claimRange(SCAN, state, to, from))) continue;
    // After the claim: a block replaced before it is what this reads, and one replaced after it
    // makes completeRange() refuse the range. Until 2026-12-13 the list was read once a run and
    // went by the hash alone: a transaction given up on in an orphan was left out of the block
    // that took its place as well.
    const skipped = await loadSkipped(SCAN);

    const result = await indexInternalTransactions(source, from, to, {
      concurrency: options.concurrency,
      skip: skipped,
    });
    for (const created of result.createdContracts) {
      try {
        await options.onContractCreated?.(created);
      } catch (error) {
        logger.warn('Contract registration failed', {
          address: created.address,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (!(await completeRange(SCAN, state, result.committedTo))) {
      logger.warn('Internal transactions: a reorganisation touched the range; indexing it again', {
        from,
        to,
      });
      continue;
    }
    total.ranges++;
    total.transactions += result.transactions;
    total.internalTransactions += result.internalTransactions;
    total.createdContracts += result.createdContracts.length;
    total.lastScannedBlock = Math.max(result.committedTo, state.lastScannedBlock);
    // a failing transaction whose block is now committed was traced after all: if it fails
    // again (after a reorganisation), it counts from the start
    for (const [hash, entry] of attempts) {
      if (entry.blockNumber <= result.committedTo) attempts.delete(hash);
    }

    if (result.failure) {
      const { transactionHash, blockNumber, blockHash } = result.failure;
      // the same transaction in another block has not failed there yet
      const known = attempts.get(transactionHash);
      const previous = known && known.blockHash === blockHash ? known : undefined;
      const entry: TraceAttempts = {
        blockNumber,
        blockHash,
        count: (previous?.count ?? 0) + 1,
        since: previous?.since ?? now(),
      };
      attempts.set(transactionHash, entry);
      if (entry.count >= MAX_ATTEMPTS && now() - entry.since >= MIN_FAILING_MS) {
        if (await nodeTracesNeighbour(source, blockNumber, skipped)) {
          // the entry names the block, so it is read with the next range (loadSkipped())
          await recordSkipped(SCAN, result.failure);
          attempts.delete(transactionHash);
          continue;
        }
        // the node does not trace its neighbour either: the node is the problem; ask again later
        entry.since = now();
        logger.warn(
          'Internal transactions: the node does not trace the transactions next to this one either; not skipping it',
          { ...result.failure, attempts: entry.count }
        );
      } else if (entry.count <= MAX_ATTEMPTS) {
        logger.warn('Internal transactions: could not trace a transaction; retrying later', {
          ...result.failure,
          attempt: entry.count,
        });
      }
      total.pending = result.failure;
      break;
    }
  }
  return total;
}

function contractRegistrar(): IndexToHeadOptions['onContractCreated'] {
  return (created) =>
    registerContract(
      created.address,
      created.creator,
      created.transactionHash,
      created.blockNumber
    );
}

async function printStatus(): Promise<void> {
  const marker = (await ScanProgress.findOne({ scanType: SCAN }).lean()) as Record<
    string,
    unknown
  > | null;
  const head = await dbHeadNumber();
  const documents = await InternalTransaction.estimatedDocumentCount();
  const skipped = (marker?.skipped as unknown[] | undefined) ?? [];
  console.log(
    JSON.stringify(
      {
        lastScannedBlock: marker?.lastScannedBlock ?? null,
        storedHead: head,
        behind:
          head !== null && typeof marker?.lastScannedBlock === 'number'
            ? head - marker.lastScannedBlock
            : null,
        inFlightTo: marker?.inFlightTo ?? null,
        generation: marker?.generation ?? null,
        documents,
        skipped,
      },
      null,
      1
    )
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The indexer (follows the chain), or a one-off with a flag; the worker calls it with no arguments. */
export async function main(args: string[] = process.argv.slice(2)): Promise<void> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Internal transaction indexer

  npm run internal-txs                    # follow the chain
  npm run internal-txs -- --once          # index up to the confirmed head, then exit
  npm run internal-txs -- --from <block>  # start again at <block>
  npm run internal-txs -- --status        # marker, documents, skipped transactions
`);
    return;
  }

  await connectDB();
  if (mongoose.connection.readyState !== 1) throw new Error('database connection failed');
  if (args.includes('--status')) {
    await printStatus();
    return;
  }
  await ensureIndexesOnStartup('internal-txs');

  const fromBlock = blockArgument(args, '--from');
  if (fromBlock !== undefined) {
    await resetRangeScan(SCAN, fromBlock);
    logger.info('Internal transactions: marker reset', { fromBlock });
  }

  const config = readConfig();
  const { confirmations } = resolveSyncSettings(config.sync);
  const concurrency = Number(config.traces?.concurrency) || 4;
  const once = args.includes('--once');
  const attempts = new Map<string, TraceAttempts>();
  const onContractCreated = contractRegistrar();

  for (;;) {
    const url = getTraceSourceUrl();
    if (!url) {
      logger.warn(
        'Internal transactions are not indexed: set traces.url in config.json or TRACE_RPC_URL'
      );
      if (once) return;
      await sleep(IDLE_MS);
      continue;
    }
    const source = createTraceSource(url);
    logger.info('Internal transaction indexer started', {
      source: describeTraceSource(url),
      confirmations,
      concurrency,
    });
    try {
      for (;;) {
        const started = Date.now();
        const result = await indexToConfirmedHead(source, {
          confirmations,
          firstBlock: config.startBlock,
          concurrency,
          attempts,
          onContractCreated,
        });
        if (result.ranges > 0) {
          logger.info('Internal transactions indexed', {
            ...result,
            pending: result.pending?.transactionHash ?? null,
            seconds: Math.round((Date.now() - started) / 1000),
          });
        }
        if (once) return;
        await sleep(POLL_MS);
      }
    } catch (error) {
      logger.error('Internal transaction indexer failed; retrying', {
        error: error instanceof Error ? error.message : String(error),
      });
      if (once) throw error;
      await sleep(RETRY_MS);
    } finally {
      source.close();
    }
  }
}

if (require.main === module) {
  main()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error('❌', error instanceof Error ? error.message : error);
      process.exit(1);
    });
  process.on('SIGINT', () => process.exit(0));
  process.on('SIGTERM', () => process.exit(0));
}
