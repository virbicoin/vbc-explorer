/**
 * DEX Data Cache Service
 *
 * Centralized caching for DEX-related data to reduce RPC calls and database queries.
 * This significantly reduces load on t4g.medium instances.
 */

import { isAddress } from 'viem';
import {
  getFeatures,
  loadConfig,
  hasChainSettings,
  setChainSettings,
  tokenLogoUrl,
  type DexConfig,
  type FarmPoolConfig,
  type LPTokenConfig,
  type TokenConfig,
} from '@/lib/config';
import { MASTER_CHEF_ABI } from '@/abi/MasterChefABI';
import { setMinimalConfig } from './contract-service';
import { callContract } from '@/lib/web3/provider';
import { apiCache, CACHE_TTL } from '@/lib/cache';
import { Token } from '@/models/index';
import dbConnect from '@/lib/db';
import { logger } from '@/lib/logger';

const PAIR_ABI = [
  'function getReserves() view returns (uint256 reserve0, uint256 reserve1)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function totalSupply() view returns (uint256)',
];

const ERC20_ABI = [
  'function symbol() external view returns (string)',
  'function name() external view returns (string)',
  'function decimals() external view returns (uint8)',
];

export interface TokenInfo {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
}

export interface PoolInfo {
  address: string;
  token0: TokenInfo;
  token1: TokenInfo;
  reserve0: string; // BigInt as string for cache serialization
  reserve1: string;
  totalSupply: string;
}

/**
 * Get token info with caching
 */
export async function getCachedTokenInfo(tokenAddress: string): Promise<TokenInfo | null> {
  const cacheKey = `dex:token:${tokenAddress.toLowerCase()}`;
  const cached = apiCache.get<TokenInfo>(cacheKey);
  if (cached) return cached;

  try {
    const [symbol, name, decimals] = await Promise.all([
      callContract(ERC20_ABI, tokenAddress, 'symbol').catch(() => 'UNKNOWN'),
      callContract(ERC20_ABI, tokenAddress, 'name').catch(() => 'Unknown Token'),
      callContract(ERC20_ABI, tokenAddress, 'decimals').catch(() => 18),
    ]);

    const info: TokenInfo = {
      address: tokenAddress.toLowerCase(),
      symbol: String(symbol),
      name: String(name),
      decimals: Number(decimals),
    };

    apiCache.set(cacheKey, info, CACHE_TTL.VERY_LONG); // 30 min cache
    return info;
  } catch (error) {
    console.error(`Error fetching token info for ${tokenAddress}:`, error);
    return null;
  }
}

/**
 * Get pool info with caching
 */
export async function getCachedPoolInfo(poolAddress: string): Promise<PoolInfo | null> {
  const cacheKey = `dex:pool:${poolAddress.toLowerCase()}`;
  const cached = apiCache.get<PoolInfo>(cacheKey);
  if (cached) return cached;

  try {
    const [reserves, token0Addr, token1Addr, totalSupply] = await Promise.all([
      callContract(PAIR_ABI, poolAddress, 'getReserves'),
      callContract(PAIR_ABI, poolAddress, 'token0'),
      callContract(PAIR_ABI, poolAddress, 'token1'),
      callContract(PAIR_ABI, poolAddress, 'totalSupply'),
    ]);

    const [token0Info, token1Info] = await Promise.all([
      getCachedTokenInfo(token0Addr),
      getCachedTokenInfo(token1Addr),
    ]);

    if (!token0Info || !token1Info) return null;

    const info: PoolInfo = {
      address: poolAddress.toLowerCase(),
      token0: token0Info,
      token1: token1Info,
      reserve0: reserves[0].toString(),
      reserve1: reserves[1].toString(),
      totalSupply: totalSupply.toString(),
    };

    apiCache.set(cacheKey, info, CACHE_TTL.SHORT); // 10s for reserves
    return info;
  } catch (error) {
    console.error(`Error fetching pool info for ${poolAddress}:`, error);
    return null;
  }
}

const ROUTER_FACTORY_ABI = ['function factory() view returns (address)'];

// Factory ABI for getting all pairs
const FACTORY_ABI = [
  'function allPairsLength() view returns (uint256)',
  'function allPairs(uint256) view returns (address)',
];

