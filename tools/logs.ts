#!/usr/bin/env node
/**
 * Event log indexer (worker job `logs`).
 *
 * Reads the receipt of every stored transaction from the node and keeps `Log` in step with
 * the chain (lib/sync/logs.ts). Like the internal transaction indexer it follows the confirmed
 * part of the chain only (the stored head minus `sync.confirmations`); deeper reorganisations
 * rewind its marker (lib/sync/range-scan.ts) and the heights are indexed again.
 *
 * Usage:
 *   npm run logs                    # follow the chain
 *   npm run logs -- --once          # index up to the confirmed head, then exit
 *   npm run logs -- --from <block>  # read again from <block> on (combine with --once)
 *   npm run logs -- --status        # marker, documents, skipped transactions
 */

import '../lib/env'; // .env / .env.local before any other module reads process.env
import mongoose from 'mongoose';
import { connectDB, ensureIndexesOnStartup, Log, ScanProgress } from '../models/index';
import { readConfig } from '../lib/config';
import { logger } from '../lib/logger';
import { indexLogs, nodeReceipts, type ReceiptSource } from '../lib/sync/logs';
import {
  blockArgument,
  claimRange,
  completeRange,
  nextStoredRange,
  loadRangeScan,
  loadSkipped,
  recordSkipped,
  resetRangeScan,
  type SkippedTransaction,
} from '../lib/sync/range-scan';
import { dbHeadNumber, resolveSyncSettings } from '../lib/sync/reorg';

const SCAN = 'logs' as const;
const POLL_MS = 15_000;
const RETRY_MS = 60_000;
const RANGE_BLOCKS = 20_000;
/** Cycles a transaction may lack a usable receipt before it is skipped (and recorded). */
const MAX_ATTEMPTS = 3;

/** The failed attempts of a transaction in one block. */
export interface ReceiptAttempts {
  blockNumber: number;
  /** In another block the transaction counts from the start. */
  blockHash?: string;
  count: number;
}

export interface IndexLogsToHeadResult {
  ranges: number;
  transactions: number;
  logs: number;
  lastScannedBlock: number;
  /** The transaction that stopped this run (it is retried on the next one). */
  pending: SkippedTransaction | null;
}

export interface IndexLogsToHeadOptions {
  confirmations: number;
  /** Where this explorer's history starts (config.json `startBlock`). */
  firstBlock?: number;
  concurrency?: number;
  /** Failed attempts per transaction hash, kept across runs by the caller. */
  attempts?: Map<string, ReceiptAttempts>;
  /** Stop after this many ranges (tests). */
  maxRanges?: number;
}

/**
 * Index the logs of every stored transaction up to the confirmed head
 * (stored head − confirmations − 1), and not past a block that is not stored yet (a backfill
 * under way). Connection errors are thrown.
 */
export async function indexLogsToConfirmedHead(
  source: ReceiptSource,
  options: IndexLogsToHeadOptions
): Promise<IndexLogsToHeadResult> {
  const attempts = options.attempts ?? new Map<string, ReceiptAttempts>();
  const total: IndexLogsToHeadResult = {
    ranges: 0,
    transactions: 0,
    logs: 0,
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

    const result = await indexLogs(source, from, to, {
      concurrency: options.concurrency,
      skip: skipped,
    });
    if (!(await completeRange(SCAN, state, result.committedTo))) {
      logger.warn('Logs: a reorganisation touched the range; indexing it again', { from, to });
      continue;
    }
    total.ranges++;
    total.transactions += result.transactions;
    total.logs += result.logs;
    total.lastScannedBlock = Math.max(result.committedTo, state.lastScannedBlock);
    // a failing transaction whose block is now committed had its receipt after all: if it fails
    // again (after a reorganisation), it counts from the start
    for (const [hash, entry] of attempts) {
      if (entry.blockNumber <= result.committedTo) attempts.delete(hash);
    }

    if (result.failure) {
      const { transactionHash, blockNumber, blockHash } = result.failure;
      // the same transaction in another block has not failed there yet
      const known = attempts.get(transactionHash);
      const count = (known && known.blockHash === blockHash ? known.count : 0) + 1;
      if (count >= MAX_ATTEMPTS) {
        // the entry names the block, so it is read with the next range (loadSkipped())
        await recordSkipped(SCAN, result.failure);
        attempts.delete(transactionHash);
        continue;
      }
      attempts.set(transactionHash, { blockNumber, blockHash, count });
      logger.warn('Logs: no usable receipt for a transaction; retrying later', {
        ...result.failure,
        attempt: count,
      });
      total.pending = result.failure;
      break;
    }
  }
  return total;
}

