/**
 * The node adapter of the sync (lib/sync/chain-node.ts) against a fake JSON-RPC node: null only
 * when the node answers that it has no such block or receipt; a request that got no answer, or an
 * error the node answered, is thrown (until 2026-12-13 both were null, and a receipt lost to a
 * node restart was stored as "status unknown" for good).
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createChainNode } from '@/lib/sync/chain-node';
import { resetClient } from '@/lib/web3/provider';

type Reply = { result?: unknown; error?: { code: number; message: string } };

const HASH = '0x' + 'a'.repeat(64);
const BLOCK = {
  number: '0xa',
  hash: '0x' + '1'.repeat(64),
  parentHash: '0x' + '2'.repeat(64),
  receiptsRoot: '0x' + '3'.repeat(64),
  stateRoot: '0x' + '4'.repeat(64),
  transactionsRoot: '0x' + '5'.repeat(64),
  sha3Uncles: '0x' + '6'.repeat(64),
  mixHash: '0x' + '7'.repeat(64),
  logsBloom: '0x' + '0'.repeat(512),
  miner: '0x' + 'c'.repeat(40),
  difficulty: '0x1',
  totalDifficulty: '0xa',
  extraData: '0x',
  size: '0x200',
  gasLimit: '0x7a1200',
  gasUsed: '0x0',
  timestamp: '0x5f5e100',
  nonce: '0x0000000000000000',
  transactions: [],
  uncles: [],
};

let answer: (method: string, params: unknown[]) => Reply = () => ({ result: null });
let server: http.Server;
let url = '';
const savedUrl = process.env.WEB3_PROVIDER_URL;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const call = JSON.parse(raw) as { id: number; method: string; params?: unknown[] };
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({ jsonrpc: '2.0', id: call.id, ...answer(call.method, call.params ?? []) })
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  if (savedUrl === undefined) delete process.env.WEB3_PROVIDER_URL;
  else process.env.WEB3_PROVIDER_URL = savedUrl;
  resetClient();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

/** A ChainNode reading from `target`. */
function nodeAt(target: string) {
  process.env.WEB3_PROVIDER_URL = target;
  resetClient();
  return createChainNode();
}

describe('createChainNode', () => {
  it('reads a header', async () => {
    answer = (method) => (method === 'eth_getBlockByNumber' ? { result: BLOCK } : { result: null });
    expect(await nodeAt(url).getBlockHeader(10)).toEqual({
      number: 10,
      hash: BLOCK.hash,
      parentHash: BLOCK.parentHash,
      receiptsRoot: BLOCK.receiptsRoot,
    });
  });

  it('is null when the node has no such block or receipt', async () => {
    answer = () => ({ result: null });
    const node = nodeAt(url);
    expect(await node.getBlock(10)).toBeNull();
    expect(await node.getBlockHeader(10)).toBeNull();
    expect(await node.getTransactionReceipt(HASH)).toBeNull();
  });

  it('throws an error the node answered', async () => {
    answer = () => ({ error: { code: -32000, message: 'database closed' } });
    const node = nodeAt(url);
    await expect(node.getBlockHeader(10)).rejects.toThrow('database closed');
    await expect(node.getTransactionReceipt(HASH)).rejects.toThrow('database closed');
  });

  it('asks the node for the block number every time', async () => {
    // viem keeps a block number for 4 s by default: the listener's 2-second poll saw a new
    // block up to 4 s late, and a node that had just gone away still answered
    let head = 10;
    let asked = 0;
    answer = (method) => {
      if (method !== 'eth_blockNumber') return { result: null };
      asked++;
      return { result: '0x' + head.toString(16) };
    };
    const node = nodeAt(url);
    expect(await node.getBlockNumber()).toBe(10);
    head = 11;
    expect(await node.getBlockNumber()).toBe(11);
    expect(asked).toBe(2);
  });

  it('throws when the node does not answer', async () => {
    const gone = http.createServer();
    await new Promise<void>((resolve) => gone.listen(0, '127.0.0.1', resolve));
    const port = (gone.address() as AddressInfo).port;
    await new Promise((resolve) => gone.close(resolve)); // nothing listens on the port any more
    const node = nodeAt(`http://127.0.0.1:${port}`);
    await expect(node.getTransactionReceipt(HASH)).rejects.toThrow();
    await expect(node.getBlockHeader(10)).rejects.toThrow();
    await expect(node.getBlock(10)).rejects.toThrow();
  }, 30_000);
});
