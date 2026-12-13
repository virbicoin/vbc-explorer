/**
 * DEX market data, one calculation for every DEX API (the DEX pages and the GeckoTerminal,
 * CoinMarketCap and DefiLlama formats): the listed pools with their prices, USD values and
 * liquidity, their trades, the 5-minute to 24-hour figures, candles and the past TVL. The routes
 * only shape what this returns.
 *
 * Sources: the pools' reserves now from the node (getCachedPoolInfo), and their history from the
 * indexed event logs (`Log`, which the logs job writes from the node's receipts, complete from
 * each pair's creation): `Sync` after every change of the reserves and `Swap` for every trade.
 * The logs reach the confirmed head, a couple of minutes behind the node.
 *
 * USD values come from the DEX itself: the configured stablecoin is $1, the wrapped native coin
 * is worth what it trades for in its deepest pool against the stablecoin, and another token is
 * worth its rate in its deepest pool against the stablecoin (else the native coin). A past value
 * uses the reserves at that time. A pool is valued from the side whose USD price is known (its
 * anchor): the pool holds the same value on both sides at its own rate. Nothing is estimated: a
 * figure that cannot be read from these sources is null.
 */
import { formatUnits, toEventSelector } from 'viem';
import { Block, InternalTransaction, Log, Transaction } from '@/models/index';
import dbConnect from '@/lib/db';
import { getCurrencyName, getCurrencySymbol, loadConfig } from '@/lib/config';
import { measuredBlockTime } from '@/lib/stats';
import { callContract } from '@/lib/web3/provider';
import {
  getCachedPoolInfo,
  getCachedTokenInfo,
  getLPAddresses,
  type TokenInfo,
} from './cache-service';
import { ADDRESSES } from './priceUtils';

/** Sync: Uniswap V2 keeps the reserves as uint112, some forks (SimplePairV2) as uint256. */
const SYNC_TOPICS = [
  toEventSelector('Sync(uint112,uint112)'),
  toEventSelector('Sync(uint256,uint256)'),
];
const SWAP_TOPIC = toEventSelector('Swap(address,uint256,uint256,uint256,uint256,address)');

/** The fee a Uniswap V2 pair keeps from each trade (997 / 1000), in percent. */
export const POOL_FEE_PERCENT = 0.3;

/** The periods of the GeckoTerminal figures, in seconds. */
export const WINDOWS = { m5: 300, m15: 900, m30: 1800, h1: 3600, h6: 21_600, h24: 86_400 } as const;
export type WindowKey = keyof typeof WINDOWS;

const DAY = 86_400;
const SNAPSHOT_MS = 10_000;

export interface Reserves {
  reserve0: bigint;
  reserve1: bigint;
}

interface ReservePoint extends Reserves {
  timestamp: number;
}

export interface MarketPool extends Reserves {
  address: string;
  token0: TokenInfo;
  token1: TokenInfo;
  /** Supply of the pool's liquidity token. */
  totalSupply: bigint;
  /** token1 per token0 now; null while a side is empty. */
  price: number | null;
  /** USD price of one token0 / one token1 now. */
  usd0: number | null;
  usd1: number | null;
  /** Both sides in USD now. */
  tvlUsd: number | null;
  /** The side whose USD price the pool's values hang on (stablecoin, native coin, priced token). */
  anchor: 0 | 1 | null;
}

export interface Trade {
  transactionHash: string;
  blockNumber: number;
  logIndex: number;
  timestamp: number;
  /** The transaction's sender (the event's sender is the router); null if it is not stored. */
  trader: string | null;
  amount0In: bigint;
  amount1In: bigint;
  amount0Out: bigint;
  amount1Out: bigint;
  /** The traded amount of the anchor side in USD at the trade's time. */
  valueUsd: number | null;
}

