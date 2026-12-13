/**
 * tools/tokens.ts, run as the worker and the command line run it (`main()`): token contracts
 * found among the stored creations, their transfers, holders and supply. mongodb-memory-server;
 * the node answers from the tables below.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  Block,
  Contract,
  InternalTransaction,
  ScanProgress,
  Token,
  TokenHolder,
  TokenTransfer,
  Transaction,
} from '@/models/index';
import { DEPOSIT_TOPIC, TRANSFER_TOPIC, WITHDRAWAL_TOPIC } from '@/lib/sync/token-transfers';
import { holdHeight, releaseHold, rewindRangeScans } from '@/lib/sync/range-scan';
import { replaceBlock } from '@/lib/sync/reorg';
import { callContract } from '@/lib/web3/provider';
import { main } from '@/tools/tokens';
import { FakeNode, block as canonicalBlock } from '../sync/helpers';

const pad = (prefix: string) => `0x${prefix.padEnd(40, '0')}`;
const ZERO = pad('');
const DEAD = '0x000000000000000000000000000000000000dead';
const ALICE = pad('a11ce');
const BOB = pad('b0b');
const COIN = pad('c014');
const NFT = pad('f721');
const NFT_BY_URI = pad('f722');
const ROUTER = pad('c0de');
const FACTORY = pad('fac');
const PAIR = pad('9a12');
const SPAM = pad('5ba3');
const WRAPPED = pad('3e7');
const topic = (address: string) => `0x${'0'.repeat(24)}${address.slice(2)}`;
const uint = (value: number | bigint) => `0x${value.toString(16).padStart(64, '0')}`;
const txHash = (n: number) => `0x${String(n).padStart(64, '0')}`;
const GENESIS_TIME = 1_760_000_000;

/** What the contracts answer: `${address}.${function}`; anything else reverts. */
const chain = new Map<string, unknown>();
/** The logs eth_getLogs returns, filtered by address and block range like a node. */
let logs: Array<Record<string, unknown>> = [];
/** eth_getLogs ranges asked for, per address. */
let asked: Array<{ address: string; from: number; to: number }> = [];

/** `away`: the node answers nothing, as while it restarts. */
const node = vi.hoisted(() => ({ away: false }));

vi.mock('@/lib/web3/provider', async (original) => ({
  ...(await original<typeof import('@/lib/web3/provider')>()),
  callContract: vi.fn(async (_abi: unknown, address: string, fn: string) => {
    if (node.away) {
      // what callContract() throws when the request fails: viem's error is the cause
      throw new Error(`${fn}(): HTTP request failed.`, { cause: { name: 'HttpRequestError' } });
    }
    const key = `${address.toLowerCase()}.${fn}`;
    if (!chain.has(key)) throw new Error(`${fn}(): execution reverted`);
    return chain.get(key);
  }),
  isNodeConnected: async () => !node.away,
  nodeIsAway: async (error: unknown) =>
    (await original<typeof import('@/lib/web3/provider')>()).nodeGaveNoAnswer(error) && node.away,
  getClient: () => ({
    request: async ({
      method,
      params,
    }: {
      method: string;
      params: Array<{
        address: string;
        fromBlock: string;
        toBlock: string;
        topics?: Array<string | string[]>;
      }>;
    }) => {
      if (method !== 'eth_getLogs') throw new Error(`unexpected ${method}`);
      const [{ address, fromBlock, toBlock, topics }] = params;
      asked.push({ address, from: Number(fromBlock), to: Number(toBlock) });
      // the first topic filters by event, one of several when it is a list
      const events = topics?.[0] === undefined ? null : [topics[0]].flat();
      return logs.filter(
        (log) =>
          log.address === address &&
          Number(log.blockNumber) >= Number(fromBlock) &&
          Number(log.blockNumber) <= Number(toBlock) &&
          (!events || events.includes((log.topics as string[])[0]))
      );
    },
  }),
}));

// a plain block explorer (no DEX, no Launchpad) with two confirmations, whatever config.json says;
// one test gives it a DEX factory, others a wrapped coin. main() first loads the DEX settings from
// the chain through a CommonJS require this test runner cannot follow, so its first look at the
// features sees no DEX
const dex = vi.hoisted(() => ({ factory: '', looks: 0, wrapped: '' }));
vi.mock('@/lib/config', async (original) => {
  const actual = await original<typeof import('@/lib/config')>();
  const base = { ...actual.readConfig(), quiet: true, sync: { confirmations: 2 } };
  const config = () => ({
    ...base,
    dex:
      dex.factory || dex.wrapped
        ? {
            enabled: true,
            ...(dex.factory ? { factory: dex.factory } : {}),
            ...(dex.wrapped ? { wrappedNative: { address: dex.wrapped } } : {}),
          }
        : undefined,
  });
  return {
    ...actual,
    readConfig: config,
    loadConfig: config,
    getFeatures: () => ({
      ...actual.getFeatures(),
      dex: dex.factory !== '' && dex.looks++ > 0,
      launchpad: false,
    }),
  };
});

// VRC-1155 has its own tests (tests/sync/erc1155.test.ts)
vi.mock('@/lib/sync/erc1155', async (original) => ({
  ...(await original<typeof import('@/lib/sync/erc1155')>()),
  syncErc1155ToConfirmedHead: vi.fn(async () => ({
    ranges: 0,
    transfers: 0,
    registered: [],
    lastScannedBlock: 0,
  })),
}));

let mongod: MongoMemoryServer;
let uri: string;

/** main() closes the connection after a one-off run: open it again to look at the result. */
async function run(...args: string[]) {
  await main(args);
  if (mongoose.connection.readyState !== 1) await mongoose.connect(uri);
}

