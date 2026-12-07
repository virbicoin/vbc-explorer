import { NextResponse } from 'next/server';
import { loadConfig, getNetworkName } from '@/lib/config';
import { getWrappedNativeAddress } from '@/lib/dex/cache-service';
import { displaySymbol, marketSnapshot } from '@/lib/dex/market';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

/**
 * DefiLlama Protocol Info API: the DEX with its TVL and pools (lib/dex/market.ts). A pool with
 * neither the stablecoin, the native coin nor a priced token has no TVL and is not listed. Until
 * 2026-12 this fetched /api/dex/pairs over HTTP from the host the request named, and valued such
 * pools at the native price per token of either side.
 *
 * GET /api/dex/defillama
 */

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;
  try {
    const config = loadConfig();
    const nativeSymbol = config.currency?.symbol || 'ETH';
    const chainName = getNetworkName();
    const snapshot = await marketSnapshot();
    const wrapped = getWrappedNativeAddress();

    const pools = snapshot.pools
      .filter((pool) => pool.tvlUsd !== null)
      .map((pool) => {
        // the pair named as /api/dex/pairs names it: the token that is not the native coin first
        const [base, quote] =
          pool.token0.address === wrapped ? [pool.token1, pool.token0] : [pool.token0, pool.token1];
        return {
          pool: pool.address,
          chain: chainName,
          project: `${chainName} DEX`,
          symbol: `${displaySymbol(base)}/${displaySymbol(quote)}`,
          tvlUsd: pool.tvlUsd!,
          underlyingTokens: [base.address, quote.address],
        };
      });
    const totalTvlUsd = pools.reduce((sum, pool) => sum + pool.tvlUsd, 0);

    const response = {
      id: `${chainName.toLowerCase()}-dex`,
      name: `${chainName} DEX`,
      symbol: nativeSymbol,
      category: 'Dexes',
      chains: [chainName],
      tvl: totalTvlUsd,
      chainTvls: { [chainName]: totalTvlUsd },
      url: config.explorer?.url || '',
      description: `Native DEX on ${chainName} blockchain`,
      logo: `/img/${nativeSymbol}.svg`,
      gecko_id: null,
      cmcId: null,
      twitter: config.social?.x || null,
      discord: config.social?.discord || null,
      telegram: config.social?.telegram || null,
      pools,
      timestamp: Math.floor(Date.now() / 1000),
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
    logger.error('DefiLlama API error:', { error: error });
    return NextResponse.json({ error: 'Failed to fetch protocol data' }, { status: 500 });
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