export interface WindowFigures {
  trades: number;
  /** The distinct senders of the trading transactions. */
  traders: string[];
  /** Trades in which the trader received token0 (buys0) or gave it (sells0), and by how many senders. */
  buys0: number;
  sells0: number;
  buyers0: number;
  sellers0: number;
  /** Amounts traded on each side, in whole tokens. */
  volume0: number;
  volume1: number;
  volumeUsd: number | null;
  /** token1 per token0 at the start of the period, and its highest and lowest since. */
  open: number | null;
  high: number | null;
  low: number | null;
  /** Change in percent since the start: of the pool's rate, and of each token's USD price. */
  priceChange: number | null;
  usdChange0: number | null;
  usdChange1: number | null;
}

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Amount of token0 traded. */
  volume0: number;
  /** Amount of token1 traded. */
  volume1: number;
  /** The trades' USD value at their time; null for a pool without an anchor. */
  volumeUsd: number | null;
}

const amount = (value: bigint, decimals: number): number => Number(formatUnits(value, decimals));

/** A token's symbol as the DEX shows it: the wrapped native coin under the coin's own. */
export const displaySymbol = (token: TokenInfo): string =>
  token.address === ADDRESSES.WRAPPED_NATIVE ? getCurrencySymbol() : token.symbol;
/** A token's name as the DEX shows it (the wrapped native coin under the coin's own). */
export const displayName = (token: TokenInfo): string =>
  token.address === ADDRESSES.WRAPPED_NATIVE ? getCurrencyName() : token.name;
const word = (data: string, index: number): bigint => {
  const hex = data.slice(2 + index * 64, 2 + (index + 1) * 64);
  return hex ? BigInt(`0x${hex}`) : 0n;
};
const has = (pool: MarketPool, token: string) =>
  pool.token0.address === token || pool.token1.address === token;
const sideAmount = (pool: MarketPool, token: string, r: Reserves): number =>
  pool.token0.address === token
    ? amount(r.reserve0, pool.token0.decimals)
    : amount(r.reserve1, pool.token1.decimals);

/** token1 per token0 for these reserves; null while a side is empty. */
export function rateOf(pool: Pick<MarketPool, 'token0' | 'token1'>, r: Reserves): number | null {
  if (r.reserve0 <= 0n || r.reserve1 <= 0n) return null;
  return amount(r.reserve1, pool.token1.decimals) / amount(r.reserve0, pool.token0.decimals);
}

// ---------------------------------------------------------------------------------------------
// Valuation
// ---------------------------------------------------------------------------------------------

interface Valuation {
  pools: Map<string, MarketPool>;
  stable: string;
  /** token → the pool its USD price is read from and the token it is priced in there. */
  references: Map<string, { pool: string; anchor: string }>;
}

/** Each token's reference pool: the deepest against the stablecoin, else against the native coin. */
function valuation(pools: MarketPool[]): Valuation {
  const stable = ADDRESSES.STABLECOIN;
  const native = ADDRESSES.WRAPPED_NATIVE;
  const references = new Map<string, { pool: string; anchor: string }>();
  const deepest = (token: string, anchor: string) =>
    pools
      .filter((pool) => has(pool, token) && has(pool, anchor) && rateOf(pool, pool) !== null)
      .sort((a, b) => sideAmount(b, anchor, b) - sideAmount(a, anchor, a))[0];
  if (stable && native && stable !== native) {
    const pool = deepest(native, stable);
    if (pool) references.set(native, { pool: pool.address, anchor: stable });
  }
  const tokens = new Set(pools.flatMap((pool) => [pool.token0.address, pool.token1.address]));
  for (const token of tokens) {
    if (token === stable || references.has(token)) continue;
    const pool =
      (stable && deepest(token, stable)) || (references.has(native) && deepest(token, native));
    if (pool)
      references.set(token, { pool: pool.address, anchor: has(pool, stable) ? stable : native });
  }
  return { pools: new Map(pools.map((pool) => [pool.address, pool])), stable, references };
}

