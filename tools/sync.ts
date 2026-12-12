#!/usr/bin/env node
/*
Name: Blockchain syncer
Description: This file will start syncing the blockchain from the configured node
*/

import '../lib/env'; // .env / .env.local before any other module reads process.env
import mongoose from 'mongoose';
import { connectDB, ensureIndexesOnStartup, Block, Transaction } from '../models/index';
import { readConfig as loadConfig, getWeb3ProviderURL } from '../lib/config';
import { registerContract } from '../lib/sync/contracts';
import {
  attachUncleReward,
  createChainNode,
  dbHeadNumber,
  fetchReceipts,
  loadSyncState,
  normalizeBlock,
  normalizeTransaction,
  processNewBlock,
  resolveSyncSettings,
  saveSyncState,
  toHex,
  toNumber,
  toText,
  upsertBlocks,
  upsertTransactions,
  verifyConfirmationWindow,
  type BlockDoc,
  type ContractCreation,
  type RawReceipt,
  type TransactionDoc,
} from '../lib/sync';
import { firstMissingBlock, rewindRangeScans } from '../lib/sync/range-scan';
import { getClient, getProviderUrl } from '../lib/web3/provider';

// Initialize database connection
const initDB = async () => {
  try {
    // Check if already connected
    if (mongoose.connection.readyState === 1) {
      return;
    }

    await connectDB();

    // Wait for connection to be fully established
    let retries = 0;
    const maxRetries = 30;
    while ((mongoose.connection.readyState as number) !== 1 && retries < maxRetries) {
      console.log('⌛ Waiting for database connection...');
      await new Promise((resolve) => setTimeout(resolve, 1000));
      retries++;
    }

    if ((mongoose.connection.readyState as number) !== 1) {
      throw new Error('Database connection timeout');
    }

    console.log('🔗 Database connection initialized successfully');

    // Create any schema-declared index that is still missing (never drops, never throws)
    await ensureIndexesOnStartup('sync');
  } catch (error) {
    console.error('❌ Failed to connect to database:', reason(error));
    throw error; // main() decides: wait and try again, or the worker starts the job again
  }
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The short form of an error (viem's message also carries the URL and the request body). */
function reason(error: unknown): string {
  if (error instanceof Error) {
    return (error as Error & { shortMessage?: string }).shortMessage || error.message;
  }
  return String(error);
}

/**
 * Runs `task` until it completes, pausing between failed attempts (doubling up to `maxPauseMs`).
 * For the steps of the start that need the node: the worker starts a job again only when its
 * start throws, and until 2026-12-13 the listener and the backfill logged one line and stopped
 * when the node did not answer just then, so the explorer stopped following the chain.
 */
async function untilDone(
  what: string,
  task: () => Promise<void>,
  firstPauseMs: number,
  maxPauseMs: number
): Promise<void> {
  for (let pause = firstPauseMs; ; pause = Math.min(pause * 2, maxPauseMs)) {
    try {
      await task();
      return;
    } catch (error) {
      console.log(`⏳ ${what} failed: ${reason(error)}; trying again in ${pause / 1000} s`);
      await sleep(pause);
    }
  }
}

// Add memory monitoring
const checkMemory = () => {
  const usage = process.memoryUsage();
  const usedMB = Math.round(usage.heapUsed / 1024 / 1024);
  const limitMB = parseInt(process.env.MEMORY_LIMIT_MB || '1024'); // Optimized for 2GB instances

  if (usedMB > limitMB) {
    console.log(`⚠️  Memory usage: ${usedMB}MB (limit: ${limitMB}MB)`);
    if (global.gc) {
      global.gc();
      console.log('🧹 Garbage collection executed');
    }
    return false;
  }
  return true;
};

// Interface definitions
interface Config {
  bulkSize: number;
  syncAll: boolean;
  patch: boolean;
  quiet: boolean;
  useRichList: boolean;
  startBlock: number;
  endBlock: number | null;
}

// The shared configuration with this tool's command line settings (a copy: lib/config.ts's
// object is shared by every job of the worker)
const config = { ...loadConfig() };

// Parse command line arguments
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  switch (args[i]) {
    case '--start':
      if (i + 1 < args.length) {
        config.startBlock = parseInt(args[++i]) || 0;
      }
      break;
    case '--end':
      if (i + 1 < args.length) {
        config.endBlock = parseInt(args[++i]) || null;
      }
      break;
    case '--sync-all':
      config.syncAll = true;
      break;
    case '--quiet':
      config.quiet = true;
      break;
    case '--help':
      console.log(`
Usage: npm run sync [options]

Options:
  --start <block>     Start block number (default: 0)
  --end <block>       End block number (default: latest)
  --sync-all          Force full sync from start block
  --quiet             Reduce console output
  --help              Show this help message

Examples:
  npm run sync                    # Sync from config.json settings
  npm run sync --start 0 --end 1000  # Sync blocks 0-1000
  npm run sync --sync-all        # Force full sync from block 0
      `);
      process.exit(0);
  }
}

// Override config with command line arguments if provided
if (args.length >= 2 && !isNaN(parseInt(args[0])) && !isNaN(parseInt(args[1]))) {
  config.startBlock = parseInt(args[0]);
  config.endBlock = parseInt(args[1]);
  config.syncAll = true;
  console.log(`Command line override: syncing blocks ${config.startBlock} to ${config.endBlock}`);
}

console.log(`🔌 Connecting to node at ${getProviderUrl()}...`);

// Receipts and uncle headers for the bulk writers below
const chainNode = createChainNode();

/**
 * Write block to database with improved performance
 */
interface WriteBlockToDB {
  (blockData: any | null, flush?: boolean): Promise<void>;
  bulkOps?: BlockDoc[];
}

const writeBlockToDB: WriteBlockToDB = async function (
  blockData: any | null,
  flush = false
): Promise<void> {
  const self = writeBlockToDB;
  if (!self.bulkOps) {
    self.bulkOps = [];
  }

  if (blockData && toNumber(blockData.number) >= 0) {
    const blockDoc = await attachUncleReward(chainNode, blockData, normalizeBlock(blockData));
    self.bulkOps.push(blockDoc);

    if (!config.quiet) {
      console.log(`🔄 block #${blockData.number} prepared for insertion.`);
    }
  }

  if ((flush && self.bulkOps.length > 0) || self.bulkOps.length >= config.bulkSize) {
    const bulk = self.bulkOps;
    self.bulkOps = [];

    if (bulk.length === 0) return;

    // Upsert by block number (a replaced block overwrites the orphan at the same height)
    try {
      await upsertBlocks(bulk);
      if (!config.quiet) {
        console.log(`✅ ${bulk.length} blocks upserted.`);
      }
    } catch (err) {
      console.log(`Error: Failed to upsert ${bulk.length} blocks: ${err}`);
    }
  }
};

/**
 * Write transactions to database with improved performance
 */
interface WriteTransactionsToDB {
  (blockData: any | null, flush?: boolean): Promise<void>;
  bulkOps?: TransactionDoc[];
  blocks?: number;
}

const writeTransactionsToDB: WriteTransactionsToDB = async function (
  blockData: any | null,
  flush = false
): Promise<void> {
  const self = writeTransactionsToDB;
  if (!self.bulkOps) {
    self.bulkOps = [];
    self.blocks = 0;
  }

  if (blockData && blockData.transactions.length > 0) {
    for (const txData of blockData.transactions) {
      if (typeof txData === 'string') continue; // Skip if only hash

      try {
        const receipt = await getClient()
          .getTransactionReceipt({ hash: toText(txData.hash) as `0x${string}` })
          .catch(() => null);
        const tx = normalizeTransaction(txData, receipt, blockData);
        self.bulkOps.push(tx);

        // Detect contract creation and auto-register
        if (receipt && receipt.contractAddress) {
          const contractAddr = toText(receipt.contractAddress);
          const creatorAddr = toText(txData.from);
          const txHash = toText(txData.hash);
          const blockNum = toNumber(blockData.number);

          // Register contract asynchronously (don't wait)
          registerContract(contractAddr, creatorAddr, txHash, blockNum).catch(() => {});
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.log(
          `⚠️ Warning: Failed to get receipt for tx ${toText(txData.hash)}: ${errorMessage}`
        );
      }
    }

    if (!config.quiet) {
      console.log(
        `💾 block #${blockData.number}: ${blockData.transactions.length} transactions recorded.`
      );
    }
  }

  self.blocks = (self.blocks || 0) + 1;

  if ((flush && (self.blocks || 0) > 0) || (self.bulkOps?.length || 0) >= config.bulkSize) {
    const bulk = self.bulkOps || [];
    self.bulkOps = [];
    self.blocks = 0;

    if (bulk.length === 0) return;

    // Upsert by hash: a transaction re-included in another block is moved, never dropped
    try {
      await upsertTransactions(bulk);
      if (!config.quiet) {
        console.log(`✅ ${bulk.length} transactions successfully recorded.`);
      }
    } catch (err) {
      console.log(`❌ Error: Failed to upsert transactions: ${err}`);
      process.exit(9);
    }
  }
};

/**
 * Listen for new blocks (real-time sync) with reorg handling.
 *
 * Every poll: ingest the new heights (a block whose parentHash does not match
 * the DB block below triggers a reorg: walk back to the common ancestor and
 * replace the orphaned heights), then re-verify the last CONFIRMATIONS heights
 * against the node and replace any mismatch. The last processed height is
 * persisted in scan_progress (scanType 'sync') and restored on restart.
 */
const listenBlocks = function (): void {
  console.log('🚀 Starting real-time block listener...');

  // one eth_blockNumber a poll; the pages show a block as soon as it is stored
  const pollInterval = 2000;
  const MAX_BLOCKS_PER_POLL = 20;
  const RESUME_WINDOW = 1000; // resume from the saved position only when it is this close to the head
  const node = createChainNode();
  const settings = resolveSyncSettings((config as { sync?: Record<string, unknown> }).sync);
  const deps = {
    quiet: config.quiet,
    onContractCreated: (creation: ContractCreation) =>
      registerContract(
        creation.address,
        creation.creator,
        creation.transactionHash,
        creation.blockNumber
      ).catch(() => {}),
  };
  let lastProcessedBlock = 0;
  let isProcessing = false; // Flag to prevent duplicate processing
  let reorgCount = 0;

  const poll = async (): Promise<void> => {
    if (isProcessing) {
      return; // Skip if already processing
    }

    try {
      isProcessing = true;
      const head = await node.getBlockNumber();

      if (head > lastProcessedBlock) {
        console.log(`🔍 New block detected: ${head} (last: ${lastProcessedBlock})`);
        const target = Math.min(head, lastProcessedBlock + MAX_BLOCKS_PER_POLL);

        for (let height = lastProcessedBlock + 1; height <= target; height++) {
          try {
            const result = await processNewBlock(node, height, settings, deps);
            if (result.status === 'missing') {
              console.log(`⏳ Block ${height} not available from the node yet, will retry`);
              break;
            }
            if (result.reorg) {
              reorgCount++;
              if (result.reorg.resolved) {
                console.log(
                  `🔁 Reorg #${reorgCount} at ${height}: ancestor ${result.reorg.ancestor}, depth ${height - 1 - (result.reorg.ancestor ?? 0)}, replaced ${result.reorg.replaced.length} block(s)`
                );
              } else {
                console.log(
                  `❌ Reorg #${reorgCount} at ${height} deeper than maxReorgDepth=${settings.maxReorgDepth}; recorded as reorg-pending (run repair-chain)`
                );
              }
            }
            if (result.status === 'replaced') {
              console.log(`♻️ Block ${height} replaced (${result.transactions} transactions)`);
            } else if (result.status === 'inserted') {
              console.log(
                `📦 Processed new block: ${height} (${result.transactions} transactions)`
              );
            } else {
              console.log(`⏭️ Block ${height} already up to date`);
            }
            lastProcessedBlock = height;
          } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.includes('time limit') || errorMessage.includes('timeout')) {
              console.log(`⏳ Block ${height} query timeout, will retry later`);
              await new Promise((resolve) => setTimeout(resolve, 5000));
            } else {
              // the height is asked for again on the next poll (nothing of it was written)
              console.log(`❌ Error processing block ${height}: ${reason(error)}`);
            }
            break;
          }
        }

        await saveSyncState(lastProcessedBlock);
      }

      // Confirmation window: catch reorgs that happened between polls
      const replaced = await verifyConfirmationWindow(node, head, settings.confirmations, deps);
      if (replaced.length > 0) {
        reorgCount++;
        console.log(
          `🔁 Reorg #${reorgCount}: confirmation window replaced block(s) ${replaced.join(', ')}`
        );
      }
    } catch (error) {
      console.log(`Error polling for blocks: ${reason(error)}`);
    } finally {
      isProcessing = false;
    }
  };

  // Restore the listener position: saved state or DB head when close to the node head,
  // otherwise start at the head (prepareSync backfills the gap). Tried until the node answers.
  void untilDone(
    'Starting the block listener',
    async () => {
      const head = await node.getBlockNumber();
      const saved = await loadSyncState();
      const dbHead = await dbHeadNumber();
      const candidate = Math.max(saved ?? 0, dbHead ?? 0);
      lastProcessedBlock = candidate > 0 && head - candidate <= RESUME_WINDOW ? candidate : head;
      console.log(
        `🔍 Real-time listener starting from block ${lastProcessedBlock} (head ${head}, saved ${saved ?? '-'}, db ${dbHead ?? '-'}; confirmations=${settings.confirmations}, maxReorgDepth=${settings.maxReorgDepth})`
      );
      setInterval(poll, pollInterval);
    },
    5_000,
    60_000
  );
};

