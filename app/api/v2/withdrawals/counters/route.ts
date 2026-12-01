import { NextRequest } from 'next/server';
import { chainHasWithdrawals, json, v2Route } from '@/lib/api/v2/common';

// Blockscout API v2 - how many beacon withdrawals and how much they paid: none on a chain without
// them, unknown (null) on a chain with them (not indexed)
export async function GET(request: NextRequest) {
  return v2Route(request, async () =>
    json(
      (await chainHasWithdrawals())
        ? { withdrawals_count: null, withdrawals_sum: null }
        : { withdrawals_count: '0', withdrawals_sum: '0' }
    )
  );
}