/** USD price of one token with these reserves (pool → reserves), or null. */
function usdOf(
  value: Valuation,
  token: string,
  reservesOf: (pool: string) => Reserves | null,
  depth = 0
): number | null {
  if (value.stable && token === value.stable) return 1;
  const reference = value.references.get(token);
  const pool = reference && value.pools.get(reference.pool);
  const r = pool && reservesOf(pool.address);
  if (!reference || !pool || !r || depth > 3 || rateOf(pool, r) === null) return null;
  const anchorUsd = usdOf(value, reference.anchor, reservesOf, depth + 1);
  if (anchorUsd === null) return null;
  return (sideAmount(pool, reference.anchor, r) / sideAmount(pool, token, r)) * anchorUsd;
}

/** The pools whose reserves a USD price of `token` is read from. */
function referencePools(value: Valuation, token: string): string[] {
  const pools: string[] = [];
  for (let next = value.references.get(token); next && pools.length < 4;) {
    pools.push(next.pool);
    next = value.references.get(next.anchor);
  }
  return pools;
}

/** The pool's anchor side: the stablecoin, else the native coin, else a token with a price. */
function anchorOf(value: Valuation, pool: Pick<MarketPool, 'token0' | 'token1'>): 0 | 1 | null {
  const [t0, t1] = [pool.token0.address, pool.token1.address];
  if (value.stable && t0 === value.stable) return 0;
  if (value.stable && t1 === value.stable) return 1;
  const native = ADDRESSES.WRAPPED_NATIVE;
  if (native && value.references.has(native)) {
    if (t0 === native) return 0;
    if (t1 === native) return 1;
  }
  if (value.references.has(t0)) return 0;
  if (value.references.has(t1)) return 1;
  return null;
}

/** USD prices of both tokens and the pool's USD value, for these reserves and anchor price. */
function priceSides(
  pool: Pick<MarketPool, 'token0' | 'token1' | 'anchor'>,
  r: Reserves,
  anchorUsd: number | null
): { usd0: number | null; usd1: number | null; tvlUsd: number | null } {
  const rate = rateOf(pool, r);
  if (rate === null || anchorUsd === null || pool.anchor === null) {
    return { usd0: null, usd1: null, tvlUsd: null };
  }
  return pool.anchor === 0
    ? {
        usd0: anchorUsd,
        usd1: anchorUsd / rate,
        tvlUsd: 2 * amount(r.reserve0, pool.token0.decimals) * anchorUsd,
      }
    : {
        usd0: anchorUsd * rate,
        usd1: anchorUsd,
        tvlUsd: 2 * amount(r.reserve1, pool.token1.decimals) * anchorUsd,
      };
}

const anchorToken = (pool: Pick<MarketPool, 'token0' | 'token1' | 'anchor'>) =>
  pool.anchor === 0 ? pool.token0.address : pool.anchor === 1 ? pool.token1.address : null;

// ---------------------------------------------------------------------------------------------
// Now
// ---------------------------------------------------------------------------------------------

export interface MarketSnapshot {
  pools: MarketPool[];
  /** USD price of the native coin; null without a native/stablecoin pool. */
  nativeUsd: number | null;
  valuation: Valuation;
}

async function poolState(address: string): Promise<MarketPool | null> {
  const info = await getCachedPoolInfo(address);
  if (!info) return null;
  return {
    address: info.address,
    token0: info.token0,
    token1: info.token1,
    reserve0: BigInt(info.reserve0),
    reserve1: BigInt(info.reserve1),
    totalSupply: BigInt(info.totalSupply),
    price: null,
    usd0: null,
    usd1: null,
    tvlUsd: null,
    anchor: null,
  };
}

function priced(value: Valuation, pool: MarketPool): MarketPool {
  const anchor = anchorOf(value, pool);
  const token = anchor === 0 ? pool.token0.address : anchor === 1 ? pool.token1.address : null;
  const anchorUsd = token
    ? usdOf(value, token, (address) => value.pools.get(address) ?? null)
    : null;
  return {
    ...pool,
    price: rateOf(pool, pool),
    anchor,
    ...priceSides({ ...pool, anchor }, pool, anchorUsd),
  };
}

let snapshotCache: { at: number; value: Promise<MarketSnapshot> } | null = null;

