/**
 * The chain figures of the home page and /stats (lib/stats.ts, /api/stats), the gas tracker
 * (/api/stats/gas) and the event logs of the transaction API: real figures from the stored data,
 * null where it gives none (until 2026-12 they fell back to 13 s blocks, zero hashrate and gas
 * price, a fixed 1 gwei gas price and an always empty list of logs). mongodb-memory-server; the
 * node is a stand-in.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { MongoMemoryServer } from 'mongodb-memory-server';

const node = vi.hoisted(() => ({ gasPrice: '0x77359400' as string | null })); // 2 gwei
vi.mock('@/lib/web3/provider', async (original) => ({
  ...(await original<typeof import('@/lib/web3/provider')>()),
  getClient: () => ({
    getBlock: async () => ({ number: 30n, baseFeePerGas: null, transactions: [] }),
    request: async ({ method }: { method: string }) => {
      if (method === 'eth_gasPrice' && node.gasPrice) return node.gasPrice;
      throw new Error(`no answer for ${method}`);
    },
  }),
}));
vi.mock('@/lib/supply', () => ({ calculateTotalSupply: async () => 1_000_000 }));

import { Account, Block, Log, ScanProgress, Transaction } from '@/models/index';
import { clearChainStatsCache, getChainStats } from '@/lib/stats';
import { GET as statsGet } from '@/app/api/stats/route';
import { GET as gasGet } from '@/app/api/stats/gas/route';
import { GET as txGet } from '@/app/api/tx/[hash]/route';
import { GET as dailyGet } from '@/app/api/stats/daily/route';

const pad = (prefix: string, length = 40) => `0x${prefix.padEnd(length, '0')}`;
const MINER_A = pad('a1');
const MINER_B = pad('b2');
const T0 = 1_760_000_000;
const txHash = (n: number) => pad(`7${n}`, 64);
let ip = 0;
const request = (path: string) =>
  new NextRequest(`https://explorer.example${path}`, {
    headers: { 'x-client-ip': `198.51.100.${(ip = (ip % 250) + 1)}` },
  });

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
  clearChainStatsCache();
  node.gasPrice = '0x77359400';
});

afterEach(() => vi.restoreAllMocks());

/** Blocks 10, 11 and 12, 10 s and 12 s apart, the last two by the same miner. */
async function storeBlocks() {
  await Block.collection.insertMany([
    { number: 10, hash: pad('b10', 64), timestamp: T0, miner: MINER_A, difficulty: '1000' },
    { number: 11, hash: pad('b11', 64), timestamp: T0 + 10, miner: MINER_B, difficulty: '1100' },
    { number: 12, hash: pad('b12', 64), timestamp: T0 + 22, miner: MINER_B, difficulty: '2200' },
  ]);
}

describe('chain figures', () => {
  it('are null when the database has nothing to give, not 13 s or 0', async () => {
    const stats = await getChainStats();
    expect(stats).toMatchObject({
      latestBlock: null,
      avgBlockTime: null,
      networkHashrate: null,
      networkDifficulty: null,
      avgTransactionFee: null,
      activeMiners: null,
      // without the richlist there are no balances to count holders from
      activeAddresses: null,
      lastBlockTimestamp: null,
    });
  });

  it('come from the stored blocks, transactions and balances', async () => {
    await storeBlocks();
    await Transaction.collection.insertMany([
      { hash: txHash(1), blockNumber: 11, gasPrice: '1000000000' },
      { hash: txHash(2), blockNumber: 12, gasPrice: '3000000000' },
    ]);
    await Account.collection.insertMany([
      { address: MINER_A, balance: '5' },
      { address: MINER_B, balance: '7' },
      // seen by the richlist, but holding nothing
      { address: pad('c3'), balance: '0' },
    ]);
    const stats = await getChainStats();
    expect(stats).toMatchObject({
      latestBlock: 12,
      // 22 s over two blocks
      avgBlockTime: '11.00',
      networkDifficulty: '2.20 KH',
      networkHashrate: '200.00 H/s',
      avgTransactionFee: '2',
      activeMiners: 2,
      activeAddresses: 2,
      totalSupply: 1_000_000,
      lastBlockTimestamp: T0 + 22,
    });
  });

  it('/api/stats gives them with the gas unit, null stays null', async () => {
    await storeBlocks();
    const enhanced = await (await statsGet(request('/api/stats?enhanced=true'))).json();
    expect(enhanced).toMatchObject({
      latestBlock: 12,
      avgBlockTime: '11.00',
      activeMiners: 2,
      avgGasPrice: null,
      avgTransactionFee: null,
    });
  });
});

