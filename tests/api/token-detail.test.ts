/**
 * /api/tokens/[address] (token page data, and one NFT with ?tokenId=) and
 * /api/tokens/[address]/balance. mongodb-memory-server; the node and the tokenURI fetch are
 * spies that answer from the tables below.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  Contract,
  InternalTransaction,
  Token,
  TokenHolder,
  TokenTransfer,
  Transaction,
} from '@/models/index';
import { GET as tokenGet } from '@/app/api/tokens/[address]/route';
import { GET as balanceGet } from '@/app/api/tokens/[address]/balance/route';

const pad = (prefix: string) => `0x${prefix.padEnd(40, '0')}`;
const ZERO = pad('');
const DEAD = '0x000000000000000000000000000000000000dead';
const ALICE = pad('a11ce');
const BOB = pad('b0b');
const DEPLOYER = pad('de9');
const FACTORY = pad('fac');
const COIN = pad('c014');
const FACTORY_COIN = pad('c015');
const NFT = pad('f721');
const UNREGISTERED = pad('0e1');
const PLAIN_CONTRACT = pad('c0de');
const txHash = (n: number) => `0x${String(n).padStart(64, '0')}`;
const DAY = 86_400_000;

/** What the contracts answer: `${address}.${function}`; anything else reverts. */
const chain = new Map<string, unknown>();
/** tokenURI of the NFT ids the contract knows. */
const tokenUris = new Map<number, string>();

vi.mock('@/lib/web3/provider', async (original) => ({
  ...(await original<typeof import('@/lib/web3/provider')>()),
  callContract: vi.fn(async (_abi: unknown, address: string, fn: string) => {
    const key = `${address}.${fn}`;
    if (!chain.has(key)) throw new Error(`${fn}(): execution reverted`);
    return chain.get(key);
  }),
}));

vi.mock('@/lib/services/nft-metadata.service', async (original) => ({
  ...(await original<typeof import('@/lib/services/nft-metadata.service')>()),
  fetchNftMetadata: vi.fn(async (address: string, tokenId: number) => {
    // only the NFT contract has a tokenURI
    const tokenURI = (address === NFT && tokenUris.get(tokenId)) || null;
    return {
      tokenURI,
      // id 2 has a tokenURI whose document cannot be read
      metadata:
        tokenURI && tokenId !== 2
          ? { name: `Cat #${tokenId}`, description: null, image: null, attributes: [] }
          : null,
    };
  }),
}));

vi.mock('@/lib/stats', () => ({
  getChainStats: vi.fn(async () => ({
    totalSupply: 28981921.75,
    activeAddresses: 1123,
    totalTransactions: 46695,
  })),
}));

let mongod: MongoMemoryServer;
let ipCounter = 0;

type Handler = (
  request: NextRequest,
  context: { params: Promise<{ address: string }> }
) => Promise<Response>;

