// GeckoTerminal Pool API: one pool with its two tokens and the DEX (lib/dex/geckoterminal.ts).
import { NextResponse } from 'next/server';
import { isAddress } from 'viem';
import { loadConfig, getNetworkSlug } from '@/lib/config';
import {
  API_HEADERS,
  baseSide,
  errorResponse,
  geckoPool,
  geckoToken,
  optionsResponse,
} from '@/lib/dex/geckoterminal';
import { marketPool, marketSnapshot } from '@/lib/dex/market';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request, { params }: { params: Promise<{ address: string }> }) {
  const limited = enforceRateLimit(request, 'api', { format: 'jsonapi' });
  if (limited) return limited;
  try {
    const { address } = await params;
    if (!isAddress(address)) return errorResponse(400, 'Invalid pool address');

    const pool = await marketPool(address);
    if (!pool) return errorResponse(404, 'Pool not found');

    const { nativeUsd } = await marketSnapshot();
    const base = baseSide(pool);
    const [data, baseToken, quoteToken] = await Promise.all([
      geckoPool(pool, nativeUsd),
      geckoToken(base === 0 ? pool.token0 : pool.token1),
      geckoToken(base === 0 ? pool.token1 : pool.token0),
    ]);
    // the pool's FDV is its base token's
    data.attributes.fdv_usd = baseToken.attributes.fdv_usd;

    const config = loadConfig();
    const dexName =
      config.dex?.name || `${config.network?.name || config.currency?.name || 'Blockchain'} DEX`;
    const dex = {
      id: `${getNetworkSlug()}_dex`,
      type: 'dex',
      attributes: { name: dexName, identifier: dexName, url: null },
    };

    return NextResponse.json(
      { data, included: [baseToken, quoteToken, dex] },
      { headers: API_HEADERS }
    );
  } catch (error) {
    logger.error('GeckoTerminal Pool API error:', { error: error });
    return errorResponse(500, 'Internal server error');
  }
}

export const OPTIONS = optionsResponse;