/**
 * Get blacklisted LP addresses from config
 */
function getBlacklistedLPAddresses(): Set<string> {
  const config = loadConfig();
  const blacklistedLPs = new Set<string>();

  // Get blacklisted LP pairs from config
  const lpPairs =
    (config as { blacklist?: { lpPairs?: { address: string }[] } }).blacklist?.lpPairs || [];
  lpPairs.forEach((lp: { address: string }) => {
    blacklistedLPs.add(lp.address.toLowerCase());
  });

  return blacklistedLPs;
}

/**
 * The logo of each of these token contracts as the APIs give it (tokenLogoUrl() in lib/config.ts:
 * the icon config.json gives the contract, else the logo the token names itself, which the token
 * jobs keep in `tokens`). One query and no request to the node; a token without a logo is absent
 * from the map. Keys are lowercase addresses.
 */
export async function getTokenLogos(addresses: string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(addresses.map((address) => address.toLowerCase()))];
  const stored = new Map<string, string | null>();
  try {
    await dbConnect();
    const tokens = (await Token.find({ address: { $in: wanted } })
      .select('address logoUrl')
      .lean()) as Array<{ address: string; logoUrl?: string | null }>;
    for (const token of tokens) stored.set(token.address, token.logoUrl ?? null);
  } catch (error) {
    // without the database the icons of config.json remain
    logger.warn('Could not read token logos from the database', { error });
  }
  const config = loadConfig();
  const logos = new Map<string, string>();
  for (const address of wanted) {
    const logo = tokenLogoUrl(address, stored.get(address), config);
    if (logo) logos.set(address, logo);
  }
  return logos;
}

/**
 * Get all LP addresses from DEX Factory (dynamic discovery)
 * This includes all pools including those from Launchpad tokens
 * Filters out blacklisted LP pairs from config
 */
export async function getLPAddresses(): Promise<string[]> {
  const cacheKey = 'dex:lp_addresses:dynamic';
  const cached = apiCache.get<string[]>(cacheKey);
  if (cached) return cached;

  const config = loadConfig();
  const addresses = new Set<string>();
  const blacklistedAddresses = getBlacklistedLPAddresses();

  // Add configured LP tokens and farm pools as base (if not blacklisted)
  const lpTokens = (config.dex?.lpTokens || {}) as Record<string, { address: string }>;
  const farmPools = (config.dex?.farmPools || []) as Array<{ lpToken: string }>;

  Object.values(lpTokens).forEach((lp) => {
    const addr = lp.address.toLowerCase();
    if (!blacklistedAddresses.has(addr)) {
      addresses.add(addr);
    }
  });
  farmPools.forEach((pool) => {
    const addr = pool.lpToken.toLowerCase();
    if (!blacklistedAddresses.has(addr)) {
      addresses.add(addr);
    }
  });

  // Get factory address from router
  const routerAddress = config.dex?.router;
  if (routerAddress) {
    try {
      const factoryAddress = await callContract(ROUTER_FACTORY_ABI, routerAddress, 'factory');
      const numPairs = Number(await callContract(FACTORY_ABI, factoryAddress, 'allPairsLength'));

      // Fetch all pairs from factory (excluding blacklisted)
      for (let i = 0; i < numPairs; i++) {
        try {
          const pairAddress = await callContract(FACTORY_ABI, factoryAddress, 'allPairs', [
            BigInt(i),
          ]);
          const pairAddrLower = String(pairAddress).toLowerCase();
          if (!blacklistedAddresses.has(pairAddrLower)) {
            addresses.add(pairAddrLower);
          }
        } catch (e) {
          console.error(`Error fetching pair ${i} from factory:`, e);
        }
      }

      console.log(
        `[DEX Cache] Found ${numPairs} pairs from factory, ${blacklistedAddresses.size} blacklisted, total unique: ${addresses.size}`
      );
    } catch (e) {
      console.error('[DEX Cache] Error fetching pairs from factory:', e);
    }
  }

  const result = Array.from(addresses);
  apiCache.set(cacheKey, result, CACHE_TTL.MEDIUM); // 1 minute cache for dynamic discovery
  return result;
}

