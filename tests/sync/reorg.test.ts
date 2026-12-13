/**
 * Reorg handling (lib/sync/reorg.ts) against mongodb-memory-server with a
 * fake node that serves the canonical chain.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  Block,
  InternalTransaction,
  Log,
  ScanProgress,
  Token,
  TokenTransfer,
  Transaction,
} from '@/models/index';
import {
  REPLACEMENT_TAKEOVER_MS,
  findCommonAncestor,
  finishReplacements,
  normalizeBlock,
  normalizeTransaction,
  processNewBlock,
  replaceBlock,
  resolveSyncSettings,
  storeNewBlocks,
  upsertTransactions,
  verifyConfirmationWindow,
  type RawTransaction,
  type SyncSettings,
} from '@/lib/sync';
import { logger } from '@/lib/logger';
import {
  claimRange,
  completeRange,
  heldHeights,
  holdHeight,
  loadRangeScan,
  loadSkipped,
  nextStoredRange,
  releaseHold,
} from '@/lib/sync/range-scan';
import {
  FakeNode,
  block,
  canonicalChain,
  dbHash,
  hashOf,
  seed,
  tx,
  type TestBlock,
} from './helpers';

let mongod: MongoMemoryServer;

const settings: SyncSettings = { confirmations: 12, maxReorgDepth: 64 };

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri('explorerDB_reorg'), {
    autoIndex: false,
    autoCreate: false,
  });
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  await mongoose.connection.db?.dropDatabase();
});

describe('resolveSyncSettings', () => {
  it('prefers env over config over defaults', () => {
    expect(resolveSyncSettings(undefined, {})).toEqual({ confirmations: 12, maxReorgDepth: 64 });
    expect(resolveSyncSettings({ confirmations: 20, maxReorgDepth: 10 }, {})).toEqual({
      confirmations: 20,
      maxReorgDepth: 10,
    });
    expect(
      resolveSyncSettings(
        { confirmations: 20 },
        { SYNC_CONFIRMATIONS: '6', SYNC_MAX_REORG_DEPTH: 'x' }
      )
    ).toEqual({
      confirmations: 6,
      maxReorgDepth: 64,
    });
  });
});

describe('upserts', () => {
  it('writes blocks by number and transactions by hash idempotently', async () => {
    const chain = canonicalChain(2, { 1: ['0xt1'] });
    await seed(chain);
    await seed(chain);
    expect(await Block.countDocuments({})).toBe(3);
    expect(await Transaction.countDocuments({})).toBe(1);
    const doc = (await Transaction.findOne({ hash: '0xt1' }).lean()) as {
      from?: string;
      blockNumber?: number;
    };
    expect(doc.from).toBe('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'); // lowercased
    expect(doc.blockNumber).toBe(1);
  });

  it('stores what the web3.js sync stored from what viem returns', () => {
    // block 1 of VirBiCoin: viem gives the nonce in hex, the database holds it in decimal
    const raw = {
      ...block(1, 'can', hashOf('can', 0)),
      nonce: '0x69412da3cce24933',
      size: '0x21c',
    };
    expect(normalizeBlock(raw)).toMatchObject({ nonce: '7584393429008927027', size: 540 });

    const creation = { ...tx('0xc1', raw), to: null, value: 0n, gas: 3_000_000n };
    const receipt = {
      status: 'success',
      gasUsed: 2_777_179n,
      contractAddress: '0xD26488EA362005B023BC9F55157370C63C94D0C7',
    };
    expect(normalizeTransaction(creation, receipt, raw)).toMatchObject({
      to: null,
      creates: '0xd26488ea362005b023bc9f55157370c63c94d0c7',
      status: 1,
      gasUsed: 2_777_179,
      value: '0',
      gas: 3_000_000,
    });
  });
});

describe('processNewBlock', () => {
  it('(a) replaces a depth-1 orphan when the new block does not build on it', async () => {
    const canonical = canonicalChain(11, { 10: ['0xcan10tx'] });
    const orphan10 = block(10, 'orp', canonical[9].hash, ['0xorphantx']);
    await seed([...canonical.slice(0, 10), orphan10]);
    await TokenTransfer.collection.insertOne({
      transactionHash: '0xorphantx',
      tokenAddress: '0xt',
      blockNumber: 10,
    });
    await ScanProgress.collection.insertOne({ scanType: 'tokens', lastScannedBlock: 500 });
    // token transfer markers above the replaced height are rewound, the others kept
    await Token.collection.insertMany([
      { address: '0xt1', transfersScannedTo: 500 },
      { address: '0xt2', transfersScannedTo: 5 },
    ]);

    const node = new FakeNode(canonical);
    const result = await processNewBlock(node, 11, settings);

    expect(result.status).toBe('inserted');
    expect(result.reorg).toMatchObject({ resolved: true, ancestor: 9, replaced: [10] });
    expect(await dbHash(10)).toBe(canonical[10].hash);
    expect(await dbHash(11)).toBe(canonical[11].hash);
    expect(await Transaction.countDocuments({ hash: '0xorphantx' })).toBe(0);
    expect(await Transaction.countDocuments({ hash: '0xcan10tx' })).toBe(1);
    expect(await TokenTransfer.countDocuments({})).toBe(0);
    const markers = await Token.collection.find({}).sort({ address: 1 }).toArray();
    expect(markers.map((token) => token.transfersScannedTo)).toEqual([9, 5]);
    const scan = (await ScanProgress.findOne({ scanType: 'tokens' }).lean()) as {
      lastScannedBlock: number;
    };
    expect(scan.lastScannedBlock).toBe(9);
  });

  it('removes the internal transactions of an orphaned block and rewinds the range indexers', async () => {
    const canonical = canonicalChain(11, { 10: ['0xcan10tx'] });
    const orphan10 = block(10, 'orp', canonical[9].hash, ['0xorphantx']);
    await seed([...canonical.slice(0, 10), orphan10]);
    await InternalTransaction.collection.insertMany([
      { transactionHash: '0xorphantx', index: 1, blockNumber: 10, blockHash: orphan10.hash },
      { transactionHash: '0xolder', index: 1, blockNumber: 9, blockHash: canonical[9].hash },
    ]);
    await ScanProgress.collection.insertMany([
      { scanType: 'internal-transactions', lastScannedBlock: 500, generation: 3 },
      // still working on a range that holds height 10
      { scanType: 'erc1155', lastScannedBlock: 5, inFlightTo: 20 },
      // the live head only: nothing to rewind
      { scanType: 'tokens', lastScannedBlock: 8 },
    ]);

    await processNewBlock(new FakeNode(canonical), 11, settings);

    expect(await InternalTransaction.countDocuments({ transactionHash: '0xorphantx' })).toBe(0);
    expect(await InternalTransaction.countDocuments({ transactionHash: '0xolder' })).toBe(1);
    const markers = (await ScanProgress.find({}).lean()) as Array<{
      scanType: string;
      lastScannedBlock: number;
      generation?: number;
      inFlightTo?: number | null;
    }>;
    const byType = Object.fromEntries(markers.map((marker) => [marker.scanType, marker]));
    expect(byType['internal-transactions']).toMatchObject({ lastScannedBlock: 9, generation: 4 });
    // Below the rewritten heights the marker stays. Its announced range holds height 10: one
    // bump tells the indexer to redo its range, and the announcement goes with it. Until
    // 2026-12-13 the announcement stayed, and the new block 11 bumped the marker once more
    expect(byType.erc1155).toMatchObject({ lastScannedBlock: 5, generation: 1, inFlightTo: null });
    expect(byType.tokens.lastScannedBlock).toBe(8);
  });

  it('(b) resolves a depth-3 reorg back to the common ancestor', async () => {
    const canonical = canonicalChain(11);
    const orp8 = block(8, 'orp', canonical[7].hash, ['0xo8']);
    const orp9 = block(9, 'orp', orp8.hash, ['0xo9']);
    const orp10 = block(10, 'orp', orp9.hash, ['0xo10']);
    await seed([...canonical.slice(0, 8), orp8, orp9, orp10]);

    const node = new FakeNode(canonical);
    const result = await processNewBlock(node, 11, settings);

    expect(result.reorg).toMatchObject({ resolved: true, ancestor: 7, replaced: [8, 9, 10] });
    for (const h of [8, 9, 10, 11]) expect(await dbHash(h)).toBe(canonical[h].hash);
    expect(await Transaction.countDocuments({ hash: { $in: ['0xo8', '0xo9', '0xo10'] } })).toBe(0);
    expect(await ScanProgress.countDocuments({ scanType: 'reorg-pending' })).toBe(0);
  });

  it('(c) records reorg-pending when the fork is deeper than maxReorgDepth', async () => {
    const canonical = canonicalChain(11);
    const orp8 = block(8, 'orp', canonical[7].hash);
    const orp9 = block(9, 'orp', orp8.hash);
    const orp10 = block(10, 'orp', orp9.hash);
    await seed([...canonical.slice(0, 8), orp8, orp9, orp10]);

    const node = new FakeNode(canonical);
    const result = await processNewBlock(node, 11, { confirmations: 12, maxReorgDepth: 2 });

    expect(result.reorg).toMatchObject({ resolved: false, ancestor: null, replaced: [] });
    expect(result.status).toBe('inserted'); // the tip itself is still written
    const pending = (await ScanProgress.findOne({ scanType: 'reorg-pending' }).lean()) as {
      lastScannedBlock: number;
      meta: { fromHeight: number; toHeight: number };
    };
    expect(pending.lastScannedBlock).toBe(10);
    expect(pending.meta).toMatchObject({ fromHeight: 8, toHeight: 10 });
    expect(await dbHash(10)).toBe(orp10.hash); // untouched: left for repair-chain
  });

  it('(d) a transaction that moves from N to N+1 ends up once, on the canonical side', async () => {
    const canonical = canonicalChain(11, { 11: ['0xmoved'] });
    const orphan10 = block(10, 'orp', canonical[9].hash, ['0xmoved']);
    await seed([...canonical.slice(0, 10), orphan10]);
    expect(
      ((await Transaction.findOne({ hash: '0xmoved' }).lean()) as { blockNumber: number })
        .blockNumber
    ).toBe(10);

    const node = new FakeNode(canonical);
    await processNewBlock(node, 11, settings);

    const docs = (await Transaction.find({ hash: '0xmoved' }).lean()) as Array<{
      blockNumber: number;
      blockHash: string;
    }>;
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ blockNumber: 11, blockHash: canonical[11].hash });
  });

  it('keeps what was indexed for a moved transaction at its canonical height', async () => {
    // A state the database really reaches: heights 10 and 11 are orphans left for repair-chain (a
    // fork deeper than maxReorgDepth), the node is on the canonical chain, where a transaction of
    // the orphan at 10 sits in block 11, and the token job, which reads the node's logs, has
    // stored its transfer at that height. Logs and frames are written from the stored
    // transactions, so theirs are the orphan's. One row per event, as the writers' keys have it.
    await Log.collection.createIndex({ transactionHash: 1, logIndex: 1 }, { unique: true });
    await InternalTransaction.collection.createIndex(
      { transactionHash: 1, index: 1 },
      { unique: true }
    );
    const canonical = canonicalChain(11, { 11: ['0xmoved'] });
    const orphan10 = block(10, 'orp', canonical[9].hash, ['0xmoved', '0xorphanonly']);
    const orphan11 = block(11, 'orp', orphan10.hash);
    await seed([...canonical.slice(0, 10), orphan10, orphan11]);
    for (const transactionHash of ['0xmoved', '0xorphanonly']) {
      const indexed = { transactionHash, blockNumber: 10, blockHash: orphan10.hash };
      await Log.collection.insertOne({ ...indexed, logIndex: 0, address: '0xl', topics: [] });
      await InternalTransaction.collection.insertOne({ ...indexed, index: 0 });
    }
    await TokenTransfer.collection.insertMany([
      { transactionHash: '0xmoved', logIndex: 0, tokenAddress: '0xt', blockNumber: 11 },
      { transactionHash: '0xorphanonly', logIndex: 0, tokenAddress: '0xt', blockNumber: 10 },
    ]);
    const node = new FakeNode(canonical);

    const result = await replaceBlock(node, 10, canonical[10]);

    expect(result).toMatchObject({
      replaced: true,
      deletedTransactions: 2,
      deletedLogs: 2,
      deletedInternalTransactions: 2,
      deletedTokenTransfers: 1,
    });
    expect(await Log.countDocuments({})).toBe(0);
    expect(await InternalTransaction.countDocuments({})).toBe(0);
    // a hash alone used to take the canonical transfer of the moved transaction too
    const transfers = () => TokenTransfer.collection.find({}).toArray();
    expect((await transfers()).map((doc) => [doc.transactionHash, doc.blockNumber])).toEqual([
      ['0xmoved', 11],
    ]);

    await replaceBlock(node, 11, canonical[11]);
    expect((await transfers()).map((doc) => [doc.transactionHash, doc.blockNumber])).toEqual([
      ['0xmoved', 11],
    ]);
    const stored = (await Transaction.find({}).lean()) as Array<{
      hash: string;
      blockNumber: number;
      blockHash: string;
    }>;
    expect(stored.map((doc) => [doc.hash, doc.blockNumber, doc.blockHash])).toEqual([
      ['0xmoved', 11, canonical[11].hash],
    ]);
  });

  it('rewinds the range markers before the rows of an orphaned block go', async () => {
    // Whoever answers from an index by its marker (Etherscan getLogs) must see the marker move
    // before the rows do. Until 2026-12-13 the markers moved after the block was written.
    const canonical = canonicalChain(10, { 10: ['0xcan10tx'] });
    const orphan10 = block(10, 'orp', canonical[9].hash, ['0xorphantx']);
    await seed([...canonical.slice(0, 10), orphan10]);
    await Log.collection.insertOne({
      transactionHash: '0xorphantx',
      logIndex: 0,
      blockNumber: 10,
      blockHash: orphan10.hash,
      address: '0xl',
      topics: [],
    });
    await ScanProgress.collection.insertOne({
      scanType: 'logs',
      lastScannedBlock: 10,
      generation: 7,
    });

    const seen: Array<{ filter: Record<string, unknown>; marker: unknown; rows: number }> = [];
    const deletion = vi.spyOn(Log, 'deleteMany').mockImplementation((async (
      filter: Record<string, unknown>
    ) => {
      // what a reader finds at the moment the rows are about to go
      seen.push({
        filter,
        marker: await ScanProgress.collection.findOne({ scanType: 'logs' }),
        rows: await Log.collection.countDocuments({ blockNumber: 10 }),
      });
      return Log.collection.deleteMany(filter);
    }) as never);
    let result;
    try {
      result = await replaceBlock(new FakeNode(canonical), 10, canonical[10]);
    } finally {
      deletion.mockRestore();
    }

    expect(seen).toHaveLength(1);
    expect(seen[0].rows).toBe(1);
    expect(seen[0].marker).toMatchObject({ lastScannedBlock: 9, generation: 8 });
    // the delete names the height: the collection is indexed by block number, not by block hash
    expect(seen[0].filter).toMatchObject({ blockNumber: 10 });
    expect(result).toMatchObject({ replaced: true, deletedLogs: 1, rewoundScans: 1 });
    expect(await Log.countDocuments({})).toBe(0);
    // nothing covered the height any more when the block went in: one bump, not two
    expect(await ScanProgress.collection.findOne({ scanType: 'logs' })).toMatchObject({
      lastScannedBlock: 9,
      generation: 8,
    });
  });

  it('widens one reorg-pending marker over the reorgs it could not resolve', async () => {
    const { recordReorgPending } = await import('@/lib/sync/reorg');
    await recordReorgPending(20, 30, 'first');
    await recordReorgPending(8, 10, 'second');
    await recordReorgPending(12, 14, 'third');
    const markers = (await ScanProgress.find({ scanType: 'reorg-pending' }).lean()) as Array<{
      lastScannedBlock: number;
      meta: { fromHeight: number; toHeight: number; reason: string };
    }>;
    expect(markers).toHaveLength(1);
    expect(markers[0].meta).toMatchObject({ fromHeight: 8, toHeight: 30, reason: 'third' });
    expect(markers[0].lastScannedBlock).toBe(30);
  });

  it('(e) same hash: nothing is written', async () => {
    const canonical = canonicalChain(10, { 10: ['0xa'] });
    await seed(canonical);
    const before = (await Block.findOne({ number: 10 }).lean()) as { _id: unknown };
    const node = new FakeNode(canonical);

    expect((await processNewBlock(node, 10, settings)).status).toBe('unchanged');
    const direct = await replaceBlock(node, 10, canonical[10]);
    expect(direct).toMatchObject({
      replaced: false,
      oldHash: canonical[10].hash,
      newHash: canonical[10].hash,
      addedTransactions: 0,
    });
    expect(await Transaction.countDocuments({})).toBe(1);
    const after = (await Block.findOne({ number: 10 }).lean()) as { _id: unknown };
    expect(String(after._id)).toBe(String(before._id));
  });

  it('inserts a brand-new height without a reorg check when the parent is unknown', async () => {
    const canonical = canonicalChain(5);
    const node = new FakeNode(canonical);
    const result = await processNewBlock(node, 5, settings);
    expect(result).toMatchObject({ status: 'inserted', reorg: undefined });
    expect(await dbHash(5)).toBe(canonical[5].hash);
  });

  it('a transaction write that fails leaves no block behind, and the next attempt stores both', async () => {
    const canonical = canonicalChain(10, { 10: ['0xa', '0xb'] });
    await seed(canonical.slice(0, 10));
    const node = new FakeNode(canonical);

    const failure = vi
      .spyOn(Transaction, 'bulkWrite')
      .mockRejectedValueOnce(new Error('simulated write interruption'));
    try {
      await expect(processNewBlock(node, 10, settings)).rejects.toThrow(
        'simulated write interruption'
      );
    } finally {
      failure.mockRestore();
    }
    // the height is not taken for done: the block is what says "stored"
    expect(await dbHash(10)).toBeNull();
    expect(await Transaction.countDocuments({ blockNumber: 10 })).toBe(0);

    expect(await processNewBlock(node, 10, settings)).toMatchObject({
      status: 'inserted',
      transactions: 2,
    });
    expect(await dbHash(10)).toBe(canonical[10].hash);
    expect(await Transaction.countDocuments({ blockHash: canonical[10].hash })).toBe(2);
  });

  it('a failed write while replacing an orphan keeps the orphan in place for the next attempt', async () => {
    const canonical = canonicalChain(10, { 10: ['0xc'] });
    const orphan = block(10, 'orp', canonical[9].hash, ['0xdead']);
    await seed([...canonical.slice(0, 10), orphan]);
    const node = new FakeNode(canonical);

    const failure = vi
      .spyOn(Transaction, 'bulkWrite')
      .mockRejectedValueOnce(new Error('simulated write interruption'));
    try {
      await expect(processNewBlock(node, 10, settings)).rejects.toThrow(
        'simulated write interruption'
      );
    } finally {
      failure.mockRestore();
    }
    // still the orphan's hash, so the height is replaced again instead of "already up to date"
    expect(await dbHash(10)).toBe(orphan.hash);

    expect((await processNewBlock(node, 10, settings)).status).toBe('replaced');
    expect(await dbHash(10)).toBe(canonical[10].hash);
    const stored = (await Transaction.find({ blockNumber: 10 }).lean()) as Array<{ hash: string }>;
    expect(stored.map((doc) => doc.hash)).toEqual(['0xc']);
  });

  it('a failure after the rows of an orphan went leaves its hash in place and the markers rewound', async () => {
    // Until 2026-12-13 the block was written right after the deletes and the markers moved last:
    // a failure in between left the canonical hash stored, the height's logs deleted and every
    // index still counting the height as read. The next attempt found the hash it expected.
    const canonical = canonicalChain(10, { 10: ['0xc'] });
    const orphan = block(10, 'orp', canonical[9].hash, ['0xdead']);
    await seed([...canonical.slice(0, 10), orphan]);
    await Log.collection.insertOne({
      transactionHash: '0xdead',
      logIndex: 0,
      blockNumber: 10,
      blockHash: orphan.hash,
      address: '0xl',
      topics: [],
    });
    await ScanProgress.collection.insertOne({
      scanType: 'logs',
      lastScannedBlock: 10,
      generation: 1,
    });
    const node = new FakeNode(canonical);

    // the orphan has no token transfers, so this is the write between the deletes and the block
    const failure = vi
      .spyOn(Token, 'updateMany')
      .mockRejectedValueOnce(new Error('simulated write interruption'));
    try {
      await expect(processNewBlock(node, 10, settings)).rejects.toThrow(
        'simulated write interruption'
      );
      expect(failure).toHaveBeenCalledTimes(1);
    } finally {
      failure.mockRestore();
    }
    expect(await Log.countDocuments({})).toBe(0);
    expect(await Transaction.countDocuments({ hash: '0xdead' })).toBe(0);
    // not taken for done: the stored block is still the orphan, and no index counts the height
    expect(await dbHash(10)).toBe(orphan.hash);
    expect(await ScanProgress.collection.findOne({ scanType: 'logs' })).toMatchObject({
      lastScannedBlock: 9,
      generation: 2,
    });

    expect((await processNewBlock(node, 10, settings)).status).toBe('replaced');
    expect(await dbHash(10)).toBe(canonical[10].hash);
    const stored = (await Transaction.find({ blockNumber: 10 }).lean()) as Array<{ hash: string }>;
    expect(stored.map((doc) => doc.hash)).toEqual(['0xc']);
    expect(await ScanProgress.collection.findOne({ scanType: 'logs' })).toMatchObject({
      lastScannedBlock: 9,
      generation: 2,
    });
  });

  it('a receipt that gets no answer keeps the block out, and the next attempt stores both', async () => {
    // until 2026-12-13 the receipt became null: the transaction was stored without status or gas
    // used, and nothing asked for it again
    const canonical = canonicalChain(10, { 10: ['0xa', '0xb'] });
    await seed(canonical.slice(0, 10));
    const node = new FakeNode(canonical);
    node.receipts.set('0xa', { status: 0, gasUsed: 30_000, contractAddress: null });
    node.failReceipts = true;

    await expect(processNewBlock(node, 10, settings)).rejects.toThrow('node unavailable');
    expect(await dbHash(10)).toBeNull();
    expect(await Transaction.countDocuments({ blockNumber: 10 })).toBe(0);

    node.failReceipts = false;
    expect(await processNewBlock(node, 10, settings)).toMatchObject({
      status: 'inserted',
      transactions: 2,
    });
    const failed = (await Transaction.findOne({ hash: '0xa' }).lean()) as {
      status?: number | null;
      gasUsed?: number;
    };
    expect(failed).toMatchObject({ status: 0, gasUsed: 30_000 });
  });

  it('stores a transaction the node has no receipt for with an unknown status', async () => {
    const canonical = canonicalChain(10, { 10: ['0xa', '0xb'] });
    await seed(canonical.slice(0, 10));
    const node = new FakeNode(canonical);
    node.unknownReceipts.add('0xb');

    expect((await processNewBlock(node, 10, settings)).status).toBe('inserted');
    const unknown = (await Transaction.findOne({ hash: '0xb' }).lean()) as {
      status?: number | null;
    };
    expect(unknown.status).toBeNull();
    expect(await dbHash(10)).toBe(canonical[10].hash);
  });

  it('a receipt of the replacement that gets no answer leaves the orphan whole', async () => {
    const canonical = canonicalChain(10, { 10: ['0xc'] });
    const orphan = block(10, 'orp', canonical[9].hash, ['0xdead']);
    await seed([...canonical.slice(0, 10), orphan]);
    await TokenTransfer.collection.insertOne({
      transactionHash: '0xdead',
      tokenAddress: '0xt',
      blockNumber: 10,
    });
    const node = new FakeNode(canonical);
    node.failReceipts = true;

    await expect(processNewBlock(node, 10, settings)).rejects.toThrow('node unavailable');
    // nothing was deleted before the node had said everything about the replacement
    expect(await dbHash(10)).toBe(orphan.hash);
    expect(await Transaction.countDocuments({ hash: '0xdead' })).toBe(1);
    expect(await TokenTransfer.countDocuments({ transactionHash: '0xdead' })).toBe(1);

    node.failReceipts = false;
    expect((await processNewBlock(node, 10, settings)).status).toBe('replaced');
    expect(await Transaction.countDocuments({ hash: '0xdead' })).toBe(0);
    expect(await TokenTransfer.countDocuments({})).toBe(0);
  });

  it('a header that gets no answer is not taken for a fork deeper than maxReorgDepth', async () => {
    const canonical = canonicalChain(11);
    const orphan10 = block(10, 'orp', canonical[9].hash);
    await seed([...canonical.slice(0, 10), orphan10]);
    const node = new FakeNode(canonical);
    node.failHeaders = true;

    await expect(processNewBlock(node, 11, settings)).rejects.toThrow('node unavailable');
    expect(await ScanProgress.countDocuments({ scanType: 'reorg-pending' })).toBe(0);
    expect(await dbHash(10)).toBe(orphan10.hash);

    node.failHeaders = false;
    const result = await processNewBlock(node, 11, settings);
    expect(result.reorg).toMatchObject({ resolved: true, ancestor: 9, replaced: [10] });
  });

  it('stops a reorganisation the node no longer has a block for, without calling it resolved', async () => {
    const canonical = canonicalChain(11);
    const orp9 = block(9, 'orp', canonical[8].hash);
    const orp10 = block(10, 'orp', orp9.hash);
    await seed([...canonical.slice(0, 9), orp9, orp10]);
    const node = new FakeNode(canonical);
    node.blocks.delete(10); // the node reorganised under us

    await expect(processNewBlock(node, 11, settings)).rejects.toThrow('the node has no block 10');
    expect(await dbHash(10)).toBe(orp10.hash);
  });

  it('stops a reorganisation at a block that does not build on the one just written below it', async () => {
    // The node answers one request at a time and can change its branch between two of them.
    // Until 2026-12-13 each block was stored as it came: blocks of two branches on top of each
    // other, every one of them matching what the node had said when it was asked.
    const canonical = canonicalChain(11);
    const orp8 = block(8, 'orp', canonical[7].hash);
    const orp9 = block(9, 'orp', orp8.hash);
    const orp10 = block(10, 'orp', orp9.hash);
    await seed([...canonical.slice(0, 8), orp8, orp9, orp10]);
    const node = new FakeNode(canonical);
    // while 8..10 are replaced, the node is on a third branch for a moment
    const third9 = block(9, 'thr', hashOf('thr', 8));
    const serve = node.getBlock.bind(node);
    let moved = true;
    vi.spyOn(node, 'getBlock').mockImplementation(async (height) =>
      moved && height === 9 ? third9 : serve(height)
    );

    await expect(processNewBlock(node, 11, settings)).rejects.toThrow(
      'block 9 of the node does not build on the stored block 8'
    );
    expect(await dbHash(8)).toBe(canonical[8].hash);
    expect(await dbHash(9)).toBe(orp9.hash);
    expect(await dbHash(11)).toBeNull();

    // the next poll starts over from what is stored now
    moved = false;
    const result = await processNewBlock(node, 11, settings);
    expect(result.reorg).toMatchObject({ resolved: true, ancestor: 8, replaced: [9, 10] });
    for (let n = 0; n <= 11; n++) expect(await dbHash(n)).toBe(canonical[n].hash);
  });

  it('does not store a block on a parent that was replaced by another branch meanwhile', async () => {
    // the block was asked for before its parent was replaced, and the node moved in between
    const canonical = canonicalChain(11);
    const orphan10 = block(10, 'orp', canonical[9].hash);
    await seed([...canonical.slice(0, 10), orphan10]);
    const third11 = block(11, 'thr', hashOf('thr', 10));
    const node = new FakeNode([...canonical.slice(0, 11), third11]);

    await expect(processNewBlock(node, 11, settings)).rejects.toThrow(
      'the node changed its branch meanwhile'
    );
    expect(await dbHash(10)).toBe(canonical[10].hash);
    expect(await dbHash(11)).toBeNull();

    node.blocks.set(11, canonical[11]);
    expect((await processNewBlock(node, 11, settings)).status).toBe('inserted');
    expect(await dbHash(11)).toBe(canonical[11].hash);
  });

  it('has a height that is filled in below the range markers gone over again, by the token scan too', async () => {
    // Nothing is stored at the height (a block the bulk pass left out, filled in by
    // `repair-chain -- --fix`), and a marker is past it (an older version went across such
    // heights). Until 2026-12-13 the token scan's marker was rewound only where a stored orphan
    // was replaced: the contracts created in a block filled in like this were never looked at.
    const canonical = canonicalChain(12, { 10: ['0xc'] });
    await seed([...canonical.slice(0, 10), canonical[11], canonical[12]]);
    await ScanProgress.collection.insertMany([
      { scanType: 'tokens', lastScannedBlock: 12 },
      { scanType: 'logs', lastScannedBlock: 10, generation: 4 },
      { scanType: 'erc1155', lastScannedBlock: 9, generation: 4 },
    ]);
    const marker = (scanType: string) => ScanProgress.collection.findOne({ scanType });

    const result = await replaceBlock(new FakeNode(canonical), 10, canonical[10]);

    expect(result).toMatchObject({ replaced: true, oldHash: null, rewoundScans: 2 });
    expect(await marker('tokens')).toMatchObject({ lastScannedBlock: 9, generation: 1 });
    expect(await marker('logs')).toMatchObject({ lastScannedBlock: 9, generation: 5 });
    expect(await marker('erc1155')).toMatchObject({ lastScannedBlock: 9, generation: 4 });
    expect(await dbHash(10)).toBe(canonical[10].hash);
    expect(await heldHeights()).toEqual([]);
  });

  it('removes the transactions of a first candidate whose block was never stored', async () => {
    // A block's transactions go in before the block. Until 2026-12-13 only the transactions of
    // a stored block were looked for: when the block write failed and the node had another
    // block at the height on the next attempt, the first candidate's transactions stayed there.
    const canonical = canonicalChain(10, { 10: ['0xc'] });
    const candidate = block(10, 'orp', canonical[9].hash, ['0xdead']);
    await seed(canonical.slice(0, 10));
    const node = new FakeNode([...canonical.slice(0, 10), candidate]);

    const failure = vi
      .spyOn(Block, 'bulkWrite')
      .mockRejectedValueOnce(new Error('simulated write interruption'));
    try {
      await expect(processNewBlock(node, 10, settings)).rejects.toThrow(
        'simulated write interruption'
      );
    } finally {
      failure.mockRestore();
    }
    expect(await dbHash(10)).toBeNull();
    expect(await Transaction.countDocuments({ hash: '0xdead', blockNumber: 10 })).toBe(1);

    // by the next poll the node has the canonical block at the height
    node.blocks.set(10, canonical[10]);
    expect((await processNewBlock(node, 10, settings)).status).toBe('inserted');
    const stored = (await Transaction.find({ blockNumber: 10 }).lean()) as Array<{ hash: string }>;
    expect(stored.map((doc) => doc.hash)).toEqual(['0xc']);
    expect(await heldHeights()).toEqual([]);
  });

  it('marks the tokens of deleted transfers once more after the delete', async () => {
    // The token job can take the first mark while the transfers are still stored, compute the
    // holders with them and clear the mark. Until 2026-12-13 nothing told it again.
    const canonical = canonicalChain(10, { 10: ['0xc'] });
    const orphan = block(10, 'orp', canonical[9].hash, ['0xdead']);
    await seed([...canonical.slice(0, 10), orphan]);
    await Token.collection.insertOne({ address: '0xt', reorgedTransfers: 0 });
    await TokenTransfer.collection.insertOne({
      transactionHash: '0xdead',
      logIndex: 0,
      tokenAddress: '0xt',
      blockNumber: 10,
    });
    const marks: unknown[] = [];
    const deletion = vi.spyOn(TokenTransfer, 'deleteMany').mockImplementation((async (
      filter: Record<string, unknown>
    ) => {
      // the token job at the worst moment: it sees the mark, counts with the transfers that are
      // about to go, and clears it
      marks.push((await Token.collection.findOne({ address: '0xt' }))?.reorgedTransfers);
      await Token.collection.updateOne({ address: '0xt' }, { $set: { reorgedTransfers: 0 } });
      return TokenTransfer.collection.deleteMany(filter);
    }) as never);
    try {
      await replaceBlock(new FakeNode(canonical), 10, canonical[10]);
    } finally {
      deletion.mockRestore();
    }
    expect(marks).toEqual([1]);
    expect(await TokenTransfer.countDocuments({})).toBe(0);
    expect((await Token.collection.findOne({ address: '0xt' }))?.reorgedTransfers).toBe(1);
  });

  it('forgets the transactions given up on at a height it rewrites', async () => {
    // An entry from before 2026-12-13 names the height only, and the transaction can sit at the
    // same height in the block that takes the orphan's place: it would stay left out there. The
    // marker's position is not asked for: an entry can name a height above the marker.
    const canonical = canonicalChain(10, { 9: ['0xnine'], 10: ['0xboth'] });
    const orphan = block(10, 'orp', canonical[9].hash, ['0xboth']);
    await seed([...canonical.slice(0, 10), orphan]);
    await ScanProgress.collection.insertMany([
      {
        scanType: 'logs',
        lastScannedBlock: 8,
        skipped: [
          { blockNumber: 9, transactionHash: '0xnine', reason: 'test' },
          { blockNumber: 10, transactionHash: '0xboth', reason: 'test' },
        ],
      },
      {
        scanType: 'internal-transactions',
        lastScannedBlock: 20,
        skipped: [
          { blockNumber: 10, transactionHash: '0xboth', blockHash: orphan.hash, reason: 'test' },
        ],
      },
    ]);
    expect([...(await loadSkipped('logs'))].sort()).toEqual(['0xboth', '0xnine']);

    await replaceBlock(new FakeNode(canonical), 10, canonical[10]);

    const entries = async (scanType: string) =>
      (
        ((await ScanProgress.collection.findOne({ scanType }))?.skipped ?? []) as Array<{
          transactionHash: string;
        }>
      ).map((entry) => entry.transactionHash);
    expect(await entries('logs')).toEqual(['0xnine']);
    expect(await entries('internal-transactions')).toEqual([]);
    expect([...(await loadSkipped('logs'))]).toEqual(['0xnine']);
  });
});

const WINDOW = { confirmations: 12, maxReorgDepth: 64 };

describe('verifyConfirmationWindow', () => {
  it('follows a fork that goes below the window down to the common ancestor', async () => {
    const canonical = canonicalChain(20);
    const orphans = [block(6, 'orp', canonical[5].hash)];
    for (let n = 7; n <= 20; n++) orphans.push(block(n, 'orp', orphans[orphans.length - 1].hash));
    await seed([...canonical.slice(0, 6), ...orphans]);

    const node = new FakeNode(canonical);
    // the window is 8..20; 6 and 7 hang below it on the orphaned branch
    const replaced = await verifyConfirmationWindow(node, 20, WINDOW);

    expect(replaced).toEqual(Array.from({ length: 15 }, (_, i) => i + 6));
    for (let n = 0; n <= 20; n++) expect(await dbHash(n)).toBe(canonical[n].hash);
    expect(await ScanProgress.countDocuments({ scanType: 'reorg-pending' })).toBe(0);
  });

  it('a failure below the window leaves its lowest height orphaned, and the next poll finishes', async () => {
    // The heights below the window go first. With the window's lowest height replaced first, a
    // failed walk below it would hide the fork: the window matches the node again on the next
    // poll, and nothing looks below it.
    const canonical = canonicalChain(20);
    const orphans = [block(6, 'orp', canonical[5].hash)];
    for (let n = 7; n <= 20; n++) orphans.push(block(n, 'orp', orphans[orphans.length - 1].hash));
    await seed([...canonical.slice(0, 6), ...orphans]);

    const node = new FakeNode(canonical);
    node.blocks.delete(7); // the node is reorganising: it has no block 7 at this moment

    await expect(verifyConfirmationWindow(node, 20, WINDOW)).rejects.toThrow(
      'the node has no block 7'
    );
    expect(await dbHash(6)).toBe(canonical[6].hash);
    expect(await dbHash(7)).toBe(orphans[1].hash);
    // the window (8..20) still shows the fork
    for (let n = 8; n <= 20; n++) expect(await dbHash(n)).toBe(orphans[n - 6].hash);

    node.blocks.set(7, canonical[7]);
    expect(await verifyConfirmationWindow(node, 20, WINDOW)).toEqual(
      Array.from({ length: 14 }, (_, i) => i + 7)
    );
    for (let n = 0; n <= 20; n++) expect(await dbHash(n)).toBe(canonical[n].hash);
    expect(await ScanProgress.countDocuments({ scanType: 'reorg-pending' })).toBe(0);
  });

  it('records reorg-pending for a fork below the window deeper than maxReorgDepth', async () => {
    const canonical = canonicalChain(20);
    const orphans = [block(3, 'orp', canonical[2].hash)];
    for (let n = 4; n <= 20; n++) orphans.push(block(n, 'orp', orphans[orphans.length - 1].hash));
    await seed([...canonical.slice(0, 3), ...orphans]);

    const node = new FakeNode(canonical);
    const replaced = await verifyConfirmationWindow(node, 20, {
      confirmations: 12,
      maxReorgDepth: 2,
    });
    const pending = (await ScanProgress.findOne({ scanType: 'reorg-pending' }).lean()) as {
      meta: { fromHeight: number; toHeight: number };
    };
    expect(pending.meta).toMatchObject({ fromHeight: 5, toHeight: 7 });
    // The window follows the node all the same, as it did before the look below it: what is
    // under it is left to repair-chain, and the lowest height is not held to the orphan there.
    expect(replaced).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    expect(await dbHash(7)).toBe(orphans[4].hash);
    expect(await dbHash(8)).toBe(canonical[8].hash);
    expect(await dbHash(20)).toBe(canonical[20].hash);
  });

  it('replaces a mismatching height inside the window and leaves the rest', async () => {
    const canonical = canonicalChain(20, { 17: ['0xc17'] });
    const orphan17 = block(17, 'orp', canonical[16].hash, ['0xo17']);
    await seed([...canonical.slice(0, 17), orphan17, ...canonical.slice(18)]);

    const node = new FakeNode(canonical);
    const replaced = await verifyConfirmationWindow(node, 20, WINDOW);

    expect(replaced).toEqual([17]);
    expect(node.headerCalls).toBe(13); // head-12 .. head
    expect(await dbHash(17)).toBe(canonical[17].hash);
    expect(await Transaction.countDocuments({ hash: '0xo17' })).toBe(0);
    expect(await Transaction.countDocuments({ hash: '0xc17' })).toBe(1);
    expect(await verifyConfirmationWindow(node, 20, WINDOW)).toEqual([]);
  });

  it('replaces nothing above a height the node has no header for, and follows the fork later', async () => {
    // The window is 8..20 and all of it is on the orphaned branch. Skipping height 8 and going on
    // replaced 9..20; one block later the window was 9..21, matched, and 8 stayed orphaned.
    const canonical = canonicalChain(21);
    const orphans = [block(8, 'orp', canonical[7].hash)];
    for (let n = 9; n <= 20; n++) orphans.push(block(n, 'orp', orphans[orphans.length - 1].hash));
    await seed([...canonical.slice(0, 8), ...orphans]);

    const node = new FakeNode(canonical.slice(0, 21));
    node.blocks.delete(8); // the node is reorganising: it has no block 8 at this moment
    const headers = vi.spyOn(node, 'getBlockHeader');
    expect(await verifyConfirmationWindow(node, 20, WINDOW)).toEqual([]);
    // the pass ended there: a node in that state is not asked about the heights above
    expect(headers.mock.calls.map(([height]) => height)).toEqual([8]);
    headers.mockRestore();
    for (let n = 8; n <= 20; n++) expect(await dbHash(n)).toBe(orphans[n - 8].hash);

    // the node has its chain again and is one block further: the window starts above height 8
    node.blocks.set(8, canonical[8]);
    node.blocks.set(21, canonical[21]);
    expect(await verifyConfirmationWindow(node, 21, WINDOW)).toEqual(
      Array.from({ length: 13 }, (_, i) => i + 8)
    );
    for (let n = 0; n <= 20; n++) expect(await dbHash(n)).toBe(canonical[n].hash);
  });

  it('replaces nothing above a height whose block the node no longer returns', async () => {
    const canonical = canonicalChain(20);
    const orphans = [block(8, 'orp', canonical[7].hash)];
    for (let n = 9; n <= 20; n++) orphans.push(block(n, 'orp', orphans[orphans.length - 1].hash));
    await seed([...canonical.slice(0, 8), ...orphans]);

    const node = new FakeNode(canonical);
    // the header of height 8 was still there; the block is gone when it is asked for
    const gone = vi.spyOn(node, 'getBlock').mockResolvedValueOnce(null);
    expect(await verifyConfirmationWindow(node, 20, WINDOW)).toEqual([]);
    expect(gone).toHaveBeenCalledTimes(1);
    expect(gone).toHaveBeenCalledWith(8);
    for (let n = 8; n <= 20; n++) expect(await dbHash(n)).toBe(orphans[n - 8].hash);

    expect(await verifyConfirmationWindow(node, 20, WINDOW)).toEqual(
      Array.from({ length: 13 }, (_, i) => i + 8)
    );
    for (let n = 0; n <= 20; n++) expect(await dbHash(n)).toBe(canonical[n].hash);
  });

  const NARROW = { confirmations: 3, maxReorgDepth: 64 };

  it('does not replace a height with a block that is not built on the stored one below it', async () => {
    // Heights 7..9 were just compared and match. The node's block 10 names another parent: the
    // node changed its branch between two answers. Until 2026-12-13 the block was stored on top
    // of a height of another branch.
    const canonical = canonicalChain(10);
    const orphan10 = block(10, 'orp', canonical[9].hash);
    await seed([...canonical.slice(0, 10), orphan10]);
    const third10 = block(10, 'thr', hashOf('thr', 9));
    const node = new FakeNode([...canonical.slice(0, 10), third10]);

    expect(await verifyConfirmationWindow(node, 10, NARROW)).toEqual([]);
    expect(await dbHash(10)).toBe(orphan10.hash);

    // the next poll starts over
    node.blocks.set(10, canonical[10]);
    expect(await verifyConfirmationWindow(node, 10, NARROW)).toEqual([10]);
    expect(await dbHash(10)).toBe(canonical[10].hash);
  });

  it('does not put the lowest height on a fork below it that was resolved to another branch', async () => {
    // the window is 7..10, the fork starts at 6. Block 7 was asked for while the node was on a
    // third branch; by the time the heights below are replaced, it is on the canonical one
    const canonical = canonicalChain(10);
    const orphans = [block(6, 'orp', canonical[5].hash)];
    for (let n = 7; n <= 10; n++) orphans.push(block(n, 'orp', orphans[orphans.length - 1].hash));
    await seed([...canonical.slice(0, 6), ...orphans]);
    const node = new FakeNode(canonical);
    const third7 = block(7, 'thr', hashOf('thr', 6));
    const asked = vi.spyOn(node, 'getBlock').mockResolvedValueOnce(third7);

    expect(await verifyConfirmationWindow(node, 10, NARROW)).toEqual([6]);
    expect(asked).toHaveBeenNthCalledWith(1, 7);
    expect(await dbHash(6)).toBe(canonical[6].hash);
    expect(await dbHash(7)).toBe(orphans[1].hash);

    expect(await verifyConfirmationWindow(node, 10, NARROW)).toEqual([7, 8, 9, 10]);
    for (let n = 0; n <= 10; n++) expect(await dbHash(n)).toBe(canonical[n].hash);
  });
});

describe('a height that is being rewritten', () => {
  const RANGE = { confirmations: 0, rangeBlocks: 100 };
  const pending = async () =>
    ((await ScanProgress.collection.findOne({ scanType: 'replacing' }))?.pending ?? []) as Array<{
      height: number;
      at: Date;
      owner?: string;
    }>;
  const nextLogsRange = async () => nextStoredRange('logs', await loadRangeScan('logs'), 12, RANGE);
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

  /** Blocks 0..12 stored with an orphan at height 10; the node has the canonical chain. */
  async function orphanAtTen() {
    const canonical = canonicalChain(12, { 10: ['0xc'] });
    const orphan = block(10, 'orp', canonical[9].hash, ['0xdead']);
    await seed([...canonical.slice(0, 10), orphan, canonical[11], canonical[12]]);
    return { canonical, orphan, node: new FakeNode(canonical) };
  }

  /**
   * What a rewrite that stopped on the way can leave when the node has gone back to the stored
   * block meanwhile: the block stored with the hash the node has, its transactions gone.
   */
  async function transactionsGoneAtTen() {
    const canonical = canonicalChain(12, { 10: ['0xc'] });
    await seed(canonical);
    await Transaction.deleteMany({ blockNumber: 10 });
    await ScanProgress.collection.insertOne({ scanType: 'logs', lastScannedBlock: 9 });
    return { canonical, node: new FakeNode(canonical) };
  }
  const transactionsAtTen = async () =>
    ((await Transaction.find({ blockNumber: 10 }).lean()) as Array<{ hash: string }>).map(
      (doc) => doc.hash
    );

  it('is kept from the range indexers until its rewrite got to its end', async () => {
    // Until 2026-12-13 nothing kept an indexer away between the delete of an orphan's
    // transactions and the write of the canonical ones: it could read the height as empty and
    // record it as done, and when the rewrite stopped there, nothing rewound the marker again.
    const { canonical, orphan, node } = await orphanAtTen();
    await ScanProgress.collection.insertOne({ scanType: 'logs', lastScannedBlock: 5 });
    const failure = vi
      .spyOn(Token, 'updateMany')
      .mockRejectedValueOnce(new Error('simulated write interruption'));
    try {
      await expect(replaceBlock(node, 10, canonical[10])).rejects.toThrow(
        'simulated write interruption'
      );
    } finally {
      failure.mockRestore();
    }
    expect(await dbHash(10)).toBe(orphan.hash);
    expect(await heldHeights()).toEqual([10]);

    // an indexer is handed the blocks below the height, and no range with the height is claimed
    let state = await loadRangeScan('logs');
    expect(await nextStoredRange('logs', state, 12, RANGE)).toEqual({ from: 6, to: 9 });
    expect(await claimRange('logs', state, 11)).toBe(false);
    expect(await claimRange('logs', state, 9)).toBe(true);
    expect(await completeRange('logs', state, 9)).toBe(true);
    state = await loadRangeScan('logs');
    expect(await nextStoredRange('logs', state, 12, RANGE)).toBeNull();
    expect(await claimRange('logs', state, 11)).toBe(false);

    // the next attempt gets to the end and lets go of the height
    await replaceBlock(node, 10, canonical[10]);
    expect(await dbHash(10)).toBe(canonical[10].hash);
    expect(await heldHeights()).toEqual([]);
    state = await loadRangeScan('logs');
    expect(await nextStoredRange('logs', state, 12, RANGE)).toEqual({ from: 10, to: 11 });
    expect(await claimRange('logs', state, 11)).toBe(true);
  });

  it('says what an indexer has been waiting for when it takes ten minutes', async () => {
    const canonical = canonicalChain(12);
    await seed([...canonical.slice(0, 11), canonical[12]]); // block 11 is not stored
    await ScanProgress.collection.insertOne({ scanType: 'logs', lastScannedBlock: 9 });
    await holdHeight(10);
    const realNow = Date.now;
    let ahead = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + ahead);
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const warnings = () => warn.mock.calls.map(([message, meta]) => [message, meta?.block]);
    try {
      expect(await nextLogsRange()).toBeNull();
      expect(warnings()).toEqual([]);
      ahead = 11 * 60_000;
      expect(await nextLogsRange()).toBeNull();
      expect(warnings()).toEqual([['Range scan: waiting for a block that is being replaced', 10]]);

      // the rewrite ends; the next height is one that is not stored
      await releaseHold(10);
      warn.mockClear();
      expect(await nextLogsRange()).toEqual({ from: 10, to: 10 });
      await ScanProgress.collection.updateOne(
        { scanType: 'logs' },
        { $set: { lastScannedBlock: 10 } }
      );
      expect(await nextLogsRange()).toBeNull();
      ahead = 22 * 60_000;
      expect(await nextLogsRange()).toBeNull();
      expect(warnings()).toEqual([['Range scan: waiting for a block that is not stored', 11]]);
    } finally {
      clock.mockRestore();
      warn.mockRestore();
    }
  });

  it('has one hold a process, renewed by each attempt', async () => {
    await holdHeight(10);
    const [first] = await pending();
    await holdHeight(10);
    await holdHeight(11);
    const holds = await pending();
    expect(holds.map((hold) => hold.height)).toEqual([10, 11]);
    expect(holds[0].owner).toBe(first.owner);
    expect(holds[0].at.getTime()).toBeGreaterThanOrEqual(first.at.getTime());
    await releaseHold(10);
    expect(await heldHeights()).toEqual([11]);
  });

  it('stays held by another process that is rewriting it too', async () => {
    // the listener and `repair-chain -- --fix` can be at the same height: one getting to its end
    // must not let the indexers at a height the other is between its deletes and its block
    const { canonical, node } = await orphanAtTen();
    await ScanProgress.collection.insertOne({
      scanType: 'replacing',
      pending: [{ height: 10, at: new Date(), owner: 'another-process' }],
    });

    await replaceBlock(node, 10, canonical[10]);

    expect(await dbHash(10)).toBe(canonical[10].hash);
    expect((await pending()).map((hold) => [hold.height, hold.owner])).toEqual([
      [10, 'another-process'],
    ]);
    expect(await heldHeights()).toEqual([10]);
  });

  it('is finished by the listener when nobody came back to it, also under a matching hash', async () => {
    // The stored block has the hash the node has, so nothing else writes the height again:
    // processNewBlock() and the confirmation window find what they expect.
    const { node } = await transactionsGoneAtTen();
    await ScanProgress.collection.insertOne({
      scanType: 'replacing',
      pending: [{ height: 10, at: minutesAgo(3), owner: 'gone-process' }],
    });
    expect((await processNewBlock(node, 10, settings)).status).toBe('unchanged');
    expect(await transactionsAtTen()).toEqual([]);
    expect(await nextLogsRange()).toBeNull();

    expect(await finishReplacements(node)).toEqual([10]);

    expect(await transactionsAtTen()).toEqual(['0xc']);
    expect(await heldHeights()).toEqual([]);
    expect(await nextLogsRange()).toEqual({ from: 10, to: 11 });
    expect(await finishReplacements(node)).toEqual([]);
  });

  it('is left to a rewrite that is still at work', async () => {
    const { node } = await transactionsGoneAtTen();
    await ScanProgress.collection.insertOne({
      scanType: 'replacing',
      pending: [{ height: 10, at: new Date(), owner: 'another-process' }],
    });

    expect(await finishReplacements(node)).toEqual([]);
    expect(await transactionsAtTen()).toEqual([]);
    expect(await heldHeights()).toEqual([10]);

    // two minutes on, nobody has come back to it
    const later = Date.now() + REPLACEMENT_TAKEOVER_MS + 1_000;
    expect(await finishReplacements(node, {}, later)).toEqual([10]);
    expect(await transactionsAtTen()).toEqual(['0xc']);
    expect(await heldHeights()).toEqual([]);
  });

  it('keeps the hold of a rewrite that started while the listener finished an older one', async () => {
    const { node } = await transactionsGoneAtTen();
    await ScanProgress.collection.insertOne({
      scanType: 'replacing',
      pending: [
        { height: 10, at: minutesAgo(3), owner: 'gone-process' },
        { height: 10, at: new Date(), owner: 'another-process' },
      ],
    });

    expect(await finishReplacements(node)).toEqual([10]);

    expect(await transactionsAtTen()).toEqual(['0xc']);
    expect((await pending()).map((hold) => hold.owner)).toEqual(['another-process']);
    expect(await nextLogsRange()).toBeNull();
  });

  it('is finished from the lowest up, and not past a height the node has no block for', async () => {
    const canonical = canonicalChain(12, { 10: ['0xc'], 11: ['0xd'] });
    await seed(canonical);
    await Transaction.deleteMany({ blockNumber: { $in: [10, 11] } });
    await ScanProgress.collection.insertOne({
      scanType: 'replacing',
      pending: [
        { height: 11, at: minutesAgo(3), owner: 'gone-process' },
        { height: 10, at: minutesAgo(3), owner: 'gone-process' },
      ],
    });
    const node = new FakeNode(canonical);
    node.blocks.delete(10); // the node is reorganising: it has no block 10 at this moment

    expect(await finishReplacements(node)).toEqual([]);
    expect(await heldHeights()).toEqual([10, 11]);

    node.blocks.set(10, canonical[10]);
    expect(await finishReplacements(node)).toEqual([10, 11]);
    expect(await Transaction.countDocuments({ blockNumber: { $in: [10, 11] } })).toBe(2);
    expect(await heldHeights()).toEqual([]);
  });
});

