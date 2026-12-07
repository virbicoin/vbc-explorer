// GeckoTerminal Token API: a token traded on the DEX, with its price, supply, liquidity, 24-hour
// volume and pools (lib/dex/geckoterminal.ts). 404 for a token in none of the listed pools.
import { NextResponse } from 'next/server';
import { isAddress } from 'viem';
import { getCachedTokenInfo } from '@/lib/dex/cache-service';
import { marketSnapshot } from '@/lib/dex/market';
import { API_HEADERS, errorResponse, geckoToken, optionsResponse } from '@/lib/dex/geckoterminal';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request, { params }: { params: Promise<{ address: string }> }) {
  const limited = enforceRateLimit(request, 'api', { format: 'jsonapi' });
  if (limited) return limited;
  try {
    const { address } = await params;
    if (!isAddress(address)) return errorResponse(400, 'Invalid token address');
    const wanted = address.toLowerCase();

    const listed = (await marketSnapshot()).pools.some(
      (pool) => pool.token0.address === wanted || pool.token1.address === wanted
    );
    const token = listed ? await getCachedTokenInfo(wanted) : null;
    if (!token) return errorResponse(404, 'Token not found');

    return NextResponse.json({ data: await geckoToken(token) }, { headers: API_HEADERS });
  } catch (error) {
    logger.error('GeckoTerminal Token API error:', { error: error });
    return errorResponse(500, 'Internal server error');
  }
}

export const OPTIONS = optionsResponse;
