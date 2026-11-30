/**
 * GET /api/tokens: the list of the Tokens page, read from the `tokens` collection alone (the
 * token jobs keep holders and supply there; no request goes to the node).
 *
 *   ?type=vrc20    the chain's coin and the VRC-20 tokens
 *   ?type=nft      the VRC-721 / VRC-1155 collections
 *   (otherwise)    the coin and every token, LP tokens included
 *   ?page=&limit=  50 a page, at most 100
 *
 * Listed are tokens with a holder and, when fungible, a supply, that are neither hidden
 * (lib/security/display-name.ts) nor on the blacklist of config.json. Most holders first.
 */
import { NextRequest } from 'next/server';
import { getChainStats } from '@/lib/stats';
import { connectDB, Contract, Token, type IToken, type Plain } from '@/models/index';
import { configuredTokenIcon, readConfig } from '@/lib/config';
import { paginatedResponse } from '@/lib/api-response';
import { displayTokenType, isNftTokenType } from '@/lib/contract/erc';
import { formatTokenAmount, normalizeLegacyLogoUrl } from '@/lib/utils/format';
import { enforceRateLimit } from '@/lib/security/rate-limits';
import { escapeRegex, sanitizeImageUrl, validatePagination } from '@/lib/security/validation';
import { rejectDeepPagination } from '@/lib/security/pagination';

/** The stored `type` strings of each filter (lib/contract/erc.ts knows the same spellings). */
const VRC20_TYPES = ['VRC-20', 'ERC20'];
const NFT_TYPES = ['VRC-721', 'ERC721', 'VRC721', 'VRC-1155', 'ERC1155', 'VRC1155'];

const hostOf = (url: string | undefined): string => {
  try {
    return url ? new URL(url).hostname : '';
  } catch {
    return '';
  }
};

export async function GET(request: NextRequest) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;

  const { searchParams } = new URL(request.url);
  const pagination = validatePagination(searchParams.get('page'), searchParams.get('limit'), 100, {
    defaultLimit: 50,
  });
  const tooDeep = rejectDeepPagination(pagination);
  if (tooDeep) return tooDeep;
  const { page, limit } = pagination;
  const type = searchParams.get('type');

  await connectDB();
  const config = readConfig();
  const explorerUrl = config.explorer?.url || '';
  const legacyHosts = (config.explorer?.legacyUrls ?? []).map(hostOf).filter(Boolean);
  // an icon path of config.json is served by this explorer
  const iconUrl = (address: string | null) => {
    const icon = configuredTokenIcon(address, config);
    return icon && (icon.startsWith('/') ? `${explorerUrl}${icon}` : icon);
  };

  const blacklist = config.blacklist ?? {};
  const symbols = blacklist.symbols ?? [];
  const filter = {
    hidden: { $ne: true },
    holders: { $gt: 0 },
    address: {
      $nin: [...(blacklist.tokens ?? []), ...(blacklist.lpPairs ?? [])].map((entry) =>
        entry.address.toLowerCase()
      ),
    },
    ...(symbols.length > 0 && {
      symbol: { $nin: symbols.map((symbol) => new RegExp(`^${escapeRegex(symbol)}$`, 'i')) },
    }),
    ...(type === 'vrc20' && { type: { $in: VRC20_TYPES } }),
    ...(type === 'nft' && { type: { $in: NFT_TYPES } }),
    // a fungible token without a supply is not listed
    $or: [{ type: { $in: NFT_TYPES } }, { supply: { $nin: [null, '', '0'] } }],
  };

  // the chain's coin is the first row of every list but the NFT one
  const coinRows = type === 'nft' ? 0 : 1;
  const offset = (page - 1) * limit;
  const take = offset === 0 ? limit - coinRows : limit;
  const [count, tokens, stats] = await Promise.all([
    Token.countDocuments(filter),
    take > 0
      ? (Token.find(filter)
          .sort({ holders: -1, address: 1 })
          .skip(Math.max(0, offset - coinRows))
          .limit(take)
          .lean() as Promise<Array<Plain<IToken>>>)
      : [],
    coinRows > 0 && offset === 0 ? getChainStats() : null,
  ]);
  const verified = new Set(
    (
      (await Contract.find({
        address: { $in: tokens.map((token) => token.address) },
        verified: true,
      })
        .select('address')
        .lean()) as Array<{ address: string }>
    ).map((contract) => contract.address)
  );

  const rows = tokens.map((token) => {
    const nft = isNftTokenType(displayTokenType(token.type));
    const decimals = token.decimals ?? (nft ? 0 : 18);
    const supply = String(token.supply ?? token.totalSupply ?? '0');
    return {
      address: token.address,
      name: token.name,
      symbol: token.symbol,
      type: displayTokenType(token.type),
      decimals,
      holders: token.holders,
      // an NFT collection's supply is a count; a fungible one is scaled by the decimals
      supply: nft ? supply : formatTokenAmount(supply, decimals),
      totalSupply: supply,
      verified: verified.has(token.address),
      // the operator's icon for this contract, else the token's own (https, public host)
      logoUrl:
        iconUrl(token.address) ??
        sanitizeImageUrl(normalizeLegacyLogoUrl(token.logoUrl, hostOf(explorerUrl), legacyHosts)),
    };
  });
  const coin = stats && {
    address: 'N/A', // the coin has no contract
    name: config.currency?.name || 'Ether',
    symbol: config.currency?.symbol || 'ETH',
    type: 'Native',
    holders: stats.activeAddresses || 0,
    supply: stats.totalSupply === null ? 'N/A' : String(stats.totalSupply),
    logoUrl: iconUrl(null),
  };

  return paginatedResponse(coin ? [coin, ...rows] : rows, {
    page,
    limit,
    total: count + coinRows,
  });
}
