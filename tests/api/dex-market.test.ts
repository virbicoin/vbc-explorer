/**
 * DEX market data from the pairs' events (lib/dex/market.ts) and the DEX APIs built on it: prices,
 * USD values at the time of each trade, the 5-minute to 24-hour figures, candles and the past TVL.
 * Nothing is random: the same data gives the same answers. mongodb-memory-server holds the
 * blocks, transactions and event logs; the node (current reserves, token contracts) is a stand-in.
 *
 * The chain: P1 = WCOIN/USDT (Sync with uint256, as SimplePairV2), P2 = WCOIN/GEM (Sync with
 * uint112, as Uniswap V2), P3 = OTH/XYZ (nothing in it has a USD price). One block every 20 s.
 * Bob sells 10 WCOIN for GEM in block 7990, then Alice sells 100 WCOIN for 0.9 USDT in block 8000.
 * The MasterChef pays 0.001 GEM a block: 60 % to the P2 farm (10 of its 100 liquidity tokens
 * staked), 40 % to the P3 farm, nothing to the P1 farm.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { encodeAbiParameters, toEventSelector } from 'viem';

const C = vi.hoisted(() => {
  const pad = (prefix: string) => `0x${prefix.padEnd(40, '0')}`;
  const WCOIN = pad('c01');
  const USDT = pad('5d');
  const GEM = pad('9e3');
  const OTH = pad('07');
  const XYZ = pad('0f2');
  const P1 = pad('a1');
  const P2 = pad('a2');
  const P3 = pad('a3');
  const P4 = pad('a4');
  const MC = pad('c4ef');
  const E18 = 10n ** 18n;
  const token = (address: string, symbol: string, name: string, decimals: number) => ({
    address,
    symbol,
    name,
    decimals,
  });
  const tokens: Record<string, ReturnType<typeof token>> = {
    [WCOIN]: token(WCOIN, 'WCOIN', 'Wrapped Coin', 18),
    [USDT]: token(USDT, 'USDT', 'Tether', 6),
    [GEM]: token(GEM, 'GEM', 'Gem', 18),
    [OTH]: token(OTH, 'OTH', 'Other', 18),
    [XYZ]: token(XYZ, 'XYZ', 'Xyz', 18),
  };
  // the node's view now: [token0, token1, reserve0, reserve1]
  const pools: Record<string, [string, string, bigint, bigint]> = {
    [P1]: [WCOIN, USDT, 1100n * E18, 9_100_000n],
    [P2]: [WCOIN, GEM, 510n * E18, 49_020n * E18],
    [P3]: [OTH, XYZ, 5n * E18, 7n * E18],
    [P4]: [WCOIN, XYZ, 3n * E18, 4n * E18],
  };
  // the MasterChef's farms: liquidity token, allocation points, staked liquidity tokens
  const farms: Array<[string, bigint, bigint]> = [
    [P2, 60n, 10n * E18],
    [P3, 40n, 5n * E18],
    [P1, 0n, E18],
  ];
  const config = {
    currency: { name: 'Coin', symbol: 'COIN', decimals: 18 },
    network: { name: 'Testnet', slug: 'testnet', chainId: 999, blockTime: 20 },
    dex: {
      enabled: true,
      router: pad('7007e7'),
      masterChef: MC,
      factory: pad('fac'),
      wrappedNative: { address: WCOIN, symbol: 'WCOIN' },
      rewardToken: { address: GEM, symbol: 'GEM' },
      tokens: { usdt: { address: USDT, symbol: 'USDT' }, gem: { address: GEM, symbol: 'GEM' } },
      lpTokens: {
        a: { address: P1, token0: 'WCOIN', token1: 'USDT' },
        b: { address: P2, token0: 'WCOIN', token1: 'GEM' },
        // blacklisted: getLPAddresses() leaves it out
        c: { address: P4, token0: 'WCOIN', token1: 'XYZ' },
      },
    },
  };
  return { pad, WCOIN, USDT, GEM, OTH, XYZ, P1, P2, P3, P4, MC, E18, tokens, pools, farms, config };
});

vi.mock('@/lib/config', async (original) => ({
  ...(await original<typeof import('@/lib/config')>()),
  loadConfig: () => C.config,
  readConfig: () => C.config,
  getCurrencySymbol: () => 'COIN',
  getCurrencyName: () => 'Coin',
  getNetworkName: () => 'Testnet',
  getNetworkSlug: () => 'testnet',
  getChainId: () => 999,
  getWrappedNativeSymbol: () => 'WCOIN',
}));
vi.mock('@/lib/dex/cache-service', () => ({
  getLPAddresses: async () => [C.P1, C.P2, C.P3],
  getCachedTokenInfo: async (address: string) => C.tokens[address.toLowerCase()] ?? null,
  getCachedPoolInfo: async (address: string) => {
    const pool = C.pools[address.toLowerCase()];
    if (!pool) return null;
    const [token0, token1, reserve0, reserve1] = pool;
    return {
      address: address.toLowerCase(),
      token0: C.tokens[token0],
      token1: C.tokens[token1],
      reserve0: reserve0.toString(),
      reserve1: reserve1.toString(),
      totalSupply: (100n * C.E18).toString(),
    };
  },
  getTokenLogos: async () => new Map(),
  getWrappedNativeAddress: () => C.WCOIN,
}));
vi.mock('@/lib/supply', () => ({ calculateTotalSupply: async () => 1_000_000 }));
vi.mock('@/lib/web3/provider', () => ({
  // the contracts' view functions, as the node would answer them
  callContract: async (
    _abi: unknown,
    address: string,
    functionName: string,
    args: unknown[] = []
  ) => {
    if (address.toLowerCase() === C.MC) {
      if (functionName === 'rewardPerBlock') return C.E18 / 1000n;
      if (functionName === 'totalAllocPoint') return 100n;
      if (functionName === 'poolLength') return BigInt(C.farms.length);
      if (functionName === 'poolInfo') {
        const [lpToken, allocPoint, totalStaked] = C.farms[Number(args[0])];
        return Object.assign([lpToken, allocPoint, 0n, 0n, totalStaked], {
          lpToken,
          allocPoint,
          totalStaked,
        });
      }
    }
    const pool = C.pools[address.toLowerCase()];
    const token = C.tokens[address.toLowerCase()];
    if (pool && functionName === 'getReserves') return [pool[2], pool[3]];
    if (pool && functionName === 'token0') return pool[0];
    if (pool && functionName === 'token1') return pool[1];
    if (token && functionName === 'symbol') return token.symbol;
    if (token && functionName === 'decimals') return token.decimals;
    if (functionName === 'totalSupply') return 1_000_000n * C.E18;
    throw new Error(`no answer for ${functionName} of ${address}`);
  },
  getClient: () => {
    throw new Error('no node in this test');
  },
}));

import { Block, InternalTransaction, Log, Transaction } from '@/models/index';
import {
  clearMarketCache,
  farmAprs,
  marketPool,
  marketSnapshot,
  poolCandles,
  poolTrades,
  poolWindows,
  tokenUsd,
  tvlHistory,
} from '@/lib/dex/market';
import { GET as chartGet } from '@/app/api/dex/chart/[pair]/route';
import { GET as cmcSummaryGet } from '@/app/api/dex/cmc/summary/route';
import { GET as cmcTickerGet } from '@/app/api/dex/cmc/ticker/route';
import { GET as cmcTradesGet } from '@/app/api/dex/cmc/trades/[pair]/route';
import { GET as historicalGet } from '@/app/api/dex/defillama/historical/route';
import { GET as defillamaPoolsGet } from '@/app/api/dex/defillama/pools/route';
import { GET as defillamaTvlGet } from '@/app/api/dex/defillama/tvl/route';
import { GET as farmsGet } from '@/app/api/dex/farms/route';
import { GET as geckoPoolsGet } from '@/app/api/dex/geckoterminal/pools/route';
import { GET as geckoTradesGet } from '@/app/api/dex/geckoterminal/trades/[pool]/route';
import { GET as geckoOhlcvGet } from '@/app/api/dex/geckoterminal/ohlcv/[pool]/route';
import { GET as cmcOrderbookGet } from '@/app/api/dex/cmc/orderbook/[pair]/route';
import { RATE_LIMITS } from '@/lib/security/rate-limits';

const { WCOIN, GEM, P1, P2, P3, E18, pad } = C;
const ALICE = pad('a11ce');
const BOB = pad('b0b');
const T0 = 1_699_999_200; // a whole hour
const at = (block: number) => T0 + block * 20;
const NOW = T0 + 163_600;
const txHash = (n: number) => `0x${`7${n}`.padEnd(64, '0')}`;
const blockHash = (n: number) => `0x${`b${n}`.padEnd(64, '0')}`;
const word = (address: string) => `0x${address.slice(2).padStart(64, '0')}`;
const SYNC_256 = toEventSelector('Sync(uint256,uint256)');
const SYNC_112 = toEventSelector('Sync(uint112,uint112)');
const SWAP = toEventSelector('Swap(address,uint256,uint256,uint256,uint256,address)');
const uints = (...values: bigint[]) =>
  encodeAbiParameters(
    values.map(() => ({ type: 'uint256' })),
    values
  );

/** The coin's USD price now: 9.1 USDT for 1,100 WCOIN. */
const nativeNow = 9.1 / 1100;

