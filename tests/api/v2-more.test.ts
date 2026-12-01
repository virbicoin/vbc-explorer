/**
 * Blockscout v2 routes added on 2026-12-01: top coin holders, the NFTs of an address, one NFT
 * instance's transfers and holders, raw traces, transaction stats, the quick search, the
 * verification settings, withdrawals, the backend settings and the health check, plus the
 * method names and decoded input of the transaction objects. mongodb-memory-server; the node is a
 * spy on request(), the trace source a local JSON-RPC server.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { encodeFunctionData, getAddress, parseAbi } from 'viem';
import {
  Account,
  Block,
  Contract,
  Market,
  Token,
  TokenTransfer,
  Transaction,
} from '@/models/index';
import { getClient } from '@/lib/web3/provider';
import { readConfig } from '@/lib/config';
import { apiCache } from '@/lib/cache';
import { clearSupplyCache } from '@/lib/supply';
import { clearPriceCache } from '@/lib/price-service';
import { resetWithdrawalsCheck } from '@/lib/api/v2/common';
import { clearMethodCache } from '@/lib/api/v2/methods';
import { GET as topAddressesGet } from '@/app/api/v2/addresses/route';
import { GET as nftGet } from '@/app/api/v2/addresses/[address]/nft/route';
import { GET as collectionsGet } from '@/app/api/v2/addresses/[address]/nft/collections/route';
import { GET as addressWithdrawalsGet } from '@/app/api/v2/addresses/[address]/withdrawals/route';
import { GET as instanceTransfersGet } from '@/app/api/v2/tokens/[address]/instances/[id]/transfers/route';
import { GET as instanceCountGet } from '@/app/api/v2/tokens/[address]/instances/[id]/transfers-count/route';
import { GET as instanceHoldersGet } from '@/app/api/v2/tokens/[address]/instances/[id]/holders/route';
import { GET as tokenTransfersGet } from '@/app/api/v2/tokens/[address]/transfers/route';
import { GET as rawTraceGet } from '@/app/api/v2/transactions/[hash]/raw-trace/route';
import { GET as txStatsGet } from '@/app/api/v2/transactions/stats/route';
import { GET as txsGet } from '@/app/api/v2/transactions/route';
import { GET as quickGet } from '@/app/api/v2/search/quick/route';
import { GET as searchGet } from '@/app/api/v2/search/route';
import { GET as verificationConfigGet } from '@/app/api/v2/smart-contracts/verification/config/route';
import { GET as backendVersionGet } from '@/app/api/v2/config/backend-version/route';
import { GET as rpcUrlGet } from '@/app/api/v2/config/json-rpc-url/route';
import { GET as withdrawalsGet } from '@/app/api/v2/withdrawals/route';
import { GET as withdrawalCountersGet } from '@/app/api/v2/withdrawals/counters/route';
import { GET as blockWithdrawalsGet } from '@/app/api/v2/blocks/[numberOrHash]/withdrawals/route';
import { GET as healthGet } from '@/app/api/health/route';

// the solc release list comes from binaries.soliditylang.org; here it is fixed
vi.mock('@/lib/contract/compiler-cache', async (original) => ({
  ...(await original<typeof import('@/lib/contract/compiler-cache')>()),
  listReleaseLongVersions: vi.fn(async () => [
    'v0.8.30+commit.73712a01',
    'v0.8.29+commit.ab55807c',
  ]),
}));

let mongod: MongoMemoryServer;
let ipCounter = 0;

const pad = (prefix: string, length: number) => `0x${prefix.padEnd(length, '0')}`;
const ALICE = pad('a11ce', 40);
const BOB = pad('b0b', 40);
const CAROL = pad('ca401', 40);
const DEPLOYED = pad('c0de', 40);
const ZERO = pad('', 40);
const TOKEN = pad('70ce', 40);
const VAULT = pad('7a17', 40);
const NFT721 = pad('a721', 40);
const NFT1155 = pad('b155', 40);
const HIDDEN721 = pad('d721', 40);
const TX_A = pad('a', 64);
const TX_B = pad('b', 64);
const TX_OLD = pad('c', 64);
const TX_X = pad('d', 64);
const BIG_ID = (2n ** 53n + 1n).toString();
const NOW = Math.floor(Date.now() / 1000);
const HEAD = 10;
const blockTime = (number: number) => NOW - (HEAD - number) * 10;

type Handler<P> = (request: NextRequest, context: { params: Promise<P> }) => Promise<Response>;

function request(path: string): NextRequest {
  ipCounter += 1;
  return new NextRequest(`https://explorer.example${path}`, {
    headers: { 'x-client-ip': `198.52.${Math.floor(ipCounter / 250)}.${ipCounter % 250}` },
  });
}

async function call<P>(handler: Handler<P>, path: string, params: P) {
  const response = await handler(request(path), { params: Promise.resolve(params) });
  return { status: response.status, body: await response.json() };
}

async function list(handler: (request: NextRequest) => Promise<Response>, path: string) {
  const response = await handler(request(path));
  return { status: response.status, body: await response.json() };
}

/** The node: answers by method, or throws for a method it is not given. */
function nodeAnswers(answers: Record<string, unknown>) {
  return vi.spyOn(getClient(), 'request').mockImplementation((async (args: { method: string }) => {
    if (!(args.method in answers)) throw new Error(`unexpected node call: ${args.method}`);
    const answer = answers[args.method];
    if (answer instanceof Error) throw answer;
    return answer;
  }) as never);
}

