// GeckoTerminal Search Pools API: the listed pools whose name, token symbols, token names or
// addresses contain the query, deepest first, 10 a page (lib/dex/geckoterminal.ts).
import { NextResponse } from 'next/server';
import { displayName, displaySymbol, marketSnapshot } from '@/lib/dex/market';
import {
  API_HEADERS,
  errorResponse,
  geckoPools,
  optionsResponse,
  pageParam,
} from '@/lib/dex/geckoterminal';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  const limited = enforceRateLimit(request, 'api', { format: 'jsonapi' });
  if (limited) return limited;
  try {
    const { searchParams } = new URL(request.url);
    const query = (searchParams.get('query') || '').trim().toLowerCase().slice(0, 100);
    if (!query) return errorResponse(400, 'query parameter is required');
    if (query.length < 2) return errorResponse(400, 'query must be at least 2 characters');
    const page = pageParam(searchParams);

    const matching = (await marketSnapshot()).pools.filter((pool) =>
      [
        `${displaySymbol(pool.token0)}/${displaySymbol(pool.token1)}`,
        pool.token0.symbol,
        pool.token1.symbol,
        displayName(pool.token0),
        displayName(pool.token1),
        pool.token0.name,
        pool.token1.name,
        pool.address,
        pool.token0.address,
        pool.token1.address,
      ]
        .join(' ')
        .toLowerCase()
        .includes(query)
    );
    const pools = await geckoPools(matching);
    pools.sort(
      (a, b) =>
        Number(b.attributes.reserve_in_usd ?? -1) - Number(a.attributes.reserve_in_usd ?? -1)
    );
    return NextResponse.json(
      { data: pools.slice((page - 1) * 10, page * 10) },
      { headers: API_HEADERS }
    );
  } catch (error) {
    logger.error('GeckoTerminal Search Pools API error:', { error: error });
    return errorResponse(500, 'Internal server error');
  }
}

export const OPTIONS = optionsResponse;
