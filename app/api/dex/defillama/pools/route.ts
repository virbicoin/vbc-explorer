import { NextResponse } from 'next/server';
import { getNetworkName } from '@/lib/config';
import { getWrappedNativeAddress } from '@/lib/dex/cache-service';
import { ADDRESSES } from '@/lib/dex/priceUtils';
import {
  displaySymbol,
  farmAprs,
  marketSnapshot,
  POOL_FEE_PERCENT,
  poolWindows,
  tradedUsd,
  type MarketPool,
} from '@/lib/dex/market';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

/**
 * DefiLlama Pools API (DefiLlama yields format, https://yields.llama.fi/pools): the listed pools
 * with their TVL, trading-fee APY of the last 24 hours, farming APY from the MasterChef (the farm's
 * reward APR, farmAprs()), and their 1-day and 7-day volume (lib/dex/market.ts). A pool without a USD value is not listed. Until
 * 2026-12 the 7-day volume was the 1-day volume times 7 and the farm's reward token was priced at
 * the native coin's price.
 *
 * GET /api/dex/defillama/pools
 */

export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface Pool {
  pool: string;
  chain: string;
  project: string;
  symbol: string;
  tvlUsd: number;
  apyBase: number;
  apyReward: number | null;
  apy: number | null;
  rewardTokens: string[];
  underlyingTokens: string[];
  poolMeta?: string;
  volumeUsd1d: number;
  volumeUsd7d: number | null;
}

export async function GET(request: Request) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;
  try {
    const chainName = getNetworkName();
    const now = Math.floor(Date.now() / 1000);
    const wrapped = getWrappedNativeAddress();
    const snapshot = await marketSnapshot();
    const listed = snapshot.pools.filter((pool) => pool.tvlUsd !== null && pool.tvlUsd > 0);

    // the farms' reward APR by liquidity token; null for every pool when the MasterChef cannot be
    // read (not 0: that would say the pools pay no rewards)
    const reward = ADDRESSES.SECONDARY;
    let farmApr: Map<string, number | null> | null = new Map();
    if (ADDRESSES.MASTERCHEF) {
      try {
        farmApr = new Map((await farmAprs()).map((farm) => [farm.lpToken, farm.apr]));
      } catch (error) {
        logger.warn('Could not read the farms', { error: error });
        farmApr = null;
      }
    }
    const apyReward = (pool: MarketPool): number | null =>
      farmApr === null ? null : (farmApr.get(pool.address) ?? 0);

    const data: Pool[] = await Promise.all(
      listed.map(async (pool) => {
        const [windows, week] = await Promise.all([
          poolWindows(pool, now),
          tradedUsd(pool, now - 7 * 86_400),
        ]);
        const volumeUsd1d = windows.h24.volumeUsd ?? 0;
        const apyBase = ((volumeUsd1d * POOL_FEE_PERCENT) / 100) * 365 * (100 / pool.tvlUsd!);
        const rewardApy = apyReward(pool);
        const [base, quote] =
          pool.token0.address === wrapped ? [pool.token1, pool.token0] : [pool.token0, pool.token1];
        return {
          pool: `${chainName.toLowerCase()}-${pool.address}`,
          chain: chainName,
          project: `${chainName} DEX`,
          symbol: `${displaySymbol(base)}/${displaySymbol(quote)}`,
          tvlUsd: pool.tvlUsd!,
          apyBase,
          apyReward: rewardApy,
          apy: rewardApy === null ? null : apyBase + rewardApy,
          rewardTokens: reward ? [reward] : [],
          underlyingTokens: [base.address, quote.address],
          poolMeta: undefined,
          volumeUsd1d,
          volumeUsd7d: week,
        };
      })
    );

    return NextResponse.json(
      { status: 'ok', data },
      {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Cache-Control': 'public, max-age=300', // 5 minute cache
        },
      }
    );
  } catch (error) {
    logger.error('DefiLlama pools API error:', { error: error });
    return NextResponse.json({ status: 'error', data: [] }, { status: 500 });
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