/**
 * Hands the DEX settings in force (config.json and what the server read from the chain) to the
 * reads of lib/dex/contract-service.ts. Its state is shared by every route, so each route sets the
 * same thing: with the currency (a fork's router names the wrapped coin's getter after it,
 * WVBC()) and the wrapped coin the server knows. Until 2026-12 /api/dex/pairs and
 * /api/dex/tokens set it without either; when one of them was the first DEX request after a
 * start, the wrapped coin was cached as the zero address for 5 minutes, and the pairs API turned
 * every pair of the coin round and named the coin by its wrapped token.
 */
export function setServerDexConfig(): void {
  const appConfig = loadConfig();
  const zero = '0x0000000000000000000000000000000000000000' as const;
  const wrapped = appConfig.dex?.wrappedNative;
  setMinimalConfig({
    chainId: appConfig.network?.chainId || 1,
    rpcUrl: appConfig.network?.rpcUrl || appConfig.web3Provider?.url || 'http://localhost:8545',
    explorer: appConfig.network?.explorer || appConfig.explorer?.url || 'https://etherscan.io',
    routerV2: (appConfig.dex?.router || zero) as `0x${string}`,
    masterChefV2: (appConfig.dex?.masterChef || zero) as `0x${string}`,
    currency: appConfig.currency
      ? {
          name: appConfig.currency.name,
          symbol: appConfig.currency.symbol,
          decimals: appConfig.currency.decimals,
        }
      : undefined,
    wrappedNative:
      wrapped?.address && isAddress(wrapped.address)
        ? {
            address: wrapped.address as `0x${string}`,
            name: wrapped.name || `Wrapped ${appConfig.currency?.name || 'Ether'}`,
            symbol: wrapped.symbol || `W${appConfig.currency?.symbol || 'ETH'}`,
            decimals: wrapped.decimals ?? 18,
          }
        : undefined,
  });
}

/**
 * Get wrapped native address
 */
export function getWrappedNativeAddress(): string {
  const config = loadConfig();
  return config.dex?.wrappedNative?.address?.toLowerCase() || '';
}

const FACTORY_READS = [
  'function allPairsLength() view returns (uint256)',
  'function allPairs(uint256) view returns (address)',
];
const PAIR_READS = [
  'function token0() view returns (address)',
  'function token1() view returns (address)',
];
const TOKEN_READS = [
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
];
/** Pairs read from the factory at most; a larger DEX lists its first ones. */
const MAX_PAIRS = 500;
/** Contracts read at once. */
const READ_BATCH = 20;

let dexSettingsLoading: Promise<void> | null = null;

/**
 * Reads from the chain the DEX settings config.json can leave out and puts them under the
 * values written there (lib/config.ts): the factory and the wrapped native token (from
 * `dex.router`), the reward token and the farms (from `dex.masterChef`), every pair of the
 * factory, and the tokens of the pairs keyed by their lower-case symbol (`tokens.usdt`). The
 * server and the worker call it when they start and every ten minutes.
 */
export function loadDexSettingsFromChain(options: { onlyIfMissing?: boolean } = {}): Promise<void> {
  if (options.onlyIfMissing && hasChainSettings()) return Promise.resolve();
  dexSettingsLoading ??= readDexSettings().finally(() => {
    dexSettingsLoading = null;
  });
  return dexSettingsLoading;
}

