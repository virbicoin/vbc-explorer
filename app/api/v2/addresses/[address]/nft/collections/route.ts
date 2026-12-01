import { NextRequest } from 'next/server';
import { sanitizeAddress } from '@/lib/security';
import { invalidParameter, json, paginate, tokenInfo, v2Page, v2Route } from '@/lib/api/v2/common';
import {
  INSTANCES_PER_COLLECTION,
  instanceItem,
  nftHoldingsOf,
  nftTypes,
  type NftHolding,
} from '@/lib/api/v2/nft';

// Blockscout API v2 - the NFT collections an address holds: the amount (ids of a VRC-721, the
// summed balances of a VRC-1155) and the first nine instances of each, as on Blockscout.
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
    const collections = new Map<string, NftHolding[]>();
    for (const holding of holdings) {
      collections.set(holding.tokenAddress, [
        ...(collections.get(holding.tokenAddress) ?? []),
        holding,
      ]);
    }
    const rows = [...collections].slice(paging.page.skip, paging.page.skip + paging.page.limit + 1);
    const { items, next_page_params } = paginate(rows, paging.page, ([tokenAddress, held]) => ({
      token_type: held[0].type,
      token_contract_address_hash: tokenAddress,
    }));
    return json({
      items: items.map(([tokenAddress, held]) => ({
        amount: held.reduce((sum, holding) => sum + BigInt(holding.value), 0n).toString(),
        token: tokenInfo(tokenAddress, tokens.get(tokenAddress)),
        token_instances: held
          .slice(0, INSTANCES_PER_COLLECTION)
          .map((holding) =>
            instanceItem(holding.tokenId, null, null, { value: holding.value, type: holding.type })
          ),
      })),
      next_page_params,
    });
  });
}
