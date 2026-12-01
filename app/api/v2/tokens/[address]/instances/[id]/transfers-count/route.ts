import { NextRequest } from 'next/server';
import { Token, TokenTransfer } from '@/models/index';
import { sanitizeAddress } from '@/lib/security';
import { invalidParameter, json, notFound, v2Route } from '@/lib/api/v2/common';
import { instanceTransferFilter } from '@/lib/api/v2/nft';

// Blockscout API v2 - how many transfers one NFT id has
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ address: string; id: string }> }
) {
  return v2Route(request, async () => {
    const { address: rawAddress, id } = await params;
    const address = sanitizeAddress(rawAddress);
    if (!address) return invalidParameter('Invalid address');
    if (!/^\d{1,78}$/.test(id)) return invalidParameter('Invalid token id');
    if (!(await Token.exists({ address }))) return notFound();
    return json({
      transfers_count: await TokenTransfer.collection.countDocuments(
        instanceTransferFilter(address, id)
      ),
    });
  });
}
