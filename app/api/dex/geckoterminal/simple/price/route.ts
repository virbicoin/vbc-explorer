// GeckoTerminal Simple Token Price API - Returns token prices in USD
// Format: https://docs.geckoterminal.com/reference/get_simple-networks-network-token_prices-addresses
//
// The prices are the DEX's own (lib/dex/market.ts): the stablecoin is $1, the wrapped native coin
// is priced in its pool against the stablecoin, another token in its deepest pool against the
// stablecoin or the native coin. A token the DEX does not price is null.
import { NextResponse } from 'next/server';
import { isAddress } from 'viem';
import { getNetworkSlug } from '@/lib/config';
import { tokenUsd } from '@/lib/dex/market';
import { API_HEADERS, errorResponse, optionsResponse } from '@/lib/dex/geckoterminal';
import { logger } from '@/lib/logger';
import { enforceRateLimit } from '@/lib/security/rate-limits';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
  const limited = enforceRateLimit(request, 'api', { format: 'jsonapi' });
  if (limited) return limited;
  try {
    const addressesParam = new URL(request.url).searchParams.get('addresses') || '';
    if (!addressesParam) return errorResponse(400, 'addresses parameter is required');

    const addresses = addressesParam
      .split(',')
      .map((address) => address.trim().toLowerCase())
      .filter(Boolean);
    if (addresses.length === 0) return errorResponse(400, 'No valid addresses provided');
    if (addresses.length > 30) return errorResponse(400, 'Maximum 30 addresses allowed');

    // GeckoTerminal format: { "address": "price" }
    const tokenPrices: Record<string, string | null> = {};
    for (const address of addresses) {
      const price = isAddress(address) ? await tokenUsd(address) : null;
      tokenPrices[address] = price === null ? null : price.toString();
    }

    return NextResponse.json(
      {
        data: {
          id: `${getNetworkSlug()}_${addresses.join(',')}`,
          type: 'simple_token_price',
          attributes: { token_prices: tokenPrices },
        },
      },
      { headers: API_HEADERS }
    );
  } catch (error) {
    logger.error('GeckoTerminal Simple Price API error:', { error: error });
    return errorResponse(500, 'Internal server error');
  }
}

export const OPTIONS = optionsResponse;
