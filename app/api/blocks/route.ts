import { NextRequest, NextResponse } from 'next/server';
import { connectDB, Block } from '../../../models/index';
import { apiCache, CACHE_TTL } from '../../../lib/cache';
import { enforceRateLimit } from '@/lib/security/rate-limits';
import { validatePagination } from '@/lib/security/validation';
import { rejectDeepPagination } from '@/lib/security/pagination';
import { loadBlockTotals } from '@/lib/api/v2/common';

interface BlockData {
  number: string;
  hash: string;
  miner: string;
  timestamp: string;
  transactions: string;
  gasUsed: string;
  gasLimit: string;
  difficulty: string;
  totalDifficulty: string;
  size: string;
  nonce: string;
  extraData: string;
  parentHash: string;
  stateRoot: string;
  receiptsRoot: string;
  transactionsRoot: string;
  logsBloom: string;
  sha3Uncles: string;
  uncles: string[];
}

interface PaginationInfo {
  currentPage: number;
  totalPages: number;
  total: number;
  limit: number;
}

interface BlocksResponse {
  blocks: BlockData[];
  pagination: PaginationInfo;
}

// Cache settings
interface CacheEntry {
  data: BlocksResponse;
  timestamp: number;
}

const blocksCache = new Map<string, CacheEntry>();
const CACHE_DURATION_PAGE1 = 1000; // Page 1: one second (the page asks again at each new block)
const CACHE_DURATION_OTHER = 300000; // Others: 5-minute cache

// Background update flag
const updateInProgress = new Set<string>();

async function fetchBlocksData(page: number, limit: number): Promise<BlocksResponse> {
  await connectDB();

  const skip = (page - 1) * limit;

  // Get total block count (use estimated count for speed)
  const totalBlocks = await Block.estimatedDocumentCount();
  const totalPages = Math.ceil(totalBlocks / limit);

  // Fetch blocks from MongoDB (fast via indexes)
  const blocks = await Block.find({})
    .sort({ number: -1 })
    .skip(skip)
    .limit(limit)
    .select({
      number: 1,
      hash: 1,
      miner: 1,
      timestamp: 1,
      gasUsed: 1,
      gasLimit: 1,
      difficulty: 1,
      totalDifficulty: 1,
      size: 1,
      nonce: 1,
      extraData: 1,
      parentHash: 1,
      stateRoot: 1,
      receiptRoot: 1,
      transactionsRoot: 1,
      logsBloom: 1,
      sha3Uncles: 1,
      uncles: 1,
      _id: 0,
    })
    .lean()
    .maxTimeMS(30000);

  // how many transactions each of these blocks has, from the stored transactions
  const totals = await loadBlockTotals(
    blocks.map((block: Record<string, unknown>) => Number(block.number))
  );

  // Format block data
  const formattedBlocks: BlockData[] = blocks.map((block: Record<string, unknown>) => ({
    number: String(block.number ?? '0'),
    hash: String(block.hash ?? ''),
    miner: String(block.miner ?? ''),
    timestamp: String(block.timestamp ?? '0'),
    transactions: String(totals.get(Number(block.number))?.transactions ?? 0),
    gasUsed: String(block.gasUsed ?? '0'),
    gasLimit: String(block.gasLimit ?? '0'),
    difficulty: String(block.difficulty ?? '0'),
    totalDifficulty: String(block.totalDifficulty ?? '0'),
    size: String(block.size ?? '0'),
    nonce: String(block.nonce ?? ''),
    extraData: String(block.extraData ?? ''),
    parentHash: String(block.parentHash ?? ''),
    stateRoot: String(block.stateRoot ?? ''),
    receiptsRoot: String(block.receiptRoot ?? ''),
    transactionsRoot: String(block.transactionsRoot ?? ''),
    logsBloom: String(block.logsBloom ?? ''),
    sha3Uncles: String(block.sha3Uncles ?? ''),
    uncles: Array.isArray(block.uncles) ? block.uncles.map((u: unknown) => String(u ?? '')) : [],
  }));

  return {
    blocks: formattedBlocks,
    pagination: {
      currentPage: page,
      totalPages,
      total: totalBlocks,
      limit,
    },
  };
}

// Update cache in the background
async function updateCacheInBackground(cacheKey: string, page: number, limit: number) {
  if (updateInProgress.has(cacheKey)) return;
  updateInProgress.add(cacheKey);

  try {
    const data = await fetchBlocksData(page, limit);
    blocksCache.set(cacheKey, { data, timestamp: Date.now() });
  } catch (error) {
    console.error('[Blocks] Background update failed:', error);
  } finally {
    updateInProgress.delete(cacheKey);
  }
}

export async function GET(request: NextRequest) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;

  const startTime = Date.now();

  try {
    const { searchParams } = new URL(request.url);
    const pagination = validatePagination(
      searchParams.get('page'),
      searchParams.get('limit'),
      100,
      {
        defaultLimit: 25,
      }
    );
    const tooDeep = rejectDeepPagination(pagination);
    if (tooDeep) return tooDeep;
    const { page, limit } = pagination;

    const cacheKey = `blocks_${page}_${limit}`;
    const now = Date.now();
    const cached = blocksCache.get(cacheKey);

    // Page 1 uses a short cache to prioritize real-time freshness
    const cacheDuration = page === 1 ? CACHE_DURATION_PAGE1 : CACHE_DURATION_OTHER;

    // Return cache if still valid
    if (cached && now - cached.timestamp < cacheDuration) {
      console.log(`[Blocks] Cache hit (page: ${page}, age: ${now - cached.timestamp}ms)`);
      return NextResponse.json(cached.data, {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          Pragma: 'no-cache',
        },
      });
    }

    // Page 1: always fetch fresh data when the cache is stale
    // Page 2 onward: return stale cache while updating in the background
    if (cached && page !== 1) {
      console.log(`[Blocks] Returning stale cache (page: ${page}), updating in background`);
      updateCacheInBackground(cacheKey, page, limit);
      return NextResponse.json(cached.data, {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          Pragma: 'no-cache',
        },
      });
    }

    // First request or page 1 refresh: fetch with a timeout
    console.log(`[Blocks] Fetching fresh data (page: ${page})...`);

    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('Blocks fetch timeout')), 15000);
    });

    try {
      const data = await Promise.race([fetchBlocksData(page, limit), timeoutPromise]);

      blocksCache.set(cacheKey, { data, timestamp: now });
      console.log(`[Blocks] Request completed in ${Date.now() - startTime}ms`);
      return NextResponse.json(data, {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          Pragma: 'no-cache',
        },
      });
    } catch (timeoutError) {
      console.log('[Blocks] Fetch timed out, returning cached or empty data');
      // On timeout, return the stale cache if available
      if (cached) {
        updateCacheInBackground(cacheKey, page, limit);
        return NextResponse.json(cached.data, {
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            Pragma: 'no-cache',
          },
        });
      }
      updateCacheInBackground(cacheKey, page, limit);
      return NextResponse.json({
        blocks: [],
        pagination: { currentPage: page, totalPages: 0, total: 0, limit },
        loading: true,
      });
    }
  } catch (error) {
    console.error('Error fetching blocks:', error);
    return NextResponse.json(
      {
        error: 'Failed to fetch blocks',
        blocks: [],
        pagination: { currentPage: 1, totalPages: 0, total: 0, limit: 25 },
      },
      { status: 500 }
    );
  }
}
