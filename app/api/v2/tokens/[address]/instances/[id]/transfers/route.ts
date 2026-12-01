import { NextRequest } from 'next/server';
import { Token, TokenTransfer } from '@/models/index';
import { sanitizeAddress } from '@/lib/security';
import {
  invalidParameter,
  json,
  loadAddressFacts,
  notFound,
  paginate,
  tokenTransferItems,
  v2Page,
  v2Route,
} from '@/lib/api/v2/common';
import { instanceTransferFilter } from '@/lib/api/v2/nft';

type Doc = Record<string, unknown>;

// Blockscout API v2 - the transfers of one NFT id, newest first
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ address: string; id: string }> }
) {
  return v2Route(request, async () => {
    const { address: rawAddress, id } = await params;
    const address = sanitizeAddress(rawAddress);
    if (!address) return invalidParameter('Invalid address');
    if (!/^\d{1,78}$/.test(id)) return invalidParameter('Invalid token id');
    const paging = v2Page(new URL(request.url).searchParams);
    if (paging.response) return paging.response;

    const token = (await Token.findOne({ address }).lean()) as Doc | null;
    if (!token) return notFound();
    // read through the driver: Mongoose would cast a VRC-1155 id (a decimal string) to a number
    const rows = (await TokenTransfer.collection
      .find(instanceTransferFilter(address, id))
      .sort({ blockNumber: -1, logIndex: -1, timestamp: -1 })
      .skip(paging.page.skip)
      .limit(paging.page.limit + 1)
      .toArray()) as unknown as Doc[];
    const { items, next_page_params } = paginate(rows, paging.page, (last) => ({
      block_number: Number(last.blockNumber),
      index: typeof last.logIndex === 'number' ? last.logIndex : null,
    }));
    const facts = await loadAddressFacts(items.flatMap((transfer) => [transfer.from, transfer.to]));
    return json({
      items: await tokenTransferItems(items, () => token, facts),
      next_page_params,
    });
  });
}
