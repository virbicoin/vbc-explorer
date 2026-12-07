// GeckoTerminal Trades API: a pool's latest trades, newest first, from its Swap events with
// their USD value at the time of each trade (lib/dex/market.ts). The base token is the one
// GeckoTerminal's pool lists as base (the native coin when the pool has it).
import { NextResponse } from 'next/server';
import { formatUnits, isAddress } from 'viem';
import { getNetworkSlug } from '@/lib/config';
import { boughtToken0, marketPool, poolTrades } from '@/lib/dex/market';
import { API_HEADERS, baseSide, errorResponse, optionsResponse } from '@/lib/dex/geckoterminal';
import { validatePagination } from '@/lib/security/validation';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/** How many recent trades a USD threshold is applied to. */
const SCAN = 1000;

export async function GET(request: Request, { params }: { params: Promise<{ pool: string }> }) {
  const limited = enforceRateLimit(request, 'api', { format: 'jsonapi' });
  if (limited) return limited;
  try {
    const { pool: address } = await params;
    const { searchParams } = new URL(request.url);
    if (!isAddress(address)) return errorResponse(400, 'Invalid pool address');

    const threshold = Math.max(
      0,
      parseFloat(searchParams.get('trade_volume_in_usd_greater_than') || '0') || 0
    );
    // GeckoTerminal: 1-300 trades
    const limit = validatePagination(undefined, searchParams.get('limit'), 300, {
      defaultLimit: 50,
    }).limit;

    const pool = await marketPool(address);
    if (!pool) return errorResponse(404, 'Pool not found');
    const slug = getNetworkSlug();
    const base = baseSide(pool);
    const [baseToken, quoteToken] =
      base === 0 ? [pool.token0, pool.token1] : [pool.token1, pool.token0];

    const trades = (await poolTrades(pool, { limit: threshold > 0 ? SCAN : limit }))
      .filter((trade) => threshold === 0 || (trade.valueUsd ?? 0) > threshold)
      .slice(0, limit);

    const data = trades.map((trade) => {
      const [baseIn, baseOut, quoteIn, quoteOut] =
        base === 0
          ? [trade.amount0In, trade.amount0Out, trade.amount1In, trade.amount1Out]
          : [trade.amount1In, trade.amount1Out, trade.amount0In, trade.amount0Out];
      const buy = boughtToken0(trade) === (base === 0);
      const [from, to] = buy ? [quoteToken, baseToken] : [baseToken, quoteToken];
      const fromAmount = formatUnits(buy ? quoteIn : baseIn, from.decimals);
      const toAmount = formatUnits(buy ? baseOut : quoteOut, to.decimals);
      const [fromUnits, toUnits] = [Number(fromAmount), Number(toAmount)];
      const both = fromUnits > 0 && toUnits > 0;
      const usd = trade.valueUsd;
      return {
        id: `${slug}_${trade.transactionHash}_${trade.logIndex}`,
        type: 'trade',
        attributes: {
          block_number: trade.blockNumber,
          tx_hash: trade.transactionHash,
          tx_from_address: trade.trader,
          from_token_address: from.address,
          from_token_amount: fromAmount,
          to_token_address: to.address,
          to_token_amount: toAmount,
          price_from_in_currency_token: both ? (toUnits / fromUnits).toString() : null,
          price_to_in_currency_token: both ? (fromUnits / toUnits).toString() : null,
          price_from_in_usd: usd !== null && fromUnits > 0 ? (usd / fromUnits).toString() : null,
          price_to_in_usd: usd !== null && toUnits > 0 ? (usd / toUnits).toString() : null,
          block_timestamp: new Date(trade.timestamp * 1000).toISOString(),
          kind: buy ? 'buy' : 'sell',
          volume_in_usd: usd === null ? null : usd.toString(),
        },
      };
    });

    return NextResponse.json({ data }, { headers: API_HEADERS });
  } catch (error) {
    logger.error('GeckoTerminal Trades API error:', { error: error });
    return errorResponse(500, 'Internal server error');
  }
}

export const OPTIONS = optionsResponse;
