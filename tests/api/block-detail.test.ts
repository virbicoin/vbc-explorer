/**
 * The block API (/api/block/[number]) reads one block from the node. The pages link a block by
 * its hash as well as by its number (latest blocks, the block list, a transaction's block hash,
 * the parent hash, search results). From 2026-01 to 2026-12 the route refused everything but
 * digits, so each of those links ended in "Block not found", and a block tag such as `latest`
 * passed the check and then failed with a 500. The node is a stand-in.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const node = vi.hoisted(() => {
  const hex = (byte: string, bytes: number) => `0x${byte.repeat(bytes)}`;
  const HASH = hex('ab', 32);
  const TX = hex('cd', 32);
  const block = {
    number: 100n,
    hash: HASH,
    parentHash: hex('11', 32),
    nonce: '0x0000000000000042',
    sha3Uncles: hex('22', 32),
    logsBloom: '0x00',
    transactionsRoot: hex('33', 32),
    stateRoot: hex('44', 32),
    receiptsRoot: hex('55', 32),
    miner: hex('a1', 20),
    difficulty: 131072n,
    totalDifficulty: 13107200n,
    extraData: '0x',
    size: 600n,
    gasLimit: 8_000_000n,
    gasUsed: 21_000n,
    timestamp: 1_700_000_000n,
    uncles: [],
    transactions: [
      {
        hash: TX,
        from: hex('b2', 20),
        to: hex('c3', 20),
        value: 5n,
        gas: 21_000n,
        gasPrice: 1_000_000_000n,
        nonce: 7,
        input: '0x',
      },
    ],
  };
  return {
    HASH,
    TX,
    block,
    pending: null as bigint | null,
    asked: [] as Array<Record<string, unknown>>,
  };
});

vi.mock('@/lib/web3/provider', async (original) => ({
  ...(await original<typeof import('@/lib/web3/provider')>()),
  getClient: () => ({
    // as viem: a block the node does not have is an error, not null
    getBlock: async (args: { blockNumber?: bigint; blockHash?: string; blockTag?: string }) => {
      node.asked.push(args);
      if (args.blockNumber === 100n) return node.block;
      if (args.blockHash?.toLowerCase() === node.HASH) return node.block;
      if (args.blockTag === 'latest') return node.block;
      // the block being built: no hash yet, and no number either on some clients
      if (args.blockTag === 'pending') return { ...node.block, number: node.pending, hash: null };
      throw new Error('block not found');
    },
    getTransactionReceipt: async () => ({ status: 'success' }),
  }),
}));

import { GET } from '@/app/api/block/[number]/route';

let ip = 0;
const blockOf = async (id: string) => {
  const response = await GET(
    new NextRequest(`https://explorer.example/api/block/${id}`, {
      headers: { 'x-client-ip': `198.51.100.${(ip = (ip % 250) + 1)}` },
    }),
    { params: Promise.resolve({ number: id }) }
  );
  return { status: response.status, body: await response.json() };
};

beforeEach(() => {
  node.asked.length = 0;
});

describe('/api/block/[number]', () => {
  it('gives a block by its number', async () => {
    const { status, body } = await blockOf('100');
    expect(status).toBe(200);
    expect(node.asked).toEqual([{ blockNumber: 100n, includeTransactions: true }]);
    expect(body.block).toMatchObject({ number: 100, hash: node.HASH, transactions: 1 });
    expect(body.transactions).toHaveLength(1);
    expect(body.transactions[0]).toMatchObject({ hash: node.TX, blockNumber: 100, status: 1 });
  });

  it('gives the same block by its hash, in either letter case', async () => {
    const lower = await blockOf(node.HASH);
    expect(lower.status).toBe(200);
    expect(node.asked).toEqual([{ blockHash: node.HASH, includeTransactions: true }]);
    expect(lower.body.block).toMatchObject({ number: 100, hash: node.HASH });

    const upper = await blockOf(`0x${node.HASH.slice(2).toUpperCase()}`);
    expect(upper.status).toBe(200);
    expect(upper.body).toEqual(lower.body);
  });

  it('gives the block a tag names', async () => {
    const { status, body } = await blockOf('latest');
    expect(status).toBe(200);
    expect(node.asked).toEqual([{ blockTag: 'latest', includeTransactions: true }]);
    expect(body.block.number).toBe(100);
  });

  it('answers 404 for a block the node does not have', async () => {
    for (const id of ['101', `0x${'ef'.repeat(32)}`, 'finalized']) {
      const { status, body } = await blockOf(id);
      expect([id, status, body]).toEqual([id, 404, { error: 'Block not found' }]);
    }
  });

  it('answers 404 for the pending block, which is not a block yet', async () => {
    for (const number of [null, 101n]) {
      node.pending = number;
      const { status, body } = await blockOf('pending');
      expect([number, status, body]).toEqual([number, 404, { error: 'Block not found' }]);
    }
  });

  it('answers 400 without asking the node for anything that is not a number, a hash or a tag', async () => {
    const short = `0x${'ab'.repeat(20)}`; // an address, not a block hash
    for (const id of ['abc', '-1', '1.5', '0x64', short, `${node.HASH}00`, '1e3', ' 100']) {
      const { status, body } = await blockOf(id);
      expect([id, status, body]).toEqual([id, 400, { error: 'Invalid block number or hash' }]);
    }
    expect(node.asked).toEqual([]);
  });
});