/** The listed pools (the factory's pairs, less the blacklist) as they are now. 10 s cache. */
export function marketSnapshot(): Promise<MarketSnapshot> {
  if (snapshotCache && Date.now() - snapshotCache.at < SNAPSHOT_MS) return snapshotCache.value;
  const value = (async () => {
    const addresses = await getLPAddresses();
    const states = (await Promise.all(addresses.map(poolState))).filter(
      (pool): pool is MarketPool => pool !== null
    );
    const value = valuation(states);
    const pools = states.map((pool) => priced(value, pool));
    value.pools = new Map(pools.map((pool) => [pool.address, pool]));
    const native = ADDRESSES.WRAPPED_NATIVE;
    const nativeUsd = native
      ? usdOf(value, native, (address) => value.pools.get(address) ?? null)
      : null;
    return { pools, nativeUsd, valuation: value };
  })();
  snapshotCache = { at: Date.now(), value };
  value.catch(() => {
    if (snapshotCache?.value === value) snapshotCache = null;
  });
  return value;
}

/** Forgets the snapshot and the farms (tests). */
export function clearMarketCache(): void {
  snapshotCache = null;
  farmsCache = null;
}

/** The listed pools among these addresses, in their order (a blacklisted pair is not listed). */
export async function listedPools(addresses: Array<string | undefined>): Promise<MarketPool[]> {
  const listed = new Map((await marketSnapshot()).pools.map((pool) => [pool.address, pool]));
  return addresses
    .map((address) => listed.get((address ?? '').toLowerCase()))
    .filter((pool): pool is MarketPool => pool !== undefined);
}

/** USD price of one token now (from its reference pool); null when the DEX does not price it. */
export async function tokenUsd(token: string): Promise<number | null> {
  const { valuation: value } = await marketSnapshot();
  return usdOf(value, token.toLowerCase(), (address) => value.pools.get(address) ?? null);
}

/** One pool now: a listed one, or any pair contract (valued with the listed pools). */
export async function marketPool(address: string): Promise<MarketPool | null> {
  const snapshot = await marketSnapshot();
  const wanted = address.toLowerCase();
  const listed = snapshot.pools.find((pool) => pool.address === wanted);
  if (listed) return listed;
  const state = await poolState(wanted);
  return state ? priced(snapshot.valuation, state) : null;
}

// ---------------------------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------------------------

/** The first stored block at or after `time`; past every block when there is none. */
async function blockAtOrAfter(time: number): Promise<number> {
  // every query of this module starts here or in contractCreatedAt(): connect first (a route
  // may be the first to read the database in this process)
  await dbConnect();
  if (time <= 0) return 0;
  const block = (await Block.findOne({ timestamp: { $gte: time } })
    .sort({ timestamp: 1 })
    .select('number')
    .lean()) as { number: number } | null;
  return block ? block.number : Number.MAX_SAFE_INTEGER;
}

/** The reserves in force at `from` and after every change since, oldest first. */
async function loadTimeline(pool: string, from: number): Promise<ReservePoint[]> {
  const fromBlock = await blockAtOrAfter(from);
  const sync = { address: pool, 'topics.0': { $in: SYNC_TOPICS } };
  const [before, after] = await Promise.all([
    Log.findOne({ ...sync, blockNumber: { $lt: fromBlock } })
      .sort({ blockNumber: -1, logIndex: -1 })
      .select('data timestamp')
      .lean(),
    Log.find({ ...sync, blockNumber: { $gte: fromBlock } })
      .sort({ blockNumber: 1, logIndex: 1 })
      .select('data timestamp')
      .lean(),
  ]);
  const docs = [...(before ? [before] : []), ...after] as Array<{
    data: string;
    timestamp: number;
  }>;
  return docs.map((doc) => ({
    timestamp: doc.timestamp,
    reserve0: word(doc.data, 0),
    reserve1: word(doc.data, 1),
  }));
}

/** The reserves after the last change at or before `time`. */
function reservesAt(points: ReservePoint[], time: number): Reserves | null {
  let low = 0;
  let high = points.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (points[middle].timestamp <= time) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found >= 0 ? points[found] : null;
}

