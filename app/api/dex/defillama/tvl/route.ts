import { NextResponse } from 'next/server';
import { tvlNow } from '@/lib/dex/market';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

/**
 * DefiLlama TVL API: the listed pools' USD value now, as a plain number (`GET /tvl/{protocol}`),
 * from the DEX's own prices (lib/dex/market.ts).
 *
 * GET /api/dex/defillama/tvl
 */

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;
  try {
    return new NextResponse((await tvlNow()).toString(), {
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Cache-Control': 'public, max-age=300', // 5 minute cache
      },
    });
  } catch (error) {
    logger.error('DefiLlama TVL API error:', { error: error });
    return NextResponse.json({ error: 'Failed to fetch TVL data' }, { status: 500 });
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