let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(), { autoIndex: false, autoCreate: false });
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  await mongoose.connection.db?.dropDatabase();
  clearMarketCache();
  vi.spyOn(Date, 'now').mockReturnValue(NOW * 1000);
  await Block.collection.insertMany(
    [50, 100, 200, 300, 7990, 8000, 8180].map((number) => ({
      number,
      hash: blockHash(number),
      timestamp: at(number),
    }))
  );
  await Transaction.collection.insertMany([
    { hash: txHash(2), blockNumber: 7990, from: BOB, to: C.config.dex.router, timestamp: at(7990) },
    {
      hash: txHash(1),
      blockNumber: 8000,
      from: ALICE,
      to: C.config.dex.router,
      timestamp: at(8000),
    },
  ]);
  // the factory created P1 in block 50
  await InternalTransaction.collection.insertOne({
    transactionHash: txHash(50),
    index: 1,
    blockNumber: 50,
    timestamp: at(50),
    createdContract: P1,
    reverted: false,
  });
  const log = (
    address: string,
    block: number,
    logIndex: number,
    topics: string[],
    data: string,
    tx = 100 + block
  ) => ({
    address,
    blockNumber: block,
    blockHash: blockHash(block),
    transactionHash: txHash(tx),
    transactionIndex: 0,
    logIndex,
    topics,
    data,
    timestamp: at(block),
  });
  await Log.collection.insertMany([
    log(P1, 100, 0, [SYNC_256], uints(1000n * E18, 10_000_000n)),
    log(P2, 200, 0, [SYNC_112], uints(500n * E18, 50_000n * E18)),
    log(P3, 300, 0, [SYNC_256], uints(5n * E18, 7n * E18)),
    // Bob: 10 WCOIN in, 980 GEM out
    log(P2, 7990, 0, [SYNC_112], uints(510n * E18, 49_020n * E18), 2),
    log(
      P2,
      7990,
      1,
      [SWAP, word(C.config.dex.router), word(BOB)],
      uints(10n * E18, 0n, 0n, 980n * E18),
      2
    ),
    // Alice: 100 WCOIN in, 0.9 USDT out
    log(P1, 8000, 0, [SYNC_256], uints(1100n * E18, 9_100_000n), 1),
    log(
      P1,
      8000,
      1,
      [SWAP, word(C.config.dex.router), word(ALICE)],
      uints(100n * E18, 0n, 0n, 900_000n),
      1
    ),
  ]);
});