const TOKEN_ABI = parseAbi(['function transfer(address to, uint256 amount) returns (bool)']);

const tx = (hash: string, blockNumber: number, rest: object) => ({
  hash,
  blockNumber,
  transactionIndex: 0,
  blockHash: pad(`b${blockNumber}`, 64),
  nonce: blockNumber,
  value: '0',
  gas: 90_000,
  gasUsed: 21_000,
  gasPrice: '1000000000',
  timestamp: blockTime(blockNumber),
  input: '0x',
  status: 1,
  ...rest,
});

const nftTransfer = (
  token: string,
  tokenId: number | string,
  from: string,
  to: string,
  blockNumber: number,
  logIndex: number,
  extra: object = {}
) => ({
  tokenAddress: token,
  tokenId,
  from,
  to,
  value: '1',
  blockNumber,
  logIndex,
  transactionHash: pad(`e${token.slice(2, 6)}${blockNumber}${logIndex}`, 64),
  timestamp: new Date(blockTime(blockNumber) * 1000),
  ...extra,
});

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri('explorerDB_v2_more');
  process.env.MONGODB_URI = uri;
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(async () => {
  await mongoose.connection.db?.dropDatabase();
  apiCache.clear();
  clearSupplyCache();
  clearPriceCache();
  clearMethodCache();
  resetWithdrawalsCheck();

  await Block.collection.insertMany(
    Array.from({ length: HEAD + 1 }, (_, number) => ({
      number,
      hash: pad(`b${number}`, 64),
      miner: DEPLOYED,
      timestamp: blockTime(number),
      gasUsed: 21_000,
      gasLimit: 8_000_000,
    }))
  );
  await Transaction.collection.insertMany([
    tx(TX_A, 9, {
      from: ALICE,
      to: TOKEN,
      gasUsed: 50_000,
      gasPrice: '2000000000',
      input: encodeFunctionData({
        abi: TOKEN_ABI,
        functionName: 'transfer',
        args: [BOB as `0x${string}`, 5n],
      }),
    }),
    tx(TX_B, 10, { from: BOB, to: ALICE, value: '7' }),
    tx(TX_OLD, 1, { from: ALICE, to: BOB, timestamp: NOW - 2 * 24 * 3600 }),
    tx(TX_X, 8, { from: CAROL, to: VAULT, input: `0x12345678${'0'.repeat(64)}` }),
  ]);
  await Contract.collection.insertMany([
    {
      address: TOKEN,
      contractName: 'Token',
      verified: true,
      abi: JSON.stringify(TOKEN_ABI),
    },
    { address: VAULT, contractName: 'Vault', verified: true, abi: '[]' },
  ]);
  await Token.collection.insertMany([
    { address: NFT721, name: 'Cats', symbol: 'CAT', type: 'VRC-721', holders: 3 },
    { address: NFT1155, name: 'Items', symbol: 'ITM', type: 'VRC-1155', holders: 2 },
    {
      address: HIDDEN721,
      name: 'http://spam.example',
      symbol: 'SPAM',
      type: 'VRC-721',
      hidden: true,
      hiddenReason: 'url-name',
    },
  ]);
  await TokenTransfer.collection.insertMany([
    nftTransfer(NFT721, 1, ZERO, ALICE, 2, 0),
    nftTransfer(NFT721, 2, ZERO, ALICE, 2, 1),
    nftTransfer(NFT721, 2, ALICE, BOB, 3, 0),
    nftTransfer(NFT721, BIG_ID, ZERO, ALICE, 3, 1),
    ...Array.from({ length: 10 }, (_, index) =>
      nftTransfer(NFT721, 100 + index, ZERO, CAROL, 4, index)
    ),
    nftTransfer(NFT1155, '7', ZERO, ALICE, 4, 20, {
      tokenType: 'VRC-1155',
      value: '10',
      batchIndex: 0,
    }),
    nftTransfer(NFT1155, '7', ALICE, BOB, 5, 0, {
      tokenType: 'VRC-1155',
      value: '3',
      batchIndex: 0,
    }),
    nftTransfer(HIDDEN721, 1, ZERO, ALICE, 5, 1),
  ]);
  await Account.collection.insertMany([
    // wei strings: as strings "9…" > "5…" > "1…", as numbers CAROL > ALICE > BOB
    { address: BOB, balance: '900000000000000000000', type: 0 },
    { address: ALICE, balance: '5000000000000000000000', type: 0 },
    { address: CAROL, balance: '10000000000000000000000', type: 0 },
    { address: DEPLOYED, balance: '1', type: 1 },
    { address: pad('e0', 40), balance: '0', type: 0 },
  ]);
  await Market.collection.insertOne({
    symbol: 'VBC',
    timestamp: Date.now(),
    quoteUSD: 0.000217,
    quoteBTC: 0,
    source: 'dex',
  });
});

