import { NextResponse } from 'next/server';
import { loadConfig, getNetworkName } from '@/lib/config';
import { ADDRESSES } from '@/lib/dex/priceUtils';
import { marketSnapshot, tokenUsd } from '@/lib/dex/market';
import type { TokenInfo } from '@/lib/dex/cache-service';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

/**
 * DefiLlama Prices API (like DefiLlama's `GET /prices/current/{coins}`): the USD price of the
 * native coin and of every token in the listed pools that the DEX prices (lib/dex/market.ts),
 * with the decimals and symbol the token contract gives. A token the DEX does not price is left
 * out. `confidence` is 0.99 for the stablecoin and the native coin, 0.9 for a token priced
 * through a pool against them. Until 2026-12 the stablecoin's decimals were 6 unless config.json
 * said otherwise.
 *
 * GET /api/dex/defillama/prices
 */

export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface TokenPrice {
  decimals: number;
  symbol: string;
  price: number;
  timestamp: number;
  confidence: number;
}

export async function GET(request: Request) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;
  try {
    const config = loadConfig();
    const chain = getNetworkName().toLowerCase();
    const timestamp = Math.floor(Date.now() / 1000);
    const snapshot = await marketSnapshot();
    const coins: Record<string, TokenPrice> = {};

    const core = new Set([ADDRESSES.STABLECOIN, ADDRESSES.WRAPPED_NATIVE].filter(Boolean));
    if (snapshot.nativeUsd !== null) {
      coins[`${chain}:${ADDRESSES.NATIVE}`] = {
        decimals: config.currency?.decimals || 18,
        symbol: config.currency?.symbol || 'ETH',
        price: snapshot.nativeUsd,
        timestamp,
        confidence: 0.99,
      };
    }
    const tokens = new Map<string, TokenInfo>();
    for (const pool of snapshot.pools) {
      for (const token of [pool.token0, pool.token1]) tokens.set(token.address, token);
    }
    for (const token of tokens.values()) {
      const price = await tokenUsd(token.address);
      if (price === null) continue;
      coins[`${chain}:${token.address}`] = {
        decimals: token.decimals,
        symbol: token.symbol,
        price,
        timestamp,
        confidence: core.has(token.address) ? 0.99 : 0.9,
      };
    }

    return NextResponse.json(
      { coins },
      {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Cache-Control': 'public, max-age=60', // 1 minute cache for prices
        },
      }
    );
  } catch (error) {
    logger.error('DefiLlama prices API error:', { error: error });
    return NextResponse.json({ coins: {} }, { status: 500 });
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