afterEach(() => vi.restoreAllMocks());

async function pool(address: string) {
  const found = await marketPool(address);
  if (!found) throw new Error(`no pool ${address}`);
  return found;
}

describe('market snapshot', () => {
  it('prices the coin in its stablecoin pool and values each pool from its anchor side', async () => {
    const snapshot = await marketSnapshot();
    expect(snapshot.nativeUsd).toBeCloseTo(nativeNow, 12);
    const [p1, p2, p3] = [await pool(P1), await pool(P2), await pool(P3)];
    expect(p1.anchor).toBe(1); // the stablecoin side
    expect(p1.usd0).toBeCloseTo(nativeNow, 12);
    expect(p1.usd1).toBe(1);
    expect(p1.tvlUsd).toBeCloseTo(18.2, 9);
    expect(p2.anchor).toBe(0); // the coin's side
    expect(p2.usd1).toBeCloseTo((nativeNow * 510) / 49_020, 12);
    expect(p2.tvlUsd).toBeCloseTo(2 * 510 * nativeNow, 9);
    // neither side has a price: nothing is made up
    expect(p3.anchor).toBeNull();
    expect([p3.usd0, p3.usd1, p3.tvlUsd]).toEqual([null, null, null]);
  });
});

describe('trades', () => {
  it('names the transaction sender and values a trade at the prices of its time', async () => {
    const [bob] = await poolTrades(await pool(P2));
    expect(bob.trader).toBe(BOB);
    // the coin was worth 0.01 USDT before Alice's trade, not today's price
    expect(bob.valueUsd).toBeCloseTo(10 * 0.01, 12);
    const [alice] = await poolTrades(await pool(P1));
    expect(alice).toMatchObject({ trader: ALICE, transactionHash: txHash(1), logIndex: 1 });
    expect(alice.valueUsd).toBeCloseTo(0.9, 12);
  });
});

