/**
 * NFT Service - Centralized business logic for NFT operations
 *
 * This service provides shared functionality for NFT ownership calculation
 * used by both API routes and CLI tools.
 */

import type { Db } from '../db/get-db';
import { compareNftTokenIds, nftTokenId } from '../sync/token-transfers';

/**
 * A token id as it is stored: a number while it is exact as one, a decimal string above
 * 2^53 − 1 (ids are uint256; lib/sync/token-transfers.ts nftTokenId()).
 */
export type NftId = number | string;

export const ZERO_ADDR = '0x0000000000000000000000000000000000000000';
export const DEAD_ADDR = '0x000000000000000000000000000000000000dead';

export interface TokenTransfer {
  tokenId: NftId;
  from: string;
  to: string;
  blockNumber: number;
  transactionHash: string;
  timestamp: Date;
  value: string;
  tokenAddress: string;
}

export interface TokenOwnershipResult {
  /** Map of tokenId -> owner address */
  ownership: Map<NftId, string>;
  /** Total count of existing (non-burned) tokens */
  totalSupply: number;
  /** Array of all NFT items with owner */
  items: Array<{ tokenId: NftId; owner: string }>;
}

export interface HolderTokenIds {
  /** Map of holder address -> array of owned tokenIds */
  holderTokens: Map<string, NftId[]>;
}

/**
 * Calculate NFT ownership from transfer history: the owner of an id is its last receiver, and an
 * id sent to a burn address no longer exists. Only `tokenId` and `to` are read. Ids keep their
 * exact value (as a number, 2^53 and 2^53 + 1 were one id and two tokens counted as one).
 *
 * @param transfers - Array of token transfers, oldest first
 * @returns TokenOwnershipResult with ownership map, supply count, and items array
 */
export function calculateNftOwnership(
  transfers: Array<Pick<TokenTransfer, 'to'> & { tokenId?: NftId | null }>
): TokenOwnershipResult {
  const ownership = new Map<NftId, string>();

  for (const transfer of transfers) {
    if (transfer.tokenId === undefined || transfer.tokenId === null) {
      continue;
    }

    const tokenId = nftTokenId(transfer.tokenId);

    // Burn: transfer to zero address removes ownership
    if (transfer.to.toLowerCase() === ZERO_ADDR || transfer.to.toLowerCase() === DEAD_ADDR) {
      ownership.delete(tokenId);
    } else {
      ownership.set(tokenId, transfer.to.toLowerCase());
    }
  }

  // Convert to items array sorted by tokenId descending
  const items: Array<{ tokenId: NftId; owner: string }> = [];
  for (const [tokenId, owner] of ownership.entries()) {
    items.push({ tokenId, owner });
  }
  items.sort((a, b) => compareNftTokenIds(b.tokenId, a.tokenId));

  return {
    ownership,
    totalSupply: ownership.size,
    items,
  };
}

/**
 * Group tokens by holder address
 *
 * @param ownership - Map of tokenId -> owner address
 * @returns Map of holder address -> array of owned tokenIds
 */
export function groupTokensByHolder(ownership: Map<NftId, string>): HolderTokenIds {
  const holderTokens = new Map<string, NftId[]>();

  for (const [tokenId, owner] of ownership.entries()) {
    const normalizedOwner = owner.toLowerCase();
    const tokens = holderTokens.get(normalizedOwner) || [];
    tokens.push(tokenId);
    holderTokens.set(normalizedOwner, tokens);
  }

  // Sort tokenIds within each holder
  for (const [holder, tokens] of holderTokens.entries()) {
    holderTokens.set(holder, tokens.sort(compareNftTokenIds));
  }

  return { holderTokens };
}

/**
 * Fetch and calculate NFT ownership from database
 *
 * @param db - MongoDB database instance
 * @param tokenAddress - Token contract address
 * @returns TokenOwnershipResult
 */
export async function getNftOwnershipFromDb(
  db: Db,
  tokenAddress: string
): Promise<TokenOwnershipResult> {
  // Fetch all transfers in the order of the events: the block, then the position in it (two
  // transfers of one id in a block have the same time)
  const transfers = await db
    .collection('tokentransfers')
    .find({
      tokenAddress: tokenAddress.toLowerCase(),
      tokenId: { $exists: true, $ne: null },
    })
    .sort({ blockNumber: 1, logIndex: 1 })
    .toArray();

  // Map to TokenTransfer interface
  const mappedTransfers: TokenTransfer[] = transfers.map((t) => ({
    tokenId: nftTokenId(t.tokenId),
    from: String(t.from || ''),
    to: String(t.to || ''),
    blockNumber: Number(t.blockNumber || 0),
    transactionHash: String(t.transactionHash || ''),
    timestamp: t.timestamp instanceof Date ? t.timestamp : new Date(t.timestamp),
    value: String(t.value || '1'),
    tokenAddress: String(t.tokenAddress || tokenAddress).toLowerCase(),
  }));

  return calculateNftOwnership(mappedTransfers);
}

/**
 * Paginate NFT items
 *
 * @param items - Array of NFT items
 * @param page - Page number (1-indexed)
 * @param limit - Items per page
 * @returns Paginated items and metadata
 */
export function paginateNftItems(
  items: Array<{ tokenId: NftId; owner: string }>,
  page: number,
  limit: number
): {
  items: Array<{ tokenId: NftId; owner: string }>;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
} {
  const total = items.length;
  const totalPages = Math.ceil(total / limit);
  const start = (page - 1) * limit;
  const paginatedItems = items.slice(start, start + limit);

  return {
    items: paginatedItems,
    pagination: {
      page,
      limit,
      total,
      totalPages,
    },
  };
}