async function readDexSettings(): Promise<void> {
  const dex = loadConfig().dex;
  if (!getFeatures().dex || !dex?.router || !isAddress(dex.router)) return;
  const tokenInfo = new Map<string, Promise<TokenConfig | null>>();
  const readToken = (address: string) => {
    const key = address.toLowerCase();
    if (!tokenInfo.has(key)) {
      tokenInfo.set(
        key,
        Promise.all([
          callContract(TOKEN_READS, key, 'name'),
          callContract(TOKEN_READS, key, 'symbol'),
          callContract(TOKEN_READS, key, 'decimals'),
        ])
          .then(([name, symbol, decimals]) => ({
            address: key as `0x${string}`,
            name: String(name),
            symbol: String(symbol),
            decimals: Number(decimals),
          }))
          .catch(() => null)
      );
    }
    return tokenInfo.get(key)!;
  };
  const inBatches = async <T, R>(items: T[], read: (item: T) => Promise<R>): Promise<R[]> => {
    const results: R[] = [];
    for (let i = 0; i < items.length; i += READ_BATCH) {
      results.push(...(await Promise.all(items.slice(i, i + READ_BATCH).map(read))));
    }
    return results;
  };

  // Uniswap V2 names the wrapped coin WETH(); forks name it after their coin (WBNB(), WVBC())
  const wrappedGetter = `W${(loadConfig().currency?.symbol || 'ETH').toUpperCase()}`;
  const routerAbi = [...new Set(['factory', 'WETH', wrappedGetter])].map(
    (name) => `function ${name}() view returns (address)`
  );
  const router = dex.router;
  const factory = String(await callContract(routerAbi, router, 'factory'));
  const wrapped = String(
    await callContract(routerAbi, router, 'WETH').catch(() =>
      callContract(routerAbi, router, wrappedGetter)
    )
  );
  const count = Math.min(
    Number(await callContract(FACTORY_READS, factory, 'allPairsLength')),
    MAX_PAIRS
  );
  const pairs = await inBatches([...Array(count).keys()], async (index) => {
    const address = String(await callContract(FACTORY_READS, factory, 'allPairs', [BigInt(index)]));
    const [token0, token1] = await Promise.all([
      callContract(PAIR_READS, address, 'token0'),
      callContract(PAIR_READS, address, 'token1'),
    ]);
    return { address, token0: String(token0), token1: String(token1) };
  });

  let reward: TokenConfig | null = null;
  let farms: Array<{ pid: number; lpToken: string }> = [];
  const chef = dex.masterChef;
  if (chef && isAddress(chef)) {
    const [rewardAddress, poolLength] = await Promise.all([
      callContract(MASTER_CHEF_ABI, chef, 'rewardToken'),
      callContract(MASTER_CHEF_ABI, chef, 'poolLength'),
    ]);
    reward = await readToken(String(rewardAddress));
    farms = await inBatches([...Array(Number(poolLength)).keys()], async (pid) => ({
      pid,
      lpToken: String((await callContract(MASTER_CHEF_ABI, chef, 'poolInfo', [BigInt(pid)]))[0]),
    }));
  }

  const tokens: Record<string, TokenConfig> = {};
  const lpTokens: Record<string, LPTokenConfig> = {};
  const pairSymbols = new Map<string, [string, string]>();
  for (const pair of pairs) {
    const [a, b] = await Promise.all([readToken(pair.token0), readToken(pair.token1)]);
    if (!a || !b) continue;
    pairSymbols.set(pair.address, [a.symbol, b.symbol]);
    const key = `${a.symbol.toLowerCase()}${b.symbol.charAt(0).toUpperCase()}${b.symbol.slice(1).toLowerCase()}`;
    lpTokens[key] = {
      address: pair.address as `0x${string}`,
      name: `${a.symbol}-${b.symbol} LP`,
      symbol: `${a.symbol}-${b.symbol} LP`,
      token0: a.symbol,
      token1: b.symbol,
    };
    for (const token of [a, b]) {
      if (token.address !== wrapped && token.address !== reward?.address) {
        tokens[token.symbol.toLowerCase()] = token;
      }
    }
  }
  const farmPools: FarmPoolConfig[] = farms.flatMap(({ pid, lpToken }) => {
    const symbols = pairSymbols.get(lpToken);
    return symbols
      ? [
          {
            pid,
            name: `${symbols[0]}-${symbols[1]} LP`,
            lpToken: lpToken as `0x${string}`,
            token0Symbol: symbols[0],
            token1Symbol: symbols[1],
          },
        ]
      : [];
  });
  const wrappedNative = await readToken(wrapped);
  setChainSettings({
    dex: {
      factory: factory as `0x${string}`,
      ...(wrappedNative ? { wrappedNative } : {}),
      ...(reward ? { rewardToken: reward } : {}),
      tokens,
      lpTokens,
      farmPools,
    } as Partial<DexConfig>,
  });
}