describe('top coin holders (/api/v2/addresses)', () => {
  it('lists the balances in numeric order with transaction counts, supply and price', async () => {
    nodeAnswers({ eth_blockNumber: '0xa' });
    const { status, body } = await list(topAddressesGet, '/api/v2/addresses?limit=2');
    expect(status).toBe(200);
    expect(body.items.map((item: { hash: string }) => item.hash)).toEqual([CAROL, ALICE]);
    expect(body.items[1]).toMatchObject({
      hash: ALICE,
      coin_balance: '5000000000000000000000',
      // TX_A and TX_OLD she sent, TX_B she received
      transactions_count: '3',
      is_contract: false,
    });
    expect(body.next_page_params).toMatchObject({ page: 2, limit: 2, hash: ALICE });
    expect(body.total_supply).toMatch(/^\d+(\.\d+)?$/);
    expect(body.exchange_rate).toBe('0.000217');

    const second = await list(topAddressesGet, '/api/v2/addresses?page=2&limit=2');
    expect(second.body.items.map((item: { hash: string }) => item.hash)).toEqual([BOB, DEPLOYED]);
    expect(second.body.items[1]).toMatchObject({ is_contract: true, coin_balance: '1' });
    expect(second.body.next_page_params).toBeNull();
  });
});

describe('the NFTs of an address', () => {
  it('lists the ids it holds now, by collection and highest id first', async () => {
    const { body } = await call(
      nftGet as Handler<{ address: string }>,
      `/api/v2/addresses/${ALICE}/nft`,
      {
        address: ALICE,
      }
    );
    expect(
      body.items.map((item: { token: { address_hash: string }; id: string; value: string }) => [
        item.token.address_hash,
        item.id,
        item.value,
      ])
    ).toEqual([
      // id 2 went to BOB; the hidden collection is left out
      [NFT721, BIG_ID, '1'],
      [NFT721, '1', '1'],
      [NFT1155, '7', '7'],
    ]);
    expect(body.items[0]).toMatchObject({
      token_type: 'ERC-721',
      is_unique: true,
      owner: null,
      metadata: null,
      token: { name: 'Cats', symbol: 'CAT', type: 'ERC-721' },
    });
    expect(body.items[2]).toMatchObject({ token_type: 'ERC-1155', is_unique: false });

    const only1155 = await call(
      nftGet as Handler<{ address: string }>,
      `/api/v2/addresses/${ALICE}/nft?type=ERC-1155`,
      { address: ALICE }
    );
    expect(only1155.body.items.map((item: { id: string }) => item.id)).toEqual(['7']);
    const bob = await call(nftGet as Handler<{ address: string }>, `/api/v2/addresses/${BOB}/nft`, {
      address: BOB,
    });
    expect(
      bob.body.items.map((item: { id: string; value: string }) => [item.id, item.value])
    ).toEqual([
      ['2', '1'],
      ['7', '3'],
    ]);
  });

  it('groups them by collection with the amount and the first nine instances', async () => {
    const alice = await call(
      collectionsGet as Handler<{ address: string }>,
      `/api/v2/addresses/${ALICE}/nft/collections`,
      { address: ALICE }
    );
    expect(
      alice.body.items.map((item: { amount: string; token: { address_hash: string } }) => [
        item.token.address_hash,
        item.amount,
      ])
    ).toEqual([
      [NFT721, '2'],
      [NFT1155, '7'],
    ]);
    const carol = await call(
      collectionsGet as Handler<{ address: string }>,
      `/api/v2/addresses/${CAROL}/nft/collections`,
      { address: CAROL }
    );
    expect(carol.body.items[0].amount).toBe('10');
    expect(carol.body.items[0].token_instances).toHaveLength(9);
    expect(carol.body.items[0].token_instances[0]).toMatchObject({
      id: '109',
      token: null,
      value: '1',
    });
  });

  it('refuses an address that is none', async () => {
    const { status } = await call(
      nftGet as Handler<{ address: string }>,
      '/api/v2/addresses/0x12/nft',
      {
        address: '0x12',
      }
    );
    expect(status).toBe(400);
  });
});

