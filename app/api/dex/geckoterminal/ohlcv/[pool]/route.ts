// GeckoTerminal OHLCV API: candles of a pool's price, oldest first
// Format: https://docs.geckoterminal.com/reference/get_networks-network-pools-pool_address-ohlcv-timeframe
//
// Candles come from the pool's reserves after every change and its trades (lib/dex/market.ts).
// `currency=usd` prices a candle with the USD price of the token it is quoted in at the candle's
// close, and its volume is the trades' USD value at their time (until 2026-12 every past candle
// was converted with today's price). A period without trades keeps the price it had.
import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { isAddress } from 'viem';
import { displayName, displaySymbol, marketPool, poolCandles, usdPricesAt } from '@/lib/dex/market';
import { API_HEADERS, baseSide, errorResponse, optionsResponse } from '@/lib/dex/geckoterminal';
import { validatePagination } from '@/lib/security/validation';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const TIMEFRAME_SECONDS: Record<string, number> = { minute: 60, hour: 3600, day: 86400 };

export async function GET(request: Request, { params }: { params: Promise<{ pool: string }> }) {
  const limited = enforceRateLimit(request, 'api', { format: 'jsonapi' });
  if (limited) return limited;
  try {
    const { pool: address } = await params;
    const { searchParams } = new URL(request.url);
    if (!isAddress(address)) return errorResponse(400, 'Invalid pool address');

    const timeframe = TIMEFRAME_SECONDS[searchParams.get('timeframe') ?? '']
      ? searchParams.get('timeframe')!
      : 'hour';
    const aggregate = Math.max(
      1,
      Math.min(parseInt(searchParams.get('aggregate') || '1') || 1, 60)
    );
    // GeckoTerminal: 1-1000 candles
    const limit = validatePagination(undefined, searchParams.get('limit'), 1000, {
      defaultLimit: 100,
    }).limit;
    const currency = searchParams.get('currency') === 'token' ? 'token' : 'usd';
    const priceOf = searchParams.get('token') === 'quote' ? 'quote' : 'base';

    const pool = await marketPool(address);
    if (!pool) return errorResponse(404, 'Pool not found');
    const base = baseSide(pool);
    const [baseToken, quoteToken] =
      base === 0 ? [pool.token0, pool.token1] : [pool.token1, pool.token0];
    // the token whose price the candles show, and the token it is priced in
    const [shown, unit] = priceOf === 'base' ? [baseToken, quoteToken] : [quoteToken, baseToken];
    const invert = shown.address !== pool.token0.address; // candles are token1 per token0

    const interval = TIMEFRAME_SECONDS[timeframe] * aggregate;
    const candles = await poolCandles(pool, interval, limit);
    const now = Math.floor(Date.now() / 1000);
    const unitUsd =
      currency === 'usd'
        ? await usdPricesAt(
            unit.address,
            candles.map((candle) => Math.min(candle.time + interval, now))
          )
        : [];

    const ohlcvList: Array<[number, number, number, number, number, number]> = [];
    candles.forEach((candle, index) => {
      const scale = currency === 'usd' ? unitUsd[index] : 1;
      if (scale === null || scale === undefined) return; // no USD price at that time
      const flip = (rate: number) => (invert ? 1 / rate : rate) * scale;
      const volume =
        currency === 'usd'
          ? candle.volumeUsd
          : shown.address === pool.token0.address
            ? candle.volume0
            : candle.volume1;
      if (volume === null) return;
      ohlcvList.push([
        candle.time,
        flip(candle.open),
        flip(invert ? candle.low : candle.high),
        flip(invert ? candle.high : candle.low),
        flip(candle.close),
        volume,
      ]);
    });

    return NextResponse.json(
      {
        data: {
          id: randomUUID(),
          type: 'ohlcv_request_response',
          attributes: { ohlcv_list: ohlcvList },
        },
        meta: {
          base: {
            address: baseToken.address,
            name: displayName(baseToken),
            symbol: displaySymbol(baseToken),
            coingecko_coin_id: null,
          },
          quote: {
            address: quoteToken.address,
            name: displayName(quoteToken),
            symbol: displaySymbol(quoteToken),
            coingecko_coin_id: null,
          },
        },
      },
      { headers: API_HEADERS }
    );
  } catch (error) {
    logger.error('GeckoTerminal OHLCV API error:', { error: error });
    return errorResponse(500, 'Internal server error');
  }
}

export const OPTIONS = optionsResponse;
