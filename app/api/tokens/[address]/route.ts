/**
 * GET /api/tokens/{address}: what the token pages show.
 *
 *   ?tokenId=<id>  one NFT: its metadata (read from tokenURI), current holder, mint time and
 *                  transfers
 *   otherwise      the token, its contract, statistics and one page each of holders, transfers
 *                  and, for an NFT collection, items (holdersPage / transfersPage / nftsPage)
 *
 * Every value comes from the stored chain data or the node. An address that is no token, and a
 * token id that does not exist, are answered with 404.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getChainStats } from '@/lib/stats';
import {
  connectDB,
  Contract,
  InternalTransaction,
  Token,
  Transaction,
  type IContract,
  type IToken,
  type ITokenHolder,
  type ITokenTransfer,
  type Plain,
} from '@/models/index';
import { fetchNftMetadata, isNftContract, readTokenUri } from '@/lib/services/nft-metadata.service';
import {
  getNftOwnershipFromDb,
  groupTokensByHolder,
  DEAD_ADDR,
  ZERO_ADDR,
} from '@/lib/services/nft.service';
import { fillTimestamps } from '@/lib/api/v2/common';
import { requireDb } from '@/lib/db/get-db';
import { callContract } from '@/lib/web3/provider';
import { readConfig } from '@/lib/config';
import { displayTokenType, isNftTokenType } from '@/lib/contract/erc';
import { formatTokenAmount, normalizeLegacyLogoUrl } from '@/lib/utils/format';
import {
  getSecurityHeaders,
  sanitizeAddress,
  sanitizeImageUrl,
  validatePagination,
} from '@/lib/security';
import { enforceRateLimit } from '@/lib/security/rate-limits';
import { rejectDeepPagination } from '@/lib/security/pagination';

/** NFT items per page (the collection page shows a grid of twelve). */
const MAX_NFT_ITEMS = 12;
const BURN_ADDRESSES = [ZERO_ADDR, DEAD_ADDR];

const TOKEN_ABI = [
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
  'function logoUrl() view returns (string)',
] as const;

/** A view function of the token contract; null when it has none or the call fails. */
const read = (address: string, fn: string): Promise<unknown> =>
  callContract(TOKEN_ABI, address, fn).catch(() => null);

const fail = (error: string, status: number) =>
  NextResponse.json({ error }, { status, headers: getSecurityHeaders() });

interface Page {
  page: number;
  limit: number;
}

const pageInfo = ({ page, limit }: Page, total: number) => ({
  page,
  limit,
  total,
  totalPages: Math.ceil(total / limit),
});

function timeAgo(timestamp: Date): string {
  const minutes = Math.floor((Date.now() - new Date(timestamp).getTime()) / 60_000);
  const [count, unit] =
    minutes >= 1440
      ? [Math.floor(minutes / 1440), 'day']
      : minutes >= 60
        ? [Math.floor(minutes / 60), 'hour']
        : [minutes, 'minute'];
  return `${count} ${unit}${count > 1 ? 's' : ''} ago`;
}

/** The token as stored, or, for a contract the token scan has not registered, as it answers itself. */
async function findToken(address: string): Promise<Partial<Plain<IToken>> | null> {
  const stored = (await Token.findOne({ address }).lean()) as Plain<IToken> | null;
  if (stored) return stored;
  const [name, symbol, decimals, totalSupply] = await Promise.all(
    ['name', 'symbol', 'decimals', 'totalSupply'].map((fn) => read(address, fn))
  );
  if (!name && !symbol) return null;
  return {
    address,
    name: String(name || 'Unknown Token'),
    symbol: String(symbol || 'UNKNOWN'),
    decimals: decimals === null ? 18 : Number(decimals),
    supply: String(totalSupply ?? '0'),
    type: 'VRC-20',
  };
}

/**
 * Who created the contract, in which transaction and when: a creation transaction, or a creation
 * made inside a transaction (a factory), which the internal transaction index records.
 */
