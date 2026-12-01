/**
 * NFT instances for the Blockscout v2 routes: the instance object, the NFTs an address holds and
 * the holders of one instance. Ownership comes from `tokentransfers` alone: a VRC-721 id belongs
 * to the receiver of its last transfer, a VRC-1155 id to everyone whose transfers leave a balance.
 * Metadata is read by the single-instance route only (it fetches tokenURI), so lists carry none.
 */
import { Token, TokenTransfer } from '@/models/index';
import { VRC1155_TYPE } from '@/lib/sync/erc1155';
import { compareNftTokenIds } from '@/lib/sync/token-transfers';
import { erc1155HoldingsOf } from '@/lib/api/erc1155';
import { addressParam, type AddressFacts, tokenInfo } from './common';

type Doc = Record<string, unknown>;

export const ZERO = '0x0000000000000000000000000000000000000000';

/** Instances listed per collection by `/addresses/{hash}/nft/collections`, as on Blockscout. */
export const INSTANCES_PER_COLLECTION = 9;

/** A Blockscout token instance object. */
export function instanceItem(
  id: unknown,
  owner: string | null,
  token: ReturnType<typeof tokenInfo> | null,
  options: {
    facts?: Map<string, AddressFacts>;
    value?: string | null;
    type?: string;
    metadata?: Record<string, unknown> | null;
  } = {}
) {
  const type = options.type ?? token?.type ?? null;
  const image = (options.metadata?.image as string | undefined) ?? null;
  return {
    animation_media_type: null,
    animation_url: null,
    external_app_url: null,
    id: String(id),
    image_media_type: null,
    image_url: image,
    is_unique: type === 'ERC-721',
    media_type: null,
    media_url: image,
    metadata: options.metadata ?? null,
    owner: owner ? addressParam(owner, options.facts) : null,
    thumbnails: null,
    token,
    token_type: type,
    value: options.value ?? null,
  };
}

/** Blockscout's NFT types this explorer stores (it has no ERC-404 tokens). */
const NFT_TYPES = ['ERC-721', 'ERC-1155'] as const;
type NftType = (typeof NFT_TYPES)[number];

/** The NFT types a `type=ERC-721,ERC-1155` filter asks for (all without one). */
export function nftTypes(filter: string | null): NftType[] {
  if (!filter) return [...NFT_TYPES];
  const wanted = filter.split(',').map((type) => type.trim().toUpperCase());
  return NFT_TYPES.filter((type) => wanted.includes(type));
}

export interface NftHolding {
  tokenAddress: string;
  tokenId: string;
  type: NftType;
  /** "1" for a VRC-721 id, the balance of a VRC-1155 id. */
  value: string;
}

/**
 * The NFTs `address` holds, by collection address and then highest id first, as Blockscout lists
 * them. Collections hidden as spam are left out.
 */
export async function nftHoldingsOf(
  address: string,
  types: NftType[]
): Promise<{ holdings: NftHolding[]; tokens: Map<string, Doc> }> {
  const holdings: NftHolding[] = [];
  if (types.includes('ERC-721')) {
    // the ids it received whose last transfer is to it
    const owned = (await TokenTransfer.aggregate([
      { $match: { to: address, tokenId: { $ne: null }, tokenType: { $ne: VRC1155_TYPE } } },
      { $group: { _id: { token: '$tokenAddress', id: '$tokenId' } } },
      {
        $lookup: {
          from: TokenTransfer.collection.name,
          let: { token: '$_id.token', id: '$_id.id' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [{ $eq: ['$tokenAddress', '$$token'] }, { $eq: ['$tokenId', '$$id'] }],
                },
              },
            },
            { $sort: { blockNumber: -1, logIndex: -1, timestamp: -1 } },
            { $limit: 1 },
            { $project: { to: 1 } },
          ],
          as: 'last',
        },
      },
      { $match: { 'last.0.to': address } },
    ])) as Array<{ _id: { token: string; id: unknown } }>;
    for (const row of owned) {
      holdings.push({
        tokenAddress: row._id.token,
        tokenId: String(row._id.id),
        type: 'ERC-721',
        value: '1',
      });
    }
  }
  if (types.includes('ERC-1155')) {
    const collections = (await TokenTransfer.distinct('tokenAddress', {
      tokenType: VRC1155_TYPE,
      $or: [{ from: address }, { to: address }],
    })) as string[];
    for (const [tokenAddress, ids] of await erc1155HoldingsOf(address, collections)) {
      for (const { tokenId, value } of ids) {
        holdings.push({ tokenAddress, tokenId, type: 'ERC-1155', value });
      }
    }
  }
  const addresses = [...new Set(holdings.map((holding) => holding.tokenAddress))];
  const tokens = new Map(
    (
      (addresses.length > 0
        ? await Token.find({ address: { $in: addresses } }).lean()
        : []) as Doc[]
    ).map((token) => [String(token.address), token])
  );
  const shown = holdings.filter((holding) => !tokens.get(holding.tokenAddress)?.hidden);
  shown.sort(
    (a, b) =>
      a.tokenAddress.localeCompare(b.tokenAddress) || compareNftTokenIds(b.tokenId, a.tokenId)
  );
  return { holdings: shown, tokens };
}

/** The transfers of one NFT id, newest first (VRC-721 ids are stored as numbers, larger ones as strings). */
export function instanceTransferFilter(tokenAddress: string, id: string): Doc {
  const ids: unknown[] = [id, ...(Number.isSafeInteger(Number(id)) ? [Number(id)] : [])];
  return { tokenAddress, tokenId: { $in: ids } };
}

/**
 * The holders of one NFT id with their balance, largest first: the owner of a VRC-721 id (none
 * after a burn), every holder of a VRC-1155 id.
 */
export async function instanceHolders(
  tokenAddress: string,
  id: string,
  type: string
): Promise<Array<{ holder: string; value: string }>> {
  const transfers = (await TokenTransfer.collection
    .find(instanceTransferFilter(tokenAddress, id), {
      projection: { from: 1, to: 1, value: 1, blockNumber: 1, logIndex: 1, timestamp: 1 },
    })
    .sort({ blockNumber: 1, logIndex: 1, timestamp: 1 })
    .toArray()) as unknown as Array<{ from: string; to: string; value?: string }>;
  if (type === 'ERC-721') {
    const last = transfers[transfers.length - 1];
    return last && last.to !== ZERO ? [{ holder: last.to, value: '1' }] : [];
  }
  const balances = new Map<string, bigint>();
  const add = (holder: string, amount: bigint) => {
    if (holder === ZERO) return;
    balances.set(holder, (balances.get(holder) ?? 0n) + amount);
  };
  for (const transfer of transfers) {
    let amount: bigint;
    try {
      amount = BigInt(transfer.value || '0');
    } catch {
      amount = 0n;
    }
    add(transfer.from.toLowerCase(), -amount);
    add(transfer.to.toLowerCase(), amount);
  }
  return [...balances]
    .filter(([, amount]) => amount > 0n)
    .sort(([holderA, a], [holderB, b]) =>
      a === b ? holderA.localeCompare(holderB) : a > b ? -1 : 1
    )
    .map(([holder, amount]) => ({ holder, value: amount.toString() }));
}
