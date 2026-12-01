import { NextRequest } from 'next/server';
import { sanitizeAddress } from '@/lib/security';
import { chainHasWithdrawals, invalidParameter, json, v2Route } from '@/lib/api/v2/common';

// Blockscout API v2 - the beacon withdrawals paid to an address (see /api/v2/withdrawals)
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ address: string }> }
) {
  return v2Route(request, async () => {
    if (!sanitizeAddress((await params).address)) return invalidParameter('Invalid address');
    return (await chainHasWithdrawals())
      ? json({ message: 'Withdrawals are not indexed by this explorer' }, 501)
      : json({ items: [], next_page_params: null });
  });
}
