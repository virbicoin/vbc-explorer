// Pool Details API for the DEX's pool page (app/dex/pools/[address]/page.tsx): reserves, USD
// values, 24-hour volume and fees, and the fee APR of the last 24 hours (lib/dex/market.ts).
// A value the DEX's prices do not give is null (until 2026-12 it was 0).
import { NextResponse } from 'next/server';
import { formatUnits, isAddress } from 'viem';
import { getTokenLogos } from '@/lib/dex/cache-service';
import {
  displaySymbol,
  marketPool,
  marketSnapshot,
  POOL_FEE_PERCENT,
  poolWindows,
} from '@/lib/dex/market';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/** Uniswap V2 liquidity tokens have 18 decimals. */
const LP_DECIMALS = 18;

export async function GET(request: Request, { params }: { params: Promise<{ address: string }> }) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;
  try {
    const { address } = await params;
    if (!address || !isAddress(address)) {
      return NextResponse.json({ success: false, error: 'Invalid pool address' }, { status: 400 });
    }

    const pool = await marketPool(address);
    if (!pool) {
      return NextResponse.json({ success: false, error: 'Pool not found' }, { status: 404 });
    }
    const [{ nativeUsd }, windows, logos] = await Promise.all([
      marketSnapshot(),
      poolWindows(pool),
      getTokenLogos([pool.token0.address, pool.token1.address]),
    ]);

    const reserve0 = formatUnits(pool.reserve0, pool.token0.decimals);
    const reserve1 = formatUnits(pool.reserve1, pool.token1.decimals);
    const half = pool.tvlUsd === null ? null : pool.tvlUsd / 2;
    const volume24h = windows.h24.volumeUsd;
    const fees24h = volume24h === null ? null : (volume24h * POOL_FEE_PERCENT) / 100;
    // the fee APR of the last 24 hours; none without trades (as the pool list shows it)
    const apr = fees24h && pool.tvlUsd ? ((fees24h * 365) / pool.tvlUsd) * 100 : null;
    const token = (side: 0 | 1, reserve: string) => {
      const info = side === 0 ? pool.token0 : pool.token1;
      return {
        address: info.address,
        symbol: displaySymbol(info),
        name: info.name,
        decimals: info.decimals,
        reserve,
        reserveUsd: half,
        logoURI: logos.get(info.address),
      };
    };

    return NextResponse.json({
      success: true,
      data: {
        address: pool.address,
        name: `${displaySymbol(pool.token0)}/${displaySymbol(pool.token1)}`,
        token0: token(0, reserve0),
        token1: token(1, reserve1),
        price: pool.price,
        priceInverse: pool.price ? 1 / pool.price : null,
        totalLiquidityUsd: pool.tvlUsd,
        lpTokenSupply: formatUnits(pool.totalSupply, LP_DECIMALS),
        volume24h,
        fees24h,
        apr,
        nativePriceUsd: nativeUsd,
        // Legacy alias
        vbcPriceUsd: nativeUsd,
      },
    });
  } catch (error) {
    logger.error('Failed to fetch pool details:', { error: error });
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json(
      { success: false, error: 'Failed to fetch pool details', details: errorMessage },
      { status: 500 }
    );
  }
}