describe('periods', () => {
  it('counts the trades of each period and the change since the reserves before them', async () => {
    const windows = await poolWindows(await pool(P1), NOW);
    expect(windows.h24).toMatchObject({
      trades: 1,
      buys0: 0,
      sells0: 1,
      buyers0: 0,
      sellers0: 1,
      traders: [ALICE],
      volume0: 100,
    });
    expect(windows.h24.volume1).toBeCloseTo(0.9, 12);
    expect(windows.h24.volumeUsd).toBeCloseTo(0.9, 12);
    expect(windows.h24.open).toBeCloseTo(0.01, 12);
    expect(windows.h24.high).toBeCloseTo(0.01, 12);
    expect(windows.h24.low).toBeCloseTo(nativeNow, 12);
    expect(windows.h24.priceChange).toBeCloseTo((nativeNow / 0.01 - 1) * 100, 9);
    expect(windows.h24.usdChange0).toBeCloseTo((nativeNow / 0.01 - 1) * 100, 9);
    expect(windows.h24.usdChange1).toBeCloseTo(0, 9);
    // the trade one hour ago is in the hour, and the hour opens before it
    expect(windows.h1.trades).toBe(1);
    expect(windows.h1.open).toBeCloseTo(0.01, 12);
    expect(windows.m30).toMatchObject({ trades: 0, volumeUsd: 0, priceChange: 0 });

    const gem = (await poolWindows(await pool(P2), NOW)).h24;
    expect(gem.volumeUsd).toBeCloseTo(0.1, 12);
    expect(gem.priceChange).toBeCloseTo((49_020 / 510 / 100 - 1) * 100, 9);
    // the coin's USD price fell with Alice's trade in the other pool
    expect(gem.usdChange0).toBeCloseTo((nativeNow / 0.01 - 1) * 100, 9);
  });
});

describe('candles', () => {
  it('opens each period at the rate in force, keeps quiet periods flat and closes at the rate now', async () => {
    const candles = await poolCandles(await pool(P1), 3600, 3, NOW);
    expect(candles.map((candle) => candle.time)).toEqual([
      T0 + 154_800,
      T0 + 158_400,
      T0 + 162_000,
    ]);
    expect(candles[0]).toMatchObject({
      open: 0.01,
      high: 0.01,
      low: 0.01,
      close: 0.01,
      volume0: 0,
    });
    expect(candles[1].open).toBeCloseTo(0.01, 12);
    expect(candles[1].high).toBeCloseTo(0.01, 12);
    expect(candles[1].low).toBeCloseTo(nativeNow, 12);
    expect(candles[1].close).toBeCloseTo(nativeNow, 12);
    expect(candles[1]).toMatchObject({ volume0: 100 });
    expect(candles[1].volumeUsd).toBeCloseTo(0.9, 12);
    expect(candles[2].open).toBeCloseTo(nativeNow, 12);
    expect(candles[2].close).toBeCloseTo(nativeNow, 12);
  });

  it('leaves out the periods before the pool had reserves', async () => {
    const candles = await poolCandles(await pool(P1), 86_400, 5, NOW);
    expect(candles.every((candle) => candle.time + 86_400 > at(100))).toBe(true);
    expect(candles.length).toBeLessThan(5);
  });
});

describe('TVL history', () => {
  it('values the pools at 00:00 UTC of each day with the reserves and prices then', async () => {
    const history = await tvlHistory(3, NOW);
    const today = Math.floor(NOW / 86_400) * 86_400;
    expect(history.map((point) => point.date)).toEqual([
      today - 2 * 86_400,
      today - 86_400,
      today,
      NOW,
    ]);
    // no pool yet; then P1 20 + P2 2 × 500 × 0.01; now after the trades
    expect(history[0].tvlUsd).toBe(0);
    expect(history[1].tvlUsd).toBeCloseTo(30, 9);
    expect(history[2].tvlUsd).toBeCloseTo(30, 9);
    expect(history[3].tvlUsd).toBeCloseTo(18.2 + 1020 * nativeNow, 9);
  });
});

