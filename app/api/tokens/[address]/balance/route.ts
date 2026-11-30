/**
 * GET /api/tokens/{address}/balance?wallet={address}: the stored balance of one holder, its share
 * of what all holders have and its rank. An address that holds none is answered with zero.
 */
import { NextRequest, NextResponse } from 'next/server';
import {
  connectDB,
  Token,
  TokenHolder,
  type IToken,
  type ITokenHolder,
  type Plain,
} from '@/models/index';
import { isNftTokenType } from '@/lib/contract/erc';
import { formatTokenAmount } from '@/lib/utils/format';
import { getSecurityHeaders, sanitizeAddress } from '@/lib/security';
import { enforceRateLimit } from '@/lib/security/rate-limits';

const answer = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: getSecurityHeaders() });

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ address: string }> }
) {
  try {
    const limited = enforceRateLimit(request, 'api');
    if (limited) return limited;

    const wallet = new URL(request.url).searchParams.get('wallet');
    if (!wallet) return answer({ error: 'Wallet address is required' }, 400);
    const tokenAddress = sanitizeAddress((await params).address);
    const holderAddress = sanitizeAddress(wallet);
    if (!tokenAddress || !holderAddress) return answer({ error: 'Invalid address format' }, 400);

    await connectDB();
    const [token, holder] = await Promise.all([
      Token.findOne({ address: tokenAddress }).select('decimals type').lean() as Promise<Pick<
        Plain<IToken>,
        'decimals' | 'type'
      > | null>,
      TokenHolder.findOne({
        tokenAddress,
        holderAddress,
      }).lean() as Promise<Plain<ITokenHolder> | null>,
    ]);
    const balance = holder?.balance ?? '0';
    return answer({
      address: wallet,
      // an NFT balance is a count; a fungible one is scaled by the token's decimals
      balance: isNftTokenType(token?.type)
        ? balance
        : formatTokenAmount(balance, token?.decimals ?? 18),
      balanceRaw: balance,
      percentage: typeof holder?.percentage === 'number' ? holder.percentage.toFixed(2) : '0.00',
      rank: holder?.rank ?? null,
    });
  } catch (error) {
    console.error('Balance API error:', error);
    return answer({ error: 'Failed to fetch balance' }, 500);
  }
}