async function findCreation(address: string) {
  const tx = (await Transaction.findOne({ creates: address })
    .sort({ blockNumber: -1 })
    .select('from hash blockNumber timestamp')
    .lean()) as Record<string, unknown> | null;
  if (tx) {
    await fillTimestamps([tx]);
    return { creator: String(tx.from), hash: String(tx.hash), timestamp: tx.timestamp };
  }
  const frame = (await InternalTransaction.findOne({ createdContract: address, reverted: false })
    .sort({ blockNumber: -1 })
    .select('from transactionHash timestamp')
    .lean()) as { from: string; transactionHash: string; timestamp: number } | null;
  return frame
    ? { creator: frame.from, hash: frame.transactionHash, timestamp: frame.timestamp }
    : null;
}

const isoTime = (unixSeconds: unknown): string | null =>
  typeof unixSeconds === 'number' ? new Date(unixSeconds * 1000).toISOString() : null;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ address: string }> }
) {
  try {
    const { searchParams } = new URL(request.url);
    const tokenId = searchParams.get('tokenId');
    // a token id request reads tokenURI and fetches external metadata: stricter bucket
    const limited = enforceRateLimit(request, tokenId ? 'tokenMetadata' : 'api');
    if (limited) return limited;

    const address = sanitizeAddress((await params).address);
    if (!address) return fail('Invalid address format', 400);

    const [holdersPage, transfersPage, nftsPage] = ['holders', 'transfers', 'nfts'].map((name) =>
      validatePagination(searchParams.get(`${name}Page`), searchParams.get(`${name}Limit`))
    );
    const tooDeep =
      rejectDeepPagination(holdersPage) ||
      rejectDeepPagination(transfersPage) ||
      rejectDeepPagination(nftsPage);
    if (tooDeep) return tooDeep;

    await connectDB();
    if (tokenId) return await nftItem(address, tokenId);
    if (address === ZERO_ADDR) return await nativeCoin(holdersPage, transfersPage);
    return await tokenDetail(address, holdersPage, transfersPage, {
      page: nftsPage.page,
      limit: Math.min(nftsPage.limit, MAX_NFT_ITEMS),
    });
  } catch (error) {
    console.error('Token API error:', error);
    return NextResponse.json({ error: 'Failed to fetch token data' }, { status: 500 });
  }
}

/** The chain's own coin under the zero address: supply and counts from the chain statistics. */
async function nativeCoin(holdersPage: Page, transfersPage: Page) {
  const stats = await getChainStats();
  const { currency } = readConfig();
  return NextResponse.json({
    token: {
      address: ZERO_ADDR,
      name: currency?.name || 'Ether',
      symbol: currency?.symbol || 'ETH',
      type: 'Native',
      isNFT: false,
      decimals: currency?.decimals || 18,
      totalSupply:
        stats.totalSupply === null ? 'N/A' : Number(stats.totalSupply).toLocaleString('en-US'),
      totalSupplyRaw: stats.totalSupply ?? 'N/A',
      verified: false,
      logoUrl: null,
    },
    contract: null,
    statistics: {
      holders: stats.activeAddresses || 0,
      transfers: stats.totalTransactions || 0,
      age: 'N/A',
    },
    holders: [],
    transfers: [],
    pagination: { holders: pageInfo(holdersPage, 0), transfers: pageInfo(transfersPage, 0) },
  });
}