async function call(handler: Handler, address: string, query = '', suffix = '') {
  ipCounter += 1;
  const request = new NextRequest(
    `https://explorer.example/api/tokens/${address}${suffix}${query}`,
    {
      headers: { 'x-client-ip': `198.51.${Math.floor(ipCounter / 250)}.${ipCounter % 250}` },
    }
  );
  const response = await handler(request, { params: Promise.resolve({ address }) });
  return { status: response.status, body: await response.json() };
}
const token = (address: string, query = '') => call(tokenGet, address, query);
const balance = (address: string, query = '') => call(balanceGet, address, query, '/balance');

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri('explorerDB_token_detail');
  process.env.MONGODB_URI = uri;
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  await mongoose.connection.db?.dropDatabase();
  chain.clear();
  tokenUris.clear();
  const now = Date.now();
  const at = (daysAgo: number) => new Date(now - daysAgo * DAY);

  await Token.collection.insertMany([
    // six decimals; the stored supply is older than what the contract answers
    { address: COIN, name: 'Coin', symbol: 'COIN', decimals: 6, type: 'ERC20', supply: '900' },
    {
      address: FACTORY_COIN,
      name: 'Made by a factory',
      symbol: 'FAC',
      decimals: 0,
      type: 'VRC-20',
      supply: '1000',
      source: 'launchpad',
      factory: FACTORY,
      factoryVerified: true,
      logoUrl: 'http://127.0.0.1:2375/version',
    },
    { address: NFT, name: 'Cats', symbol: 'CAT', decimals: 0, type: 'VRC721', totalSupply: '3' },
  ]);
  await Contract.collection.insertMany([
    {
      address: COIN,
      contractName: 'Coin',
      verified: true,
      compilerVersion: '0.8.30+commit.73712a01',
      sourceCode: 'contract Coin {}',
      byteCode: '0x6080',
    },
    { address: NFT, contractName: 'Cats', verified: false, byteCode: '0x6080' },
    { address: PLAIN_CONTRACT, contractName: 'Router', verified: true },
  ]);
  await Transaction.collection.insertMany([
    {
      hash: txHash(1),
      from: DEPLOYER,
      to: null,
      creates: COIN,
      blockNumber: 10,
      timestamp: 1_760_000_100,
    },
    {
      hash: txHash(2),
      from: DEPLOYER,
      to: null,
      creates: NFT,
      blockNumber: 20,
      timestamp: 1_760_000_200,
    },
  ]);
  await InternalTransaction.collection.insertMany([
    // the creation that made the token, and a later one that failed
    {
      transactionHash: txHash(8),
      index: 1,
      from: BOB,
      createdContract: FACTORY_COIN,
      reverted: true,
      blockNumber: 31,
      timestamp: 1_760_000_310,
    },
    {
      transactionHash: txHash(9),
      index: 1,
      from: FACTORY,
      createdContract: FACTORY_COIN,
      reverted: false,
      blockNumber: 30,
      timestamp: 1_760_000_300,
    },
  ]);
  await TokenHolder.collection.insertMany([
    { tokenAddress: COIN, holderAddress: ALICE, balance: '750000000', percentage: 75, rank: 1 },
    { tokenAddress: COIN, holderAddress: BOB, balance: '2500000', percentage: 0.25, rank: 2 },
    { tokenAddress: COIN, holderAddress: DEAD, balance: '1', percentage: 0, rank: 3 },
    { tokenAddress: FACTORY_COIN, holderAddress: ALICE, balance: '1000', percentage: 100, rank: 1 },
    { tokenAddress: NFT, holderAddress: BOB, balance: '2', percentage: 100, rank: 1 },
  ]);
  await TokenTransfer.collection.insertMany([
    {
      tokenAddress: COIN,
      transactionHash: txHash(11),
      from: ZERO,
      to: ALICE,
      value: '1000000000',
      logIndex: 0,
      blockNumber: 11,
      timestamp: at(30),
    },
    {
      tokenAddress: COIN,
      transactionHash: txHash(12),
      from: ALICE,
      to: BOB,
      value: '2500000',
      logIndex: 0,
      blockNumber: 12,
      timestamp: at(3),
    },
    {
      tokenAddress: COIN,
      transactionHash: txHash(13),
      from: ALICE,
      to: DEAD,
      value: '1',
      logIndex: 0,
      blockNumber: 13,
      timestamp: at(0.5),
    },
    // id 1 minted to Alice and passed on to Bob; ids 2 and 3 minted to Bob; 3 burned
    {
      tokenAddress: NFT,
      transactionHash: txHash(21),
      from: ZERO,
      to: ALICE,
      value: '1',
      tokenId: 1,
      blockNumber: 21,
      timestamp: at(20),
    },
    {
      tokenAddress: NFT,
      transactionHash: txHash(22),
      from: ZERO,
      to: BOB,
      value: '1',
      tokenId: 2,
      blockNumber: 22,
      timestamp: at(19),
    },
    {
      tokenAddress: NFT,
      transactionHash: txHash(23),
      from: ZERO,
      to: BOB,
      value: '1',
      tokenId: 3,
      blockNumber: 23,
      timestamp: at(18),
    },
    {
      tokenAddress: NFT,
      transactionHash: txHash(24),
      from: ALICE,
      to: DEPLOYER,
      value: '1',
      tokenId: 1,
      blockNumber: 24,
      timestamp: at(10),
    },
    {
      tokenAddress: NFT,
      transactionHash: txHash(25),
      from: DEPLOYER,
      to: BOB,
      value: '1',
      tokenId: 1,
      blockNumber: 25,
      timestamp: at(9),
    },
    {
      tokenAddress: NFT,
      transactionHash: txHash(26),
      from: BOB,
      to: ZERO,
      value: '1',
      tokenId: 3,
      blockNumber: 26,
      timestamp: at(0.2),
    },
  ]);
  chain.set(`${COIN}.totalSupply`, 1_000_000_000n);
  chain.set(`${COIN}.logoUrl`, 'https://img.example/coin.png');
  tokenUris.set(1, 'https://meta.example/1');
  tokenUris.set(2, 'https://meta.example/2');
});

