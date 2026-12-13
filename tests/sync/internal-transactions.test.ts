/**
 * Internal transactions from call traces: the conversion of real Ovbc
 * `trace_transaction` answers (tests/fixtures/ovbc-traces.json), the range
 * indexer, the progress marker shared with replaceBlock(), and the indexer
 * loop of tools/internal-txs.ts. mongodb-memory-server.
 */
import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Block, InternalTransaction, ScanProgress, Transaction } from '@/models/index';
import {
  indexInternalTransactions,
  internalTransactionsFromTraces,
  quantity,
  type ParityTrace,
  type TraceSource,
  parityTracesFromGethCallTrace,
  createTraceSource,
  isMethodMissing,
  TraceFailedError,
  type GethCallFrame,
} from '@/lib/sync/internal-transactions';
import {
  blockArgument,
  claimRange,
  completeRange,
  firstMissingBlock,
  loadRangeScan,
  loadSkipped,
  recordSkipped,
  resetRangeScan,
  rewindRangeScans,
  skippedHeights,
  storedRange,
  type SkippedTransaction,
} from '@/lib/sync/range-scan';
import {
  indexToConfirmedHead,
  main as internalTransactionsMain,
  type TraceAttempts,
} from '../../tools/internal-txs';

interface Fixture {
  transaction: {
    hash: string;
    blockNumber: number;
    blockHash: string;
    transactionIndex: number;
    timestamp: number;
    status: number;
  };
  traces: ParityTrace[];
}

const fixtures = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'ovbc-traces.json'), 'utf8')
) as Record<string, Fixture>;
const NAMES = ['rootCreate', 'failedWithInternalCreate', 'internalCreate', 'swap', 'selfdestruct'];
const { swap, failedWithInternalCreate, rootCreate, selfdestruct, internalCreate } = fixtures;

const context = (fixture: Fixture) => ({
  transactionHash: fixture.transaction.hash,
  blockNumber: fixture.transaction.blockNumber,
  blockHash: fixture.transaction.blockHash,
  transactionIndex: fixture.transaction.transactionIndex,
  timestamp: fixture.transaction.timestamp,
});
const convert = (fixture: Fixture) =>
  internalTransactionsFromTraces(fixture.traces, context(fixture));
const dec = (hex: string) => BigInt(hex).toString();

const ROUTER = '0x9ad9b2b3e9c6ffd90d05bc322e01acb2876abaa9';
const WVBC = '0x52cb9f0d65d9d4de08cf103153c7a1a97567bb9b';
const SENDER = '0x47c93fd5a9fdf1516ffeabb74d0b5a44786d7026';
const PLAIN_TX = `0x${'ab'.repeat(32)}`;

/** A trace source answering from the fixtures (and [] for anything else). */
class FakeTraceSource implements TraceSource {
  traces = new Map<string, ParityTrace[]>();
  calls = 0;
  failWith: Error | null = null;
  /** Transactions the node answers with an error (Geth's tracer limit, for one). */
  cannotTrace = new Set<string>();
  constructor() {
    for (const name of NAMES)
      this.traces.set(fixtures[name].transaction.hash, fixtures[name].traces);
    this.traces.set(PLAIN_TX, [
      {
        type: 'call',
        action: { callType: 'call', from: SENDER, to: ROUTER, value: '0x1', gas: '0x0' },
        result: { gasUsed: '0x0', output: '0x' },
        traceAddress: [],
        transactionHash: PLAIN_TX,
        blockHash: `0x${'cd'.repeat(32)}`,
      },
    ]);
  }
  async traceTransaction(hash: string) {
    this.calls++;
    if (this.failWith) throw this.failWith;
    if (this.cannotTrace.has(hash)) {
      throw new TraceFailedError('the node could not trace it (-32000: execution timeout)');
    }
    return this.traces.get(hash) ?? [];
  }
  close() {}
}

/** The fixture transactions, at the heights they have on the chain or at `heightOf(original)`. */
async function seedTransactions(heightOf: (original: number) => number = (height) => height) {
  await Transaction.collection.insertMany(
    [
      ...NAMES.map((name) => ({ ...fixtures[name].transaction })),
      {
        hash: PLAIN_TX,
        blockNumber: 1_300_000,
        blockHash: `0x${'cd'.repeat(32)}`,
        transactionIndex: 0,
        timestamp: 1_766_000_000,
        status: 1,
      },
    ].map((transaction) => ({ ...transaction, blockNumber: heightOf(transaction.blockNumber) }))
  );
}

let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri('explorerDB_internal'), { autoIndex: false });
  await InternalTransaction.createIndexes();
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    InternalTransaction.deleteMany({}),
    Transaction.deleteMany({}),
    Block.deleteMany({}),
    ScanProgress.deleteMany({}),
  ]);
});

