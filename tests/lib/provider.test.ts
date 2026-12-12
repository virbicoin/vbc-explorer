/**
 * callContract() (lib/web3/provider.ts), the one way the server calls a view function: against a
 * fake JSON-RPC node that answers eth_call by function selector.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encodeAbiParameters, parseAbiParameters, toFunctionSelector } from 'viem';
import {
  callContract,
  getClient,
  nodeGaveNoAnswer,
  nodeIsAway,
  resetClient,
} from '@/lib/web3/provider';

// viem decodes addresses with checksum capitals; callContract() gives them back in lower case
const TOKEN0 = '0xabcdef0123456789abcdef0123456789abcdef01';
const answers: Record<string, string> = {
  [toFunctionSelector('name()')]: encodeAbiParameters(parseAbiParameters('string'), ['Gold']),
  // answers that are no use: nothing, and a number where a string is expected
  [toFunctionSelector('decimals()')]: '0x',
  [toFunctionSelector('description()')]: '0x01',
  [toFunctionSelector('token0()')]: encodeAbiParameters(parseAbiParameters('address'), [TOKEN0]),
  [toFunctionSelector('getReserves()')]: encodeAbiParameters(
    parseAbiParameters('uint256, uint256'),
    [5n, 7n]
  ),
};

let node: http.Server;
let nodeUrl: string;
let previousUrl: string | undefined;
/** 'down': no request is answered (a gateway's 503); 'no calls': only eth_call is not. */
let mode: 'up' | 'down' | 'no calls' = 'up';

beforeAll(async () => {
  node = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const call = JSON.parse(raw) as { id: number; method: string; params: [{ data: string }] };
      if (mode === 'down' || (mode === 'no calls' && call.method === 'eth_call')) {
        res.statusCode = 503;
        res.end('Service Unavailable');
        return;
      }
      const result =
        call.method === 'eth_blockNumber' ? '0x10' : answers[call.params[0].data.slice(0, 10)];
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify(
          result
            ? { jsonrpc: '2.0', id: call.id, result }
            : { jsonrpc: '2.0', id: call.id, error: { code: 3, message: 'execution reverted' } }
        )
      );
    });
  });
  await new Promise<void>((resolve) => node.listen(0, '127.0.0.1', resolve));
  previousUrl = process.env.WEB3_PROVIDER_URL;
  nodeUrl = `http://127.0.0.1:${(node.address() as AddressInfo).port}`;
  process.env.WEB3_PROVIDER_URL = nodeUrl;
  resetClient();
});

afterAll(async () => {
  if (previousUrl === undefined) delete process.env.WEB3_PROVIDER_URL;
  else process.env.WEB3_PROVIDER_URL = previousUrl;
  resetClient();
  await new Promise((resolve) => node.close(resolve));
});

const ADDRESS = '0x00000000000000000000000000000000000000aa';
const ABI = [
  'function name() view returns (string)',
  'function token0() view returns (address)',
  'function getReserves() view returns (uint256 reserve0, uint256 reserve1)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function description() view returns (string)',
];

describe('callContract', () => {
  it('takes a human-readable ABI and returns one output as its value, addresses in lower case', async () => {
    expect(await callContract(ABI, ADDRESS, 'name')).toBe('Gold');
    expect(await callContract(ABI, ADDRESS, 'token0')).toBe(TOKEN0);
  });

  it('returns several outputs as an array that also carries their names', async () => {
    const reserves = await callContract(ABI, ADDRESS, 'getReserves');
    const [reserve0, reserve1] = reserves;
    expect([reserve0, reserve1]).toEqual([5n, 7n]);
    expect(reserves.reserve1).toBe(7n);
  });

  it('throws a one-line error when the call reverts', async () => {
    const error = await callContract(ABI, ADDRESS, 'symbol').catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/^symbol\(\): /);
    expect((error as Error).message).not.toContain('\n');
  });
});

describe('nodeGaveNoAnswer and nodeIsAway', () => {
  const failure = (fn: string) =>
    callContract(ABI, ADDRESS, fn).then(
      () => {
        throw new Error(`${fn}() did not fail`);
      },
      (error: unknown) => error
    );

  it('take a revert, an empty answer and one that does not decode as answers of the node', async () => {
    for (const fn of ['symbol', 'decimals', 'description']) {
      const error = await failure(fn);
      expect(nodeGaveNoAnswer(error), fn).toBe(false);
      expect(await nodeIsAway(error), fn).toBe(false);
    }
  });

  it('tell a node that is away from a call the node cannot take', async () => {
    try {
      mode = 'down';
      const away = await failure('name');
      expect(nodeGaveNoAnswer(away)).toBe(true);
      expect(await nodeIsAway(away)).toBe(true);

      // the node answers other requests: the failure is this call's
      mode = 'no calls';
      const call = await failure('name');
      expect(nodeGaveNoAnswer(call)).toBe(true);
      expect(await nodeIsAway(call)).toBe(false);
    } finally {
      mode = 'up';
    }
  }, 60_000);

  it('see a node that has just gone away as away, though it answered a block number a moment ago', async () => {
    // viem keeps a block number for 4 s: until 2026-12-13 nodeIsAway() read that copy and
    // blamed the contract for a call the node never answered
    try {
      expect(await getClient().getBlockNumber()).toBe(16n);
      mode = 'down';
      const away = await failure('name');
      expect(await nodeIsAway(away)).toBe(true);
    } finally {
      mode = 'up';
    }
  }, 60_000);

  it('see a node that refuses the connection as away', async () => {
    try {
      process.env.WEB3_PROVIDER_URL = 'http://127.0.0.1:1';
      resetClient();
      const refused = await failure('name');
      expect(nodeGaveNoAnswer(refused)).toBe(true);
      expect(await nodeIsAway(refused)).toBe(true);
    } finally {
      process.env.WEB3_PROVIDER_URL = nodeUrl;
      resetClient();
    }
  }, 60_000);
});