async function printStatus(): Promise<void> {
  const marker = (await ScanProgress.findOne({ scanType: SCAN }).lean()) as Record<
    string,
    unknown
  > | null;
  const head = await dbHeadNumber();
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
        documents: await Log.estimatedDocumentCount(),
        skipped: (marker?.skipped as unknown[] | undefined) ?? [],
      },
      null,
      1
    )
  );
}

/**
 * `--from <block>`: read the logs again from that block on (`firstBlock`: config.json
 * `startBlock`). The marker only goes back. Until 2026-12-13 it was put wherever the flag said:
 * above what the index had read, the blocks in between counted as read, and getLogs answers
 * such blocks from the index, as blocks without logs.
 */
export async function restartLogIndex(fromBlock: number, firstBlock: number): Promise<void> {
  // at or below the first block of this explorer's history: from the start
  if (fromBlock <= firstBlock) {
    await resetRangeScan(SCAN, 0);
    return;
  }
  if (await resetRangeScan(SCAN, fromBlock, { backOnly: true })) return;
  throw new Error(
    `--from ${fromBlock} would skip blocks: the log index has not read block ${fromBlock - 1}, ` +
      'and blocks it has not read would count as read (getLogs answers them as empty). ' +
      'It can only go back (npm run logs -- --status shows where it stands). ' +
      'To start the history at a later block, set startBlock in config.json.'
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function main(args: string[] = process.argv.slice(2)): Promise<void> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Event log indexer

  npm run logs                    # follow the chain
  npm run logs -- --once          # index up to the confirmed head, then exit
  npm run logs -- --from <block>  # read again from <block> on (a block already read)
  npm run logs -- --status        # marker, documents, skipped transactions
`);
    return;
  }

  await connectDB();
  if (mongoose.connection.readyState !== 1) throw new Error('database connection failed');
  if (args.includes('--status')) {
    await printStatus();
    return;
  }
  await ensureIndexesOnStartup('logs');

  // where this explorer's history starts, read as getLogs reads it
  const firstBlock = Math.max(0, Math.floor(Number(readConfig().startBlock)) || 0);
  const fromBlock = blockArgument(args, '--from');
  if (fromBlock !== undefined) {
    await restartLogIndex(fromBlock, firstBlock);
    logger.info('Logs: marker reset', { fromBlock });
  }

  const { confirmations } = resolveSyncSettings(readConfig().sync);
  const once = args.includes('--once');
  const attempts = new Map<string, ReceiptAttempts>();
  const source = nodeReceipts();
  logger.info('Log indexer started', { confirmations });

  for (;;) {
    try {
      const started = Date.now();
      const result = await indexLogsToConfirmedHead(source, {
        confirmations,
        firstBlock,
        concurrency: 8,
        attempts,
      });
      if (result.ranges > 0) {
        logger.info('Logs indexed', {
          ...result,
          pending: result.pending?.transactionHash ?? null,
          seconds: Math.round((Date.now() - started) / 1000),
        });
      }
      if (once) return;
      await sleep(POLL_MS);
    } catch (error) {
      logger.error('Log indexer failed; retrying', {
        error: error instanceof Error ? error.message : String(error),
      });
      if (once) throw error;
      await sleep(RETRY_MS);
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