/** Reserves and USD prices in the past, for times from `from` on. */
function pastMarket(snapshot: MarketSnapshot, from: number) {
  const value = snapshot.valuation;
  const timelines = new Map<string, Promise<ReservePoint[]>>();
  const loaded = new Map<string, ReservePoint[]>();
  const timeline = async (pool: string): Promise<ReservePoint[]> => {
    let points = timelines.get(pool);
    if (!points) {
      points = loadTimeline(pool, from);
      timelines.set(pool, points);
    }
    const result = await points;
    loaded.set(pool, result);
    return result;
  };
  /** USD price of a token at `time` (its reference pools' reserves then). */
  const usdAt = async (token: string, time: number): Promise<number | null> => {
    await Promise.all(referencePools(value, token).map(timeline));
    return usdOf(value, token, (pool) => reservesAt(loaded.get(pool) ?? [], time));
  };
  return { timeline, usdAt };
}

/** The pool's trades from `from` on, newest first (at most `limit`), with their USD value then. */
export async function poolTrades(
  pool: MarketPool,
  options: { from?: number; limit?: number } = {}
): Promise<Trade[]> {
  const fromBlock = await blockAtOrAfter(options.from ?? 0);
  const docs = (await Log.find({
    address: pool.address,
    'topics.0': SWAP_TOPIC,
    blockNumber: { $gte: fromBlock },
  })
    .sort({ blockNumber: -1, logIndex: -1 })
    .limit(options.limit ?? 0)
    .select('transactionHash blockNumber logIndex timestamp data')
    .lean()) as Array<{
    transactionHash: string;
    blockNumber: number;
    logIndex: number;
    timestamp: number;
    data: string;
  }>;
  if (docs.length === 0) return [];
  const senders = (await Transaction.find({
    hash: { $in: [...new Set(docs.map((doc) => doc.transactionHash))] },
  })
    .select('hash from')
    .lean()) as Array<{ hash: string; from: string }>;
  const traderOf = new Map(senders.map((tx) => [tx.hash, tx.from.toLowerCase()]));
  const anchor = anchorToken(pool);
  const past = pastMarket(await marketSnapshot(), docs[docs.length - 1].timestamp);
  return Promise.all(
    docs.map(async (doc) => {
      const trade = {
        transactionHash: doc.transactionHash,
        blockNumber: doc.blockNumber,
        logIndex: doc.logIndex,
        timestamp: doc.timestamp,
        trader: traderOf.get(doc.transactionHash) ?? null,
        amount0In: word(doc.data, 0),
        amount1In: word(doc.data, 1),
        amount0Out: word(doc.data, 2),
        amount1Out: word(doc.data, 3),
      };
      let valueUsd: number | null = null;
      if (anchor) {
        const usd = await past.usdAt(anchor, doc.timestamp);
        const traded =
          pool.anchor === 0
            ? amount(maxOf(trade.amount0In, trade.amount0Out), pool.token0.decimals)
            : amount(maxOf(trade.amount1In, trade.amount1Out), pool.token1.decimals);
        valueUsd = usd === null ? null : traded * usd;
      }
      return { ...trade, valueUsd };
    })
  );
}

const maxOf = (a: bigint, b: bigint) => (a > b ? a : b);
/**
 * Largest / smallest of a non-empty list in one pass: spreading a long list into Math.max /
 * Math.min overflows the call stack (a busy pool has that many trades in a period).
 */
const largest = (values: number[]) => values.reduce((a, b) => (b > a ? b : a));
const smallest = (values: number[]) => values.reduce((a, b) => (b < a ? b : a));

/** Whether the trader received token0 (a buy of token0) or gave it (a sell). */
export const boughtToken0 = (trade: Trade): boolean => trade.amount0Out > trade.amount0In;