describe('one NFT instance', () => {
  const params = (address: string, id: string) => ({ address, id });
  type InstanceParams = { address: string; id: string };

  it('lists its transfers newest first with the block hash, and counts them', async () => {
    const { body } = await call(
      instanceTransfersGet as Handler<InstanceParams>,
      `/api/v2/tokens/${NFT721}/instances/2/transfers`,
      params(NFT721, '2')
    );
    expect(
      body.items.map(
        (item: { from: { hash: string }; to: { hash: string }; block_hash: string }) => [
          item.from.hash,
          item.to.hash,
          item.block_hash,
        ]
      )
    ).toEqual([
      [ALICE, BOB, pad('b3', 64)],
      [ZERO, ALICE, pad('b2', 64)],
    ]);
    expect(body.items[0]).toMatchObject({ total: { token_id: '2' }, type: 'token_transfer' });

    const count = await call(
      instanceCountGet as Handler<InstanceParams>,
      `/api/v2/tokens/${NFT721}/instances/2/transfers-count`,
      params(NFT721, '2')
    );
    expect(count.body).toEqual({ transfers_count: 2 });
    // an id above 2^53 is stored as a string and found by it
    const big = await call(
      instanceCountGet as Handler<InstanceParams>,
      `/api/v2/tokens/${NFT721}/instances/${BIG_ID}/transfers-count`,
      params(NFT721, BIG_ID)
    );
    expect(big.body).toEqual({ transfers_count: 1 });
  });

  it('names its holders: the owner of a VRC-721 id, every holder of a VRC-1155 id', async () => {
    const owner = await call(
      instanceHoldersGet as Handler<InstanceParams>,
      `/api/v2/tokens/${NFT721}/instances/2/holders`,
      params(NFT721, '2')
    );
    expect(owner.body.items).toHaveLength(1);
    expect(owner.body.items[0]).toMatchObject({
      address: { hash: BOB },
      token_id: '2',
      value: '1',
      token: { address_hash: NFT721 },
    });
    const many = await call(
      instanceHoldersGet as Handler<InstanceParams>,
      `/api/v2/tokens/${NFT1155}/instances/7/holders`,
      params(NFT1155, '7')
    );
    expect(
      many.body.items.map((item: { address: { hash: string }; value: string }) => [
        item.address.hash,
        item.value,
      ])
    ).toEqual([
      [ALICE, '7'],
      [BOB, '3'],
    ]);
    const missing = await call(
      instanceHoldersGet as Handler<InstanceParams>,
      `/api/v2/tokens/${pad('9', 40)}/instances/1/holders`,
      params(pad('9', 40), '1')
    );
    expect(missing.status).toBe(404);
    const badId = await call(
      instanceHoldersGet as Handler<InstanceParams>,
      `/api/v2/tokens/${NFT721}/instances/x/holders`,
      params(NFT721, 'x')
    );
    expect(badId.status).toBe(400);
  });
});

