import { NextResponse } from 'next/server';
import { loadConfig } from '@/lib/config';
import { formatUnits } from 'viem';
import { boughtToken0, displaySymbol, listedPools, poolTrades } from '@/lib/dex/market';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// CoinMarketCap DEX Trades API: the latest 100 trades of a pair of `dex.lpTokens`, newest first,
// from the pair's Swap events (lib/dex/market.ts). `BASE_QUOTE` may name the pair either way
// round; the price is quote per base of each trade, the type whether the trader bought the base.
// Until 2026-12 this read a collection that does not exist and always answered [].

interface Trade {
  trade_id: string;
  price: string;
  base_volume: string;
  quote_volume: string;
  timestamp: number;
  type: 'buy' | 'sell';
}

/** The listed pairs of `dex.lpTokens` (the blacklist's pairs are in no DEX API). */
const cmcPools = () =>
  listedPools(
    Object.values((loadConfig().dex?.lpTokens ?? {}) as Record<string, { address?: string }>).map(
      (lp) => lp.address
    )
  );

const larger = (a: bigint, b: bigint) => (a > b ? a : b);

export async function GET(request: Request, { params }: { params: Promise<{ pair: string }> }) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;
  try {
    const { pair } = await params;
    const [base, quote] = pair.toUpperCase().split('_');
    if (!base || !quote) {
      return NextResponse.json(
        { error: 'Invalid pair format. Use BASE_QUOTE (e.g., VBCG_VBC)' },
        { status: 400 }
      );
    }

    for (const pool of await cmcPools()) {
      const symbol0 = displaySymbol(pool.token0).toUpperCase();
      const symbol1 = displaySymbol(pool.token1).toUpperCase();
      const baseIs0 = symbol0 === base && symbol1 === quote;
      if (!baseIs0 && !(symbol1 === base && symbol0 === quote)) continue;

      const trades: Trade[] = [];
      for (const trade of await poolTrades(pool, { limit: 100 })) {
        const amount0 = Number(
          formatUnits(larger(trade.amount0In, trade.amount0Out), pool.token0.decimals)
        );
        const amount1 = Number(
          formatUnits(larger(trade.amount1In, trade.amount1Out), pool.token1.decimals)
        );
        const [baseVolume, quoteVolume] = baseIs0 ? [amount0, amount1] : [amount1, amount0];
        if (!(baseVolume > 0)) continue;
        const boughtBase = boughtToken0(trade) === baseIs0;
        trades.push({
          trade_id: `${trade.transactionHash}-${trade.logIndex}`,
          price: (quoteVolume / baseVolume).toString(),
          base_volume: baseVolume.toString(),
          quote_volume: quoteVolume.toString(),
          timestamp: trade.timestamp,
          type: boughtBase ? 'buy' : 'sell',
        });
      }
      return NextResponse.json(trades, {
        headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=10' },
      });
    }
    return NextResponse.json({ error: 'Trading pair not found' }, { status: 404 });
  } catch (error) {
    logger.error('CMC Trades API error:', { error: error });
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
