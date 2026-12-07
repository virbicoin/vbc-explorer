import { NextResponse } from 'next/server';
import { loadConfig, getNetworkName } from '@/lib/config';
import { ADDRESSES } from '@/lib/dex/priceUtils';
import {
  contractCreatedAt,
  marketSnapshot,
  POOL_FEE_PERCENT,
  poolWindows,
  tvlAt,
  tvlNow,
} from '@/lib/dex/market';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

/**
 * DefiLlama Protocol API: the DEX's TVL with its change over 1 hour, 1 day and 7 days, its
 * 24-hour volume and fees, and when its factory was created (lib/dex/market.ts). Until 2026-12
 * `listedAt` was the time of the request and the changes were null.
 *
 * GET /api/dex/defillama/protocol
 *
 * Format: https://defillama.com/docs/api
 */

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;
  try {
    const config = loadConfig();
    const chainName = getNetworkName();
    const now = Math.floor(Date.now() / 1000);
    const snapshot = await marketSnapshot();
    const [tvl, [hourAgo, dayAgo, weekAgo], windows, factoryCreated] = await Promise.all([
      tvlNow(),
      tvlAt([now - 3600, now - 86_400, now - 7 * 86_400]),
      Promise.all(snapshot.pools.map((pool) => poolWindows(pool, now))),
      ADDRESSES.FACTORY ? contractCreatedAt(ADDRESSES.FACTORY) : Promise.resolve(null),
    ]);
    const change = (before: number) => (before > 0 ? ((tvl - before) / before) * 100 : null);
    const volume24h = windows.reduce((sum, figures) => sum + (figures.h24.volumeUsd ?? 0), 0);

    const response = {
      id: `${chainName.toLowerCase()}-dex`,
      name: `${chainName} DEX`,
      address: config.dex?.factory || ADDRESSES.FACTORY,
      symbol: config.currency?.symbol || 'ETH',
      url: config.network?.explorer || config.explorer?.url || '',
      description: `Decentralized Exchange on ${chainName} Network`,
      chain: chainName,
      logo: null,
      audits: '0',
      audit_note: null,
      gecko_id: null,
      cmcId: null,
      category: 'Dexes',
      chains: [chainName],
      module: `${chainName.toLowerCase()}-dex`,
      twitter: null,
      forkedFrom: ['Uniswap V2'],
      oracles: [],
      listedAt: factoryCreated,
      methodology:
        'TVL is calculated by summing the USD value of all tokens locked in liquidity pools.',
      chainTvls: { [chainName]: tvl },
      tvl,
      change_1h: change(hourAgo),
      change_1d: change(dayAgo),
      change_7d: change(weekAgo),
      tokenBreakdowns: {},
      mcap: null,
      currentChainTvls: { [chainName]: tvl },
      volume24h,
      fees24h: (volume24h * POOL_FEE_PERCENT) / 100,
      poolCount: snapshot.pools.length,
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
    logger.error('DefiLlama protocol API error:', { error: error });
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
