import { NextRequest } from 'next/server';
import { Account, Transaction } from '@/models/index';
import { getFeatures } from '@/lib/config';
import { calculateTotalSupply } from '@/lib/supply';
import { getNativePrice } from '@/lib/price-service';
import {
  addressParam,
  json,
  loadAddressFacts,
  notFound,
  paginate,
  v2Page,
  v2Route,
} from '@/lib/api/v2/common';

type Doc = Record<string, unknown>;

// Blockscout API v2 - the addresses holding the most coins, from the balances the richlist job
// keeps (`Account`), with how many transactions each sent or received, the coin's total supply (in
// coins) and its price. 404 when the richlist is switched off (there are no balances then).
export async function GET(request: NextRequest) {
  return v2Route(request, async () => {
    if (!getFeatures().richlist) return notFound();
    const paging = v2Page(new URL(request.url).searchParams);
    if (paging.response) return paging.response;

    const [rows, supply, price] = await Promise.all([
      Account.aggregate([
        { $match: { balance: { $gt: '0' } } },
        // the balance is a wei string: compare it as a number
        { $addFields: { amount: { $toDecimal: '$balance' } } },
        { $sort: { amount: -1, address: 1 } },
        { $skip: paging.page.skip },
        { $limit: paging.page.limit + 1 },
        { $project: { address: 1, balance: 1 } },
      ]).allowDiskUse(true) as Promise<Doc[]>,
      calculateTotalSupply().catch(() => null),
      getNativePrice().catch(() => null),
    ]);
    const { items, next_page_params } = paginate(rows, paging.page, (last) => ({
      hash: last.address,
      fetched_coin_balance: last.balance,
    }));
    const addresses = items.map((row) => String(row.address));
    const [facts, counts] = await Promise.all([
      loadAddressFacts(addresses),
      Promise.all(
        addresses.map((address) =>
          Transaction.countDocuments({ $or: [{ from: address }, { to: address }] })
        )
      ),
    ]);
    return json({
      items: items.map((row, index) => ({
        ...addressParam(row.address, facts),
        coin_balance: String(row.balance),
        transactions_count: String(counts[index]),
      })),
      next_page_params,
      total_supply: supply !== null ? String(supply) : null,
      exchange_rate: price && price.priceUSD > 0 ? String(price.priceUSD) : null,
    });
  });
}