const transferLog = (
  address: string,
  n: number,
  block: number,
  from: string,
  to: string,
  value: number | bigint,
  logIndex = 0
) => ({
  address,
  topics: [TRANSFER_TOPIC, topic(from), topic(to)],
  data: uint(value),
  blockNumber: `0x${block.toString(16)}`,
  transactionHash: txHash(n),
  logIndex: `0x${logIndex.toString(16)}`,
});
const nftLog = (n: number, block: number, from: string, to: string, tokenId: number | bigint) => ({
  address: NFT,
  topics: [TRANSFER_TOPIC, topic(from), topic(to), uint(tokenId)],
  data: '0x',
  blockNumber: `0x${block.toString(16)}`,
  transactionHash: txHash(n),
  logIndex: '0x0',
});

async function storeBlocks(upTo: number) {
  const have = await Block.countDocuments();
  const blocks = [];
  for (let number = have; number <= upTo; number++) {
    blocks.push({ number, hash: txHash(900_000 + number), timestamp: GENESIS_TIME + number * 10 });
  }
  if (blocks.length) await Block.collection.insertMany(blocks);
}

const holdersOf = async (tokenAddress: string) =>
  (await TokenHolder.collection.find({ tokenAddress }).sort({ rank: 1 }).toArray()).map(
    ({ holderAddress, balance, percentage, rank }) => ({ holderAddress, balance, percentage, rank })
  );
const tokenAt = async (address: string) =>
  (await Token.collection.findOne({ address })) as Record<string, unknown> | null;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  uri = mongod.getUri('explorerDB_tokens_tool');
  process.env.MONGODB_URI = uri;
  await mongoose.connect(uri);
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  if (mongoose.connection.readyState !== 1) await mongoose.connect(uri);
  await mongoose.connection.db?.dropDatabase();
  chain.clear();
  logs = [];
  asked = [];
  node.away = false;
  dex.wrapped = '';
  vi.spyOn(console, 'log').mockImplementation(() => {});

  await storeBlocks(40);
  await Transaction.collection.insertMany([
    { hash: txHash(1), from: ALICE, to: null, creates: COIN, blockNumber: 5 },
    { hash: txHash(2), from: ALICE, to: null, creates: NFT, blockNumber: 6 },
    { hash: txHash(3), from: ALICE, to: null, creates: ROUTER, blockNumber: 7 },
    { hash: txHash(4), from: ALICE, to: null, creates: NFT_BY_URI, blockNumber: 8 },
    { hash: txHash(5), from: ALICE, to: null, creates: SPAM, blockNumber: 9 },
    { hash: txHash(6), from: ALICE, to: ROUTER, creates: null, blockNumber: 10 },
  ]);
  // the sync registered the coin's contract already; the NFT's is new to the database
  await Contract.collection.insertOne({ address: COIN, contractName: 'From the sync', ERC: 2 });

  for (const [fn, value] of Object.entries({
    name: 'Coin',
    symbol: 'COIN',
    decimals: 6,
    totalSupply: 1_000_000n,
  })) {
    chain.set(`${COIN}.${fn}`, value);
  }
  // an NFT by ERC-165; one that only has tokenURI; a router that is neither
  chain.set(`${NFT}.supportsInterface`, true);
  chain.set(`${NFT}.name`, 'Cats');
  chain.set(`${NFT}.symbol`, 'CAT');
  chain.set(`${NFT_BY_URI}.supportsInterface`, false);
  chain.set(`${NFT_BY_URI}.tokenURI`, 'https://meta.example/1');
  chain.set(`${NFT_BY_URI}.name`, 'Old style');
  chain.set(`${NFT_BY_URI}.symbol`, 'OLD');
  chain.set(`${SPAM}.name`, 'http://127.0.0.1:2375/version');
  chain.set(`${SPAM}.symbol`, 'SPAM');
  chain.set(`${SPAM}.decimals`, 18);

  logs = [
    transferLog(COIN, 11, 11, ZERO, ALICE, 1_000_000),
    // two transfers of the coin in one transaction
    transferLog(COIN, 12, 12, ALICE, BOB, 250_000, 0),
    transferLog(COIN, 12, 12, ALICE, FACTORY, 1, 1),
    nftLog(21, 13, ZERO, ALICE, 1),
    nftLog(22, 14, ZERO, ALICE, 2),
    nftLog(23, 15, ZERO, BOB, 3),
    nftLog(24, 16, ALICE, BOB, 1),
    nftLog(25, 17, BOB, ZERO, 3),
    // beyond the confirmed head (40 - 2 - 1 = 37): not read yet
    transferLog(COIN, 13, 39, BOB, ALICE, 50_000),
  ];
});