async function tokenDetail(
  address: string,
  holdersPage: Page,
  transfersPage: Page,
  nftsPage: Page
) {
  const token = await findToken(address);
  if (!token) return fail('Token not found', 404);
  const db = requireDb();
  const type = displayTokenType(token.type);
  const isNFT = isNftTokenType(type);
  const decimals = Number(token.decimals ?? (isNFT ? 0 : 18));
  const holdersOf = { tokenAddress: address, holderAddress: { $nin: BURN_ADDRESSES } };

  const [
    contract,
    creation,
    holderCount,
    holderDocs,
    transferCount,
    transfers24h,
    transferDocs,
    firstTransfer,
    ownership,
    liveSupply,
    ownLogoUrl,
  ] = await Promise.all([
    Contract.findOne({ address }).lean() as Promise<Plain<IContract> | null>,
    findCreation(address),
    db.collection('tokenholders').countDocuments(holdersOf),
    db
      .collection<Plain<ITokenHolder>>('tokenholders')
      .find(holdersOf)
      .sort({ rank: 1 })
      .skip((holdersPage.page - 1) * holdersPage.limit)
      .limit(holdersPage.limit)
      .toArray(),
    db.collection('tokentransfers').countDocuments({ tokenAddress: address }),
    db.collection('tokentransfers').countDocuments({
      tokenAddress: address,
      timestamp: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    }),
    db
      .collection<Plain<ITokenTransfer>>('tokentransfers')
      .find({ tokenAddress: address })
      .sort({ timestamp: -1 })
      .skip((transfersPage.page - 1) * transfersPage.limit)
      .limit(transfersPage.limit)
      .toArray(),
    db
      .collection<Plain<ITokenTransfer>>('tokentransfers')
      .findOne({ tokenAddress: address }, { sort: { timestamp: 1 }, projection: { timestamp: 1 } }),
    // which address holds which token id: only an NFT collection has them
    isNFT ? getNftOwnershipFromDb(db, address).then((result) => result.ownership) : null,
    // a fungible token's supply is read from the contract; the stored one is as old as the last sync
    isNFT ? null : read(address, 'totalSupply'),
    // a Launchpad token names its own logo
    isNFT || token.logoUrl ? null : read(address, 'logoUrl'),
  ]);

  // an NFT collection's supply is the number of ids that exist now (burned ones are gone)
  const supply = ownership
    ? String(ownership.size)
    : String(liveSupply ?? token.supply ?? token.totalSupply ?? '0');
  const amount = (raw: unknown) =>
    isNFT ? String(raw ?? '0') : formatTokenAmount(String(raw ?? '0'), decimals);
  const share = (balance: string): string => {
    try {
      const total = BigInt(supply);
      return total > 0n ? (Number((BigInt(balance) * 10000n) / total) / 100).toFixed(2) : '0.00';
    } catch {
      return '0.00';
    }
  };
  const tokenIdsOf = ownership ? groupTokensByHolder(ownership).holderTokens : null;
  const { explorer } = readConfig();
  const hostOf = (url: string | undefined) => {
    try {
      return url ? new URL(url).hostname : '';
    } catch {
      return '';
    }
  };

  return NextResponse.json({
    token: {
      address,
      name: token.name,
      symbol: token.symbol,
      type,
      isNFT,
      decimals,
      totalSupply: amount(supply),
      totalSupplyRaw: supply,
      verified: contract?.verified === true,
      // only an https address of a public host is passed on; an old explorer domain becomes this one
      logoUrl: sanitizeImageUrl(
        normalizeLegacyLogoUrl(
          token.logoUrl || (typeof ownLogoUrl === 'string' ? ownLogoUrl : null),
          hostOf(explorer?.url),
          (explorer?.legacyUrls ?? []).map(hostOf).filter(Boolean)
        )
      ),
      hidden: token.hidden === true,
      hiddenReason: token.hiddenReason || null,
      // Launchpad provenance: 'launchpad' | 'scan', the factory, and whether a factory vouched for
      // the token (false: an audit found no factory that knows it; null: never checked)
      source: token.source ?? null,
      factory: token.factory ?? null,
      factoryVerified: token.factoryVerified ?? null,
      creator: creation?.creator ?? null,
      contractCreateTxHash: creation?.hash ?? null,
      createdAt: isoTime(creation?.timestamp),
    },
    contract: contract && {
      verified: contract.verified === true,
      name: contract.contractName || 'Contract',
      language: contract.verified ? 'Solidity' : null,
      compiler: contract.compilerVersion || null,
      sourceCode: contract.sourceCode || null,
      bytecode: contract.byteCode || null,
    },
    statistics: {
      holders: holderCount,
      transfers: transferCount,
      transfers24h,
      // days since the first transfer
      age: firstTransfer
        ? Math.floor((Date.now() - new Date(firstTransfer.timestamp).getTime()) / 86_400_000)
        : 'N/A',
    },
    holders: holderDocs.map((holder) => ({
      rank: holder.rank,
      address: holder.holderAddress,
      balance: amount(holder.balance),
      balanceRaw: holder.balance,
      percentage: share(holder.balance),
      tokenIds: tokenIdsOf?.get(holder.holderAddress.toLowerCase()) ?? [],
    })),
    transfers: transferDocs.map((transfer) => ({
      hash: transfer.transactionHash,
      from: transfer.from,
      to: transfer.to,
      value: amount(transfer.value),
      valueRaw: String(transfer.value ?? '0'),
      tokenId: transfer.tokenId,
      blockNumber: transfer.blockNumber,
      timestamp: transfer.timestamp,
      timeAgo: timeAgo(transfer.timestamp),
    })),
    ...(ownership && {
      nftItems: [...ownership]
        .map(([tokenId, owner]) => ({ tokenId, owner }))
        .sort((a, b) => b.tokenId - a.tokenId)
        .slice((nftsPage.page - 1) * nftsPage.limit, nftsPage.page * nftsPage.limit),
    }),
    pagination: {
      holders: pageInfo(holdersPage, holderCount),
      transfers: pageInfo(transfersPage, transferCount),
      ...(ownership && { nfts: pageInfo(nftsPage, ownership.size) }),
    },
  });
}