describe('GET /api/tokens/[address]', () => {
  it('describes a fungible token from the stored data and the supply the contract answers', async () => {
    const { status, body } = await token(COIN);
    expect(status).toBe(200);
    expect(body.token).toEqual({
      address: COIN,
      name: 'Coin',
      symbol: 'COIN',
      type: 'VRC-20',
      isNFT: false,
      decimals: 6,
      totalSupply: '1,000',
      totalSupplyRaw: '1000000000',
      verified: true,
      logoUrl: 'https://img.example/coin.png',
      hidden: false,
      hiddenReason: null,
      source: null,
      factory: null,
      factoryVerified: null,
      creator: DEPLOYER,
      contractCreateTxHash: txHash(1),
      createdAt: new Date(1_760_000_100_000).toISOString(),
    });
    expect(body.contract).toEqual({
      verified: true,
      name: 'Coin',
      language: 'Solidity',
      compiler: '0.8.30+commit.73712a01',
      sourceCode: 'contract Coin {}',
      bytecode: '0x6080',
    });
    // the burn address is no holder; one transfer is younger than a day
    expect(body.statistics).toEqual({ holders: 2, transfers: 3, transfers24h: 1, age: 30 });
    expect(body.holders).toEqual([
      {
        rank: 1,
        address: ALICE,
        balance: '750',
        balanceRaw: '750000000',
        percentage: '75.00',
        tokenIds: [],
      },
      {
        rank: 2,
        address: BOB,
        balance: '2.5',
        balanceRaw: '2500000',
        percentage: '0.25',
        tokenIds: [],
      },
    ]);
    expect(body.transfers.map((transfer: { hash: string }) => transfer.hash)).toEqual([
      txHash(13),
      txHash(12),
      txHash(11),
    ]);
    // a mint keeps the zero address as its sender
    expect(body.transfers[2]).toMatchObject({
      from: ZERO,
      to: ALICE,
      value: '1,000',
      valueRaw: '1000000000',
      blockNumber: 11,
    });
    expect(body.transfers[2].timeAgo).toBe('30 days ago');
    expect(body.nftItems).toBeUndefined();
    expect(body.pagination).toEqual({
      holders: { page: 1, limit: 20, total: 2, totalPages: 1 },
      transfers: { page: 1, limit: 20, total: 3, totalPages: 1 },
    });
  });

  it('pages holders and transfers independently', async () => {
    const { body } = await token(
      COIN,
      '?holdersPage=2&holdersLimit=1&transfersPage=3&transfersLimit=1'
    );
    expect(body.holders.map((holder: { address: string }) => holder.address)).toEqual([BOB]);
    expect(body.transfers.map((transfer: { hash: string }) => transfer.hash)).toEqual([txHash(11)]);
    expect(body.pagination.holders).toEqual({ page: 2, limit: 1, total: 2, totalPages: 2 });
    expect(body.pagination.transfers).toEqual({ page: 3, limit: 1, total: 3, totalPages: 3 });
  });

  it('falls back to the stored supply when the node does not answer', async () => {
    chain.delete(`${COIN}.totalSupply`);
    const { body } = await token(COIN);
    expect(body.token.totalSupplyRaw).toBe('900');
    expect(body.token.totalSupply).toBe('0.0009');
  });

  it('names the factory as creator of a token a contract deployed, and drops an unsafe logo', async () => {
    const { body } = await token(FACTORY_COIN);
    expect(body.token).toMatchObject({
      type: 'VRC-20',
      decimals: 0,
      // the node has no answer: the stored supply
      totalSupply: '1,000',
      creator: FACTORY,
      contractCreateTxHash: txHash(9),
      createdAt: new Date(1_760_000_300_000).toISOString(),
      source: 'launchpad',
      factory: FACTORY,
      factoryVerified: true,
      // http and an IP address: not passed on
      logoUrl: null,
      verified: false,
    });
    expect(body.contract).toBeNull();
  });

  it('lists the ids of an NFT collection that exist now, with their holders', async () => {
    const { status, body } = await token(NFT);
    expect(status).toBe(200);
    expect(body.token).toMatchObject({
      type: 'VRC-721',
      isNFT: true,
      decimals: 0,
      // three minted, one burned
      totalSupply: '2',
      totalSupplyRaw: '2',
      logoUrl: null,
      creator: DEPLOYER,
    });
    expect(body.contract).toMatchObject({ verified: false, language: null, compiler: null });
    expect(body.statistics).toMatchObject({ holders: 1, transfers: 6, transfers24h: 1, age: 20 });
    expect(body.holders).toEqual([
      {
        rank: 1,
        address: BOB,
        balance: '2',
        balanceRaw: '2',
        percentage: '100.00',
        tokenIds: [1, 2],
      },
    ]);
    expect(body.nftItems).toEqual([
      { tokenId: 2, owner: BOB },
      { tokenId: 1, owner: BOB },
    ]);
    expect(body.transfers[0]).toMatchObject({
      hash: txHash(26),
      value: '1',
      valueRaw: '1',
      tokenId: 3,
    });
    expect(body.pagination.nfts).toEqual({ page: 1, limit: 12, total: 2, totalPages: 1 });
  });

  it('pages NFT items, at most twelve a page', async () => {
    const second = await token(NFT, '?nftsPage=2&nftsLimit=1');
    expect(second.body.nftItems).toEqual([{ tokenId: 1, owner: BOB }]);
    expect(second.body.pagination.nfts).toEqual({ page: 2, limit: 1, total: 2, totalPages: 2 });
    const wide = await token(NFT, '?nftsLimit=100');
    expect(wide.body.pagination.nfts.limit).toBe(12);
  });

  it('answers for a token the scan has not registered with what the contract says', async () => {
    chain.set(`${UNREGISTERED}.name`, 'Fresh');
    chain.set(`${UNREGISTERED}.symbol`, 'NEW');
    chain.set(`${UNREGISTERED}.decimals`, 8);
    chain.set(`${UNREGISTERED}.totalSupply`, 500_000_000n);
    const { status, body } = await token(UNREGISTERED);
    expect(status).toBe(200);
    expect(body.token).toMatchObject({
      address: UNREGISTERED,
      name: 'Fresh',
      symbol: 'NEW',
      type: 'VRC-20',
      decimals: 8,
      totalSupply: '5',
      creator: null,
      createdAt: null,
    });
    expect(body.statistics).toEqual({ holders: 0, transfers: 0, transfers24h: 0, age: 'N/A' });
  });

  it('answers 404 for an address that is no token', async () => {
    for (const address of [PLAIN_CONTRACT, ALICE]) {
      const { status, body } = await token(address);
      expect(status).toBe(404);
      expect(body).toEqual({ error: 'Token not found' });
    }
  });

  it('rejects a bad address and a page that is too deep', async () => {
    expect((await token('0x1234')).status).toBe(400);
    expect((await token(COIN, '?holdersPage=100000')).status).toBe(400);
    expect((await token(COIN, '?nftsPage=100000')).status).toBe(400);
  });

  it('reports the chain coin under the zero address from the chain statistics', async () => {
    const { status, body } = await token(ZERO);
    expect(status).toBe(200);
    expect(body.token).toMatchObject({
      address: ZERO,
      type: 'Native',
      isNFT: false,
      totalSupply: '28,981,921.75',
      totalSupplyRaw: 28981921.75,
    });
    expect(body.statistics).toEqual({ holders: 1123, transfers: 46695, age: 'N/A' });
    expect(body.holders).toEqual([]);
    expect(body.transfers).toEqual([]);
  });
});

