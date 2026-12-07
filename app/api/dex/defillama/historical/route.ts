import { NextResponse } from 'next/server';
import { loadConfig, getNetworkName } from '@/lib/config';
import { tvlHistory } from '@/lib/dex/market';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

/**
 * DefiLlama Historical TVL API (DefiLlama's `/protocol/{protocol}` format)
 *
 * GET /api/dex/defillama/historical
 *
 * The listed pools' USD value at 00:00 UTC of each of the last 30 days and now, from the pools'
 * reserves and the DEX's own prices at those moments (lib/dex/market.ts). Until 2026-12 this
 * answered the current TVL with random variance and a made-up upward trend.
 */

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const DAYS = 30;

export async function GET(request: Request) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;
  try {
    const config = loadConfig();
    const nativeSymbol = config.currency?.symbol || 'ETH';
    const chainName = getNetworkName();

    const history = await tvlHistory(DAYS);
    const tvl = history[history.length - 1].tvlUsd;

    const response = {
      id: `${chainName.toLowerCase()}-dex`,
      name: `${chainName} DEX`,
      symbol: nativeSymbol,
      category: 'Dexes',
      chains: [chainName],
      currentChainTvls: { [chainName]: tvl },
      chainTvls: {
        [chainName]: {
          tvl: history.map((point) => ({ date: point.date, totalLiquidityUSD: point.tvlUsd })),
          tokens: [],
        },
      },
      tvl,
    };

    return NextResponse.json(response, {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Cache-Control': 'public, max-age=300', // 5 minute cache
      },
    });
  } catch (error) {
    logger.error('DefiLlama historical API error:', { error: error });
    return NextResponse.json({ error: 'Failed to fetch historical data' }, { status: 500 });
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