describe('npm run tokens -- --once', () => {
  it('registers the tokens among the created contracts and nothing else', async () => {
    await run('--once');
    const tokens = await Token.collection.find().sort({ address: 1 }).toArray();
    expect(
      tokens.map(({ address, type, name, symbol, decimals }) => ({
        address,
        type,
        name,
        symbol,
        decimals,
      }))
    ).toEqual(
      [
        {
          address: SPAM,
          type: 'VRC-20',
          name: 'http://127.0.0.1:2375/version',
          symbol: 'SPAM',
          decimals: 18,
        },
        { address: COIN, type: 'VRC-20', name: 'Coin', symbol: 'COIN', decimals: 6 },
        { address: NFT, type: 'VRC-721', name: 'Cats', symbol: 'CAT', decimals: 0 },
        { address: NFT_BY_URI, type: 'VRC-721', name: 'Old style', symbol: 'OLD', decimals: 0 },
      ].sort((a, b) => a.address.localeCompare(b.address))
    );
    // a name that is a URL is kept out of the lists; a failing totalSupply() counts as 0
    expect(await tokenAt(SPAM)).toMatchObject({
      hidden: true,
      hiddenReason: 'url-name',
      supply: '0',
    });
    expect(await tokenAt(COIN)).toMatchObject({ hidden: false });
    expect(await tokenAt(ROUTER)).toBeNull();

    // the sync's contract record stays; a missing one is added with the token standard's code
    expect(await Contract.collection.findOne({ address: COIN })).toMatchObject({
      contractName: 'From the sync',
    });
    expect(await Contract.collection.findOne({ address: NFT })).toMatchObject({
      contractName: 'Cats',
      tokenName: 'Cats',
      symbol: 'CAT',
      ERC: 721,
      verified: false,
      blockNumber: 6,
    });
    expect(await Contract.collection.findOne({ address: ROUTER })).toBeNull();
    // up to the confirmed stored head (40 - 2 - 1), like the other jobs that read the stored chain
    expect(await ScanProgress.collection.findOne({ scanType: 'tokens' })).toMatchObject({
      lastScannedBlock: 37,
    });
  });

  const creationScan = () => ScanProgress.collection.findOne({ scanType: 'tokens' });

  it('looks at the creations of stored blocks only, and reads on when a missing block is filled in', async () => {
    // Until 2026-12-13 the scan went up to the stored head across blocks that were not stored,
    // and wrote its position there: the creations of a block filled in later, below that
    // position, were never looked at (their tokens were registered only by --rescan).
    const creation = await Transaction.collection.findOne({ hash: txHash(2) }); // the NFT, block 6
    await Transaction.collection.deleteOne({ hash: txHash(2) });
    await Block.collection.deleteOne({ number: 6 });

    await run('--once');
    expect(await tokenAt(COIN)).not.toBeNull(); // block 5
    expect(await tokenAt(NFT_BY_URI)).toBeNull(); // block 8: above the block that is not stored
    expect(await creationScan()).toMatchObject({ lastScannedBlock: 5 });

    // the sync fills the block in
    await Block.collection.insertOne({
      number: 6,
      hash: txHash(900_006),
      timestamp: GENESIS_TIME + 60,
    });
    await Transaction.collection.insertOne(creation!);
    await run('--once');
    expect(await tokenAt(NFT)).toMatchObject({ type: 'VRC-721' });
    expect(await tokenAt(NFT_BY_URI)).toMatchObject({ type: 'VRC-721' });
    expect(await creationScan()).toMatchObject({ lastScannedBlock: 37 });
  });

  it('stays below a block that is being replaced', async () => {
    // replaceBlock() is between its deletes and its block at height 7 (lib/sync/reorg.ts)
    await holdHeight(7);
    await run('--once');
    expect(await tokenAt(NFT)).not.toBeNull(); // block 6
    expect(await tokenAt(NFT_BY_URI)).toBeNull(); // block 8
    expect(await creationScan()).toMatchObject({ lastScannedBlock: 6 });

    await releaseHold(7);
    await run('--once');
    expect(await tokenAt(NFT_BY_URI)).toMatchObject({ type: 'VRC-721' });
    expect(await creationScan()).toMatchObject({ lastScannedBlock: 37 });
  });

  it('looks at a range again when a block of it was replaced while it was read', async () => {
    // Until 2026-12-13 the position was written without a condition: the creations of a block
    // that took another one's place behind the scan were never looked at.
    const LATE = pad('1a7e');
    for (const [fn, value] of Object.entries({ name: 'Late', symbol: 'LATE', decimals: 18 })) {
      chain.set(`${LATE}.${fn}`, value);
    }
    const calls = vi.mocked(callContract);
    const answer = calls.getMockImplementation()!;
    let replaced = false;
    calls.mockImplementation(async (...args) => {
      if (!replaced && args[1] === COIN) {
        // the scan has read the creations of its range and looks at the first of them: block 7
        // is replaced by one that creates another contract
        replaced = true;
        await Transaction.collection.insertOne({
          hash: txHash(40),
          from: ALICE,
          to: null,
          creates: LATE,
          blockNumber: 7,
        });
        await rewindRangeScans(7);
      }
      return answer(...args);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await run('--once');
    } finally {
      calls.mockImplementation(answer);
    }
    expect(replaced).toBe(true);
    expect(await tokenAt(LATE)).toMatchObject({ type: 'VRC-20', name: 'Late' });
    expect(warn.mock.calls.flat().join(' ')).toContain('was replaced meanwhile');
    expect(await creationScan()).toMatchObject({ lastScannedBlock: 37 });
    warn.mockRestore();
  });

  it('stores the transfers up to the confirmed head, one document per event', async () => {
    await run('--once');
    const coin = await TokenTransfer.collection
      .find({ tokenAddress: COIN })
      .sort({ blockNumber: 1, logIndex: 1 })
      .toArray();
    expect(
      coin.map(({ transactionHash, logIndex, from, to, value, blockNumber }) => ({
        transactionHash,
        logIndex,
        from,
        to,
        value,
        blockNumber,
      }))
    ).toEqual([
      {
        transactionHash: txHash(11),
        logIndex: 0,
        from: ZERO,
        to: ALICE,
        value: '1000000',
        blockNumber: 11,
      },
      {
        transactionHash: txHash(12),
        logIndex: 0,
        from: ALICE,
        to: BOB,
        value: '250000',
        blockNumber: 12,
      },
      {
        transactionHash: txHash(12),
        logIndex: 1,
        from: ALICE,
        to: FACTORY,
        value: '1',
        blockNumber: 12,
      },
    ]);
    expect(coin[0].timestamp).toEqual(new Date((GENESIS_TIME + 110) * 1000));
    expect(coin[0].tokenId).toBeUndefined();

    const nft = await TokenTransfer.collection
      .find({ tokenAddress: NFT })
      .sort({ blockNumber: 1 })
      .toArray();
    expect(
      nft.map(({ from, to, value, tokenId, blockNumber }) => ({
        from,
        to,
        value,
        tokenId,
        blockNumber,
      }))
    ).toEqual([
      { from: ZERO, to: ALICE, value: '1', tokenId: 1, blockNumber: 13 },
      { from: ZERO, to: ALICE, value: '1', tokenId: 2, blockNumber: 14 },
      { from: ZERO, to: BOB, value: '1', tokenId: 3, blockNumber: 15 },
      { from: ALICE, to: BOB, value: '1', tokenId: 1, blockNumber: 16 },
      { from: BOB, to: ZERO, value: '1', tokenId: 3, blockNumber: 17 },
    ]);
    // one document per event: its transaction and its position in the block
    expect(nft.map((doc) => [doc.transactionHash, doc.logIndex])).toEqual(
      [21, 22, 23, 24, 25].map((n) => [txHash(n), 0])
    );
    expect((await tokenAt(COIN))?.transfersScannedTo).toBe(37);
    expect((await tokenAt(NFT))?.transfersScannedTo).toBe(37);
  });

  it('ranks the holders and sets the supply: what holders have, or the NFT ids that exist', async () => {
    await run('--once');
    expect(await holdersOf(COIN)).toEqual([
      { holderAddress: ALICE, balance: '749999', percentage: 74.99, rank: 1 },
      { holderAddress: BOB, balance: '250000', percentage: 25, rank: 2 },
      { holderAddress: FACTORY, balance: '1', percentage: 0, rank: 3 },
    ]);
    expect(await tokenAt(COIN)).toMatchObject({
      supply: '1000000',
      totalSupply: '1000000',
      holders: 3,
    });
    // id 1 went to Bob, id 3 was burned
    expect(await holdersOf(NFT)).toEqual([
      { holderAddress: ALICE, balance: '1', percentage: 50, rank: 1 },
      { holderAddress: BOB, balance: '1', percentage: 50, rank: 2 },
    ]);
    // three minted, id 3 burned
    expect(await tokenAt(NFT)).toMatchObject({ supply: '2', totalSupply: '2', holders: 2 });
    // no transfers: nothing to compute
    expect(await holdersOf(NFT_BY_URI)).toEqual([]);
  });

  it('ranks by balance, not by who appeared first', async () => {
    logs.push(transferLog(COIN, 15, 20, ALICE, BOB, 600_000));
    await run('--once');
    expect(await holdersOf(COIN)).toEqual([
      { holderAddress: BOB, balance: '850000', percentage: 85, rank: 1 },
      { holderAddress: ALICE, balance: '149999', percentage: 14.99, rank: 2 },
      { holderAddress: FACTORY, balance: '1', percentage: 0, rank: 3 },
    ]);
  });

  it("takes a fungible token's supply from its contract, the holders' sum only without an answer", async () => {
    // like a wrapped coin: deposits mint without a Transfer event
    chain.set(`${COIN}.totalSupply`, 1_500_000n);
    await run('--once');
    expect(await tokenAt(COIN)).toMatchObject({ supply: '1500000', totalSupply: '1500000' });
    // the percentages are shares of what the holders have
    expect((await holdersOf(COIN))[0]).toMatchObject({ holderAddress: ALICE, percentage: 74.99 });

    // a round without a new transfer follows the contract too
    asked = [];
    chain.set(`${COIN}.totalSupply`, 1_400_000n);
    await Block.collection.insertOne({
      number: 41,
      hash: txHash(900_041),
      timestamp: GENESIS_TIME + 410,
    });
    await run('--once');
    expect(asked.filter((range) => range.address === COIN)).toEqual([
      { address: COIN, from: 38, to: 38 },
    ]);
    expect((await tokenAt(COIN))?.supply).toBe('1400000');

    // no answer: what the holders have, as of the next transfers
    chain.delete(`${COIN}.totalSupply`);
    await storeBlocks(80);
    logs.push(transferLog(COIN, 16, 70, ALICE, BOB, 1));
    await run('--once');
    expect((await tokenAt(COIN))?.supply).toBe('1000000');
  });

  it('asks a contract that refused totalSupply() again a day later, not every round', async () => {
    const supplyCalls = () =>
      vi
        .mocked(callContract)
        .mock.calls.filter(([, address, fn]) => address === COIN && fn === 'totalSupply').length;
    await run('--once');
    expect(await tokenAt(COIN)).toMatchObject({ supply: '1000000' });
    expect((await tokenAt(COIN))?.supplyRefusedAt).toBeUndefined();

    // the contract refuses, as one built for an EVM the chain gets at a later fork (SELFBALANCE)
    chain.delete(`${COIN}.totalSupply`);
    await storeBlocks(41);
    await run('--once');
    const refusedAt = (await tokenAt(COIN))?.supplyRefusedAt;
    expect(refusedAt).toBeInstanceOf(Date);

    // within the day it is not asked, and the holders' sum stays
    chain.set(`${COIN}.totalSupply`, 1_500_000n);
    vi.mocked(callContract).mockClear();
    await storeBlocks(42);
    await run('--once');
    expect(supplyCalls()).toBe(0);
    expect(await tokenAt(COIN)).toMatchObject({ supply: '1000000', supplyRefusedAt: refusedAt });

    // a day later it is asked again, and its answer ends the wait
    await Token.collection.updateOne(
      { address: COIN },
      { $set: { supplyRefusedAt: new Date(Date.now() - 25 * 60 * 60_000) } }
    );
    await storeBlocks(43);
    await run('--once');
    expect(supplyCalls()).toBe(1);
    expect(await tokenAt(COIN)).toMatchObject({ supply: '1500000', totalSupply: '1500000' });
    expect((await tokenAt(COIN))?.supplyRefusedAt).toBeUndefined();

    // a node that is away refused nothing: the next round asks
    node.away = true;
    await storeBlocks(44);
    await run('--once');
    expect(supplyCalls()).toBe(2);
    expect((await tokenAt(COIN))?.supplyRefusedAt).toBeUndefined();
  });

  it('keeps the row of the dead address but does not count it as a holder', async () => {
    logs.push(transferLog(COIN, 17, 20, ALICE, DEAD, 9), nftLog(27, 21, ALICE, DEAD, 2));
    await run('--once');
    expect((await holdersOf(COIN)).map((holder) => holder.holderAddress)).toEqual([
      ALICE,
      BOB,
      DEAD,
      FACTORY,
    ]);
    expect((await tokenAt(COIN))?.holders).toBe(3);
    // id 2 went to the dead address: Bob alone holds a token of the collection
    expect((await holdersOf(NFT)).map((holder) => holder.holderAddress).sort()).toEqual(
      [BOB, DEAD].sort()
    );
    expect(await tokenAt(NFT)).toMatchObject({ holders: 1, supply: '1' });
  });

  it("reads on from each token's marker and drops a holder who sold everything", async () => {
    await run('--once');
    asked = [];
    await storeBlocks(60);
    logs.push(transferLog(COIN, 14, 45, BOB, ALICE, 200_000));
    await run('--once');
    // from the block after the marker (37) to the new confirmed head (60 - 2 - 1)
    expect(asked.filter((range) => range.address === COIN)).toEqual([
      { address: COIN, from: 38, to: 57 },
    ]);
    expect(await holdersOf(COIN)).toEqual([
      { holderAddress: ALICE, balance: '999999', percentage: 99.99, rank: 1 },
      { holderAddress: FACTORY, balance: '1', percentage: 0, rank: 2 },
    ]);
    expect(await tokenAt(COIN)).toMatchObject({ holders: 2, transfersScannedTo: 57 });
    expect(await TokenTransfer.collection.countDocuments({ tokenAddress: COIN })).toBe(5);

    // nothing new: no range is asked for twice
    asked = [];
    await run('--once');
    expect(asked).toEqual([]);
  });

  it('keeps the marker when a block of the events is not stored yet', async () => {
    await Block.collection.deleteOne({ number: 12 });
    await run('--once');
    expect(await TokenTransfer.collection.countDocuments({ tokenAddress: COIN })).toBe(0);
    expect((await tokenAt(COIN))?.transfersScannedTo).toBeUndefined();
    // the other token is not held up
    expect((await tokenAt(NFT))?.transfersScannedTo).toBe(37);
  });

  it('registers a token a contract created, a pair as an LP token named after its tokens', async () => {
    const MADE = pad('3ade');
    await InternalTransaction.collection.insertMany([
      {
        transactionHash: txHash(31),
        index: 1,
        traceAddress: [0],
        from: FACTORY,
        createdContract: MADE,
        reverted: false,
        blockNumber: 20,
      },
      {
        transactionHash: txHash(32),
        index: 1,
        traceAddress: [0],
        from: FACTORY,
        createdContract: PAIR,
        reverted: false,
        blockNumber: 21,
      },
      // a creation that was rolled back, and a top-level one (the scan's, not stored as a transaction here)
      {
        transactionHash: txHash(33),
        index: 1,
        traceAddress: [0],
        from: FACTORY,
        createdContract: pad('dead1'),
        reverted: true,
        blockNumber: 22,
      },
      {
        transactionHash: txHash(34),
        index: 0,
        traceAddress: [],
        from: ALICE,
        createdContract: pad('dead2'),
        reverted: false,
        blockNumber: 23,
      },
    ]);
    for (const address of [MADE, PAIR, pad('dead1'), pad('dead2')]) {
      chain.set(`${address}.name`, 'Made');
      chain.set(`${address}.symbol`, 'MADE');
      chain.set(`${address}.decimals`, 18);
      chain.set(`${address}.totalSupply`, 5n);
    }
    chain.set(`${PAIR}.token0`, WRAPPED);
    chain.set(`${PAIR}.token1`, COIN);
    chain.set(`${WRAPPED}.symbol`, 'WETH');
    await run('--once');
    expect(await tokenAt(MADE)).toMatchObject({ type: 'VRC-20', name: 'Made', supply: '5' });
    expect(await tokenAt(PAIR)).toMatchObject({
      type: 'LP',
      name: 'WETH-COIN LP',
      symbol: 'WETH-COIN',
    });
    expect(await tokenAt(pad('dead1'))).toBeNull();
    expect(await tokenAt(pad('dead2'))).toBeNull();
  });

  it('does not take a node that is away for contracts that are no tokens', async () => {
    const MADE = pad('3adf');
    await InternalTransaction.collection.insertOne({
      transactionHash: txHash(35),
      index: 1,
      traceAddress: [0],
      from: FACTORY,
      createdContract: MADE,
      reverted: false,
      blockNumber: 20,
    });
    for (const [fn, value] of Object.entries({ name: 'Made', symbol: 'MADE', decimals: 18 })) {
      chain.set(`${MADE}.${fn}`, value);
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    // the node restarts while the creations are looked at: nothing is decided
    node.away = true;
    await run('--once');
    expect(await Token.collection.countDocuments()).toBe(0);
    // no block counts as looked at
    expect(await ScanProgress.collection.findOne({ scanType: 'tokens' })).toMatchObject({
      lastScannedBlock: -1,
    });
    expect(warn.mock.calls.flat().join(' ')).toContain('the node did not answer');

    // it is back: the same creations are looked at again, in the same process
    node.away = false;
    await run('--once');
    expect((await Token.collection.find().toArray()).map((token) => token.address).sort()).toEqual(
      [COIN, NFT, NFT_BY_URI, SPAM, MADE].sort()
    );
    expect(await ScanProgress.collection.findOne({ scanType: 'tokens' })).toMatchObject({
      lastScannedBlock: 37,
    });
    warn.mockRestore();
  });
});

describe('pairs of the DEX factory', () => {
  it('stores a pair the same way whether the factory list or its creation is seen first', async () => {
    // (the tool remembers per process which created contracts it has looked at: fresh addresses)
    const FIRST_PAIR = pad('9a14');
    const SECOND_PAIR = pad('9a15');
    for (const address of [FIRST_PAIR, SECOND_PAIR]) {
      chain.set(`${address}.name`, 'Simple LP Token V2');
      chain.set(`${address}.symbol`, 'SLP-V2');
      chain.set(`${address}.decimals`, 18);
      chain.set(`${address}.totalSupply`, 1022n);
      chain.set(`${address}.token0`, WRAPPED);
      chain.set(`${address}.token1`, COIN);
    }
    chain.set(`${WRAPPED}.symbol`, 'WETH');
    // the first pair is found through its creation by the factory, the second through the factory's list
    await InternalTransaction.collection.insertOne({
      transactionHash: txHash(41),
      index: 1,
      traceAddress: [0],
      from: FACTORY,
      createdContract: FIRST_PAIR,
      reverted: false,
      blockNumber: 20,
    });
    await run('--once');
    dex.factory = FACTORY;
    dex.looks = 0;
    chain.set(`${FACTORY}.allPairsLength`, 2n);
    chain.set(`${FACTORY}.allPairs`, SECOND_PAIR);
    try {
      await run('--sync-lp-tokens');
    } finally {
      dex.factory = '';
    }
    const strip = ({
      _id,
      address,
      createdAt,
      updatedAt,
      transfersScannedTo,
      ...rest
    }: Record<string, unknown>) => rest;
    const first = strip((await tokenAt(FIRST_PAIR)) ?? {});
    const second = strip((await tokenAt(SECOND_PAIR)) ?? {});
    expect(first).toMatchObject({
      type: 'LP',
      name: 'WETH-COIN LP',
      symbol: 'WETH-COIN',
      supply: '1022',
    });
    expect(second).toEqual(first);
  });
});

describe('the wrapped coin of the DEX', () => {
  const APPROVAL_TOPIC = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925';
  // deposit() and withdraw() of a contract built like WETH9: Deposit(dst, wad), Withdrawal(src, wad)
  const coinLog = (event: string, n: number, block: number, account: string, value: number) => ({
    address: WRAPPED,
    topics: [event, topic(account)],
    data: uint(value),
    blockNumber: `0x${block.toString(16)}`,
    transactionHash: txHash(n),
    logIndex: '0x0',
  });

  beforeEach(async () => {
    dex.wrapped = WRAPPED;
    // a VRC-20 token like any other; its totalSupply() fails (SELFBALANCE before the fork)
    await Token.collection.insertOne({
      address: WRAPPED,
      type: 'VRC-20',
      name: 'Wrapped Coin',
      symbol: 'WCOIN',
      decimals: 18,
      holders: 0,
      supply: '0',
    });
    logs.push(
      coinLog(DEPOSIT_TOPIC, 31, 11, ALICE, 100),
      coinLog(DEPOSIT_TOPIC, 32, 12, BOB, 50),
      transferLog(WRAPPED, 33, 13, ALICE, BOB, 30),
      coinLog(WITHDRAWAL_TOPIC, 34, 14, ALICE, 20),
      coinLog(WITHDRAWAL_TOPIC, 35, 15, BOB, 80),
      // an approval moves nothing
      {
        ...transferLog(WRAPPED, 36, 16, ALICE, ROUTER, 1_000),
        topics: [APPROVAL_TOPIC, topic(ALICE), topic(ROUTER)],
      },
      // another token's event of the same shape is no deposit of the wrapped coin
      { ...coinLog(DEPOSIT_TOPIC, 37, 17, ALICE, 5), address: COIN }
    );
  });

  it('stores its deposits as mints and its withdrawals as burns: holders and supply are what it holds', async () => {
    await run('--once');
    const stored = await TokenTransfer.collection
      .find(
        { tokenAddress: WRAPPED },
        { projection: { _id: 0, blockNumber: 1, from: 1, to: 1, value: 1 } }
      )
      .sort({ blockNumber: 1 })
      .toArray();
    expect(stored).toEqual([
      { blockNumber: 11, from: ZERO, to: ALICE, value: '100' },
      { blockNumber: 12, from: ZERO, to: BOB, value: '50' },
      { blockNumber: 13, from: ALICE, to: BOB, value: '30' },
      { blockNumber: 14, from: ALICE, to: ZERO, value: '20' },
      { blockNumber: 15, from: BOB, to: ZERO, value: '80' },
    ]);
    // Alice keeps 100 − 30 − 20; Bob unwrapped all he had (50 + 30 − 80)
    expect(await holdersOf(WRAPPED)).toEqual([
      { holderAddress: ALICE, balance: '50', percentage: 100, rank: 1 },
    ]);
    expect(await tokenAt(WRAPPED)).toMatchObject({ holders: 1, supply: '50', totalSupply: '50' });
    expect(await TokenTransfer.collection.countDocuments({ tokenAddress: COIN })).toBe(3);
  });

  it('reads its whole history once more when none of its mints is stored', async () => {
    // what the job stored before it read deposits and withdrawals: the Transfer event only
    await Token.collection.updateOne({ address: WRAPPED }, { $set: { transfersScannedTo: 37 } });
    await TokenTransfer.collection.insertOne({
      tokenAddress: WRAPPED,
      transactionHash: txHash(33),
      logIndex: 0,
      blockNumber: 13,
      from: ALICE,
      to: BOB,
      value: '30',
      timestamp: new Date((GENESIS_TIME + 130) * 1000),
    });
    await run('--once');
    expect(asked.filter((range) => range.address === WRAPPED)).toEqual([
      { address: WRAPPED, from: 0, to: 37 },
    ]);
    expect(await TokenTransfer.collection.countDocuments({ tokenAddress: WRAPPED })).toBe(5);
    expect(await tokenAt(WRAPPED)).toMatchObject({
      holders: 1,
      supply: '50',
      wrappedDepositsScanned: true,
    });

    // its mints are stored now: the next round reads on from the marker
    asked = [];
    await storeBlocks(41);
    await run('--once');
    expect(asked.filter((range) => range.address === WRAPPED)).toEqual([
      { address: WRAPPED, from: 38, to: 38 },
    ]);
  });

  describe('that nobody has wrapped a coin into yet', () => {
    // no deposit: no mint is stored however often its history is read
    beforeEach(() => {
      logs = logs.filter((log) => log.address !== WRAPPED);
    });
    const wrappedRanges = () => asked.filter((range) => range.address === WRAPPED);

    it('reads its history from block 0 in the first round only', async () => {
      await run('--once');
      expect(wrappedRanges()).toEqual([{ address: WRAPPED, from: 0, to: 37 }]);
      expect(await tokenAt(WRAPPED)).toMatchObject({
        transfersScannedTo: 37,
        wrappedDepositsScanned: true,
      });

      // the next round reads on from the marker (it read from block 0 in every round)
      asked = [];
      await storeBlocks(41);
      await run('--once');
      expect(wrappedRanges()).toEqual([{ address: WRAPPED, from: 38, to: 38 }]);

      // a first deposit is read like any other event
      logs.push(coinLog(DEPOSIT_TOPIC, 38, 39, ALICE, 7));
      asked = [];
      await storeBlocks(42);
      await run('--once');
      expect(wrappedRanges()).toEqual([{ address: WRAPPED, from: 39, to: 39 }]);
      expect(await holdersOf(WRAPPED)).toEqual([
        { holderAddress: ALICE, balance: '7', percentage: 100, rank: 1 },
      ]);
    });

    it('reads the whole history of a record stored before deposits were read once more, and only once', async () => {
      // the marker of the job that read Transfer events only, and no flag
      await Token.collection.updateOne({ address: WRAPPED }, { $set: { transfersScannedTo: 37 } });
      await run('--once');
      expect(wrappedRanges()).toEqual([{ address: WRAPPED, from: 0, to: 37 }]);
      expect(await tokenAt(WRAPPED)).toMatchObject({
        transfersScannedTo: 37,
        wrappedDepositsScanned: true,
      });

      asked = [];
      await storeBlocks(41);
      await run('--once');
      expect(wrappedRanges()).toEqual([{ address: WRAPPED, from: 38, to: 38 }]);
    });
  });
});

describe('VRC-721 transfers', () => {
  const collection = () => TokenTransfer.collection;

  beforeEach(async () => {
    await Token.collection.insertOne({ address: NFT, type: 'VRC-721' });
  });

  it('keeps every transfer of an id within one block, and the last one decides the holder', async () => {
    // A → B → A → B in block 20: the first and the last have the same id, block and recipient
    logs = [
      nftLog(31, 10, ZERO, ALICE, 1),
      nftLog(32, 20, ALICE, BOB, 1),
      { ...nftLog(33, 20, BOB, ALICE, 1), logIndex: '0x1' },
      { ...nftLog(34, 20, ALICE, BOB, 1), logIndex: '0x2' },
    ];
    await run('--update-single', NFT);
    const stored = await collection()
      .find({ tokenAddress: NFT, blockNumber: 20 })
      .sort({ logIndex: 1 })
      .toArray();
    expect(stored.map((doc) => [doc.transactionHash, doc.to])).toEqual([
      [txHash(32), BOB],
      [txHash(33), ALICE],
      [txHash(34), BOB],
    ]);
    expect((await holdersOf(NFT)).map((row) => row.holderAddress)).toEqual([BOB]);
    expect((await tokenAt(NFT))?.supply).toBe('1');
  });

  it('stores an id above 2^53 − 1 exactly, so two tokens stay two', async () => {
    const first = 2n ** 53n;
    const huge = 2n ** 255n + 12345n;
    logs = [
      nftLog(31, 10, ZERO, ALICE, first),
      nftLog(32, 11, ZERO, BOB, first + 1n),
      nftLog(33, 12, ZERO, BOB, huge),
      nftLog(34, 13, ZERO, ALICE, 7),
    ];
    await run('--update-single', NFT);
    const stored = await collection()
      .find({ tokenAddress: NFT })
      .sort({ blockNumber: 1 })
      .toArray();
    // a number while it is exact as one, the decimal string above that
    expect(stored.map((doc) => doc.tokenId)).toEqual([
      String(first),
      String(first + 1n),
      String(huge),
      7,
    ]);
    expect((await tokenAt(NFT))?.supply).toBe('4');
    expect(await holdersOf(NFT)).toEqual([
      { holderAddress: ALICE, balance: '2', percentage: 50, rank: 1 },
      { holderAddress: BOB, balance: '2', percentage: 50, rank: 2 },
    ]);
  });

  it('recomputes the holders after a reorganisation removed the last transfer', async () => {
    const mint = nftLog(31, 10, ZERO, ALICE, 1);
    logs = [mint, nftLog(32, 20, ALICE, BOB, 1)];
    await Transaction.collection.insertOne({
      hash: txHash(32),
      blockNumber: 20,
      blockHash: txHash(900_020),
    });
    await run('--update-single', NFT);
    expect((await holdersOf(NFT)).map((row) => row.holderAddress)).toEqual([BOB]);

    // block 20 is replaced by one without the transfer: the canonical chain never moved the id
    const replacement = canonicalBlock(20, 'b', txHash(900_019));
    const result = await replaceBlock(new FakeNode([replacement]), 20, replacement);
    expect(result.deletedTokenTransfers).toBe(1);
    // marked before the transfers go and once more after (tests/sync/reorg.test.ts has why)
    expect((await tokenAt(NFT))?.reorgedTransfers).toBe(2);
    logs = [mint];
    await run('--update-single', NFT);

    expect((await collection().find({ tokenAddress: NFT }).toArray()).map((doc) => doc.to)).toEqual(
      [ALICE]
    );
    // no transfer of the token in the replaced range, and the holders are right all the same
    expect((await holdersOf(NFT)).map((row) => row.holderAddress)).toEqual([ALICE]);
    expect(await tokenAt(NFT)).toMatchObject({ reorgedTransfers: 0, transfersScannedTo: 37 });
  });

  it('recomputes the holders of a fungible token the same way', async () => {
    await run('--once');
    expect((await holdersOf(COIN)).map((row) => row.holderAddress)).toEqual([ALICE, BOB, FACTORY]);
    await Transaction.collection.insertOne({
      hash: txHash(12),
      blockNumber: 12,
      blockHash: txHash(900_012),
    });
    const replacement = canonicalBlock(12, 'b', txHash(900_011));
    await replaceBlock(new FakeNode([replacement]), 12, replacement);
    logs = logs.filter((log) => log.transactionHash !== txHash(12));
    await run('--update-single', COIN);
    expect(await holdersOf(COIN)).toEqual([
      { holderAddress: ALICE, balance: '1000000', percentage: 100, rank: 1 },
    ]);
  });

  it('replaces the documents stored without a log index once the whole history is read again', async () => {
    // as stored before 2026-12: no log index, and the two transfers to BOB in block 20 as one
    await collection().insertMany([
      { tokenAddress: NFT, tokenId: 1, blockNumber: 10, from: ZERO, to: ALICE, value: '1' },
      { tokenAddress: NFT, tokenId: 1, blockNumber: 20, from: ALICE, to: BOB, value: '1' },
      { tokenAddress: NFT, tokenId: 1, blockNumber: 20, from: BOB, to: ALICE, value: '1' },
    ]);
    await Token.collection.updateOne({ address: NFT }, { $set: { transfersScannedTo: 30 } });
    logs = [
      nftLog(31, 10, ZERO, ALICE, 1),
      nftLog(32, 20, ALICE, BOB, 1),
      { ...nftLog(33, 20, BOB, ALICE, 1), logIndex: '0x1' },
      { ...nftLog(34, 20, ALICE, BOB, 1), logIndex: '0x2' },
    ];
    asked = [];
    await run('--update-single', NFT);
    // read from the first block, not from the marker
    expect(asked.filter((query) => query.address === NFT)).toEqual([
      { address: NFT, from: 0, to: 37 },
    ]);
    const stored = await collection().find({ tokenAddress: NFT }).toArray();
    expect(stored).toHaveLength(4);
    expect(stored.every((doc) => typeof doc.logIndex === 'number')).toBe(true);
    expect((await holdersOf(NFT)).map((row) => row.holderAddress)).toEqual([BOB]);

    // nothing left to replace: the next run reads on from the marker
    await storeBlocks(60);
    asked = [];
    await run('--update-single', NFT);
    expect(asked.filter((query) => query.address === NFT)).toEqual([
      { address: NFT, from: 38, to: 57 },
    ]);
  });

  it('keeps the documents without a log index when the history could not be read', async () => {
    await collection().insertMany([
      { tokenAddress: NFT, tokenId: 1, blockNumber: 10, from: ZERO, to: ALICE, value: '1' },
    ]);
    await Token.collection.updateOne({ address: NFT }, { $set: { transfersScannedTo: 30 } });
    // the node has no logs for the token (a pruned or different node): nothing is deleted
    logs = [];
    await run('--update-single', NFT);
    expect(await collection().countDocuments({ tokenAddress: NFT })).toBe(1);
  });
});

describe('one-off runs', () => {
  it('--update-single reads a token as what it is', async () => {
    await run('--once');
    await storeBlocks(60);
    logs.push(transferLog(COIN, 14, 45, BOB, ALICE, 200_000), nftLog(26, 46, ALICE, BOB, 2));
    await run('--update-single', COIN.toUpperCase().replace('0X', '0x'));
    expect(
      await TokenTransfer.collection.countDocuments({
        tokenAddress: COIN,
        tokenId: { $exists: true },
      })
    ).toBe(0);
    expect((await holdersOf(COIN))[0]).toMatchObject({ holderAddress: ALICE, balance: '999999' });
    // the NFT was not touched
    expect((await tokenAt(NFT))?.transfersScannedTo).toBe(37);

    await run('--update-single', NFT);
    expect(await holdersOf(NFT)).toEqual([
      { holderAddress: BOB, balance: '2', percentage: 100, rank: 1 },
    ]);
    await expect(main(['--update-single', ROUTER])).rejects.toThrow(
      /No VRC-20, LP or VRC-721 token/
    );
  });

  it('--update-all-vrc20 and --update-all-vrc721 each read their kind only', async () => {
    await Token.collection.insertMany([
      { address: COIN, type: 'ERC20', decimals: 6 },
      { address: NFT, type: 'VRC721', decimals: 0 },
    ]);
    await run('--update-all-vrc20');
    expect(await TokenTransfer.collection.countDocuments({ tokenAddress: COIN })).toBe(3);
    expect(await TokenTransfer.collection.countDocuments({ tokenAddress: NFT })).toBe(0);
    await run('--update-all-vrc721');
    expect(await TokenTransfer.collection.countDocuments({ tokenAddress: NFT })).toBe(5);
  });

  it('--recompute-holders rebuilds holders, counts and supply from the stored transfers', async () => {
    const SEEDED = pad('5eed');
    await run('--once');
    // a token a Launchpad registration seeded: a holder row and no stored transfer
    await Token.collection.insertOne({
      address: SEEDED,
      type: 'VRC-20',
      decimals: 18,
      holders: 1,
      supply: '500',
    });
    await TokenHolder.collection.insertOne({
      tokenAddress: SEEDED,
      holderAddress: ALICE,
      balance: '500',
      percentage: 100,
      rank: 1,
    });
    // what an older version or a manual edit left behind
    await TokenHolder.collection.deleteMany({ tokenAddress: COIN });
    await Token.collection.updateMany(
      { address: { $in: [COIN, NFT] } },
      { $set: { holders: 99, supply: '1' } }
    );
    chain.set(`${COIN}.totalSupply`, 1_234_567n);
    asked = [];
    await run('--recompute-holders');
    expect(await holdersOf(COIN)).toHaveLength(3);
    expect(await tokenAt(COIN)).toMatchObject({ holders: 3, supply: '1234567' });
    expect(await tokenAt(NFT)).toMatchObject({ holders: 2, supply: '2' });
    // without stored transfers there is nothing to compute from: left as it is
    expect(await tokenAt(SEEDED)).toMatchObject({ holders: 1, supply: '500' });
    expect(await holdersOf(SEEDED)).toHaveLength(1);
    // the node's logs were not read
    expect(asked).toEqual([]);
  });

  it('--rescan looks at the creations again', async () => {
    await run('--once');
    await Token.collection.deleteOne({ address: NFT });
    await run('--once');
    expect(await tokenAt(NFT)).toBeNull();
    await run('--rescan', '--once');
    expect(await tokenAt(NFT)).toMatchObject({ type: 'VRC-721' });
  });
});