describe('GET /api/tokens/[address]?tokenId=', () => {
  it('names the receiver of the last transfer as holder and the mint as creation time', async () => {
    const { status, body } = await token(NFT, '?tokenId=1');
    expect(status).toBe(200);
    // minted to Alice, held by Bob now
    expect(body).toMatchObject({ tokenId: 1, address: NFT, owner: BOB, creator: DEPLOYER });
    expect(new Date(body.createdAt).getTime()).toBe(
      new Date(body.transfers[0].timestamp).getTime()
    );
    expect(body.metadata).toEqual({
      name: 'Cat #1',
      description: null,
      image: null,
      attributes: [],
      tokenURI: 'https://meta.example/1',
      type: 'VRC721',
      symbol: 'CAT',
      totalSupply: '3',
      verified: false,
      contractAddress: NFT,
    });
    // oldest first
    expect(body.transfers.map((transfer: { hash: string }) => transfer.hash)).toEqual([
      txHash(21),
      txHash(24),
      txHash(25),
    ]);
    expect(body.transfers[0]).toEqual({
      hash: txHash(21),
      from: ZERO,
      to: ALICE,
      value: '1',
      tokenId: 1,
      blockNumber: 21,
      timestamp: body.transfers[0].timestamp,
    });
  });

  it('has no holder for a burned token', async () => {
    const { status, body } = await token(NFT, '?tokenId=3');
    expect(status).toBe(200);
    expect(body.owner).toBeNull();
    expect(body.transfers).toHaveLength(2);
  });

  it('uses a placeholder when the metadata document cannot be read', async () => {
    const { body } = await token(NFT, '?tokenId=2');
    expect(body.owner).toBe(BOB);
    expect(body.metadata).toMatchObject({
      name: 'Token #2',
      description: '',
      image: '',
      attributes: [],
      tokenURI: 'https://meta.example/2',
    });
  });

  it('answers for a token the contract knows before its mint is stored', async () => {
    tokenUris.set(7, 'https://meta.example/7');
    const { status, body } = await token(NFT, '?tokenId=7');
    expect(status).toBe(200);
    expect(body).toMatchObject({ tokenId: 7, owner: null, createdAt: null, transfers: [] });
    expect(body.metadata.name).toBe('Cat #7');
  });

  it('answers 404 for an id that does not exist and 400 for one that is no number', async () => {
    expect((await token(NFT, '?tokenId=999999')).status).toBe(404);
    expect((await token(COIN, '?tokenId=1')).status).toBe(404);
    for (const id of ['abc', '12abc', '-1', '1.5']) {
      const { status, body } = await token(NFT, `?tokenId=${id}`);
      expect(status).toBe(400);
      expect(body).toEqual({ error: 'Invalid tokenId format' });
    }
  });
});

