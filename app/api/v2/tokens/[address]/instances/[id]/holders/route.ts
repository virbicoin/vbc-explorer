import { NextRequest } from 'next/server';
import { Token } from '@/models/index';
import { sanitizeAddress } from '@/lib/security';
import {
  addressParam,
  invalidParameter,
  json,
  loadAddressFacts,
  notFound,
  paginate,
  tokenInfo,
  v2Page,
  v2Route,
} from '@/lib/api/v2/common';
import { instanceHolders } from '@/lib/api/v2/nft';

type Doc = Record<string, unknown>;

// Blockscout API v2 - who holds one NFT id: every holder of a VRC-1155 id with its balance, the
// owner of a VRC-721 id (Blockscout leaves that list empty; the owner is the holder there)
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
    const info = tokenInfo(address, token);
    if (info.type !== 'ERC-721' && info.type !== 'ERC-1155') {
      return json({ items: [], next_page_params: null });
    }
    const holders = await instanceHolders(address, id, info.type);
    const rows = holders.slice(paging.page.skip, paging.page.skip + paging.page.limit + 1);
    const { items, next_page_params } = paginate(rows, paging.page, (last) => ({
      address_hash: last.holder,
      value: last.value,
    }));
    const facts = await loadAddressFacts(items.map((row) => row.holder));
    return json({
      items: items.map((row) => ({
        address: addressParam(row.holder, facts),
        token: info,
        token_id: id,
        value: row.value,
      })),
      next_page_params,
    });
  });
}
