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
import { callContract } from '@/lib/web3/provider';
import { apiCache, CACHE_TTL } from '@/lib/cache';
import { connectDB, DexSwap, Token } from '@/models/index';
import dbConnect from '@/lib/db';
import { logger } from '@/lib/logger';
import { getNativePrice } from '@/lib/price-service';
import type { PriceData } from '@/lib/price-service';
import { getTokenPriceUsd } from '@/lib/dex/priceUtils';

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

export interface PoolStats {
  volume: { m5: number; m15: number; m30: number; h1: number; h6: number; h24: number };
  txCount: { m5: number; m15: number; m30: number; h1: number; h6: number; h24: number };
  buys: { m5: number; m15: number; m30: number; h1: number; h6: number; h24: number };
  sells: { m5: number; m15: number; m30: number; h1: number; h6: number; h24: number };
  buyers: { m5: number; m15: number; m30: number; h1: number; h6: number; h24: number };
  sellers: { m5: number; m15: number; m30: number; h1: number; h6: number; h24: number };
}

// Time intervals in seconds
const TIME_INTERVALS = {
  m5: 5 * 60,
  m15: 15 * 60,
  m30: 30 * 60,
  h1: 60 * 60,
  h6: 6 * 60 * 60,
  h24: 24 * 60 * 60,
};

/**
 * Get native currency price with caching
 */
export async function getCachedNativePrice(): Promise<number> {
  const cacheKey = 'dex:native_price';
  const cached = apiCache.get<number>(cacheKey);
  if (cached !== undefined) return cached;

  const priceData = await getNativePrice();
  const price = priceData?.priceUSD || 0;
  apiCache.set(cacheKey, price, CACHE_TTL.SHORT); // 10s cache
  return price;
}

// Legacy alias for backwards compatibility
export const getCachedVBCPrice = getCachedNativePrice;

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

/**
 * Get pool statistics with caching
 */
