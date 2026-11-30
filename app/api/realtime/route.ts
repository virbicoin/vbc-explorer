import { NextRequest, NextResponse } from 'next/server';
import { connectDB, Block, Transaction } from '../../../models/index';
import { enforceRateLimit } from '@/lib/security/rate-limits';

/**
 * Lightweight API endpoint for real-time updates
 * Used for the Latest Block and Latest Blocks/Transactions on the home page
 * Uses a short cache duration and minimal payload for fast responses
 */

interface RealtimeData {
  latestBlock: number;
  blocks: Array<{
    number: number;
    hash: string;
    timestamp: number;
    miner: string;
  }>;
  transactions: Array<{
    hash: string;
    from: string;
    to: string;
    value: string;
    timestamp: number;
  }>;
  timestamp: number;
}

// Viewers ask every few seconds and at each new block; they share one read a second.
let cached: { at: number; data: Promise<RealtimeData> } | null = null;
const CACHE_MS = 1000;

async function fetchRealtimeData(): Promise<RealtimeData> {
  await connectDB();

  // Fetch the latest 10 blocks and 10 transactions in parallel
  const [blocksResult, transactionsResult] = await Promise.allSettled([
    Block.find({})
      .sort({ number: -1 })
      .limit(10)
      .select({ number: 1, hash: 1, timestamp: 1, miner: 1, _id: 0 })
      .lean()
      .maxTimeMS(5000), // 5-second timeout
    Transaction.find({})
      .sort({ blockNumber: -1, transactionIndex: -1 })
      .limit(10)
      .select({ hash: 1, from: 1, to: 1, value: 1, timestamp: 1, _id: 0 })
      .lean()
      .maxTimeMS(5000), // 5-second timeout
  ]);

  const blocks =
    blocksResult.status === 'fulfilled'
      ? (blocksResult.value as Array<{
          number: number;
          hash: string;
          timestamp: number;
          miner: string;
        }>)
      : [];

  const transactions =
    transactionsResult.status === 'fulfilled'
      ? (transactionsResult.value as Array<{
          hash: string;
          from: string;
          to: string;
          value: string;
          timestamp: number;
        }>)
      : [];

  return {
    latestBlock: blocks[0]?.number || 0,
    blocks: blocks.map((b) => ({
      number: b.number,
      hash: b.hash,
      timestamp: b.timestamp,
      miner: b.miner,
    })),
    transactions: transactions.map((tx) => ({
      hash: tx.hash,
      from: tx.from,
      to: tx.to || '',
      value: tx.value,
      timestamp: tx.timestamp,
    })),
    timestamp: Date.now(),
  };
}

export async function GET(request: NextRequest) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;

  const now = Date.now();
  if (!cached || now - cached.at >= CACHE_MS) {
    const data = fetchRealtimeData();
    cached = { at: now, data };
    // a failed read is not kept
    data.catch(() => {
      if (cached?.data === data) cached = null;
    });
  }
  try {
    return NextResponse.json(await cached.data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[Realtime] API error:', error);
    return NextResponse.json(
      {
        latestBlock: 0,
        blocks: [],
        transactions: [],
        timestamp: Date.now(),
        error: error instanceof Error ? error.message : 'API error',
      },
      { status: 500 }
    );
  }
}
