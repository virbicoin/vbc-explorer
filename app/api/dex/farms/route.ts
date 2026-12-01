import { NextRequest, NextResponse } from 'next/server';
import { farmAprs } from '@/lib/dex/market';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

/**
 * The DEX's farms and their reward APR, for the farm page: `{ data: [{ pid, lpToken, apr }] }`,
 * apr in percent a year, null when it is not known (lib/dex/market.ts farmAprs()).
 *
 * GET /api/dex/farms
 */

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;
  try {
    return NextResponse.json({ data: await farmAprs() });
  } catch (error) {
    logger.error('Farms API error', { error: error });
    return NextResponse.json(
      { error: { code: 'FARMS_UNAVAILABLE', message: 'The farms could not be read' } },
      { status: 503 }
    );
  }
}
