import { NextRequest } from 'next/server';
import { Block } from '@/models/index';
import { getClient } from '@/lib/web3/provider';
import {
  addressParam,
  blockCondition,
  chainHasWithdrawals,
  invalidParameter,
  json,
  loadAddressFacts,
  notFound,
  v2Route,
} from '@/lib/api/v2/common';

type Doc = Record<string, unknown>;

const GWEI = 1_000_000_000n;

// Blockscout API v2 - the beacon withdrawals of a block, read from the node's block (amounts are in
// gwei there, in wei here). A chain without withdrawals has none in any block.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ numberOrHash: string }> }
) {
  return v2Route(request, async () => {
    const condition = blockCondition((await params).numberOrHash);
    if (!condition) return invalidParameter('Invalid block number or hash');
    const block = (await Block.findOne(condition)
      .select('number hash timestamp')
      .lean()) as Doc | null;
    if (!block) return notFound();
    if (!(await chainHasWithdrawals())) return json({ items: [], next_page_params: null });

    const raw = (await getClient().request({
      method: 'eth_getBlockByHash',
      params: [block.hash, false],
    } as never)) as { withdrawals?: Array<Record<string, string>> } | null;
    const withdrawals = raw?.withdrawals ?? [];
    const facts = await loadAddressFacts(withdrawals.map((withdrawal) => withdrawal.address));
    return json({
      items: withdrawals.map((withdrawal) => ({
        index: Number(withdrawal.index),
        validator_index: Number(withdrawal.validatorIndex),
        receiver: addressParam(withdrawal.address, facts),
        amount: (BigInt(withdrawal.amount) * GWEI).toString(),
        block_number: Number(block.number),
        timestamp:
          typeof block.timestamp === 'number'
            ? new Date(block.timestamp * 1000).toISOString()
            : null,
      })),
      next_page_params: null,
    });
  });
}