describe('storeNewBlocks (the bulk import)', () => {
  const RANGE = { confirmations: 0, rangeBlocks: 100 };
  const documents = (blocks: TestBlock[]) => ({
    blocks: blocks.map(normalizeBlock),
    transactions: blocks.flatMap((b) =>
      (b.transactions as RawTransaction[]).map((t) =>
        normalizeTransaction(t, { status: 1, gasUsed: 21000 }, b)
      )
    ),
  });
  const marker = (scanType: string) => ScanProgress.collection.findOne({ scanType });
  const nextLogsRange = async () => nextStoredRange('logs', await loadRangeScan('logs'), 12, RANGE);

  it('rewinds a range marker that is past the new blocks before it writes them', async () => {
    // Until 2026-12-13 the rewind came after the block write: a process that ended in between
    // left the indexer past blocks it had never read.
    const canonical = canonicalChain(12, { 10: ['0xa'] });
    await seed([...canonical.slice(0, 10), canonical[11], canonical[12]]);
    await ScanProgress.collection.insertMany([
      { scanType: 'logs', lastScannedBlock: 12, generation: 2 },
      { scanType: 'internal-transactions', lastScannedBlock: 8, generation: 2 },
    ]);
    const { blocks, transactions } = documents([canonical[10]]);

    const failure = vi
      .spyOn(Block, 'bulkWrite')
      .mockRejectedValueOnce(new Error('simulated write interruption'));
    try {
      await expect(storeNewBlocks(blocks, transactions)).rejects.toThrow(
        'simulated write interruption'
      );
    } finally {
      failure.mockRestore();
    }
    // the block is not stored, and the marker that was past it waits below it all the same
    expect(await dbHash(10)).toBeNull();
    expect(await marker('logs')).toMatchObject({ lastScannedBlock: 9, generation: 3 });
    expect(await marker('internal-transactions')).toMatchObject({
      lastScannedBlock: 8,
      generation: 2,
    });
    expect(await nextLogsRange()).toBeNull();

    await storeNewBlocks(blocks, transactions);
    expect(await dbHash(10)).toBe(canonical[10].hash);
    expect(await Transaction.countDocuments({ blockNumber: 10 })).toBe(1);
    expect(await nextLogsRange()).toEqual({ from: 10, to: 11 });
  });

  it('removes the transactions left at its heights for a block that was never stored', async () => {
    // the listener wrote the transactions of a first candidate at height 10, and not its block
    const canonical = canonicalChain(10, { 9: ['0xkeep'], 10: ['0xa'] });
    await seed(canonical.slice(0, 10));
    const candidate = block(10, 'orp', canonical[9].hash, ['0xdead', '0xa']);
    await upsertTransactions(
      (candidate.transactions as RawTransaction[]).map((t) =>
        normalizeTransaction(t, { status: 1, gasUsed: 21000 }, candidate)
      )
    );
    // and a row at the height that names no block at all
    await Transaction.collection.insertOne({
      hash: '0xbare',
      blockNumber: 10,
      transactionIndex: 7,
    });
    const { blocks, transactions } = documents([canonical[10]]);

    await storeNewBlocks(blocks, transactions);

    const stored = (await Transaction.find({ blockNumber: 10 }).lean()) as Array<{
      hash: string;
      blockHash: string;
    }>;
    expect(stored.map((doc) => [doc.hash, doc.blockHash])).toEqual([['0xa', canonical[10].hash]]);
    expect(await Transaction.countDocuments({ hash: '0xkeep', blockNumber: 9 })).toBe(1);
    expect(await dbHash(10)).toBe(canonical[10].hash);
  });

  it('leaves a height alone that holds a block by now', async () => {
    // The import found height 10 missing and fetched the node's block of that moment. By the time
    // it writes, the listener has stored the block the node has now, and the logs job has read it.
    const canonical = canonicalChain(11, { 10: ['0xa', '0xshared'], 11: ['0xc', '0xlate'] });
    await seed(canonical.slice(0, 11));
    await ScanProgress.collection.insertOne({
      scanType: 'logs',
      lastScannedBlock: 10,
      generation: 4,
    });
    const earlier = block(10, 'old', canonical[9].hash, ['0xb', '0xshared', '0xlate']);
    const at10 = async () =>
      (
        (await Transaction.find({ blockNumber: 10 }).sort({ hash: 1 }).lean()) as Array<{
          hash: string;
          blockHash: string;
        }>
      ).map((doc) => [doc.hash, doc.blockHash]);
    const untouched = [
      ['0xa', canonical[10].hash],
      ['0xshared', canonical[10].hash],
    ];

    // nothing but the stored height: nothing is written, and no marker moves
    const alone = documents([earlier]);
    await storeNewBlocks(alone.blocks, alone.transactions);
    expect(await dbHash(10)).toBe(canonical[10].hash);
    expect(await at10()).toEqual(untouched);
    expect(await marker('logs')).toMatchObject({ lastScannedBlock: 10, generation: 4 });

    // with a block that is missing: that one is written, the stored height stays as it is
    const { blocks, transactions } = documents([earlier, canonical[11]]);
    await storeNewBlocks(blocks, transactions);
    expect(await dbHash(10)).toBe(canonical[10].hash);
    expect(await at10()).toEqual(untouched);
    expect(await Transaction.countDocuments({ hash: '0xb' })).toBe(0);
    // 0xlate was in the fetched block of height 10 as well: that block is not written, so it
    // does not stand in the way of the block that holds the transaction now
    expect(await dbHash(11)).toBe(canonical[11].hash);
    expect(
      await Transaction.countDocuments({
        blockNumber: 11,
        blockHash: canonical[11].hash,
        hash: { $in: ['0xc', '0xlate'] },
      })
    ).toBe(2);
    // the marker is rewound to the block that was written, not to the height left alone
    expect(await marker('logs')).toMatchObject({ lastScannedBlock: 10, generation: 4 });
  });

  it('does not remove a transaction that went into a block at another height meanwhile', async () => {
    // A first candidate at height 10 left its transactions there (its block never went in).
    // While the import is at that height, the listener stores block 11 with one of them in it.
    const canonical = canonicalChain(11, { 10: ['0xa'], 11: ['0xmoved'] });
    await seed(canonical.slice(0, 10));
    const candidate = block(10, 'orp', canonical[9].hash, ['0xdead', '0xmoved']);
    await upsertTransactions(
      (candidate.transactions as RawTransaction[]).map((t) =>
        normalizeTransaction(t, { status: 1, gasUsed: 21000 }, candidate)
      )
    );
    const { blocks, transactions } = documents([canonical[10]]);

    const deleteMany = Transaction.deleteMany.bind(Transaction);
    let deletes = 0;
    const deletion = vi.spyOn(Transaction, 'deleteMany').mockImplementationOnce((async (
      filter: Record<string, unknown>
    ) => {
      // the moment before the leftovers go
      deletes += 1;
      await seed([canonical[11]]);
      return deleteMany(filter);
    }) as never);
    try {
      await storeNewBlocks(blocks, transactions);
    } finally {
      deletion.mockRestore();
    }

    expect(deletes).toBe(1);
    expect(await Transaction.countDocuments({ hash: '0xdead' })).toBe(0);
    expect(
      await Transaction.countDocuments({
        hash: '0xmoved',
        blockNumber: 11,
        blockHash: canonical[11].hash,
      })
    ).toBe(1);
    expect(await dbHash(10)).toBe(canonical[10].hash);
    expect(await Transaction.countDocuments({ blockNumber: 10 })).toBe(1);
  });

  it('does not take a transaction from the stored block that holds it', async () => {
    // The import fetched height 10 before the node changed its mind: that block had 0xt in it.
    // On the chain the node has now, 0xt is in block 11, which the listener has stored. Until
    // 2026-12-13 the import moved 0xt to height 10, and it went for good when the stale block
    // there was replaced: block 11 has the right hash, so nobody writes it again.
    const canonical = canonicalChain(12, { 10: ['0xa'], 11: ['0xt'], 12: ['0xc'] });
    await seed([...canonical.slice(0, 10), canonical[11]]);
    await ScanProgress.collection.insertOne({
      scanType: 'logs',
      lastScannedBlock: 11,
      generation: 4,
    });
    const stale = block(10, 'old', canonical[9].hash, ['0xt', '0xb']);
    const heldBy11 = () =>
      Transaction.countDocuments({ hash: '0xt', blockNumber: 11, blockHash: canonical[11].hash });

    // with a block that shares nothing: that one is written, the stale one is not
    const first = documents([stale, canonical[12]]);
    await storeNewBlocks(first.blocks, first.transactions);
    expect(await dbHash(10)).toBeNull();
    expect(await heldBy11()).toBe(1);
    expect(await Transaction.countDocuments({ hash: '0xb' })).toBe(0);
    expect(await dbHash(12)).toBe(canonical[12].hash);
    expect(await Transaction.countDocuments({ blockNumber: 12, hash: '0xc' })).toBe(1);
    // the marker answers for the block that was written, not for the one left out
    expect(await marker('logs')).toMatchObject({ lastScannedBlock: 11, generation: 4 });

    // nothing but the stale block: nothing is written
    const alone = documents([stale]);
    await storeNewBlocks(alone.blocks, alone.transactions);
    expect(await dbHash(10)).toBeNull();
    expect(await heldBy11()).toBe(1);
    expect(await marker('logs')).toMatchObject({ lastScannedBlock: 11, generation: 4 });

    // the next pass fetches the block the node has now
    const next = documents([canonical[10]]);
    await storeNewBlocks(next.blocks, next.transactions);
    expect(await dbHash(10)).toBe(canonical[10].hash);
    expect(await Transaction.countDocuments({ blockNumber: 10, hash: '0xa' })).toBe(1);
    expect(await heldBy11()).toBe(1);
    expect(await marker('logs')).toMatchObject({ lastScannedBlock: 9, generation: 5 });
  });

  it('stores neither of two blocks of one pass that hold the same transaction', async () => {
    // the node changed its mind between the two fetches: one of the blocks is of the branch it left
    const canonical = canonicalChain(12, { 12: ['0xc'] });
    await seed(canonical.slice(0, 10));
    const one = block(10, 'old', canonical[9].hash, ['0xt']);
    const other = block(11, 'new', hashOf('new', 10), ['0xu', '0xt']);
    const { blocks, transactions } = documents([one, other, canonical[12]]);

    await storeNewBlocks(blocks, transactions);

    expect(await dbHash(10)).toBeNull();
    expect(await dbHash(11)).toBeNull();
    expect(await Transaction.countDocuments({ hash: { $in: ['0xt', '0xu'] } })).toBe(0);
    expect(await dbHash(12)).toBe(canonical[12].hash);
    expect(await Transaction.countDocuments({ blockNumber: 12, hash: '0xc' })).toBe(1);
  });

  it('moves a transaction that the block stored at its height does not hold', async () => {
    // 0xleft: the listener wrote the transactions of a candidate at height 12, and not its block.
    // 0xold: stored at height 11 for a block that is not the one stored there.
    // 0xbare: a row from before the sync stored block hashes; it names no block.
    const canonical = canonicalChain(11, { 10: ['0xbare', '0xleft', '0xold'] });
    await seed([...canonical.slice(0, 10), canonical[11]]);
    const candidate = block(12, 'orp', canonical[11].hash, ['0xleft']);
    const replaced = block(11, 'orp', canonical[10].hash, ['0xold']);
    await upsertTransactions(
      [candidate, replaced].flatMap((b) =>
        (b.transactions as RawTransaction[]).map((t) =>
          normalizeTransaction(t, { status: 1, gasUsed: 21000 }, b)
        )
      )
    );
    await Transaction.collection.insertOne({ hash: '0xbare', blockNumber: 9, transactionIndex: 0 });
    const { blocks, transactions } = documents([canonical[10]]);

    await storeNewBlocks(blocks, transactions);

    expect(await dbHash(10)).toBe(canonical[10].hash);
    const stored = (await Transaction.find({ hash: { $in: ['0xbare', '0xleft', '0xold'] } })
      .sort({ hash: 1 })
      .lean()) as Array<{ hash: string; blockNumber: number; blockHash: string }>;
    expect(stored.map((doc) => [doc.hash, doc.blockNumber, doc.blockHash])).toEqual([
      ['0xbare', 10, canonical[10].hash],
      ['0xleft', 10, canonical[10].hash],
      ['0xold', 10, canonical[10].hash],
    ]);
  });

  it('stores no block whose transactions could not be written', async () => {
    const canonical = canonicalChain(10, { 10: ['0xa'] });
    await seed(canonical.slice(0, 10));
    const { blocks, transactions } = documents([canonical[10]]);
    const failure = vi
      .spyOn(Transaction, 'bulkWrite')
      .mockRejectedValueOnce(new Error('simulated write interruption'));
    try {
      await expect(storeNewBlocks(blocks, transactions)).rejects.toThrow(
        'simulated write interruption'
      );
    } finally {
      failure.mockRestore();
    }
    // the block is what says "stored": the backfill finds the height missing and asks again
    expect(await dbHash(10)).toBeNull();
  });
});

describe('findCommonAncestor', () => {
  it('skips DB gaps and stops at maxDepth', async () => {
    const canonical = canonicalChain(10);
    const orp9 = block(9, 'orp', canonical[8].hash);
    const orp10 = block(10, 'orp', orp9.hash);
    await seed([...canonical.slice(0, 7), orp9, orp10]); // height 7 and 8 missing in the DB
    const node = new FakeNode(canonical);
    expect(await findCommonAncestor(node, 10, 64)).toBe(6);
    expect(await findCommonAncestor(node, 10, 2)).toBeNull();
  });
});
