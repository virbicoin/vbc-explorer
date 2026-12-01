import { NextRequest } from 'next/server';
import { Transaction } from '@/models/index';
import { apiCache } from '@/lib/cache';
import { getClient } from '@/lib/web3/provider';
import { json, v2Route } from '@/lib/api/v2/common';

const DAY_SECONDS = 24 * 60 * 60;

/** Transactions waiting in the node's pool (txpool_status, else parity_pendingTransactions), or null. */
async function pendingCount(): Promise<string | null> {
  const request = (method: string, params: unknown[] = []) =>
    getClient().request({ method, params } as never) as Promise<unknown>;
  try {
    const status = (await request('txpool_status')) as { pending?: string } | null;
    if (status?.pending !== undefined) return BigInt(status.pending).toString();
  } catch {
    // not a Geth-family node, or the txpool namespace is closed
  }
  try {
    const pending = await request('parity_pendingTransactions');
    if (Array.isArray(pending)) return String(pending.length);
  } catch {
    // not an OpenEthereum-family node, or the parity namespace is closed
  }
  return null;
}

// Blockscout API v2 - transactions of the last 24 hours (count, and the sum and average of their
// fees in wei) from the stored transactions, and the transactions waiting in the node's pool
export async function GET(request: NextRequest) {
  return v2Route(request, async () =>
    json(
      await apiCache.getOrSet(
        'v2:transactions:stats',
        async () => {
          const since = Math.floor(Date.now() / 1000) - DAY_SECONDS;
          const [[day], pending] = await Promise.all([
            Transaction.aggregate([
              { $match: { timestamp: { $gte: since } } },
              {
                $group: {
                  _id: null,
                  count: { $sum: 1 },
                  fees: {
                    $sum: {
                      $multiply: [
                        { $toDecimal: { $ifNull: ['$gasUsed', 0] } },
                        { $toDecimal: { $ifNull: ['$gasPrice', '0'] } },
                      ],
                    },
                  },
                },
              },
            ]) as Promise<Array<{ count: number; fees: { toString(): string } }>>,
            pendingCount(),
          ]);
          const count = day?.count ?? 0;
          const fees = day ? BigInt(day.fees.toString().split('.')[0]) : 0n;
          return {
            pending_transactions_count: pending,
            transaction_fees_avg_24h: count > 0 ? (fees / BigInt(count)).toString() : '0',
            transaction_fees_sum_24h: fees.toString(),
            transactions_count_24h: String(count),
          };
        },
        60 * 1000
      )
    )
  );
}
