import { NextRequest } from 'next/server';
import { sanitizeAddress } from '@/lib/security';
import { invalidParameter, json, paginate, tokenInfo, v2Page, v2Route } from '@/lib/api/v2/common';
import { instanceItem, nftHoldingsOf, nftTypes } from '@/lib/api/v2/nft';

// Blockscout API v2 - the NFTs an address holds (`type=ERC-721,ERC-1155`), by collection and then
// highest id first, with the amount held (`value`). From the stored transfers; no metadata in lists.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ address: string }> }
) {
  return v2Route(request, async () => {
    const address = sanitizeAddress((await params).address);
    if (!address) return invalidParameter('Invalid address');
    const searchParams = new URL(request.url).searchParams;
    const paging = v2Page(searchParams);
    if (paging.response) return paging.response;

    const { holdings, tokens } = await nftHoldingsOf(address, nftTypes(searchParams.get('type')));
    const rows = holdings.slice(paging.page.skip, paging.page.skip + paging.page.limit + 1);
    const { items, next_page_params } = paginate(rows, paging.page, (last) => ({
      token_type: last.type,
      token_contract_address_hash: last.tokenAddress,
      token_id: last.tokenId,
    }));
    return json({
      items: items.map((holding) =>
        instanceItem(
          holding.tokenId,
          null,
          tokenInfo(holding.tokenAddress, tokens.get(holding.tokenAddress)),
          {
            value: holding.value,
            type: holding.type,
          }
        )
      ),
      next_page_params,
    });
  });
}