describe('internalTransactionsFromTraces', () => {
  it('keeps every frame of a swap except the transaction itself, in trace order', () => {
    const docs = convert(swap);
    expect(docs.map((doc) => doc.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(docs[0]).toEqual({
      transactionHash: swap.transaction.hash,
      index: 1,
      traceAddress: [0],
      blockNumber: 1213899,
      blockHash: swap.transaction.blockHash,
      transactionIndex: 1,
      timestamp: 1765663458,
      type: 'call',
      callType: 'staticcall',
      from: ROUTER,
      to: '0xe85a5bf52711c1ed2e94c8d6c8ba6717e70fe94f',
      value: '0',
      gas: dec('0x193ec'),
      gasUsed: dec('0x377'),
      error: null,
      reverted: false,
    });
    // WVBC pays the router, the router pays the sender
    expect(docs[10]).toMatchObject({
      index: 11,
      traceAddress: [6, 0],
      callType: 'call',
      from: WVBC,
      to: ROUTER,
      value: dec('0x70585937378a62a'),
    });
    expect(docs[11]).toMatchObject({ index: 12, from: ROUTER, to: SENDER, gasUsed: '0' });
  });

  it('marks everything under a failed call as reverted and keeps each frame its own error', () => {
    const docs = convert(failedWithInternalCreate);
    expect(docs.map((doc) => [doc.index, doc.type, doc.error, doc.reverted])).toEqual([
      [1, 'call', null, true],
      [2, 'call', 'Reverted', true],
      [3, 'create', 'Bad instruction', true],
    ]);
    // a failed creation made no contract
    expect(docs[2].createdContract).toBeUndefined();
    expect(docs[2]).toMatchObject({ to: null, gasUsed: null, callType: null });
  });

  it('keeps a top-level creation with the created contract', () => {
    expect(convert(rootCreate)).toEqual([
      expect.objectContaining({
        index: 0,
        traceAddress: [],
        type: 'create',
        callType: null,
        from: SENDER,
        to: null,
        createdContract: '0xd26488ea362005b023bc9f55157370c63c94d0c7',
        gasUsed: dec('0x1ef523'),
        reverted: false,
      }),
    ]);
  });

  it('stores a contract created by a contract', () => {
    const docs = convert(internalCreate);
    expect(docs.map((doc) => [doc.index, doc.type, doc.createdContract])).toEqual([
      [1, 'create', '0x79f9217c39687ffa4808032a446c3db76970ca65'],
      [2, 'call', undefined],
    ]);
  });

  it('reads a selfdestruct as a transfer from the contract to the beneficiary', () => {
    expect(convert(selfdestruct)).toEqual([
      expect.objectContaining({
        index: 1,
        type: 'selfdestruct',
        from: '0xccb5ef9431f5bc51f0a5b743e8994f6244b42522',
        to: SENDER,
        value: '0',
        gas: '0',
        gasUsed: null,
      }),
    ]);
  });

  it('ignores reward frames and recognises create2 and delegatecall', () => {
    const docs = internalTransactionsFromTraces(
      [
        { type: 'call', action: { callType: 'call', from: SENDER, to: ROUTER }, traceAddress: [] },
        {
          type: 'call',
          action: { callType: 'delegatecall', from: ROUTER, to: WVBC, value: '0x0' },
          traceAddress: [0],
        },
        {
          type: 'create',
          action: { from: ROUTER, value: '0x5', gas: '0x10', creationMethod: 'create2' },
          result: { address: '0xABCDEF0000000000000000000000000000000001', gasUsed: '0x1' },
          traceAddress: [1],
        },
        { type: 'reward', action: { value: '0x1' } },
      ],
      context(swap)
    );
    expect(docs.map((doc) => [doc.index, doc.type, doc.callType, doc.createdContract])).toEqual([
      [1, 'call', 'delegatecall', undefined],
      [2, 'create2', null, '0xabcdef0000000000000000000000000000000001'],
    ]);
    expect(docs[1].value).toBe('5');
  });

  it('reads quantities', () => {
    expect(quantity('0x')).toBe('0');
    expect(quantity(undefined)).toBe('0');
    expect(quantity('0xff')).toBe('255');
    expect(quantity(7)).toBe('7');
  });
});

describe('indexInternalTransactions', () => {
  const ALL = 12 + 3 + 1 + 1 + 2;

  it('stores the frames of every transaction of the range and reports created contracts', async () => {
    await seedTransactions();
    const source = new FakeTraceSource();
    const result = await indexInternalTransactions(source, 0, 2_000_000);
    expect(result).toMatchObject({
      from: 0,
      committedTo: 2_000_000,
      transactions: 6,
      internalTransactions: ALL,
      failure: null,
    });
    expect(result.createdContracts.map((created) => created.address).sort()).toEqual([
      '0x79f9217c39687ffa4808032a446c3db76970ca65',
      '0xd26488ea362005b023bc9f55157370c63c94d0c7',
    ]);
    expect(await InternalTransaction.countDocuments({})).toBe(ALL);
    const stored = (await InternalTransaction.find({ transactionHash: swap.transaction.hash })
      .sort({ index: 1 })
      .lean()) as Array<{ index: number; from: string }>;
    expect(stored.map((doc) => doc.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('is idempotent and rewrites the range as a whole', async () => {
    await seedTransactions();
    const source = new FakeTraceSource();
    await indexInternalTransactions(source, 0, 2_000_000);
    // left over from a transaction that is no longer stored in the range
    await InternalTransaction.collection.insertOne({
      transactionHash: '0xgone',
      index: 1,
      blockNumber: 1_300_001,
    });
    // the swap moved out of the range (re-included elsewhere)
    await Transaction.collection.updateOne(
      { hash: swap.transaction.hash },
      { $set: { blockNumber: 3_000_000 } }
    );
    const again = await indexInternalTransactions(source, 0, 2_000_000);
    expect(again.internalTransactions).toBe(ALL - 12);
    expect(await InternalTransaction.countDocuments({})).toBe(ALL - 12);
    expect(await InternalTransaction.countDocuments({ transactionHash: '0xgone' })).toBe(0);
  });

  it('writes nothing from the first block whose stored hash differs from the traced one', async () => {
    await seedTransactions();
    await Transaction.collection.updateOne(
      { hash: swap.transaction.hash },
      { $set: { blockHash: `0x${'ee'.repeat(32)}` } }
    );
    const result = await indexInternalTransactions(new FakeTraceSource(), 0, 2_000_000);
    expect(result.failure).toMatchObject({
      blockNumber: 1213899,
      transactionHash: swap.transaction.hash,
    });
    expect(result.failure?.reason).toContain('traced in block');
    expect(result.committedTo).toBe(1213898);
    // root create, failed call, internal create: written; swap and selfdestruct: not
    expect(await InternalTransaction.countDocuments({})).toBe(1 + 3 + 2);
    expect(await InternalTransaction.countDocuments({ blockNumber: { $gte: 1213899 } })).toBe(0);
  });

  it('stops at a transaction the node does not know, unless it is to be skipped', async () => {
    await seedTransactions();
    const source = new FakeTraceSource();
    source.traces.delete(selfdestruct.transaction.hash);
    const stopped = await indexInternalTransactions(source, 0, 2_000_000);
    expect(stopped.failure?.reason).toContain('no trace');
    expect(stopped.committedTo).toBe(1364087);

    const skipped = await indexInternalTransactions(source, 0, 2_000_000, {
      skip: new Set([selfdestruct.transaction.hash]),
    });
    expect(skipped.failure).toBeNull();
    expect(skipped.committedTo).toBe(2_000_000);
    expect(await InternalTransaction.countDocuments({})).toBe(ALL - 1);
  });

  it('cuts a range after whole blocks at maxTransactions', async () => {
    await seedTransactions();
    const result = await indexInternalTransactions(new FakeTraceSource(), 0, 2_000_000, {
      maxTransactions: 2,
    });
    // blocks 235 and 1213749; the range ends before 1213893
    expect(result.committedTo).toBe(1213892);
    expect(result.transactions).toBe(2);
  });

  it('throws on a connection error and writes nothing', async () => {
    await seedTransactions();
    const source = new FakeTraceSource();
    source.failWith = new Error('connect ENOENT');
    await expect(indexInternalTransactions(source, 0, 2_000_000)).rejects.toThrow('ENOENT');
    expect(await InternalTransaction.countDocuments({})).toBe(0);
  });

  it('counts a transaction the node could not trace against it, and writes the blocks below', async () => {
    // until 2026-12-13 the error went past the failure count: the indexer stopped at the range
    // and tried it again every minute, for good
    await seedTransactions();
    const source = new FakeTraceSource();
    source.cannotTrace.add(swap.transaction.hash);
    const result = await indexInternalTransactions(source, 0, 2_000_000);
    expect(result.failure).toMatchObject({
      blockNumber: 1213899,
      transactionHash: swap.transaction.hash,
    });
    expect(result.failure?.reason).toContain('execution timeout');
    expect(result.committedTo).toBe(1213898);
    expect(await InternalTransaction.countDocuments({})).toBe(1 + 3 + 2);
  });
});

describe('range scan marker', () => {
  const SCAN = 'internal-transactions' as const;

  it('starts at -1 and moves forward through claim and complete', async () => {
    const state = await loadRangeScan(SCAN);
    expect(state).toEqual({ lastScannedBlock: -1, generation: null });
    expect(await claimRange(SCAN, state, 100)).toBe(true);
    expect(await completeRange(SCAN, state, 100)).toBe(true);
    const marker = (await ScanProgress.findOne({ scanType: SCAN }).lean()) as Record<
      string,
      unknown
    >;
    expect(marker).toMatchObject({ lastScannedBlock: 100, inFlightTo: null });
  });

  it('does not record a range that a rewrite touched while it was being indexed', async () => {
    await resetRangeScan(SCAN, 41); // marker 40
    const state = await loadRangeScan(SCAN);
    await claimRange(SCAN, state, 100);
    expect(await rewindRangeScans(60)).toBe(1);
    expect(await completeRange(SCAN, state, 100)).toBe(false);
    const after = await loadRangeScan(SCAN);
    expect(after.lastScannedBlock).toBe(40);
    expect(after.generation).toBe((state.generation ?? 0) + 1);
  });

  it('takes the announcement back with the rewind: one bump for one rewrite', async () => {
    // Until 2026-12-13 the announcement stayed, and every later rewrite of a height below it
    // (the second rewind of the same rewrite included) bumped the marker again until the job
    // announced or completed its next range.
    await resetRangeScan(SCAN, 41); // marker 40
    const state = await loadRangeScan(SCAN);
    await claimRange(SCAN, state, 100);
    expect(await rewindRangeScans(60)).toBe(1);
    expect(await rewindRangeScans(60)).toBe(0);
    expect(await rewindRangeScans(80)).toBe(0);
    expect(await ScanProgress.collection.findOne({ scanType: SCAN })).toMatchObject({
      lastScannedBlock: 40,
      inFlightTo: null,
      generation: (state.generation ?? 0) + 1,
    });
    // the job that made the announcement is told all the same
    expect(await completeRange(SCAN, state, 100)).toBe(false);
  });

  it('keeps the higher of two announcements made from the same marker', async () => {
    // The job and its CLI can go over one marker at once. Until 2026-12-13 the later, shorter
    // announcement replaced the earlier one, and a rewrite above it no longer reached the reader
    // of the longer range.
    await resetRangeScan(SCAN, 11); // marker 10
    const state = await loadRangeScan(SCAN);
    expect(await claimRange(SCAN, state, 20)).toBe(true);
    expect(await claimRange(SCAN, state, 15)).toBe(true);
    expect(await ScanProgress.collection.findOne({ scanType: SCAN })).toMatchObject({
      inFlightTo: 20,
    });
    expect(await rewindRangeScans(18)).toBe(1);
    expect(await completeRange(SCAN, state, 20)).toBe(false);
    expect(await completeRange(SCAN, state, 15)).toBe(false);
  });

  it('rewinds a marker past the rewritten height and ignores heights above the range', async () => {
    await resetRangeScan(SCAN, 501); // marker 500
    expect(await rewindRangeScans(900)).toBe(0);
    expect((await loadRangeScan(SCAN)).lastScannedBlock).toBe(500);
    expect(await rewindRangeScans(300)).toBe(1);
    expect((await loadRangeScan(SCAN)).lastScannedBlock).toBe(299);
  });

  /** A stored transaction: a skip stands only while its transaction is stored where it says. */
  const storeTransaction = (hash: string, blockNumber: number, blockHash: string) =>
    Transaction.collection.insertOne({ hash, blockNumber, blockHash, transactionIndex: 0 });

  it('remembers skipped transactions', async () => {
    await storeTransaction('0xaa', 5, '0xb5');
    await loadRangeScan(SCAN);
    await recordSkipped(SCAN, { blockNumber: 5, transactionHash: '0xaa', reason: 'test' });
    expect([...(await loadSkipped(SCAN))]).toEqual(['0xaa']);
  });

  it('lets a skip stand only while its transaction is stored in the block the skip names', async () => {
    // Until 2026-12-13 a skip was a transaction hash for good: given up on in an orphan, the
    // transaction stayed left out of the canonical block that held it too.
    await storeTransaction('0xaa', 5, '0xB5');
    await storeTransaction('0xbb', 6, '0xb6new');
    await storeTransaction('0xdd', 8, '0xb8');
    await storeTransaction('0xee', 10, '0xb10');
    await loadRangeScan(SCAN);
    const skip = (blockNumber: number, transactionHash: string, blockHash?: string) =>
      recordSkipped(SCAN, {
        blockNumber,
        transactionHash,
        ...(blockHash ? { blockHash } : {}),
        reason: 'test',
      });
    await skip(5, '0xaa', '0xb5'); // stored in that block
    await skip(6, '0xbb', '0xb6old'); // stored in another block by now
    await skip(7, '0xcc', '0xb7'); // not stored any more
    // entries from before 2026-12-13 name the height only
    await skip(8, '0xdd'); // stored at that height
    await skip(9, '0xee'); // stored at another height by now

    expect([...(await loadSkipped(SCAN))].sort()).toEqual(['0xaa', '0xdd']);

    const entries = ((await ScanProgress.collection.findOne({ scanType: SCAN }))?.skipped ??
      []) as SkippedTransaction[];
    expect(entries).toHaveLength(5);
    expect(await skippedHeights(entries, 0, 100)).toEqual([5, 8]);
    expect(await skippedHeights(entries, 6, 7)).toEqual([]);
    expect(await skippedHeights(entries, 8, 9)).toEqual([8]);
  });

  it('gives the hashes of the skipped transactions in lower case', async () => {
    // the indexers look a transaction up by its lower-case hash, whatever an entry spells
    await storeTransaction('0xaa', 5, '0xb5');
    await ScanProgress.collection.insertOne({
      scanType: SCAN,
      lastScannedBlock: 9,
      skipped: [{ blockNumber: 5, transactionHash: '0xAA', blockHash: '0xB5', reason: 'test' }],
    });
    expect([...(await loadSkipped(SCAN))]).toEqual(['0xaa']);
    // the entry stands for the readers that go by its height too (getLogs)
    const entries = ((await ScanProgress.collection.findOne({ scanType: SCAN }))?.skipped ??
      []) as SkippedTransaction[];
    expect(await skippedHeights(entries, 0, 9)).toEqual([5]);
  });

  it('forgets the skipped transactions a restart covers, so they are tried again', async () => {
    await storeTransaction('0xaa', 5, '0xb5');
    await storeTransaction('0xbb', 50, '0xb50');
    await loadRangeScan(SCAN);
    await recordSkipped(SCAN, { blockNumber: 5, transactionHash: '0xaa', reason: 'test' });
    await recordSkipped(SCAN, { blockNumber: 50, transactionHash: '0xbb', reason: 'test' });
    expect([...(await loadSkipped(SCAN))].sort()).toEqual(['0xaa', '0xbb']);
    await resetRangeScan(SCAN, 10);
    expect([...(await loadSkipped(SCAN))]).toEqual(['0xaa']);
    await resetRangeScan(SCAN, 0);
    expect([...(await loadSkipped(SCAN))]).toEqual([]);
  });

  it('moves a marker back only, when told so', async () => {
    // the log CLI's --from: a marker put above what was read would count unread blocks as read
    const marker = () => ScanProgress.collection.findOne({ scanType: SCAN });
    await resetRangeScan(SCAN, 101); // marker 100
    const state = await loadRangeScan(SCAN);
    await claimRange(SCAN, state, 150);

    // ahead: refused, and the marker is left as it was, with its announcement
    expect(await resetRangeScan(SCAN, 102, { backOnly: true })).toBe(false);
    expect(await marker()).toMatchObject({
      lastScannedBlock: 100,
      inFlightTo: 150,
      generation: state.generation,
    });

    // block 100 is read: the next run may start at 101
    expect(await resetRangeScan(SCAN, 101, { backOnly: true })).toBe(true);
    expect(await marker()).toMatchObject({
      lastScannedBlock: 100,
      inFlightTo: null,
      generation: (state.generation ?? 0) + 1,
    });

    expect(await resetRangeScan(SCAN, 50, { backOnly: true })).toBe(true);
    expect((await loadRangeScan(SCAN)).lastScannedBlock).toBe(49);
    // where the marker stood before no longer counts
    expect(await resetRangeScan(SCAN, 95, { backOnly: true })).toBe(false);
    expect((await loadRangeScan(SCAN)).lastScannedBlock).toBe(49);
  });

  it('creates no marker when it may only move one back, and places one anywhere otherwise', async () => {
    expect(await resetRangeScan(SCAN, 1, { backOnly: true })).toBe(false);
    expect(await resetRangeScan(SCAN, 0, { backOnly: true })).toBe(false);
    expect(await ScanProgress.collection.findOne({ scanType: SCAN })).toBeNull();

    expect(await resetRangeScan(SCAN, 500)).toBe(true);
    expect((await loadRangeScan(SCAN)).lastScannedBlock).toBe(499);
    expect(await resetRangeScan(SCAN, 900)).toBe(true);
    expect((await loadRangeScan(SCAN)).lastScannedBlock).toBe(899);
  });

  it('reads a block number from the arguments of a tool, digits only', () => {
    expect(blockArgument(['--once'], '--from')).toBeUndefined();
    expect(blockArgument(['--from', '0', '--once'], '--from')).toBe(0);
    expect(blockArgument(['--once', '--from', '3400000'], '--from')).toBe(3_400_000);
    // Until 2026-12-13 parseInt read these: 0x64 as block 0 (the whole history again), 100abc as
    // block 100; and a flag that came last, without its value, was passed over.
    const refused = ['0x64', '100abc', '1e6', '-1', '1.5', ' 7', '', '--once', '9007199254740993'];
    for (const value of refused) {
      expect(() => blockArgument(['--from', value], '--from')).toThrow(
        '--from needs a block number'
      );
    }
    expect(() => blockArgument(['--once', '--from'], '--from')).toThrow(
      '--from needs a block number'
    );
  });

  it('has the internal transaction CLI read its --from that way', async () => {
    await resetRangeScan(SCAN, 101); // marker 100
    await expect(internalTransactionsMain(['--from', '0x64', '--once'])).rejects.toThrow(
      '--from needs a block number'
    );
    await expect(internalTransactionsMain(['--once', '--from'])).rejects.toThrow(
      '--from needs a block number'
    );
    expect((await loadRangeScan(SCAN)).lastScannedBlock).toBe(100);
  }, 30_000);
});

describe('indexToConfirmedHead (tools/internal-txs.ts)', () => {
  // The indexer stays below blocks that are not stored, so this chain is stored whole: the
  // fixture transactions keep their order, ten blocks apart, on a chain of 100 blocks.
  const HEAD = 100;
  const CONFIRMATIONS = 12;
  const ORIGINAL_HEIGHTS = [
    ...new Set([...NAMES.map((name) => fixtures[name].transaction.blockNumber), 1_300_000]),
  ].sort((a, b) => a - b);
  const heightOf = (original: number) => (ORIGINAL_HEIGHTS.indexOf(original) + 1) * 10;
  const storeBlocks = (from: number, to: number) =>
    Block.collection.insertMany(
      Array.from({ length: to - from + 1 }, (_, i) => ({
        number: from + i,
        hash: `0xblock${from + i}`,
      }))
    );

  beforeEach(async () => {
    await seedTransactions(heightOf);
    await storeBlocks(0, HEAD);
  });

  it('indexes up to the confirmed head and registers created contracts', async () => {
    const created: string[] = [];
    const result = await indexToConfirmedHead(new FakeTraceSource(), {
      confirmations: CONFIRMATIONS,
      onContractCreated: async (contract) => {
        created.push(contract.address);
      },
    });
    expect(result.lastScannedBlock).toBe(HEAD - CONFIRMATIONS - 1);
    expect(result.internalTransactions).toBe(19);
    expect(result.pending).toBeNull();
    expect(created.sort()).toEqual([
      '0x79f9217c39687ffa4808032a446c3db76970ca65',
      '0xd26488ea362005b023bc9f55157370c63c94d0c7',
    ]);
    // nothing left to do
    const again = await indexToConfirmedHead(new FakeTraceSource(), {
      confirmations: CONFIRMATIONS,
    });
    expect(again.ranges).toBe(0);
  });

  const MINUTE = 60_000;

  it('skips a transaction it cannot trace only after ten minutes of failing', async () => {
    // until 2026-12-13 three runs (about 30 s) were enough: a node that restarted for longer
    // cost transactions their internal transactions
    const source = new FakeTraceSource();
    source.traces.delete(swap.transaction.hash);
    let clock = 0;
    const attempts = new Map<string, TraceAttempts>();
    const options = { confirmations: CONFIRMATIONS, attempts, now: () => clock };

    for (let run = 0; run < 3; run++) {
      const result = await indexToConfirmedHead(source, options);
      expect(result.pending?.transactionHash).toBe(swap.transaction.hash);
      expect(result.lastScannedBlock).toBe(heightOf(swap.transaction.blockNumber) - 1);
      clock += 15_000;
    }
    expect([...(await loadSkipped('internal-transactions'))]).toEqual([]);

    clock = 10 * MINUTE;
    const later = await indexToConfirmedHead(source, options);
    expect(later.pending).toBeNull();
    expect(later.lastScannedBlock).toBe(HEAD - CONFIRMATIONS - 1);
    expect([...(await loadSkipped('internal-transactions'))]).toEqual([swap.transaction.hash]);
    expect(
      await InternalTransaction.countDocuments({ transactionHash: swap.transaction.hash })
    ).toBe(0);
    expect(await InternalTransaction.countDocuments({})).toBe(19 - 12);
    expect(attempts.size).toBe(0);
  });

  it('does not skip a transaction while the node cannot trace the one before it either', async () => {
    // a node without the state of old blocks (or with traces turned on late) fails every old
    // transaction: none of them is skipped, the indexer waits for the node
    const source = new FakeTraceSource();
    source.cannotTrace.add(swap.transaction.hash);
    let clock = 0;
    const attempts = new Map<string, TraceAttempts>();
    const options = { confirmations: CONFIRMATIONS, attempts, now: () => clock };
    const swapHeight = heightOf(swap.transaction.blockNumber);
    expect((await indexToConfirmedHead(source, options)).lastScannedBlock).toBe(swapHeight - 1);
    const below = (await Transaction.findOne({ blockNumber: { $lt: swapHeight } })
      .sort({ blockNumber: -1 })
      .lean()) as { hash: string };
    source.cannotTrace.add(below.hash);

    for (const minutes of [1, 2, 10]) {
      clock = minutes * MINUTE;
      expect((await indexToConfirmedHead(source, options)).pending?.transactionHash).toBe(
        swap.transaction.hash
      );
    }
    expect([...(await loadSkipped('internal-transactions'))]).toEqual([]);

    // the node traces the one before again: the next decision comes ten minutes after the last
    source.cannotTrace.delete(below.hash);
    clock = 15 * MINUTE;
    expect((await indexToConfirmedHead(source, options)).pending?.transactionHash).toBe(
      swap.transaction.hash
    );
    clock = 20 * MINUTE;
    const later = await indexToConfirmedHead(source, options);
    expect(later.pending).toBeNull();
    expect([...(await loadSkipped('internal-transactions'))]).toEqual([swap.transaction.hash]);
  });

  it('counts the failures of a transaction in the block it is in: in another one it starts again', async () => {
    // Until 2026-12-13 the count went by the hash alone: a transaction that had failed for ten
    // minutes in an orphan was given up on at its first failure in the block that replaced it.
    const source = new FakeTraceSource();
    source.cannotTrace.add(swap.transaction.hash);
    const height = heightOf(swap.transaction.blockNumber);
    const attempts = new Map<string, TraceAttempts>([
      [swap.transaction.hash, { blockNumber: height, blockHash: '0xanother', count: 5, since: 0 }],
    ]);
    const clock = 20 * MINUTE;

    const result = await indexToConfirmedHead(source, {
      confirmations: CONFIRMATIONS,
      attempts,
      now: () => clock,
    });

    expect(result.pending?.transactionHash).toBe(swap.transaction.hash);
    expect(attempts.get(swap.transaction.hash)).toEqual({
      blockNumber: height,
      blockHash: swap.transaction.blockHash.toLowerCase(),
      count: 1,
      since: clock,
    });
    expect([...(await loadSkipped('internal-transactions'))]).toEqual([]);
  });

  it('traces a transaction it had given up on once its block was replaced, within the same run', async () => {
    // Until 2026-12-13 the skips were read once a run and went by the hash alone: a transaction
    // given up on in an orphan stayed left out of the block that took the orphan's place.
    const height = heightOf(swap.transaction.blockNumber);
    const replacement = `0x${'be'.repeat(32)}`;
    await ScanProgress.collection.insertOne({
      scanType: 'internal-transactions',
      lastScannedBlock: -1,
      skipped: [
        {
          blockNumber: height,
          transactionHash: swap.transaction.hash,
          blockHash: swap.transaction.blockHash,
          reason: 'test',
        },
      ],
    });
    // while the first range is read, the swap's block is replaced by one that holds it too
    const source = new FakeTraceSource();
    const trace = source.traceTransaction.bind(source);
    let replaced = false;
    source.traceTransaction = async (hash: string) => {
      if (!replaced) {
        replaced = true;
        await Transaction.collection.updateOne(
          { hash: swap.transaction.hash },
          { $set: { blockHash: replacement } }
        );
        source.traces.set(
          swap.transaction.hash,
          swap.traces.map((frame) => ({ ...frame, blockHash: replacement }))
        );
        await rewindRangeScans(height);
      }
      return trace(hash);
    };

    const result = await indexToConfirmedHead(source, { confirmations: CONFIRMATIONS });

    expect(replaced).toBe(true);
    expect(result.pending).toBeNull();
    expect(result.lastScannedBlock).toBe(HEAD - CONFIRMATIONS - 1);
    const frames = (await InternalTransaction.find({
      transactionHash: swap.transaction.hash,
    }).lean()) as Array<{ blockHash?: string }>;
    expect(frames).toHaveLength(12);
    expect([...new Set(frames.map((frame) => frame.blockHash))]).toEqual([replacement]);
    expect(await InternalTransaction.countDocuments({})).toBe(19);
  });

  it('forgets the failures of a transaction once it was traced', async () => {
    const source = new FakeTraceSource();
    source.cannotTrace.add(swap.transaction.hash);
    const attempts = new Map<string, TraceAttempts>();
    const options = { confirmations: CONFIRMATIONS, attempts, now: () => 0 };
    await indexToConfirmedHead(source, options);
    expect(attempts.get(swap.transaction.hash)).toMatchObject({ count: 1, since: 0 });

    source.cannotTrace.delete(swap.transaction.hash);
    const result = await indexToConfirmedHead(source, options);
    expect(result.pending).toBeNull();
    expect(attempts.size).toBe(0);
    expect(await InternalTransaction.countDocuments({})).toBe(19);
  });

  it('stays below a block that is not stored, and reads on when the history is filled in', async () => {
    // a backfill under way: the head is stored (the listener), the history only up to block 24
    await Block.deleteMany({ number: { $gte: 25, $lte: 60 } });
    const late = await Transaction.find({ blockNumber: { $gte: 25, $lte: 60 } }).lean();
    await Transaction.deleteMany({ blockNumber: { $gte: 25, $lte: 60 } });
    expect(late.length).toBeGreaterThan(0);

    const source = new FakeTraceSource();
    const options = { confirmations: CONFIRMATIONS };
    const before = await indexToConfirmedHead(source, options);
    expect(before.lastScannedBlock).toBe(24);
    expect(await InternalTransaction.countDocuments({ blockNumber: { $gt: 24 } })).toBe(0);
    // waiting: nothing is recorded as done past the hole
    expect((await indexToConfirmedHead(source, options)).ranges).toBe(0);
    expect((await loadRangeScan('internal-transactions')).lastScannedBlock).toBe(24);

    // the backfill arrives: transactions first, then their blocks (the order the sync writes in)
    await Transaction.collection.insertMany(late);
    await storeBlocks(25, 60);
    const after = await indexToConfirmedHead(source, options);
    expect(after.lastScannedBlock).toBe(HEAD - CONFIRMATIONS - 1);
    expect(await InternalTransaction.countDocuments({})).toBe(19);
  });

  it('starts at the block this explorer keeps its history from', async () => {
    // history kept from block 45 on: the blocks below are never stored
    await Block.deleteMany({ number: { $lt: 45 } });
    const source = new FakeTraceSource();
    expect((await indexToConfirmedHead(source, { confirmations: CONFIRMATIONS })).ranges).toBe(0);
    const result = await indexToConfirmedHead(source, {
      confirmations: CONFIRMATIONS,
      firstBlock: 45,
    });
    expect(result.lastScannedBlock).toBe(HEAD - CONFIRMATIONS - 1);
    expect(await InternalTransaction.countDocuments({ blockNumber: { $lt: 45 } })).toBe(0);
    expect(await InternalTransaction.countDocuments({ blockNumber: { $gte: 45 } })).toBeGreaterThan(
      0
    );
  });
});

describe('storedRange and firstMissingBlock (lib/sync/range-scan.ts)', () => {
  const store = (...numbers: number[]) =>
    Block.collection.insertMany(numbers.map((number) => ({ number, hash: `0xb${number}` })));
  const run = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i);

  it('is the whole range when every block of it is stored', async () => {
    await store(...run(0, 50));
    expect(await storedRange(0, 50)).toEqual({ from: 0, to: 50 });
    expect(await storedRange(10, 20)).toEqual({ from: 10, to: 20 });
    expect(await firstMissingBlock(0, 50)).toBeNull();
  });

  it('ends before the first block that is not stored', async () => {
    await store(...run(0, 9), ...run(11, 30), 40);
    expect(await storedRange(0, 40)).toEqual({ from: 0, to: 9 });
    expect(await storedRange(11, 40)).toEqual({ from: 11, to: 30 });
    expect(await firstMissingBlock(0, 40)).toBe(10);
    expect(await firstMissingBlock(11, 40)).toBe(31);
    expect(await firstMissingBlock(0, 9)).toBeNull();
  });

  it('is nothing while the first block of the range is not stored', async () => {
    await store(0, 40);
    expect(await storedRange(1, 37)).toBeNull();
    expect(await storedRange(41, 45)).toBeNull();
    expect(await storedRange(5, 4)).toBeNull();
    expect(await firstMissingBlock(0, 40)).toBe(1);
    expect(await firstMissingBlock(41, 45)).toBe(41);
    expect(await firstMissingBlock(5, 4)).toBeNull();
  });

  it('finds the first hole of a long chain', async () => {
    await store(...run(0, 4999).filter((number) => number !== 3210 && number !== 4000));
    expect(await firstMissingBlock(0, 4999)).toBe(3210);
    expect(await storedRange(3000, 4999)).toEqual({ from: 3000, to: 3209 });
  });
});

describe('Geth call traces', () => {
  const A = '0x' + 'a'.repeat(40);
  const R = '0x' + 'b'.repeat(40);
  const W = '0x' + 'c'.repeat(40);
  const L = '0x' + 'd'.repeat(40);
  const C = '0x' + 'e'.repeat(40);
  const X = '0x' + '1'.repeat(40);
  const Y = '0x' + '2'.repeat(40);
  const B = '0x' + '3'.repeat(40);
  const tree: GethCallFrame = {
    type: 'CALL',
    from: A,
    to: R,
    value: '0x10',
    gas: '0x30000',
    gasUsed: '0x20000',
    input: '0x12345678',
    calls: [
      { type: 'CALL', from: R, to: W, value: '0x5', gas: '0x900', gasUsed: '0x0', input: '0x' },
      {
        type: 'DELEGATECALL',
        from: R,
        to: L,
        value: '0x10',
        gas: '0x8000',
        gasUsed: '0x7000',
        input: '0xabcdef01',
        calls: [
          {
            type: 'CREATE',
            from: R,
            to: C,
            value: '0x0',
            gas: '0x6000',
            gasUsed: '0x5000',
            input: '0x6080',
            output: '0x6000',
          },
        ],
      },
      {
        type: 'CALL',
        from: R,
        to: X,
        value: '0x0',
        gas: '0x1000',
        gasUsed: '0x1000',
        input: '0x',
        error: 'execution reverted',
        calls: [
          { type: 'CALL', from: X, to: Y, value: '0x1', gas: '0x800', gasUsed: '0x0', input: '0x' },
        ],
      },
      {
        type: 'SELFDESTRUCT',
        from: R,
        to: B,
        value: '0x7',
        gas: '0x0',
        gasUsed: '0x0',
        input: '0x',
      },
    ],
  };

  it('lists the frames depth first with Parity paths and subtrace counts', () => {
    const frames = parityTracesFromGethCallTrace(tree);
    expect(frames.map((frame) => [frame.type, frame.traceAddress, frame.subtraces])).toEqual([
      ['call', [], 4],
      ['call', [0], 0],
      ['call', [1], 1],
      ['create', [1, 0], 0],
      ['call', [2], 1],
      ['call', [2, 0], 0],
      ['suicide', [3], 0],
    ]);
    // value only moves in CALL / CALLCODE
    expect(frames[2].action).toMatchObject({ callType: 'delegatecall', value: '0x0' });
    expect(frames[3].result).toMatchObject({ address: C });
    expect(frames[4]).toMatchObject({ error: 'execution reverted', result: null });
  });

  it('becomes the same internal transactions as a Parity trace', () => {
    const docs = internalTransactionsFromTraces(parityTracesFromGethCallTrace(tree), {
      transactionHash: '0x' + 'f'.repeat(64),
      blockNumber: 10,
      blockHash: '0x' + '9'.repeat(64),
      transactionIndex: 0,
      timestamp: 1_760_000_000,
    });
    expect(docs.map((doc) => [doc.type, doc.callType, doc.to, doc.value, doc.reverted])).toEqual([
      ['call', 'call', W, '5', false],
      ['call', 'delegatecall', L, '0', false],
      ['create', null, null, '0', false],
      ['call', 'call', X, '0', true],
      ['call', 'call', Y, '1', true],
      ['selfdestruct', null, B, '7', false],
    ]);
    expect(docs[2]).toMatchObject({ createdContract: C });
  });

  it('leaves out calls into a precompile that move no value, as a Parity trace does', () => {
    const precompile = (n: string) => '0x' + n.padStart(40, '0');
    const E = '0x' + '5'.repeat(40); // an account without code
    const frames = parityTracesFromGethCallTrace({
      type: 'CALL',
      from: A,
      to: R,
      value: '0x0',
      gas: '0x30000',
      gasUsed: '0x20000',
      input: '0x12345678',
      calls: [
        // ecrecover and sha256, as Geth 1.10+ lists them
        {
          type: 'STATICCALL',
          from: R,
          to: precompile('1'),
          gas: '0xbb8',
          gasUsed: '0xbb8',
          input: '0x00',
        },
        {
          type: 'STATICCALL',
          from: R,
          to: precompile('2'),
          gas: '0x100',
          gasUsed: '0x48',
          input: '0x',
        },
        // a value moved to a precompile stays a transfer
        {
          type: 'CALL',
          from: R,
          to: precompile('4'),
          value: '0x3e8',
          gas: '0x8fc',
          gasUsed: '0x12',
          input: '0x',
        },
        // not a precompile: kept even without value
        { type: 'CALL', from: R, to: E, value: '0x0', gas: '0x100', gasUsed: '0x0', input: '0x' },
        // a failed call into a precompile (0x0A, written in capitals) goes too
        {
          type: 'CALL',
          from: R,
          to: precompile('A'),
          value: '0x0',
          gas: '0xd7a',
          gasUsed: '0xd7a',
          input: '0x',
          error: 'out of gas',
        },
        {
          type: 'CALL',
          from: R,
          to: W,
          value: '0x5',
          gas: '0x900',
          gasUsed: '0x800',
          input: '0x',
          calls: [
            {
              type: 'STATICCALL',
              from: W,
              to: precompile('100'),
              gas: '0xd7a',
              gasUsed: '0xd7a',
              input: '0x',
            },
          ],
        },
      ],
    });
    expect(frames.map((frame) => [frame.action.to, frame.traceAddress, frame.subtraces])).toEqual([
      [R, [], 3],
      [precompile('4'), [0], 0],
      [E, [1], 0],
      [W, [2], 0],
    ]);
    expect(frames[1].action).toMatchObject({ callType: 'call', value: '0x3e8' });
  });

  it('switches to debug_traceTransaction on a node without trace_transaction', async () => {
    const seen: string[] = [];
    const node = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        const call = JSON.parse(raw) as { id: number; method: string };
        seen.push(call.method);
        res.setHeader('content-type', 'application/json');
        const params = (JSON.parse(raw) as { params?: unknown[] }).params ?? [];
        if (call.method === 'eth_getTransactionByHash') {
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: call.id,
              result: {
                hash: params[0],
                blockHash: '0x' + '9'.repeat(64),
                blockNumber: '0xa',
                transactionIndex: '0x0',
              },
            })
          );
          return;
        }
        res.end(
          JSON.stringify(
            call.method === 'trace_transaction'
              ? {
                  jsonrpc: '2.0',
                  id: call.id,
                  error: {
                    code: -32601,
                    message: 'the method trace_transaction does not exist/is not available',
                  },
                }
              : { jsonrpc: '2.0', id: call.id, result: tree }
          )
        );
      });
    });
    await new Promise<void>((resolve) => node.listen(0, '127.0.0.1', resolve));
    const source = createTraceSource(`http://127.0.0.1:${(node.address() as AddressInfo).port}`);
    try {
      // the indexer traces several transactions at once: all of the first wave must switch
      const wave = await Promise.all(
        ['f', 'e', 'd'].map((digit) => source.traceTransaction('0x' + digit.repeat(64)))
      );
      expect(wave.map((frames) => frames?.length)).toEqual([7, 7, 7]);
      // every frame names its transaction and block, which the indexer checks
      expect(wave[0]?.[0]).toMatchObject({
        transactionHash: '0x' + 'f'.repeat(64),
        blockHash: '0x' + '9'.repeat(64),
        blockNumber: 10,
        transactionPosition: 0,
      });
      seen.length = 0;
      const second = await source.traceTransaction('0x' + 'c'.repeat(64));
      expect(second).toHaveLength(7);
      // after the first wave only debug_traceTransaction is asked
      expect(seen.sort()).toEqual(['debug_traceTransaction', 'eth_getTransactionByHash']);
    } finally {
      source.close();
      await new Promise((resolve) => node.close(resolve));
    }
  });

  it('reads traces over an IPC socket, where Ovbc serves its trace API', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-ipc-'));
    const socketPath = path.join(dir, 'node.ipc');
    const frames = [{ type: 'call', traceAddress: [], transactionHash: '0x' + 'a'.repeat(64) }];
    const node = net.createServer((socket) => {
      let pending = '';
      socket.on('data', (chunk) => {
        pending += chunk;
        let call: { id: number; method: string };
        try {
          call = JSON.parse(pending);
        } catch {
          return; // the rest of the request is still on its way
        }
        pending = '';
        const result = call.method === 'trace_transaction' ? frames : null;
        socket.write(JSON.stringify({ jsonrpc: '2.0', id: call.id, result }));
      });
    });
    await new Promise<void>((resolve) => node.listen(socketPath, resolve));
    const source = createTraceSource(`ipc://${socketPath}`);
    try {
      expect(await source.traceTransaction('0x' + 'a'.repeat(64))).toEqual(frames);
    } finally {
      // the server only closes once the source has let go of its connection
      source.close();
      await new Promise((resolve) => node.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('recognises missing-method errors', () => {
    expect(isMethodMissing({ error: { code: -32601, message: 'x' } })).toBe(true);
    expect(
      isMethodMissing(new Error('the method trace_transaction does not exist/is not available'))
    ).toBe(true);
    expect(isMethodMissing(new Error('execution timeout'))).toBe(false);
  });
});

describe('createTraceSource: what a failure means', () => {
  type Reply = { result?: unknown; error?: { code: number; message: string } } | undefined;
  const HASH = '0x' + 'a'.repeat(64);
  const FRAMES = [{ type: 'call', traceAddress: [], transactionHash: HASH }];

  /** A JSON-RPC node over HTTP; `answer` gives the reply to a call, undefined for none. */
  async function httpNode(answer: (method: string, params: unknown[]) => Reply) {
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        const call = JSON.parse(raw) as { id: number; method: string; params?: unknown[] };
        const reply = answer(call.method, call.params ?? []);
        if (!reply) return; // no answer: the client runs out of time
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, ...reply }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return {
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      close: async () => {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      },
    };
  }

  const failureOf = (promise: Promise<unknown>) =>
    promise.then(
      () => {
        throw new Error('the trace did not fail');
      },
      (error: unknown) => error as Error
    );

  it('counts an error the node answered against the transaction', async () => {
    const node = await httpNode(() => ({ error: { code: -32000, message: 'execution timeout' } }));
    const source = createTraceSource(node.url);
    try {
      const error = await failureOf(source.traceTransaction(HASH));
      expect(error).toBeInstanceOf(TraceFailedError);
      expect(error.message).toBe('the node could not trace it (-32000: execution timeout)');
    } finally {
      await node.close();
    }
  });

  it('counts a trace that runs out of time while the node answers other requests', async () => {
    const node = await httpNode((method) =>
      method === 'eth_blockNumber' ? { result: '0x10' } : undefined
    );
    const source = createTraceSource(node.url, 300);
    try {
      const error = await failureOf(source.traceTransaction(HASH));
      expect(error).toBeInstanceOf(TraceFailedError);
      expect(error.message).toContain('while the node answers other requests');
    } finally {
      await node.close();
    }
  });

  it('takes no answer at all, or a refused connection, for the node being away', async () => {
    const silent = await httpNode(() => undefined);
    const source = createTraceSource(silent.url, 300);
    try {
      const error = await failureOf(source.traceTransaction(HASH));
      expect(error).not.toBeInstanceOf(TraceFailedError);
      expect(error.name).toBe('TimeoutError');
    } finally {
      await silent.close();
    }

    const gone = await httpNode(() => undefined);
    await gone.close(); // nothing listens on the port any more
    const refused = await failureOf(createTraceSource(gone.url, 1_000).traceTransaction(HASH));
    expect(refused).not.toBeInstanceOf(TraceFailedError);
  });

  it('takes a missing IPC socket for the node being away', async () => {
    // Ovbc serves its trace API over IPC only, and the socket is gone while it restarts
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-ipc-'));
    const source = createTraceSource(`ipc://${path.join(dir, 'node.ipc')}`, 1_000);
    try {
      const error = await failureOf(source.traceTransaction(HASH));
      expect(error).not.toBeInstanceOf(TraceFailedError);
    } finally {
      source.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('takes a node without either trace method for its set-up, not for the transaction', async () => {
    const node = await httpNode((method) => ({
      error: { code: -32601, message: `the method ${method} does not exist/is not available` },
    }));
    const source = createTraceSource(node.url);
    try {
      const error = await failureOf(source.traceTransaction(HASH));
      expect(error).not.toBeInstanceOf(TraceFailedError);
      expect(isMethodMissing(error)).toBe(true);
    } finally {
      await node.close();
    }
  });

  it("ends Geth's tracer before the client stops waiting", async () => {
    let tracerOptions: unknown = null;
    const node = await httpNode((method, params) => {
      if (method === 'trace_transaction') {
        return { error: { code: -32601, message: 'the method trace_transaction does not exist' } };
      }
      if (method === 'debug_traceTransaction') {
        tracerOptions = params[1];
        return { result: { type: 'CALL', from: SENDER, to: ROUTER, value: '0x0', gas: '0x0' } };
      }
      return { result: { hash: params[0], blockHash: '0x' + '9'.repeat(64), blockNumber: '0x1' } };
    });
    const source = createTraceSource(node.url, 10_000);
    try {
      expect(await source.traceTransaction(HASH)).toHaveLength(1);
      // a trace too heavy for the node comes back as the node's error, not as our timeout
      expect(tracerOptions).toEqual({ tracer: 'callTracer', timeout: '5s' });
    } finally {
      await node.close();
    }
  });

  it('keeps the IPC connection after an error the node answered', async () => {
    // until 2026-12-13 any error closed the socket, and with it the traces of the other
    // transactions in flight on it
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-ipc-'));
    const socketPath = path.join(dir, 'node.ipc');
    let connections = 0;
    let calls = 0;
    const node = net.createServer((socket) => {
      connections++;
      let pending = '';
      socket.on('data', (chunk) => {
        pending += chunk;
        let call: { id: number; method: string };
        try {
          call = JSON.parse(pending);
        } catch {
          return; // the rest of the request is still on its way
        }
        pending = '';
        calls++;
        const reply: Reply =
          calls === 1
            ? { error: { code: -32000, message: 'execution timeout' } }
            : { result: FRAMES };
        socket.write(JSON.stringify({ jsonrpc: '2.0', id: call.id, ...reply }));
      });
    });
    await new Promise<void>((resolve) => node.listen(socketPath, resolve));
    const source = createTraceSource(`ipc://${socketPath}`);
    try {
      expect(await failureOf(source.traceTransaction(HASH))).toBeInstanceOf(TraceFailedError);
      expect(await source.traceTransaction(HASH)).toEqual(FRAMES);
      expect(connections).toBe(1);
    } finally {
      source.close();
      await new Promise((resolve) => node.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