describe('DEX APIs', () => {
  const request = (path: string) =>
    new NextRequest(`https://explorer.example${path}`, {
      headers: { 'x-client-ip': '203.0.113.9' },
    });
  const call = async <P>(
    handler: (request: NextRequest, context: { params: Promise<P> }) => Promise<Response>,
    path: string,
    params: P
  ) => {
    const response = await handler(request(path), { params: Promise.resolve(params) });
    return { status: response.status, body: await response.json() };
  };

  it('chart: the pairs API price (the stablecoin in coins), the same answer every time', async () => {
    const path = `/api/dex/chart/${P1}?timeframe=1h&count=3`;
    const first = await call(chartGet, path, { pair: P1 });
    const second = await call(chartGet, path, { pair: P1 });
    expect(first.status).toBe(200);
    expect(second.body).toEqual(first.body);
    const { candles, last24h, price } = first.body.data;
    expect(price).toBeCloseTo(1 / nativeNow, 9);
    expect(candles[0]).toMatchObject({ open: 100, high: 100, low: 100, close: 100, volume: 0 });
    expect(candles[1].open).toBeCloseTo(100, 9);
    expect(candles[1].high).toBeCloseTo(1 / nativeNow, 9);
    expect(candles[1].low).toBeCloseTo(100, 9);
    expect(candles[1].volume).toBeCloseTo(0.9, 12);
    expect(last24h.change).toBeCloseTo((1 / nativeNow / 100 - 1) * 100, 9);
    expect(last24h.high).toBeCloseTo(1 / nativeNow, 9);
    expect(last24h.low).toBeCloseTo(100, 9);
    expect(last24h.trades).toBe(1);
  });

  it('CoinMarketCap: the 24-hour volume, change, high and low come from the trades', async () => {
    const summary = await (await cmcSummaryGet(request('/api/dex/cmc/summary'))).json();
    const pair = summary.COIN_USDT;
    expect(pair.last_price).toBeCloseTo(nativeNow, 12);
    expect(pair.lowest_ask).toBeCloseTo(nativeNow / 0.997, 12);
    expect(pair.highest_bid).toBeCloseTo(nativeNow * 0.997, 12);
    expect(pair.base_volume).toBe(100);
    expect(pair.quote_volume).toBeCloseTo(0.9, 12);
    expect(pair.price_change_percent_24h).toBeCloseTo((nativeNow / 0.01 - 1) * 100, 9);
    expect(pair.highest_price_24h).toBeCloseTo(0.01, 12);
    expect(pair.lowest_price_24h).toBeCloseTo(nativeNow, 12);

    // the blacklisted pair of dex.lpTokens is in no answer
    expect(Object.keys(summary).sort()).toEqual(['COIN_GEM', 'COIN_USDT']);

    const ticker = await (await cmcTickerGet(request('/api/dex/cmc/ticker'))).json();
    expect(Object.keys(ticker).sort()).toEqual(['COIN_GEM', 'COIN_USDT']);
    expect(ticker.COIN_GEM).toMatchObject({
      base_id: WCOIN,
      base_name: 'Coin',
      quote_id: GEM,
      quote_name: 'Gem',
      base_volume: '10',
      quote_volume: '980',
    });
  });

  it('CoinMarketCap trades: one per Swap event, either way round', async () => {
    const forward = await cmcTradesGet(request('/api/dex/cmc/trades/COIN_USDT'), {
      params: Promise.resolve({ pair: 'COIN_USDT' }),
    });
    const [sell] = await forward.json();
    expect(sell).toMatchObject({
      trade_id: `${txHash(1)}-1`,
      base_volume: '100',
      timestamp: at(8000),
      type: 'sell',
    });
    expect(Number(sell.price)).toBeCloseTo(0.009, 12);
    const reverse = await cmcTradesGet(request('/api/dex/cmc/trades/USDT_COIN'), {
      params: Promise.resolve({ pair: 'USDT_COIN' }),
    });
    const [buy] = await reverse.json();
    expect(buy).toMatchObject({ quote_volume: '100', type: 'buy' });
    expect(Number(buy.price)).toBeCloseTo(100 / 0.9, 9);
  });

  it('CoinMarketCap order book: bids below the pool price, asks above it', async () => {
    const response = await cmcOrderbookGet(request('/api/dex/cmc/orderbook/COIN_USDT'), {
      params: Promise.resolve({ pair: 'COIN_USDT' }),
    });
    const { bids, asks } = (await response.json()) as { bids: string[][]; asks: string[][] };
    expect(bids).toHaveLength(6);
    expect(asks).toHaveLength(6);
    expect(bids.every(([price]) => Number(price) < nativeNow)).toBe(true);
    expect(asks.every(([price]) => Number(price) > nativeNow)).toBe(true);
    // the best bid and ask are the nearest to the price
    expect(Number(bids[0][0])).toBeGreaterThan(Number(bids[5][0]));
    expect(Number(asks[0][0])).toBeLessThan(Number(asks[5][0]));
  });

  it('DefiLlama history: the daily TVL from past reserves, the same every time', async () => {
    const first = await (await historicalGet(request('/api/dex/defillama/historical'))).json();
    const second = await (await historicalGet(request('/api/dex/defillama/historical'))).json();
    expect(second).toEqual(first);
    const points = first.chainTvls.Testnet.tvl as Array<{
      date: number;
      totalLiquidityUSD: number;
    }>;
    expect(points).toHaveLength(31);
    expect(points.slice(0, 28).every((point) => point.totalLiquidityUSD === 0)).toBe(true);
    expect(points[28].totalLiquidityUSD).toBeCloseTo(30, 9);
    expect(points[29].totalLiquidityUSD).toBeCloseTo(30, 9);
    expect(points[30]).toMatchObject({ date: NOW });
    expect(first.tvl).toBeCloseTo(18.2 + 1020 * nativeNow, 9);
  });

  it('GeckoTerminal pools: prices, changes, trades and creation from the chain; null when unknown', async () => {
    const { data } = await (await geckoPoolsGet(request('/api/dex/geckoterminal/pools'))).json();
    expect(
      data.map((item: { attributes: { address: string } }) => item.attributes.address)
    ).toEqual([P1, P2, P3]);
    const p1 = data[0].attributes;
    expect(p1).toMatchObject({
      name: 'COIN/USDT',
      quote_token_price_usd: '1',
      base_token_price_native_currency: '1',
      pool_created_at: new Date(at(50) * 1000).toISOString(),
      reserve_in_usd: '18.20',
      pool_fee_percentage: '0.3',
    });
    expect(Number(p1.base_token_price_usd)).toBeCloseTo(nativeNow, 12);
    expect(Number(p1.base_token_price_quote_token)).toBeCloseTo(nativeNow, 12);
    expect(p1.price_change_percentage.h24).toBe(((nativeNow / 0.01 - 1) * 100).toFixed(2));
    expect(p1.price_change_percentage.m30).toBe('0.00');
    expect(p1.transactions.h24).toEqual({ buys: 0, sells: 1, buyers: 0, sellers: 1 });
    expect(p1.volume_usd.h24).toBe('0.90');
    const p3 = data[2].attributes;
    expect([p3.reserve_in_usd, p3.base_token_price_usd, p3.volume_usd.h24]).toEqual([
      null,
      null,
      null,
    ]);
    expect(p3.pool_created_at).toBeNull();
  });

  it('GeckoTerminal trades: the sender and the USD value at the time of the trade', async () => {
    const response = await geckoTradesGet(request(`/api/dex/geckoterminal/trades/${P2}`), {
      params: Promise.resolve({ pool: P2 }),
    });
    const [trade] = (await response.json()).data;
    expect(trade.attributes).toMatchObject({
      tx_from_address: BOB,
      kind: 'sell',
      from_token_address: WCOIN,
      from_token_amount: '10',
      to_token_address: GEM,
      to_token_amount: '980',
      block_timestamp: new Date(at(7990) * 1000).toISOString(),
    });
    expect(Number(trade.attributes.volume_in_usd)).toBeCloseTo(0.1, 12);
    expect(Number(trade.attributes.price_from_in_usd)).toBeCloseTo(0.01, 12);
  });

  it('GeckoTerminal OHLCV in USD: each candle with the USD price of its quote token then', async () => {
    const response = await geckoOhlcvGet(
      request(`/api/dex/geckoterminal/ohlcv/${P2}?timeframe=hour&limit=3`),
      { params: Promise.resolve({ pool: P2 }) }
    );
    const list = (await response.json()).data.attributes.ohlcv_list as number[][];
    expect(list.map((candle) => candle[0])).toEqual([T0 + 154_800, T0 + 158_400, T0 + 162_000]);
    // the coin in USD: 0.01 before the trades, the price now after them
    expect(list[0][4]).toBeCloseTo(0.01, 12);
    expect(list[1][4]).toBeCloseTo(nativeNow, 12);
    expect(list[1][5]).toBeCloseTo(0.1, 12);
    expect(list[2][4]).toBeCloseTo(nativeNow, 12);
  });

  it('rate limit: each feed answers a client its minute of requests, then refuses in its own format', async () => {
    const from = (ip: string, path: string) =>
      new NextRequest(`https://explorer.example${path}`, { headers: { 'x-client-ip': ip } });
    const feeds: Array<{
      handler: (request: NextRequest) => Promise<Response>;
      path: string;
      refusal: unknown;
    }> = [
      {
        handler: geckoPoolsGet,
        path: '/api/dex/geckoterminal/pools',
        refusal: { errors: [{ status: '429', title: 'Rate limit exceeded' }] },
      },
      {
        handler: cmcSummaryGet,
        path: '/api/dex/cmc/summary',
        refusal: { error: 'Rate limit exceeded', retryAfter: expect.any(Number) },
      },
      {
        handler: defillamaTvlGet,
        path: '/api/dex/defillama/tvl',
        refusal: { error: 'Rate limit exceeded', retryAfter: expect.any(Number) },
      },
    ];
    // the clock stands still in these tests, so no request comes back to a client during them
    for (const [index, { handler, path, refusal }] of feeds.entries()) {
      const client = `203.0.113.${50 + index}`;
      for (let i = 0; i < RATE_LIMITS.api.perMinute; i++) {
        expect((await handler(from(client, path))).status).toBe(200);
      }
      const refused = await handler(from(client, path));
      expect(refused.status).toBe(429);
      expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);
      expect(await refused.json()).toEqual(refusal);
      // the limit is per client: another one is still answered
      expect((await handler(from('203.0.113.60', path))).status).toBe(200);
    }
  });
});

