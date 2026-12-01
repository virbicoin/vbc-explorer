/**
 * The chain figures of the home page, /stats and the coin's row of the token APIs. Every figure
 * comes from the stored blocks, transactions and accounts; one the database cannot give is null
 * (the pages show "--"). Until 2026-12 the average block time fell back to 13 s, the hashrate,
 * gas price and counts to 0, the coin's holders were every account the richlist had seen (also
 * those with no balance), and without the richlist every transaction was read into memory to
 * count addresses.
 */
import { connectDB } from '../models/index';
import { countAll } from './db/count';
import { requireDb } from './db/get-db';
import { calculateTotalSupply } from './supply';
import { logger } from './logger';

export interface ChainStats {
  latestBlock: number | null;
  /** Seconds per block over the last 100 stored blocks, two decimals. */
  avgBlockTime: string | null;
  /** Head difficulty / average block time, with a unit (H/s … TH/s). */
  networkHashrate: string | null;
  /** The head's difficulty, with a unit (H … TH). */
  networkDifficulty: string | null;
  totalTransactions: number | null;
  /** Addresses holding some of the coin (the richlist's accounts with a balance); null without the richlist. */
  activeAddresses: number | null;
  totalSupply: number | null;
  /** Average gas price of the last 100 transactions, in whole gas units (gwei). */
  avgTransactionFee: string | null;
  /** Distinct miners of the last 100 stored blocks. */
  activeMiners: number | null;
  lastBlockTime: string | null;
  lastBlockTimestamp: number | null;
  isConnected: boolean;
}

/** The blocks the averages are taken over. */
const RECENT_BLOCKS = 100;

/**
 * The window the chain's block time is measured over when config.json does not set one: about a
 * month. The stats page and the official site's countdowns use the same window, so the three give
 * the same date. On this chain's history it foretold the time of a block 500,000 ahead best (off
 * by 1.6 days on average and 6.1 at worst; 100,000 blocks: 2.0 and 13.3; since genesis: 2.1 and
 * 6.7; checked 2026-12-02).
 */
const BLOCK_TIME_WINDOW = 200_000;
const blockTimeCache = new Map<number, { at: number; value: Promise<number | null> }>();

/**
 * Seconds per block over the last `window` stored blocks: (newest − oldest timestamp) ÷ (blocks
 * between), from two reads on the number index; null before two blocks are stored or while the
 * database is away (a failed read is not cached). Cached for 10 minutes.
 *
 * A proof-of-work chain has no fixed block time (it moves with the hashrate and, under EIP-100,
 * with the share of blocks with uncles), so the explorer measures it instead of assuming one
 * (until 2026-12 the code assumed 12 s wherever config.json had no `network.blockTime`).
 */
export function measuredBlockTime(window = BLOCK_TIME_WINDOW): Promise<number | null> {
  const cached = blockTimeCache.get(window);
  if (cached && Date.now() - cached.at < 600_000) return cached.value;
  const value = (async () => {
    await connectDB();
    const blocks = requireDb().collection('Block');
    const head = await blocks
      .find({})
      .sort({ number: -1 })
      .limit(1)
      .project({ number: 1, timestamp: 1 })
      .next();
    if (!head) return null;
    const oldest = await blocks
      .find({ number: { $gte: Number(head.number) - window } })
      .sort({ number: 1 })
      .limit(1)
      .project({ number: 1, timestamp: 1 })
      .next();
    const span = oldest ? Number(head.number) - Number(oldest.number) : 0;
    if (!oldest || span <= 0) return null;
    const seconds = (Number(head.timestamp) - Number(oldest.timestamp)) / span;
    return seconds > 0 ? seconds : null;
  })();
  const settled = value.catch((error: unknown) => {
    blockTimeCache.delete(window);
    logger.warn('Could not measure the block time', { error: String(error) });
    return null;
  });
  blockTimeCache.set(window, { at: Date.now(), value: settled });
  return settled;
}

const CACHE_MS = 60_000;

let cache: { at: number; value: Promise<ChainStats> } | null = null;