/** The pool's figures over each period up to now (5 minutes to 24 hours). */
export async function poolWindows(
  pool: MarketPool,
  now = Math.floor(Date.now() / 1000)
): Promise<Record<WindowKey, WindowFigures>> {
  const from = now - WINDOWS.h24;
  const snapshot = await marketSnapshot();
  const past = pastMarket(snapshot, from);
  const [trades, points] = await Promise.all([
    poolTrades(pool, { from }),
    past.timeline(pool.address),
  ]);
  const anchor = anchorToken(pool);
  const result = {} as Record<WindowKey, WindowFigures>;
  for (const [key, seconds] of Object.entries(WINDOWS) as Array<[WindowKey, number]>) {
    const start = now - seconds;
    const inside = trades.filter((trade) => trade.timestamp >= start);
    const buys = inside.filter(boughtToken0);
    const sells = inside.filter((trade) => !boughtToken0(trade));
    const traders = (list: Trade[]) =>
      new Set(list.map((trade) => trade.trader).filter(Boolean)).size;
    // the reserves before the first trade the period counts (trades at `start` are in it)
    const startReserves = reservesAt(points, start - 1);
    const open = startReserves ? rateOf(pool, startReserves) : null;
    const rates = [
      open,
      ...points.filter((point) => point.timestamp >= start).map((point) => rateOf(pool, point)),
      pool.price,
    ].filter((rate): rate is number => rate !== null);
    const anchorUsdThen = anchor && startReserves ? await past.usdAt(anchor, start - 1) : null;
    const then = startReserves ? priceSides(pool, startReserves, anchorUsdThen) : null;
    const change = (current: number | null, before: number | null | undefined) =>
      current !== null && before ? ((current - before) / before) * 100 : null;
    const values = inside.map((trade) => trade.valueUsd);
    result[key] = {
      trades: inside.length,
      traders: [...new Set(inside.map((trade) => trade.trader).filter((t): t is string => !!t))],
      buys0: buys.length,
      sells0: sells.length,
      buyers0: traders(buys),
      sellers0: traders(sells),
      volume0: inside.reduce(
        (sum, t) => sum + amount(maxOf(t.amount0In, t.amount0Out), pool.token0.decimals),
        0
      ),
      volume1: inside.reduce(
        (sum, t) => sum + amount(maxOf(t.amount1In, t.amount1Out), pool.token1.decimals),
        0
      ),
      volumeUsd:
        pool.anchor === null
          ? null
          : values.reduce<number>((sum, valueUsd) => sum + (valueUsd ?? 0), 0),
      open,
      high: rates.length > 0 ? largest(rates) : null,
      low: rates.length > 0 ? smallest(rates) : null,
      priceChange: change(pool.price, open),
      usdChange0: change(pool.usd0, then?.usd0),
      usdChange1: change(pool.usd1, then?.usd1),
    };
  }
  return result;
}

/**
 * Candles of the pool's rate (token1 per token0) for the last `count` periods of `interval`
 * seconds, oldest first; the last one is the period in progress and closes at the rate now.
 * A period's open is the rate in force at its start, its high and low the rates after each change
 * within it. Periods before the pool had reserves are left out.
 */
export async function poolCandles(
  pool: MarketPool,
  interval: number,
  count: number,
  now = Math.floor(Date.now() / 1000)
): Promise<Candle[]> {
  const last = Math.floor(now / interval) * interval;
  const first = last - (count - 1) * interval;
  const past = pastMarket(await marketSnapshot(), first);
  const [points, trades] = await Promise.all([
    past.timeline(pool.address),
    poolTrades(pool, { from: first }),
  ]);
  const candles: Candle[] = [];
  for (let time = first; time <= last; time += interval) {
    const end = time + interval;
    const before = reservesAt(points, time - 1);
    const rates = [
      before ? rateOf(pool, before) : null,
      ...points
        .filter((point) => point.timestamp >= time && point.timestamp < end)
        .map((point) => rateOf(pool, point)),
      ...(time === last ? [pool.price] : []),
    ].filter((rate): rate is number => rate !== null);
    if (rates.length === 0) continue;
    const inside = trades.filter((trade) => trade.timestamp >= time && trade.timestamp < end);
    candles.push({
      time,
      open: rates[0],
      high: largest(rates),
      low: smallest(rates),
      close: rates[rates.length - 1],
      volume0: inside.reduce(
        (sum, t) => sum + amount(maxOf(t.amount0In, t.amount0Out), pool.token0.decimals),
        0
      ),
      volume1: inside.reduce(
        (sum, t) => sum + amount(maxOf(t.amount1In, t.amount1Out), pool.token1.decimals),
        0
      ),
      volumeUsd:
        pool.anchor === null ? null : inside.reduce((sum, t) => sum + (t.valueUsd ?? 0), 0),
    });
  }
  return candles;
}

