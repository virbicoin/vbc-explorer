// GeckoTerminal New Pools API: the listed pools, newest first by the creation of the pair
// contract (from the transaction and internal transaction indexes), 10 a page. Pools whose
// creation is not indexed come last. Until 2026-12 the order was the first swap the price job
// had stored, which is not when a pool was created (lib/dex/geckoterminal.ts).
import { NextResponse } from 'next/server';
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
    const page = pageParam(new URL(request.url).searchParams);
    const pools = await geckoPools();
    const created = (pool: (typeof pools)[number]) =>
      pool.attributes.pool_created_at ? Date.parse(pool.attributes.pool_created_at) : -Infinity;
    pools.sort((a, b) => created(b) - created(a));
    return NextResponse.json(
      { data: pools.slice((page - 1) * 10, page * 10) },
      { headers: API_HEADERS }
    );
  } catch (error) {
    logger.error('GeckoTerminal New Pools API error:', { error: error });
    return errorResponse(500, 'Internal server error');
  }
}

export const OPTIONS = optionsResponse;
