import { NextRequest } from 'next/server';
import { chainHasWithdrawals, json, v2Route } from '@/lib/api/v2/common';

// Blockscout API v2 - beacon withdrawals. A chain without them (proof of work, or before Shanghai)
// has none; on a chain with them this explorer does not index them (501 instead of an empty list)
export async function GET(request: NextRequest) {
  return v2Route(request, async () =>
    (await chainHasWithdrawals())
      ? json({ message: 'Withdrawals are not indexed by this explorer' }, 501)
      : json({ items: [], next_page_params: null })
  );
}
