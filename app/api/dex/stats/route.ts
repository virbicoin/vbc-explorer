import { NextResponse } from 'next/server';
import { loadConfig, getNetworkName, getChainId } from '@/lib/config';
import { ADDRESSES } from '@/lib/dex/priceUtils';
import {
  displaySymbol,
  marketSnapshot,
  POOL_FEE_PERCENT,
  poolWindows,
  tokenUsd,
} from '@/lib/dex/market';
import { baseSide } from '@/lib/dex/geckoterminal';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

/**
 * DEX Stats API: prices, TVL, 24-hour volume, fees, trades and traders of the listed pools
 * (lib/dex/market.ts). Buys and sells are of each pool's base token (the native coin when the pool
 * has it), traders the distinct senders of the trading transactions. Until 2026-12 the trades came
 * from the price job's partial copy (2 of 6 pools), the traders counted the router, and the
 * secondary token's price was the native coin's.
 *
 * GET /api/dex/stats
 */

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;
  try {
    const config = loadConfig();
    const snapshot = await marketSnapshot();
    const secondaryPriceUsd = ADDRESSES.SECONDARY ? await tokenUsd(ADDRESSES.SECONDARY) : null;
    const windows = await Promise.all(snapshot.pools.map((pool) => poolWindows(pool)));

    const poolsData = snapshot.pools.map((pool, index) => ({
      address: pool.address,
      name: `${displaySymbol(pool.token0)}/${displaySymbol(pool.token1)}`,
      tvlUsd: pool.tvlUsd,
      volume24h: windows[index].h24.volumeUsd,
      txCount24h: windows[index].h24.trades,
    }));
    const sum = (values: Array<number | null>) =>
      values.reduce<number>((total, value) => total + (value ?? 0), 0);
    const volume24h = sum(poolsData.map((pool) => pool.volume24h));
    let buys = 0;
    let sells = 0;
    snapshot.pools.forEach((pool, index) => {
      const day = windows[index].h24;
      const baseIs0 = baseSide(pool) === 0;
      buys += baseIs0 ? day.buys0 : day.sells0;
      sells += baseIs0 ? day.sells0 : day.buys0;
    });
    const traders = new Set(
      windows.flatMap((figures) => figures.h24.traders).filter(Boolean) as string[]
    );

    const response = {
      chain: getNetworkName(),
      chainId: getChainId(),
      timestamp: Math.floor(Date.now() / 1000),
      prices: {
        native: snapshot.nativeUsd,
        wrappedNative: snapshot.nativeUsd,
        secondary: secondaryPriceUsd,
        stablecoin: ADDRESSES.STABLECOIN ? 1.0 : null,
        // Legacy aliases for backward compatibility
        vbc: snapshot.nativeUsd,
        wvbc: snapshot.nativeUsd,
        vbcg: secondaryPriceUsd,
        usdt: ADDRESSES.STABLECOIN ? 1.0 : null,
      },
      tvl: {
        total: sum(poolsData.map((pool) => pool.tvlUsd)),
        byPool: poolsData.map((p) => ({ address: p.address, name: p.name, tvlUsd: p.tvlUsd })),
      },
      volume: {
        h24: volume24h,
        byPool: poolsData.map((p) => ({
          address: p.address,
          name: p.name,
          volume24h: p.volume24h,
        })),
      },
      fees: {
        h24: (volume24h * POOL_FEE_PERCENT) / 100,
        feeRate: POOL_FEE_PERCENT / 100,
      },
      transactions: {
        h24: sum(poolsData.map((pool) => pool.txCount24h)),
        buys24h: buys,
        sells24h: sells,
      },
      users: {
        uniqueTraders24h: traders.size,
      },
      pools: {
        count: poolsData.length,
        list: poolsData,
      },
      contracts: {
        factory: config.dex?.factory || ADDRESSES.FACTORY,
        router: config.dex?.router || ADDRESSES.ROUTER,
        masterChef: ADDRESSES.MASTERCHEF,
        wrappedNative: ADDRESSES.WRAPPED_NATIVE,
        rewardToken: ADDRESSES.SECONDARY,
        stablecoin: ADDRESSES.STABLECOIN,
      },
    };

    return NextResponse.json(response, {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Cache-Control': 'public, max-age=60', // 1 minute cache
      },
    });
  } catch (error) {
    logger.error('DEX Stats API error:', { error: error });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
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
