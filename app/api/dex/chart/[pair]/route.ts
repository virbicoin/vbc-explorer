// Price candles of a DEX pair for the DEX page's chart (app/dex/components/TradingChart.tsx).
import { NextRequest, NextResponse } from 'next/server';
import { isAddress } from 'viem';
import { getWrappedNativeAddress } from '@/lib/dex/cache-service';
import { marketPool, poolCandles, poolWindows } from '@/lib/dex/market';
import { enforceRateLimit } from '@/lib/security/rate-limits';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const TIMEFRAME_SECONDS: Record<string, number> = {
  '15m': 15 * 60,
  '1h': 60 * 60,
  '4h': 4 * 60 * 60,
  '1d': 24 * 60 * 60,
  '1w': 7 * 24 * 60 * 60,
};

/**
 * Candles from the pair's reserves after every change and its trades (lib/dex/market.ts), and
 * the 24-hour change, high and low. The price is the one /api/dex/pairs shows: the base token is
 * the one that is not the wrapped native coin, priced in the other. Periods before the pool had
 * reserves are left out; a period without trades keeps the price it had.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ pair: string }> }) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;
  try {
    const { pair } = await params;
    if (!isAddress(pair)) {
      return NextResponse.json({ success: false, error: 'Invalid pair address' }, { status: 400 });
    }
    const searchParams = request.nextUrl.searchParams;
    const timeframe = TIMEFRAME_SECONDS[searchParams.get('timeframe') ?? '']
      ? searchParams.get('timeframe')!
      : '1h';
    const count = Math.min(
      Math.max(parseInt(searchParams.get('count') || '100', 10) || 100, 1),
      500
    );

    const pool = await marketPool(pair);
    if (!pool) {
      return NextResponse.json({ success: false, error: 'Pair not found' }, { status: 404 });
    }
    // token1 per token0, unless token0 is the wrapped native coin
    const invert = pool.token0.address === getWrappedNativeAddress();
    const flip = (rate: number) => (invert ? 1 / rate : rate);

    const [candles, windows] = await Promise.all([
      poolCandles(pool, TIMEFRAME_SECONDS[timeframe], count),
      poolWindows(pool),
    ]);
    const day = windows.h24;
    return NextResponse.json({
      success: true,
      data: {
        pair: pool.address,
        timeframe,
        candles: candles.map((candle) => ({
          time: candle.time,
          open: flip(candle.open),
          high: flip(invert ? candle.low : candle.high),
          low: flip(invert ? candle.high : candle.low),
          close: flip(candle.close),
          volume: invert ? candle.volume1 : candle.volume0,
        })),
        price: pool.price === null ? null : flip(pool.price),
        last24h: {
          change:
            day.open && pool.price
              ? ((flip(pool.price) - flip(day.open)) / flip(day.open)) * 100
              : null,
          high: day.high === null || day.low === null ? null : flip(invert ? day.low : day.high),
          low: day.high === null || day.low === null ? null : flip(invert ? day.high : day.low),
          trades: day.trades,
        },
      },
    });
  } catch (error) {
    logger.error('Error fetching chart data:', { error: error });
    return NextResponse.json(
      { success: false, error: 'Failed to fetch chart data' },
      { status: 500 }
    );
  }
}