describe('farms', () => {
  it("give each farm's reward APR: a year of its rewards over the value staked in it", async () => {
    const [p2, gemUsd] = await Promise.all([marketPool(P2), tokenUsd(GEM)]);
    // 0.001 GEM a block, a block every 20 s (config.json), 60 % of the rewards; 10 of the pool's
    // 100 liquidity tokens are staked
    const yearlyUsd = 0.001 * (31_536_000 / 20) * gemUsd! * 0.6;
    const stakedUsd = 0.1 * p2!.tvlUsd!;
    const farms = await farmAprs();
    expect(farms.map((farm) => [farm.pid, farm.lpToken])).toEqual([
      [0, P2],
      [1, P3],
      [2, C.P1],
    ]);
    expect(farms[0].apr).toBeCloseTo((yearlyUsd / stakedUsd) * 100, 9);
    expect(farms[0].apr).toBeCloseTo(9.65, 2);
    // nothing in the P3 pool has a USD price
    expect(farms[1].apr).toBeNull();
    // the P1 farm has no share of the rewards
    expect(farms[2].apr).toBe(0);
  });

  it('come out of /api/dex/farms; the DefiLlama pools give the same reward APY', async () => {
    const farms = await farmAprs();
    const response = await farmsGet(
      new NextRequest('https://explorer.example/api/dex/farms', {
        headers: { 'x-client-ip': '203.0.113.10' },
      })
    );
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual(farms);

    const pools = await defillamaPoolsGet(
      new NextRequest('https://explorer.example/api/dex/defillama/pools', {
        headers: { 'x-client-ip': '203.0.113.10' },
      })
    );
    const { data } = await pools.json();
    const reward = new Map(
      (data as Array<{ pool: string; apyReward: number | null }>).map((pool) => [
        pool.pool,
        pool.apyReward,
      ])
    );
    expect(reward.get(`testnet-${P2}`)).toBeCloseTo(farms[0].apr!, 9);
    expect(reward.get(`testnet-${C.P1}`)).toBe(0);
  });
});