/**
 * Sync chain from specific block range with improved performance and parallel processing
 */
const syncChain = async function (startBlock?: number, endBlock?: number): Promise<void> {
  // Use config values if not provided
  if (!startBlock) {
    startBlock = config.startBlock;
  }
  if (!endBlock) {
    const latestBlockBigInt = await getClient().getBlockNumber();
    endBlock = config.endBlock
      ? Math.min(config.endBlock, toNumber(latestBlockBigInt))
      : toNumber(latestBlockBigInt);
  }

  console.log(`🔄 Syncing blocks from ${startBlock} to ${endBlock}...`);

  // Which blocks are stored is asked per batch (an indexed range of BATCH_SIZE numbers). It used
  // to load every stored number of the whole range at once: 3.4 million objects on a synced
  // chain, a few hundred MB at every start.

  let processedCount = 0;
  let skippedCount = 0;
  // Blocks per database write, block fetches in flight and a pause between fetch rounds: from
  // config.json (bulkSize, sync.bulkConcurrency, sync.bulkDelayMs). The old fixed 3 fetches and
  // 100 ms pause (meant for 2 GB machines) held a fresh sync to about 20 blocks a second.
  const bulk = (config as { sync?: { bulkConcurrency?: unknown; bulkDelayMs?: unknown } }).sync;
  const wholeNumber = (value: unknown, fallback: number, min: number) =>
    typeof value === 'number' && Number.isInteger(value) && value >= min ? value : fallback;
  const BATCH_SIZE = wholeNumber(config.bulkSize, 100, 1);
  const CONCURRENCY_LIMIT = wholeNumber(bulk?.bulkConcurrency, 8, 1);
  const CHUNK_DELAY_MS = wholeNumber(bulk?.bulkDelayMs, 0, 0);

  // Process blocks in parallel batches
  for (let batchStart = startBlock; batchStart <= endBlock; batchStart += BATCH_SIZE) {
    const batchEnd = Math.min(batchStart + BATCH_SIZE - 1, endBlock);
    const stored = (await Block.find({ number: { $gte: batchStart, $lte: batchEnd } })
      .select({ number: 1, _id: 0 })
      .lean()) as Array<{ number: number }>;
    if (stored.length === batchEnd - batchStart + 1) {
      skippedCount += stored.length;
      continue; // every block of this batch is stored
    }
    const existingBlockNumbers = new Set(stored.map((block) => block.number));
    const batchNumbers = [];

    // Collect block numbers that need processing
    for (let blockNum = batchStart; blockNum <= batchEnd; blockNum++) {
      if (!existingBlockNumbers.has(blockNum)) {
        batchNumbers.push(blockNum);
      } else {
        skippedCount++;
      }
    }

    if (batchNumbers.length === 0) {
      continue; // Skip this batch if all blocks exist
    }

    console.log(
      `🚀 Processing batch ${batchStart}-${batchEnd} (${batchNumbers.length} new blocks)`
    );

    try {
      // Process blocks in smaller chunks to avoid overwhelming the node
      const chunks = [];
      for (let i = 0; i < batchNumbers.length; i += CONCURRENCY_LIMIT) {
        chunks.push(batchNumbers.slice(i, i + CONCURRENCY_LIMIT));
      }

      const allBlocksData = [];

      for (const chunk of chunks) {
        // Fetch blocks in parallel within each chunk
        const blockPromises = chunk.map(async (blockNum) => {
          try {
            const blockData = await getClient()
              .getBlock({ blockNumber: BigInt(blockNum), includeTransactions: true })
              .catch(() => null);
            return { blockNum, blockData };
          } catch (error) {
            console.log(`❌ Error fetching block ${blockNum}: ${error}`);
            return { blockNum, blockData: null };
          }
        });

        const chunkResults = await Promise.all(blockPromises);
        allBlocksData.push(...chunkResults);

        // Optional pause between fetch rounds for a node that cannot take the load
        if (chunks.length > 1 && CHUNK_DELAY_MS > 0) {
          await new Promise((resolve) => setTimeout(resolve, CHUNK_DELAY_MS));
        }
      }

      // Batch write to database
      const blocksToInsert: BlockDoc[] = [];
      const transactionsToInsert: TransactionDoc[] = [];

      for (const { blockNum, blockData } of allBlocksData) {
        if (!blockData) continue;
        const txObjects = (
          Array.isArray(blockData.transactions) ? blockData.transactions : []
        ).filter((tx: any) => typeof tx === 'object' && tx !== null);

        // Every receipt first (a few at a time): a block whose receipts the node did not answer
        // for stays out of this pass and is asked for again (fillHistory), instead of being
        // stored with its transactions' status, gas and created contract missing for good
        let receipts: Map<string, RawReceipt | null>;
        try {
          receipts = await fetchReceipts(
            chainNode,
            txObjects.map((tx: any) => toHex(tx.hash))
          );
        } catch (error) {
          console.log(
            `⏳ Block ${blockNum}: a receipt could not be read (${reason(error)}); left for the next pass`
          );
          continue;
        }
        blocksToInsert.push(
          await attachUncleReward(chainNode, blockData, normalizeBlock(blockData))
        );
        for (const tx of txObjects) {
          const receipt = receipts.get(toHex(tx.hash)) ?? null;
          transactionsToInsert.push(normalizeTransaction(tx, receipt, blockData));
          // Register a created contract asynchronously (don't block sync)
          if (receipt?.contractAddress) {
            registerContract(
              toText(receipt.contractAddress),
              toText(tx.from),
              toText(tx.hash),
              toNumber(blockData.number)
            ).catch(() => {});
          }
        }
        processedCount++;
      }

      // Upsert transactions (by hash), then blocks (by number). The blocks go in last: a stored
      // block says that its transactions are stored, and the next run skips the blocks it finds.
      // Written first, a failed transaction write left them without transactions for good.
      try {
        await upsertTransactions(transactionsToInsert);
        await upsertBlocks(blocksToInsert);
        // The range indexers stay below blocks that are not stored, so this is above them. If
        // one is past these heights after all (an older version let it, or this is a range synced
        // by hand below what was stored), it reads them again.
        if (blocksToInsert.length > 0) {
          await rewindRangeScans(Math.min(...blocksToInsert.map((block) => block.number)));
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.log(`❌ Database error: ${errorMessage}`);
      }

      // Memory check and GC
      if (!checkMemory()) {
        console.log('💾 Memory limit reached, forcing garbage collection');
        if (global.gc) {
          global.gc();
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }

      // Progress logging
      const progress = (((batchEnd - startBlock + 1) / (endBlock - startBlock + 1)) * 100).toFixed(
        1
      );
      console.log(
        `📦 Batch completed: ${batchStart}-${batchEnd} | Progress: ${progress}% | Processed: ${processedCount}, Skipped: ${skippedCount}`
      );
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.log(`❌ Error processing batch ${batchStart}-${batchEnd}: ${errorMessage}`);
    }
  }

  console.log(`✅ Sync Completed`);
  console.log(`📊 Processed: ${processedCount} blocks`);
  console.log(`⏩ Skipped: ${skippedCount} existing blocks`);
};

/**
 * syncChain() until every block of from..to is stored. A pass leaves out the blocks the node did
 * not serve and the batches whose write failed; the jobs that read the stored chain (logs,
 * internal transactions, the richlist) wait below the first of them, so they are asked for again
 * here instead of at the next start.
 */
const fillHistory = async (from: number, to: number): Promise<void> => {
  let pause = 60_000;
  let previous: number | null = null;
  for (;;) {
    await syncChain(from, to);
    const missing = await firstMissingBlock(from, to);
    if (missing === null) return;
    // a minute, doubling up to ten while the same block stays out (until 2026-12-13 the first
    // pause was already two minutes: the range starts at the missing block, so the "no progress"
    // test held on the first pass)
    pause = missing === previous ? Math.min(pause * 2, 600_000) : 60_000;
    previous = missing;
    console.log(
      `⏳ Block ${missing} is not stored after this pass; trying again in ${pause / 1000} s`
    );
    await sleep(pause);
    from = missing;
  }
};

/** Fill in what is not stored below the node's head. */
const fillMissingHistory = async (): Promise<void> => {
  // Find the latest block in database
  const latestBlockDoc = await Block.findOne({}, { number: 1 })
    .sort({ number: -1 })
    .maxTimeMS(60000);

  const nodeLatestBlock = toNumber(await getClient().getBlockNumber());
  if (latestBlockDoc) {
    const dbLatestBlock = latestBlockDoc.number;

    console.log(`📊 Database latest block: ${dbLatestBlock}`);
    console.log(`📊 Node latest block: ${nodeLatestBlock}`);

    // The stored head says nothing about the heights below it. With `syncAll` off there is no
    // pass over the whole range first, and the listener stores the head while the history is
    // still being filled in: a backfill that was interrupted then leaves a hole under the head
    // (this used to continue above the head and never came back for it). With `syncAll` on,
    // what that pass could not store is picked up here.
    const hole = await firstMissingBlock(config.startBlock, dbLatestBlock);
    const from = hole ?? dbLatestBlock + 1;
    if (from <= nodeLatestBlock) {
      console.log(
        hole === null
          ? `📚 Syncing missing blocks: ${from} to ${nodeLatestBlock}`
          : `📚 Block ${hole} is not stored: filling in the history from there to ${nodeLatestBlock}`
      );
      await fillHistory(from, nodeLatestBlock);
    } else {
      console.log('✅ Database is up to date');
    }
  } else {
    console.log('📚 No blocks found in database, starting initial sync...');
    // Use config values for initial sync
    await fillHistory(
      config.startBlock,
      config.endBlock ? Math.min(config.endBlock, nodeLatestBlock) : nodeLatestBlock
    );
  }
};

/**
 * The backfill, tried until it gets through: a start that found the node or the database away
 * used to log one line and leave the gaps until the next restart.
 */
const prepareSync = (): Promise<void> =>
  untilDone('Preparing the backfill', fillMissingHistory, 60_000, 600_000);

/**
 * Hybrid sync: Catch latest blocks while syncing past blocks
 */
const hybridSync = async (): Promise<void> => {
  try {
    // Start real-time listener for latest blocks
    console.log('🚀 Starting real-time block listener for latest blocks...');
    listenBlocks();

    // Start background sync for past blocks
    console.log('📚 Starting background sync for past blocks...');
    await prepareSync();
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.log(`❌ Error in hybrid sync: ${errorMessage}`);
  }
};

/**
 * Main execution with improved performance
 */
const main = async (): Promise<void> => {
  try {
    // Initialize database connection ONCE (connectDB() resolves MONGODB_URI, lib/db/uri.ts)
    await initDB();

    // The node must answer before anything starts: wait for it. Until 2026-12-13 a node away at
    // this moment ended the worker with every other job in it (process.exit)
    await untilDone(
      'Connecting to the node',
      async () => {
        await getClient().getBlockNumber({ cacheTime: 0 });
      },
      5_000,
      60_000
    );

    console.log('🔗 Connected to the node successfully');

    // Run initial sync if requested
    if (config.syncAll) {
      console.log('📚 Starting full sync as requested...');
      await syncChain(config.startBlock, config.endBlock || undefined);
      // After full sync, start hybrid mode
      await hybridSync();
    } else {
      // Use hybrid sync by default
      await hybridSync();
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);

    // Check if it's a timeout error - these are recoverable
    if (errorMessage.includes('timed out') || errorMessage.includes('timeout')) {
      console.log(`⌛ Timeout error occurred: ${errorMessage}`);
      console.log('⌛ Waiting 60 seconds before retry...');
      await new Promise((resolve) => setTimeout(resolve, 60000));
      console.log('🔄 Restarting sync process...');
      return main();
    }

    // The worker starts the job again after a pause; `npm run sync` exits with 1 (below)
    throw error;
  }
};

/** Writes the blocks and transactions still buffered (the worker calls it when it stops). */
export async function flushPendingWrites(): Promise<void> {
  await writeBlockToDB(null, true);
  await writeTransactionsToDB(null, true);
}

export { main };

// `npm run sync` (alone; the worker runs the same main). Stats, the richlist and tokens are not
// modes of this file any more: the worker (npm run worker) runs them, or npm run stats|richlist|tokens.
if (require.main === module) {
  const mode = process.argv[2];
  if (mode && !mode.startsWith('-') && mode !== 'sync') {
    console.error(
      `"${mode}" is not a mode of tools/sync.ts any more: run the worker (npm run worker) or npm run ${mode}`
    );
    process.exit(1);
  }
  process.on('SIGINT', async () => {
    console.log('\n🛑 Shutting down gracefully...');
    await flushPendingWrites();
    process.exit(0);
  });
  main().catch((error) => {
    console.log(`💥 Fatal error: ${reason(error)}`);
    process.exit(1);
  });
}
