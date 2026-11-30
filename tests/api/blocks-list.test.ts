/**
 * /api/blocks: the list the Blocks page shows. Each block carries the number of its stored
 * transactions and its receipts root (both were constants before). mongodb-memory-server.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Block, Transaction } from '@/models/index';
import { GET } from '@/app/api/blocks/route';

let mongod: MongoMemoryServer;
const hash = (n: number) => `0x${String(n).padStart(64, '0')}`;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri('explorerDB_blocks_list');
  process.env.MONGODB_URI = uri;
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  await Block.collection.insertMany([
    { number: 1, hash: hash(1), miner: '0xaa', timestamp: 100, receiptRoot: hash(901) },
    { number: 2, hash: hash(2), miner: '0xaa', timestamp: 110, receiptRoot: hash(902) },
    // stored by an older version: no receipts root
    { number: 3, hash: hash(3), miner: '0xbb', timestamp: 120 },
  ]);
  await Transaction.collection.insertMany([
    { hash: hash(11), blockNumber: 2, gasUsed: 21000, gasPrice: '1' },
    { hash: hash(12), blockNumber: 2, gasUsed: 21000, gasPrice: '1' },
    { hash: hash(13), blockNumber: 3, gasUsed: 21000, gasPrice: '1' },
  ]);
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

describe('GET /api/blocks', () => {
  it('lists the newest blocks first with their transaction counts and receipts roots', async () => {
    const response = await GET(
      new NextRequest('https://explorer.example/api/blocks?page=1&limit=10', {
        headers: { 'x-client-ip': '198.51.100.7' },
      })
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(
      body.blocks.map((block: Record<string, string>) => ({
        number: block.number,
        transactions: block.transactions,
        receiptsRoot: block.receiptsRoot,
      }))
    ).toEqual([
      { number: '3', transactions: '1', receiptsRoot: '' },
      { number: '2', transactions: '2', receiptsRoot: hash(902) },
      { number: '1', transactions: '0', receiptsRoot: hash(901) },
    ]);
    expect(body.pagination).toMatchObject({ currentPage: 1, limit: 10 });
  });
});
