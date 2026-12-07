import { NextResponse } from 'next/server';
import { loadConfig } from '@/lib/config';
import { displayName, displaySymbol, listedPools, poolWindows } from '@/lib/dex/market';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

export const dynamic = 'force-dynamic';

// CoinMarketCap DEX Ticker API: the pairs of `dex.lpTokens`, keyed `BASE_QUOTE` (base = token0),
// with the last price (quote per base, from the reserves) and the amounts traded on each side in
// the last 24 hours (lib/dex/market.ts).
/** The listed pairs of `dex.lpTokens` (the blacklist's pairs are in no DEX API). */
const cmcPools = () =>
  listedPools(
    Object.values((loadConfig().dex?.lpTokens ?? {}) as Record<string, { address?: string }>).map(
      (lp) => lp.address
    )
  );

export async function GET(request: Request) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET',
    'Cache-Control': 'public, max-age=60',
  };

  try {
    const result: Record<string, object> = {};

    for (const pool of await cmcPools()) {
      try {
        if (pool.price === null) continue;
        const day = (await poolWindows(pool)).h24;
        const base = displaySymbol(pool.token0);
        const quote = displaySymbol(pool.token1);
        result[`${base}_${quote}`] = {
          base_id: pool.token0.address,
          base_name: displayName(pool.token0),
          base_symbol: base,
          quote_id: pool.token1.address,
          quote_name: displayName(pool.token1),
          quote_symbol: quote,
          last_price: pool.price.toString(),
          base_volume: day.volume0.toString(),
          quote_volume: day.volume1.toString(),
          isFrozen: '0',
        };
      } catch (error) {
        logger.error(`Error processing pair ${pool.address}:`, { error: error });
      }
    }

    return NextResponse.json(result, { status: 200, headers });
  } catch (error) {
    logger.error('CMC Ticker API Error:', { error: error });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers });
  }
}