describe('GET /api/tokens/[address]/balance', () => {
  it('scales a fungible balance by the decimals of the token', async () => {
    const { status, body } = await balance(COIN, `?wallet=${BOB}`);
    expect(status).toBe(200);
    expect(body).toEqual({
      address: BOB,
      balance: '2.5',
      balanceRaw: '2500000',
      percentage: '0.25',
      rank: 2,
    });
  });

  it('keeps the units of a token without decimals and the count of an NFT', async () => {
    expect((await balance(FACTORY_COIN, `?wallet=${ALICE}`)).body.balance).toBe('1,000');
    expect((await balance(NFT, `?wallet=${BOB}`)).body).toMatchObject({ balance: '2', rank: 1 });
  });

  it('answers zero for an address that holds none, in any letter case', async () => {
    expect((await balance(COIN, `?wallet=${DEPLOYER}`)).body).toEqual({
      address: DEPLOYER,
      balance: '0',
      balanceRaw: '0',
      percentage: '0.00',
      rank: null,
    });
    const upper = `0x${ALICE.slice(2).toUpperCase()}`;
    expect((await balance(COIN, `?wallet=${upper}`)).body).toMatchObject({
      address: upper,
      rank: 1,
    });
  });

  it('rejects a missing or malformed address', async () => {
    expect((await balance(COIN)).body).toEqual({ error: 'Wallet address is required' });
    expect((await balance(COIN, '?wallet=0x12')).status).toBe(400);
    expect((await balance('0x12', `?wallet=${ALICE}`)).status).toBe(400);
  });
});
