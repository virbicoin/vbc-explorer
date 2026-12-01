import { NextResponse } from 'next/server';
import { Account, Contract, Token, connectDB } from '@/models/index';
import { enforceRateLimit } from '@/lib/security/rate-limits';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const CACHE = { 'Cache-Control': 'public, max-age=60' };

/**
 * Lightweight API to check an address's type: `token` (a registered token), `contract` (a stored
 * contract, or an account the richlist saw with code) or `wallet`. proxy.ts redirects
 * /address/<address> to /token/ or /contract/ by it. Records flagged `no-code` (addresses without
 * code that an old register API stored) are not tokens or contracts. Until 2026-12 the contract
 * check read a `contracts` collection that does not exist (the models' is `Contract`), so no
 * contract was found.
 */
export async function GET(request: Request, { params }: { params: Promise<{ address: string }> }) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;

  try {
    const { address } = await params;

    if (!address || !/^0x[a-fA-F0-9]{40}$/i.test(address)) {
      return NextResponse.json({ type: 'invalid' }, { status: 400 });
    }

    const normalizedAddress = address.toLowerCase();
    await connectDB();
    const withCode = { address: normalizedAddress, hiddenReason: { $ne: 'no-code' } };
    const [token, contract, account] = await Promise.all([
      Token.findOne(withCode).select('type').lean(),
      Contract.exists(withCode),
      Account.exists({ address: normalizedAddress, type: 1 }),
    ]);

    if (token) {
      return NextResponse.json(
        { type: 'token', tokenType: (token as { type?: string }).type || 'VRC-20' },
        { headers: CACHE }
      );
    }
    if (contract || account) {
      return NextResponse.json({ type: 'contract' }, { headers: CACHE });
    }
    return NextResponse.json({ type: 'wallet' }, { headers: CACHE });
  } catch (error) {
    console.error('Error checking address type:', error);
    return NextResponse.json({ type: 'unknown' }, { status: 500 });
  }
}
