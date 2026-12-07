import { NextResponse } from 'next/server';
import { loadConfig } from '@/lib/config';
import {
  displaySymbol,
  listedPools,
  poolWindows,
  POOL_FEE_PERCENT,
  type MarketPool,
} from '@/lib/dex/market';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// CoinMarketCap DEX Summary API: the pairs of `dex.lpTokens`, keyed `BASE_QUOTE`, the base being
// the pair's token0. Prices are the pool's (quote per base); the 24-hour figures come from its
// trades and reserves of the last 24 hours (lib/dex/market.ts). A figure that is not known is null.

interface PairSummary {
  trading_pairs: string;
  base_currency: string;
  quote_currency: string;
  last_price: number;
  lowest_ask: number;
  highest_bid: number;
  base_volume: number;
  quote_volume: number;
  price_change_percent_24h: number | null;
  highest_price_24h: number | null;
  lowest_price_24h: number | null;
}

let summaryCache: { data: Record<string, PairSummary>; timestamp: number } | null = null;
const CACHE_DURATION = 60000; // 1 minute

const HEADERS = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=60' };

/** What one more unit of the base costs, and what selling one brings, after the pool's fee. */
const keep = 1 - POOL_FEE_PERCENT / 100;

/** The listed pairs of `dex.lpTokens` (the blacklist's pairs are in no DEX API). */
const cmcPools = () =>
  listedPools(
    Object.values((loadConfig().dex?.lpTokens ?? {}) as Record<string, { address?: string }>).map(
      (lp) => lp.address
    )
  );

async function summaryOf(pool: MarketPool): Promise<PairSummary | null> {
  if (pool.price === null) return null;
  const day = (await poolWindows(pool)).h24;
  const base = displaySymbol(pool.token0);
  const quote = displaySymbol(pool.token1);
  return {
    trading_pairs: `${base}_${quote}`,
    base_currency: base,
    quote_currency: quote,
    last_price: pool.price,
    lowest_ask: pool.price / keep,
    highest_bid: pool.price * keep,
    base_volume: day.volume0,
    quote_volume: day.volume1,
    price_change_percent_24h: day.priceChange,
    highest_price_24h: day.high,
    lowest_price_24h: day.low,
  };
}

export async function GET(request: Request) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;
  try {
    if (summaryCache && Date.now() - summaryCache.timestamp < CACHE_DURATION) {
      return NextResponse.json(summaryCache.data, { headers: HEADERS });
    }
    const summary: Record<string, PairSummary> = {};
    for (const pool of await cmcPools()) {
      try {
        const pair = await summaryOf(pool);
        if (pair) summary[pair.trading_pairs] = pair;
      } catch (error) {
        logger.error(`Error processing pair ${pool.address}:`, { error: error });
      }
    }
    summaryCache = { data: summary, timestamp: Date.now() };
    return NextResponse.json(summary, { headers: HEADERS });
  } catch (error) {
    logger.error('CMC Summary API error:', { error: error });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}