describe('gas tracker', () => {
  it("gives the node's suggested price when there is no transaction to measure", async () => {
    const body = await (await gasGet(request('/api/stats/gas'))).json();
    for (const tier of ['slow', 'standard', 'fast', 'instant']) {
      expect(body[tier]).toMatch(/^2\.0 /);
    }
  });

  it('takes the percentiles of the stored gas prices when there are some', async () => {
    // past the route's own cache of the previous answer
    const later = Date.now() + 3_600_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    await Transaction.collection.insertMany(
      Array.from({ length: 20 }, (_, i) => ({
        hash: txHash(100 + i),
        blockNumber: 100 + i,
        gasPrice: String((i + 1) * 1_000_000_000),
      }))
    );
    const body = await (await gasGet(request('/api/stats/gas'))).json();
    expect(body.slow).toMatch(/^2\.0 /);
    expect(body.standard).toMatch(/^10\.0 /);
    expect(body.instant).toMatch(/^19\.0 /);
  });
});

describe('the logs of the transaction API', () => {
  const tx = async () =>
    (
      await txGet(request(`/api/tx/${txHash(1)}`), {
        params: Promise.resolve({ hash: txHash(1) }),
      })
    ).json();

  beforeEach(async () => {
    await storeBlocks();
    await Transaction.collection.insertOne({
      hash: txHash(1),
      blockNumber: 12,
      blockHash: pad('b12', 64),
      transactionIndex: 0,
      from: MINER_A,
      to: MINER_B,
      value: '0',
      input: '0x',
      gas: 21000,
      gasUsed: 21000,
      gasPrice: '1000000000',
      status: 1,
      timestamp: T0 + 22,
    });
  });

  it('are not known while the log index has not reached the block', async () => {
    await ScanProgress.collection.insertOne({ scanType: 'logs', lastScannedBlock: 11 });
    expect((await tx()).logs).toBeNull();
  });

  it('are none once the index has passed the block without logs for it', async () => {
    await ScanProgress.collection.insertOne({ scanType: 'logs', lastScannedBlock: 12 });
    expect((await tx()).logs).toEqual([]);
  });

  it('are the indexed logs, in order', async () => {
    await ScanProgress.collection.insertOne({ scanType: 'logs', lastScannedBlock: 12 });
    const log = (logIndex: number) => ({
      address: MINER_B,
      blockNumber: 12,
      blockHash: pad('b12', 64),
      transactionHash: txHash(1),
      transactionIndex: 0,
      logIndex,
      topics: [pad(`e${logIndex}`, 64)],
      data: '0x01',
      timestamp: T0 + 22,
    });
    await Log.collection.insertMany([log(3), log(1)]);
    const { logs } = await tx();
    expect(logs.map((entry: { logIndex: number }) => entry.logIndex)).toEqual([1, 3]);
    expect(logs[0]).toMatchObject({ address: MINER_B, data: '0x01', topics: [pad('e1', 64)] });
  });
});

describe('daily statistics', () => {
  it('count UTC days; a day without transactions has no gas price', async () => {
    const today = Math.floor(Date.now() / 1000 / 86_400) * 86_400;
    await Block.collection.insertMany([
      { number: 1, hash: pad('d1', 64), timestamp: today - 1800, miner: MINER_A },
      { number: 2, hash: pad('d2', 64), timestamp: today + 1800, miner: MINER_A },
    ]);
    await Transaction.collection.insertMany([
      // yesterday 23:30 UTC: a contract creation (no `to`)
      { hash: txHash(1), from: MINER_A, to: null, gasPrice: '4000000000', timestamp: today - 1800 },
      // today 00:30 UTC
      {
        hash: txHash(2),
        from: MINER_A,
        to: MINER_B,
        gasPrice: '2000000000',
        timestamp: today + 1800,
      },
    ]);
    const { stats } = await (await dailyGet(request('/api/stats/daily?period=7d'))).json();
    const [dayBefore, yesterday, todayStats] = stats.slice(-3);
    expect(todayStats).toMatchObject({
      date: new Date(today * 1000).toISOString().slice(0, 10),
      transactions: 1,
      blocks: 1,
      avgGasPrice: 2,
      activeAddresses: 2,
    });
    expect(yesterday).toMatchObject({ transactions: 1, avgGasPrice: 4, activeAddresses: 1 });
    expect(dayBefore).toMatchObject({ transactions: 0, blocks: 0, avgGasPrice: null });
  });
});
