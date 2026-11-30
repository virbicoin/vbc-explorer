import { NextRequest, NextResponse } from 'next/server';
import { connectDB, Token, TokenHolder } from '../../../../../models/index';
import { tokenLogoUrl } from '@/lib/config';
import { displayTokenType } from '@/lib/contract/erc';
import {
  sanitizeAddress,
  checkRateLimit,
  getClientIp,
  getSecurityHeaders,
} from '../../../../../lib/security';
import { enforceRateLimit } from '@/lib/security/rate-limits';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ address: string }> }
) {
  try {
    const limited = enforceRateLimit(request, 'api');
    if (limited) return limited;

    const { address: rawAddress } = await params;

    // Validate address
    const address = sanitizeAddress(rawAddress);
    if (!address) {
      return NextResponse.json(
        { error: 'Invalid address format' },
        { status: 400, headers: getSecurityHeaders() }
      );
    }

    await connectDB();

    // Find all token holdings for this address
    const holdings = await TokenHolder.find({
      holderAddress: address.toLowerCase(),
      balance: { $ne: '0', $exists: true },
    }).lean();

    // Filter out zero balances
    const positiveHoldings = holdings.filter((h) => {
      const balance = BigInt(h.balance || '0');
      return balance > 0n;
    });

    // Get token info for each holding
    const tokenAddresses = positiveHoldings.map((h) => h.tokenAddress);
    const tokens = await Token.find({
      address: { $in: tokenAddresses.map((a) => a.toLowerCase()) },
    }).lean();

    // Create token info map; tokens flagged hidden (spam names) are dropped from the holdings
    const tokenMap = new Map<string, (typeof tokens)[0]>();
    const hiddenTokens = new Set<string>();
    for (const token of tokens) {
      const addr = token.address.toLowerCase();
      if (token.hidden) hiddenTokens.add(addr);
      else tokenMap.set(addr, token);
    }
    const nonZeroHoldings = positiveHoldings.filter(
      (h) => !hiddenTokens.has(h.tokenAddress.toLowerCase())
    );

    const tokenHoldings = nonZeroHoldings.map((holding) => {
      const tokenInfo = tokenMap.get(holding.tokenAddress.toLowerCase());
      return {
        address: holding.tokenAddress,
        name: tokenInfo?.name || 'Unknown Token',
        symbol: tokenInfo?.symbol || '???',
        // Use nullish coalescing to handle decimals=0 correctly
        decimals: tokenInfo?.decimals ?? 18,
        balance: holding.balance,
        type: displayTokenType(tokenInfo?.type) || 'VRC-20',
        percentage: holding.percentage,
        rank: holding.rank,
        // the operator's icon for this contract, else the token's stored own logo
        logoUrl: tokenLogoUrl(
          holding.tokenAddress,
          tokenInfo?.logoUrl || tokenInfo?.metadata?.logoUrl
        ),
      };
    });

    // Sort by balance (converted to number for comparison)
    tokenHoldings.sort((a, b) => {
      const balA = BigInt(a.balance || '0');
      const balB = BigInt(b.balance || '0');
      if (balB > balA) return 1;
      if (balB < balA) return -1;
      return 0;
    });

    return NextResponse.json(
      {
        address,
        tokens: tokenHoldings,
        totalTokens: tokenHoldings.length,
      },
      { headers: getSecurityHeaders() }
    );
  } catch (error) {
    console.error('Error fetching address tokens:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500, headers: getSecurityHeaders() }
    );
  }
}