export async function getCachedPoolStats(poolAddress: string): Promise<PoolStats> {
  const cacheKey = `dex:poolstats:${poolAddress.toLowerCase()}`;
  const cached = apiCache.get<PoolStats>(cacheKey);
  if (cached) return cached;

  const stats: PoolStats = {
    volume: { m5: 0, m15: 0, m30: 0, h1: 0, h6: 0, h24: 0 },
    txCount: { m5: 0, m15: 0, m30: 0, h1: 0, h6: 0, h24: 0 },
    buys: { m5: 0, m15: 0, m30: 0, h1: 0, h6: 0, h24: 0 },
    sells: { m5: 0, m15: 0, m30: 0, h1: 0, h6: 0, h24: 0 },
    buyers: { m5: 0, m15: 0, m30: 0, h1: 0, h6: 0, h24: 0 },
    sellers: { m5: 0, m15: 0, m30: 0, h1: 0, h6: 0, h24: 0 },
  };

  try {
    await connectDB();
    const now = Math.floor(Date.now() / 1000);
    const h24Ago = now - TIME_INTERVALS.h24;

    // Get pool info for USD calculation fallback
    const poolInfo = await getCachedPoolInfo(poolAddress);
    const config = loadConfig();
    const usdtAddress = config.dex?.tokens?.usdt?.address?.toLowerCase() || '';
    const wrappedNativeAddress = config.dex?.wrappedNative?.address?.toLowerCase() || '';

    // Get current native price for fallback calculation
    let nativePrice = 0;
    try {
      nativePrice = await getCachedNativePrice();
    } catch {
      // Ignore price fetch error
    }

    const swaps = await DexSwap.find({
      pair: poolAddress.toLowerCase(),
      timestamp: { $gte: h24Ago },
    })
      .select('timestamp amountUSD amount0In amount0Out amount1In amount1Out token0 token1 sender')
      .lean();

    const buyersSet: Record<string, Set<string>> = {
      m5: new Set(),
      m15: new Set(),
      m30: new Set(),
      h1: new Set(),
      h6: new Set(),
      h24: new Set(),
    };
    const sellersSet: Record<string, Set<string>> = {
      m5: new Set(),
      m15: new Set(),
      m30: new Set(),
      h1: new Set(),
      h6: new Set(),
      h24: new Set(),
    };

    for (const swap of swaps) {
      const age = now - swap.timestamp;
      const isBuy = BigInt(swap.amount0In || '0') > 0n;
      const trader = (swap.sender || '').toLowerCase();

      // Calculate amountUSD if not present or 0
      let amountUSD = swap.amountUSD || 0;

      if (amountUSD === 0 && poolInfo && nativePrice > 0) {
        const token0 = (swap.token0 || poolInfo.token0.address).toLowerCase();
        const token1 = (swap.token1 || poolInfo.token1.address).toLowerCase();

        const decimals0 = poolInfo.token0.decimals;
        const decimals1 = poolInfo.token1.decimals;

        const a0In = Number(BigInt(swap.amount0In || '0')) / Math.pow(10, decimals0);
        const a1In = Number(BigInt(swap.amount1In || '0')) / Math.pow(10, decimals1);
        const a0Out = Number(BigInt(swap.amount0Out || '0')) / Math.pow(10, decimals0);
        const a1Out = Number(BigInt(swap.amount1Out || '0')) / Math.pow(10, decimals1);

        // Calculate USD value based on token types
        if (token0 === usdtAddress) {
          amountUSD = Math.max(a0In, a0Out);
        } else if (token1 === usdtAddress) {
          amountUSD = Math.max(a1In, a1Out);
        } else if (token0 === wrappedNativeAddress) {
          amountUSD = Math.max(a0In, a0Out) * nativePrice;
        } else if (token1 === wrappedNativeAddress) {
          amountUSD = Math.max(a1In, a1Out) * nativePrice;
        } else {
          // For non-stablecoin/non-native pools, get actual token prices
          try {
            const [price0, price1] = await Promise.all([
              getTokenPriceUsd(token0),
              getTokenPriceUsd(token1),
            ]);

            const usd0 = Math.max(a0In, a0Out) * price0;
            const usd1 = Math.max(a1In, a1Out) * price1;

            // Use the maximum of the two sides as volume
            amountUSD = Math.max(usd0, usd1);
          } catch {
            // Fallback: estimate using native price ratio
            amountUSD = Math.max(a0In, a0Out, a1In, a1Out) * nativePrice * 0.5;
          }
        }
      }

      for (const [interval, seconds] of Object.entries(TIME_INTERVALS)) {
        const key = interval as keyof typeof TIME_INTERVALS;
        if (age <= seconds) {
          stats.volume[key] += amountUSD;
          stats.txCount[key]++;
          if (isBuy) {
            stats.buys[key]++;
            if (trader) buyersSet[key].add(trader);
          } else {
            stats.sells[key]++;
            if (trader) sellersSet[key].add(trader);
          }
        }
      }
    }

    // Convert sets to counts
    for (const key of Object.keys(TIME_INTERVALS) as Array<keyof typeof TIME_INTERVALS>) {
      stats.buyers[key] = buyersSet[key].size;
      stats.sellers[key] = sellersSet[key].size;
    }
  } catch (error) {
    console.error('Error fetching pool stats:', error);
  }

  apiCache.set(cacheKey, stats, CACHE_TTL.SHORT); // 10s cache
  return stats;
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
 * Get wrapped native address
 */
export function getWrappedNativeAddress(): string {
  const config = loadConfig();
  return config.dex?.wrappedNative?.address?.toLowerCase() || '';
}

/**
 * Get USDT address
 */
export function getUSDTAddress(): string {
  const config = loadConfig();
  return config.dex?.tokens?.usdt?.address?.toLowerCase() || '';
}

/**
 * Batch get pool info for multiple pools
 */
export async function batchGetPoolInfo(addresses: string[]): Promise<Map<string, PoolInfo>> {
  const result = new Map<string, PoolInfo>();

  // Get from cache first
  const uncached: string[] = [];
  for (const addr of addresses) {
    const cached = apiCache.get<PoolInfo>(`dex:pool:${addr.toLowerCase()}`);
    if (cached) {
      result.set(addr.toLowerCase(), cached);
    } else {
      uncached.push(addr);
    }
  }

  // Fetch uncached in parallel (limit concurrency to avoid overload)
  const BATCH_SIZE = 3;
  for (let i = 0; i < uncached.length; i += BATCH_SIZE) {
    const batch = uncached.slice(i, i + BATCH_SIZE);
    const infos = await Promise.all(batch.map((addr) => getCachedPoolInfo(addr)));
    for (let j = 0; j < batch.length; j++) {
      if (infos[j]) {
        result.set(batch[j].toLowerCase(), infos[j]!);
      }
    }
  }

  return result;
}

// ============================================
// DEX settings from the chain
// ============================================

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
