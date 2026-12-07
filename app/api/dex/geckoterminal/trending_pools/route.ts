// GeckoTerminal Trending Pools API: the listed pools that traded in the last 24 hours, by their
// 24-hour volume, 10 a page (lib/dex/geckoterminal.ts).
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
    const traded = (await geckoPools()).filter((pool) => {
      const { buys, sells } = pool.attributes.transactions.h24;
      return buys + sells > 0;
    });
    traded.sort(
      (a, b) => Number(b.attributes.volume_usd.h24 ?? 0) - Number(a.attributes.volume_usd.h24 ?? 0)
    );
    return NextResponse.json(
      { data: traded.slice((page - 1) * 10, page * 10) },
      { headers: API_HEADERS }
    );
  } catch (error) {
    logger.error('GeckoTerminal Trending Pools API error:', { error: error });
    return errorResponse(500, 'Internal server error');
  }
}

export const OPTIONS = optionsResponse;