/** USD price of a token at each of these times (its reference pools' reserves then). */
export async function usdPricesAt(token: string, times: number[]): Promise<Array<number | null>> {
  if (times.length === 0) return [];
  const past = pastMarket(await marketSnapshot(), smallest(times));
  return Promise.all(times.map((time) => past.usdAt(token.toLowerCase(), time)));
}

/**
 * The listed pools' total USD value at each of these times (unix seconds). Each pool is valued
 * from its anchor side with the reserves and prices of that moment.
 */
export async function tvlAt(times: number[]): Promise<number[]> {
  if (times.length === 0) return [];
  const snapshot = await marketSnapshot();
  const past = pastMarket(snapshot, smallest(times));
  const pools = snapshot.pools.filter((pool) => pool.anchor !== null);
  const points = await Promise.all(pools.map((pool) => past.timeline(pool.address)));
  return Promise.all(
    times.map(async (time) => {
      let tvlUsd = 0;
      for (const [index, pool] of pools.entries()) {
        const r = reservesAt(points[index], time);
        if (!r) continue;
        const anchorUsd = await past.usdAt(anchorToken(pool)!, time);
        tvlUsd += priceSides(pool, r, anchorUsd).tvlUsd ?? 0;
      }
      return tvlUsd;
    })
  );
}

/** The listed pools' total USD value now. */
export async function tvlNow(): Promise<number> {
  return (await marketSnapshot()).pools.reduce((sum, pool) => sum + (pool.tvlUsd ?? 0), 0);
}

/** The total USD value at 00:00 UTC of each of the last `days` days, and now. */
export async function tvlHistory(
  days: number,
  now = Math.floor(Date.now() / 1000)
): Promise<Array<{ date: number; tvlUsd: number }>> {
  const today = Math.floor(now / DAY) * DAY;
  const times = Array.from({ length: days }, (_, i) => today - (days - 1 - i) * DAY);
  const values = await tvlAt(times);
  return [
    ...times.map((date, index) => ({ date, tvlUsd: values[index] })),
    { date: now, tvlUsd: await tvlNow() },
  ];
}

/** The USD value of the pool's trades since `from`; null for a pool without an anchor. */
export async function tradedUsd(pool: MarketPool, from: number): Promise<number | null> {
  if (pool.anchor === null) return null;
  const trades = await poolTrades(pool, { from });
  return trades.reduce((sum, trade) => sum + (trade.valueUsd ?? 0), 0);
}

/** When a contract was created (unix seconds); null when neither index knows. */
export async function contractCreatedAt(address: string): Promise<number | null> {
  await dbConnect();
  const frame = (await InternalTransaction.findOne({ createdContract: address, reverted: false })
    .sort({ blockNumber: 1 })
    .select('timestamp')
    .lean()) as { timestamp?: number } | null;
  if (typeof frame?.timestamp === 'number') return frame.timestamp;
  const tx = (await Transaction.findOne({ creates: address })
    .sort({ blockNumber: 1 })
    .select('timestamp')
    .lean()) as { timestamp?: number } | null;
  return typeof tx?.timestamp === 'number' ? tx.timestamp : null;
}

// ---------------------------------------------------------------------------------------------
// Farms
// ---------------------------------------------------------------------------------------------