describe('raw traces', () => {
  let traceNode: http.Server;
  let asked: string[] = [];
  const FRAMES = [
    {
      action: { callType: 'call', from: ALICE, to: TOKEN, value: '0x0', gas: '0x1', input: '0x' },
      result: { gasUsed: '0x1', output: '0x' },
      subtraces: 0,
      traceAddress: [],
      type: 'call',
      blockHash: pad('b9', 64),
      blockNumber: 9,
      transactionHash: TX_A,
      transactionPosition: 0,
    },
  ];

  beforeAll(async () => {
    traceNode = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        const body = JSON.parse(raw) as { id: number; method: string; params: string[] };
        asked.push(`${body.method}:${body.params[0]}`);
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: body.params[0] === TX_A ? FRAMES : [],
          })
        );
      });
    });
    await new Promise<void>((resolve) => traceNode.listen(0, '127.0.0.1', resolve));
  });

  afterAll(async () => {
    delete process.env.TRACE_RPC_URL;
    await new Promise((resolve) => traceNode.close(resolve));
  });

  it('gives the frames as the node traces them, without where they are', async () => {
    process.env.TRACE_RPC_URL = `http://127.0.0.1:${(traceNode.address() as AddressInfo).port}`;
    asked = [];
    const { status, body } = await call(
      rawTraceGet as Handler<{ hash: string }>,
      `/api/v2/transactions/${TX_A}/raw-trace`,
      { hash: TX_A }
    );
    expect(status).toBe(200);
    expect(body).toEqual([
      {
        action: FRAMES[0].action,
        result: FRAMES[0].result,
        subtraces: 0,
        traceAddress: [],
        type: 'call',
      },
    ]);
    expect(asked).toEqual([`trace_transaction:${TX_A}`]);
    // a transaction this explorer has not stored is not traced
    const unknown = await call(
      rawTraceGet as Handler<{ hash: string }>,
      `/api/v2/transactions/${pad('f', 64)}/raw-trace`,
      { hash: pad('f', 64) }
    );
    expect(unknown.status).toBe(404);
    expect(asked).toHaveLength(1);
  });

  it('says so when no trace source is configured', async () => {
    delete process.env.TRACE_RPC_URL;
    const { status, body } = await call(
      rawTraceGet as Handler<{ hash: string }>,
      `/api/v2/transactions/${TX_B}/raw-trace`,
      { hash: TX_B }
    );
    expect(status).toBe(501);
    expect(body.message).toContain('no trace source');
  });
});