const withUnit = (value: number, unit: string): string => {
  if (value > 1e12) return `${(value / 1e12).toFixed(2)} T${unit}`;
  if (value > 1e9) return `${(value / 1e9).toFixed(2)} G${unit}`;
  if (value > 1e6) return `${(value / 1e6).toFixed(2)} M${unit}`;
  if (value > 1e3) return `${(value / 1e3).toFixed(2)} K${unit}`;
  return `${value.toFixed(2)} ${unit}`;
};

const ago = (timestamp: number): string => {
  const minutes = Math.floor((Date.now() - timestamp * 1000) / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ago`;
  if (hours > 0) return `${hours}h ago`;
  return `${minutes}m ago`;
};

/** A part that fails gives null; the other figures are still answered. */
async function orNull<T>(work: () => Promise<T>, what: string): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    console.error(`[Stats] ${what} not read:`, error);
    return null;
  }
}

async function readChainStats(): Promise<ChainStats> {
  await connectDB();
  const db = requireDb();

  const [blocks, gasPrices, holders, totalTransactions, totalSupply] = await Promise.all([
    orNull(
      () =>
        db
          .collection('Block')
          .find({})
          .sort({ number: -1 })
          .limit(RECENT_BLOCKS)
          .project({ number: 1, timestamp: 1, miner: 1, difficulty: 1 })
          .maxTimeMS(30_000)
          .toArray(),
      'recent blocks'
    ),
    orNull(
      () =>
        db
          .collection('Transaction')
          .find({ gasPrice: { $exists: true, $ne: null } })
          .sort({ blockNumber: -1 })
          .limit(100)
          .project({ gasPrice: 1 })
          .maxTimeMS(30_000)
          .toArray(),
      'recent gas prices'
    ),
    orNull(async () => {
      // the richlist's accounts, which include addresses whose balance is 0
      const accounts = db.collection('Account');
      if ((await countAll(accounts)) === 0) return null;
      return accounts.countDocuments({ balance: { $nin: ['0', null] } }, { maxTimeMS: 30_000 });
    }, 'coin holders'),
    orNull(() => db.collection('Transaction').estimatedDocumentCount(), 'transaction count'),
    orNull(() => calculateTotalSupply(), 'total supply'),
  ]);

  const head = blocks?.[0];
  const oldest = blocks?.[blocks.length - 1];
  const span =
    head && oldest && Number(head.number) > Number(oldest.number)
      ? (Number(head.timestamp) - Number(oldest.timestamp)) /
        (Number(head.number) - Number(oldest.number))
      : null;
  const avgBlockTime = span !== null && span > 0 ? span : null;
  const difficulty = head?.difficulty !== undefined ? Number(head.difficulty) : NaN;

  const prices = (gasPrices ?? [])
    .map((tx) => Number(tx.gasPrice))
    .filter((price) => Number.isFinite(price) && price > 0);
  const avgGasPrice =
    prices.length > 0 ? prices.reduce((sum, price) => sum + price, 0) / prices.length : null;

  return {
    latestBlock: head ? Number(head.number) : null,
    avgBlockTime: avgBlockTime === null ? null : avgBlockTime.toFixed(2),
    networkHashrate:
      avgBlockTime !== null && difficulty > 0 ? withUnit(difficulty / avgBlockTime, 'H/s') : null,
    networkDifficulty: difficulty > 0 ? withUnit(difficulty, 'H') : null,
    totalTransactions,
    activeAddresses: holders,
    totalSupply,
    avgTransactionFee: avgGasPrice === null ? null : Math.floor(avgGasPrice / 1e9).toString(),
    activeMiners:
      blocks && blocks.length > 0 ? new Set(blocks.map((block) => String(block.miner))).size : null,
    lastBlockTime: head?.timestamp ? ago(Number(head.timestamp)) : null,
    lastBlockTimestamp: head?.timestamp ? Number(head.timestamp) : null,
    isConnected: true,
  };
}

/** Forgets the cached figures (tests). */
export function clearChainStatsCache(): void {
  cache = null;
  blockTimeCache.clear();
}

/** The chain figures, read again at most once a minute. */
export function getChainStats(): Promise<ChainStats> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const value = readChainStats();
  cache = { at: Date.now(), value };
  value.catch(() => {
    if (cache?.value === value) cache = null;
  });
  return value;
}