const MASTERCHEF_ABI = [
  'function rewardPerBlock() view returns (uint256)',
  'function totalAllocPoint() view returns (uint256)',
  'function poolLength() view returns (uint256)',
  'function poolInfo(uint256) view returns (address lpToken, uint256 allocPoint, uint256 lastRewardBlock, uint256 accRewardPerShare, uint256 totalStaked)',
];
/** Uniswap V2 liquidity tokens have 18 decimals. */
const LP_DECIMALS = 18;
const SECONDS_PER_YEAR = 31_536_000;
const FARMS_MS = 60_000;

export interface FarmApr {
  pid: number;
  /** The farm's liquidity token, lowercase. */
  lpToken: string;
  /** Percent a year: 0 for a farm without a share of the rewards, null when it is not known. */
  apr: number | null;
}

let farmsCache: { at: number; value: Promise<FarmApr[]> } | null = null;

/**
 * The MasterChef's farms (config.json `dex.masterChef`) and the reward APR of each: the USD value
 * of what the farm pays in a year (reward per block × its share of the allocation × blocks a year
 * × the reward token's USD price) over the USD value of the liquidity staked in it (its part of
 * the pool's liquidity tokens × the pool's TVL), in percent. null when the reward token or the
 * pool has no USD value, nothing is staked or the block time is unknown. Cached for a minute.
 *
 * Until 2026-12 the farm page worked out its own APR in the browser: it valued the reward token
 * at the native coin's price, a pool without the stablecoin by adding up the two sides' token
 * counts, and divided by the whole pool's value instead of the staked part.
 */
export function farmAprs(): Promise<FarmApr[]> {
  if (farmsCache && Date.now() - farmsCache.at < FARMS_MS) return farmsCache.value;
  const value = readFarmAprs();
  farmsCache = { at: Date.now(), value };
  value.catch(() => {
    if (farmsCache?.value === value) farmsCache = null;
  });
  return value;
}

async function readFarmAprs(): Promise<FarmApr[]> {
  const masterChef = ADDRESSES.MASTERCHEF;
  if (!masterChef) return [];
  const reward = ADDRESSES.SECONDARY;
  const [perBlock, totalAllocPoint, poolLength, rewardToken, rewardUsd, blockTime] =
    await Promise.all([
      callContract(MASTERCHEF_ABI, masterChef, 'rewardPerBlock'),
      callContract(MASTERCHEF_ABI, masterChef, 'totalAllocPoint'),
      callContract(MASTERCHEF_ABI, masterChef, 'poolLength'),
      reward ? getCachedTokenInfo(reward) : null,
      reward ? tokenUsd(reward) : null,
      // config.json's block time, else the one measured on the stored chain
      Promise.resolve(loadConfig().network?.blockTime ?? null).then(
        (configured) => configured ?? measuredBlockTime()
      ),
    ]);
  // what the whole MasterChef pays in a year, in USD
  const yearlyUsd =
    rewardToken && rewardUsd !== null && blockTime
      ? amount(BigInt(perBlock), rewardToken.decimals) * (SECONDS_PER_YEAR / blockTime) * rewardUsd
      : null;
  const totalAlloc = Number(totalAllocPoint);
  const farms: FarmApr[] = [];
  for (let pid = 0; pid < Number(poolLength); pid++) {
    const info = await callContract(MASTERCHEF_ABI, masterChef, 'poolInfo', [BigInt(pid)]);
    const lpToken = String(info.lpToken).toLowerCase();
    const share = totalAlloc > 0 ? Number(info.allocPoint) / totalAlloc : 0;
    if (share === 0) {
      farms.push({ pid, lpToken, apr: 0 });
      continue;
    }
    const pool = await marketPool(lpToken);
    const staked = BigInt(info.totalStaked);
    const stakedUsd =
      pool && pool.tvlUsd !== null && pool.totalSupply > 0n && staked > 0n
        ? (amount(staked, LP_DECIMALS) / amount(pool.totalSupply, LP_DECIMALS)) * pool.tvlUsd
        : null;
    const apr = yearlyUsd !== null && stakedUsd ? ((yearlyUsd * share) / stakedUsd) * 100 : null;
    farms.push({ pid, lpToken, apr });
  }
  return farms;
}