describe('transactions', () => {
  it('counts the last 24 hours and their fees, and the pool', async () => {
    nodeAnswers({ txpool_status: { pending: '0x2', queued: '0x0' } });
    const { body } = await list(txStatsGet, '/api/v2/transactions/stats');
    // TX_A 50,000 gas at 2 gwei, TX_B and TX_X 21,000 at 1 gwei; TX_OLD is two days old
    expect(body).toEqual({
      pending_transactions_count: '2',
      transaction_fees_avg_24h: String((100_000_000_000_000n + 42_000_000_000_000n) / 3n),
      transaction_fees_sum_24h: '142000000000000',
      transactions_count_24h: '3',
    });
  });

  it('names the function a transaction calls and decodes it for a verified contract', async () => {
    const { body } = await list(txsGet, '/api/v2/transactions');
    const byHash = new Map(body.items.map((item: { hash: string }) => [item.hash, item]));
    expect(byHash.get(TX_A)).toMatchObject({
      method: 'transfer',
      transaction_types: ['contract_call'],
      decoded_input: {
        method_call: 'transfer(address to, uint256 amount)',
        method_id: 'a9059cbb',
        parameters: [
          { name: 'to', type: 'address', value: getAddress(BOB) },
          { name: 'amount', type: 'uint256', value: '5' },
        ],
      },
    });
    // a verified contract whose ABI lacks the function, and a plain transfer of value
    expect(byHash.get(TX_X)).toMatchObject({ method: '0x12345678', decoded_input: null });
    expect(byHash.get(TX_B)).toMatchObject({ method: null, transaction_types: ['coin_transfer'] });
  });

  it('gives token transfers the hash of their block', async () => {
    const { body } = await call(
      tokenTransfersGet as Handler<{ address: string }>,
      `/api/v2/tokens/${NFT1155}/transfers`,
      { address: NFT1155 }
    );
    expect(body.items.map((item: { block_hash: string }) => item.block_hash)).toEqual([
      pad('b5', 64),
      pad('b4', 64),
    ]);
  });
});

describe('search', () => {
  it('finds a verified contract by the start of its name, in both searches', async () => {
    const quick = await list(quickGet, '/api/v2/search/quick?q=vau');
    expect(Array.isArray(quick.body)).toBe(true);
    expect(quick.body).toEqual([
      expect.objectContaining({
        type: 'contract',
        name: 'Vault',
        address_hash: VAULT,
        is_smart_contract_verified: true,
      }),
    ]);
    const full = await list(searchGet, '/api/v2/search?q=vau');
    expect(full.body).toEqual({ items: quick.body, next_page_params: null });
    expect((await list(quickGet, '/api/v2/search/quick?q=')).body).toEqual([]);
  });

  it('gives a token result its icon', async () => {
    await Token.collection.insertOne({
      address: pad('ff', 40),
      name: 'Logo Token',
      symbol: 'LOGO',
      type: 'VRC-20',
      holders: 1,
      logoUrl: 'https://cdn.example/logo.png',
    });
    const { body } = await list(quickGet, '/api/v2/search/quick?q=logo');
    expect(body[0]).toMatchObject({ type: 'token', icon_url: 'https://cdn.example/logo.png' });
  });
});

describe('settings', () => {
  it('describes what contract verification takes', async () => {
    const { body } = await list(
      verificationConfigGet,
      '/api/v2/smart-contracts/verification/config'
    );
    expect(body).toMatchObject({
      is_rust_verifier_microservice_enabled: false,
      solidity_compiler_versions: ['v0.8.30+commit.73712a01', 'v0.8.29+commit.ab55807c'],
      verification_options: ['flattened-code', 'standard-input'],
      vyper_compiler_versions: [],
    });
    expect(body.license_types).toMatchObject({ none: 1, mit: 3, bsl_1_1: 14 });
    expect(body.solidity_evm_versions).toEqual(
      expect.arrayContaining(['default', 'paris', 'constantinople'])
    );
  });

  it('gives the backend version and the public JSON-RPC URL', async () => {
    expect((await list(backendVersionGet, '/api/v2/config/backend-version')).body).toEqual({
      backend_version: expect.stringMatching(/^v\d+\.\d+\.\d+$/),
    });
    expect((await list(rpcUrlGet, '/api/v2/config/json-rpc-url')).body).toEqual({
      json_rpc_url: readConfig().network?.rpcUrl || null,
    });
  });
});