/** One NFT: metadata from tokenURI, the receiver of its last transfer as holder, its history. */
async function nftItem(address: string, tokenId: string) {
  if (!/^\d{1,78}$/.test(tokenId)) return fail('Invalid tokenId format', 400);
  const id = Number(tokenId);
  const db = requireDb();
  // VRC-721 ids are stored as numbers, VRC-1155 ids as decimal strings
  const ids: Array<string | number> = Number.isSafeInteger(id) ? [tokenId, id] : [tokenId];
  const [transfers, token, contract, creation, fetched] = await Promise.all([
    db
      .collection<Plain<ITokenTransfer>>('tokentransfers')
      .find({ tokenAddress: address, tokenId: { $in: ids } })
      .sort({ blockNumber: 1, logIndex: 1, timestamp: 1 })
      .toArray(),
    Token.findOne({ address }).lean() as Promise<Plain<IToken> | null>,
    Contract.findOne({ address }).select('verified').lean() as Promise<Plain<IContract> | null>,
    findCreation(address),
    Number.isSafeInteger(id)
      ? fetchNftMetadata(address, id, {
          isNftContract,
          readTokenUri,
          ipfsGateway: readConfig().images?.ipfsGateway,
        })
      : { metadata: null, tokenURI: null },
  ]);
  // no transfer stored and the contract knows no such id: there is no such token
  if (transfers.length === 0 && !fetched.tokenURI) return fail('Token not found', 404);

  const last = transfers.at(-1);
  return NextResponse.json({
    tokenId: Number.isSafeInteger(id) ? id : tokenId,
    address,
    metadata: {
      // the document behind tokenURI, or a placeholder when it could not be read
      ...(fetched.metadata ?? {
        name: `Token #${tokenId}`,
        description: '',
        image: '',
        attributes: [],
      }),
      tokenURI: fetched.tokenURI,
      type: token?.type ?? null,
      symbol: token?.symbol ?? null,
      totalSupply: token?.totalSupply ?? token?.supply ?? null,
      verified: contract?.verified === true,
      contractAddress: address,
    },
    // the receiver of the last transfer; a burned token has no holder
    owner: last && !BURN_ADDRESSES.includes(last.to) ? last.to : null,
    creator: creation?.creator ?? null,
    // when the token was minted
    createdAt: transfers[0]?.timestamp ?? null,
    transfers: transfers.map((transfer) => ({
      hash: transfer.transactionHash,
      from: transfer.from,
      to: transfer.to,
      value: transfer.value,
      tokenId: transfer.tokenId,
      blockNumber: transfer.blockNumber,
      timestamp: transfer.timestamp,
    })),
  });
}
