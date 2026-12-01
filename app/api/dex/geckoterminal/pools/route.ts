// GeckoTerminal Pools API: the listed pools, deepest first (lib/dex/geckoterminal.ts).
import { NextResponse } from 'next/server';
import { API_HEADERS, errorResponse, geckoPools, optionsResponse } from '@/lib/dex/geckoterminal';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

let responseCache: { data: unknown[]; at: number } | null = null;
const RESPONSE_CACHE_MS = 60_000;

export async function GET() {
  try {
    if (responseCache && Date.now() - responseCache.at < RESPONSE_CACHE_MS) {
      return NextResponse.json({ data: responseCache.data }, { headers: API_HEADERS });
    }
    const pools = await geckoPools();
    pools.sort(
      (a, b) =>
        Number(b.attributes.reserve_in_usd ?? -1) - Number(a.attributes.reserve_in_usd ?? -1)
    );
    responseCache = { data: pools, at: Date.now() };
    return NextResponse.json({ data: pools }, { headers: API_HEADERS });
  } catch (error) {
    logger.error('GeckoTerminal Pools API error:', { error: error });
    return errorResponse(500, 'Internal server error');
  }
}

export const OPTIONS = optionsResponse;