describe('withdrawals', () => {
  it('are none on a chain without them', async () => {
    nodeAnswers({ eth_getBlockByNumber: { number: '0xa' } });
    expect((await list(withdrawalsGet, '/api/v2/withdrawals')).body).toEqual({
      items: [],
      next_page_params: null,
    });
    expect((await list(withdrawalCountersGet, '/api/v2/withdrawals/counters')).body).toEqual({
      withdrawals_count: '0',
      withdrawals_sum: '0',
    });
    expect(
      (
        await call(
          addressWithdrawalsGet as Handler<{ address: string }>,
          `/api/v2/addresses/${ALICE}/withdrawals`,
          {
            address: ALICE,
          }
        )
      ).body
    ).toEqual({ items: [], next_page_params: null });
    expect(
      (
        await call(
          blockWithdrawalsGet as Handler<{ numberOrHash: string }>,
          '/api/v2/blocks/10/withdrawals',
          {
            numberOrHash: '10',
          }
        )
      ).body
    ).toEqual({ items: [], next_page_params: null });
  });

  it("are read from the node's block on a chain with them, and not invented elsewhere", async () => {
    const node = nodeAnswers({
      eth_getBlockByNumber: { number: '0xa', withdrawalsRoot: pad('1', 64) },
      eth_getBlockByHash: {
        withdrawals: [
          { index: '0x5', validatorIndex: '0x10', address: ALICE, amount: '0x3b9aca00' },
        ],
      },
    });
    const block = await call(
      blockWithdrawalsGet as Handler<{ numberOrHash: string }>,
      '/api/v2/blocks/10/withdrawals',
      { numberOrHash: '10' }
    );
    expect(block.body.items).toEqual([
      expect.objectContaining({
        index: 5,
        validator_index: 16,
        receiver: expect.objectContaining({ hash: ALICE }),
        // 1,000,000,000 gwei
        amount: '1000000000000000000',
        block_number: 10,
      }),
    ]);
    expect(node).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'eth_getBlockByHash', params: [pad('b10', 64), false] })
    );
    const all = await list(withdrawalsGet, '/api/v2/withdrawals');
    expect(all.status).toBe(501);
    expect((await list(withdrawalCountersGet, '/api/v2/withdrawals/counters')).body).toEqual({
      withdrawals_count: null,
      withdrawals_sum: null,
    });
    const missing = await call(
      blockWithdrawalsGet as Handler<{ numberOrHash: string }>,
      '/api/v2/blocks/99/withdrawals',
      { numberOrHash: '99' }
    );
    expect(missing.status).toBe(404);
  });
});

describe('health', () => {
  it('is healthy while the node answers and the newest block is recent', async () => {
    nodeAnswers({ eth_blockNumber: '0xa' });
    const { status, body } = await list(healthGet, '/api/health');
    expect(status).toBe(200);
    expect(body).toMatchObject({
      healthy: true,
      error: null,
      metadata: {
        blocks: {
          healthy: true,
          latest_block: { node: { number: '10' }, db: { number: '10' } },
        },
      },
    });
    expect(body.metadata.blocks.latest_block.db.timestamp).toMatch(
      /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\dZ$/
    );
  });

  it('is unhealthy without the node, or with an old newest block', async () => {
    nodeAnswers({ eth_blockNumber: new Error('connection refused') });
    const away = await list(healthGet, '/api/health');
    expect(away.status).toBe(503);
    expect(away.body).toMatchObject({
      healthy: false,
      error: { message: 'The node does not answer' },
    });
    vi.restoreAllMocks();
    nodeAnswers({ eth_blockNumber: '0xa' });
    await Block.collection.updateOne({ number: HEAD }, { $set: { timestamp: NOW - 3600 } });
    const old = await list(healthGet, '/api/health');
    expect(old.status).toBe(503);
    expect(old.body.error.message).toMatch(/seconds old$/);
  });
});
