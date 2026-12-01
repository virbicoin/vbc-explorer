/**
 * Client-side configuration utilities
 * These functions can be used in client components without fs dependencies
 */

import type { RewardScheduleConfig } from './reward-schedule';

// Cache for currency config
let currencyCache: {
  symbol: string;
  name: string;
  decimals: number;
  gasUnit: string;
} | null = null;

// Block reward schedule from config.json (null = Ethereum's, see lib/reward-schedule.ts)
let rewardsCache: RewardScheduleConfig | null = null;

// Cache for network config
let networkCache: {
  name: string;
  chainId: number;
  rpcUrl: string;
  /** The node's public WebSocket ('' when there is none): hooks/useNewBlocks.ts */
  wsUrl: string;
  explorer: string;
  /** Seconds per block (config.json's, else measured on chain); null when unknown. */
  blockTime: number | null;
} | null = null;

/**
 * Initialize currency config from API (call once on app load)
 */
export async function initializeCurrencyConfig(): Promise<void> {
  if (currencyCache && networkCache) return;

  try {
    const response = await fetch('/api/config/client');
    if (response.ok) {
      const config = await response.json();
      currencyCache = {
        symbol: config.currency?.symbol || 'ETH',
        name: config.currency?.name || 'Ether',
        decimals: config.currency?.decimals || 18,
        gasUnit: config.currency?.gasUnit || 'Gwei',
      };
      rewardsCache = config.rewards ?? null;
      networkCache = {
        name: config.network?.name || 'Ethereum',
        chainId: config.network?.chainId || 1,
        rpcUrl: config.network?.rpcUrl || 'http://localhost:8545',
        wsUrl: config.network?.wsUrl || '',
        explorer: config.network?.explorer || '',
        blockTime: config.network?.blockTime ?? null,
      };
    }
  } catch {
    // Use defaults if API fails
    currencyCache = {
      symbol: 'ETH',
      name: 'Ether',
      decimals: 18,
      gasUnit: 'Gwei',
    };
    networkCache = {
      name: 'Ethereum',
      chainId: 1,
      rpcUrl: 'http://localhost:8545',
      wsUrl: '',
      explorer: '',
      blockTime: null,
    };
  }
}

/**
 * Block reward schedule section of config.json after initializeCurrencyConfig() (null = the
 * Ethereum schedule; pass it to parseRewardSchedule())
 */
export function getRewardsConfig(): RewardScheduleConfig | null {
  return rewardsCache;
}

/**
 * Get currency symbol (client-safe)
 * Returns cached value or default (Ethereum-compatible)
 */
export function getCurrencySymbol(): string {
  return currencyCache?.symbol || 'ETH';
}

/**
 * Get currency name (client-safe)
 * Returns cached value or default (Ethereum-compatible)
 */
export function getCurrencyName(): string {
  return currencyCache?.name || 'Ether';
}

/**
 * Get currency config (client-safe)
 * Returns cached value or defaults (Ethereum-compatible)
 */
export function getCurrencyConfig() {
  return (
    currencyCache || {
      symbol: 'ETH',
      name: 'Ether',
      decimals: 18,
      gasUnit: 'Gwei',
    }
  );
}

/**
 * Get gas unit (client-safe)
 */
export function getGasUnit(): string {
  return currencyCache?.gasUnit || 'Gwei';
}

/**
 * Get network name (client-safe)
 */
export function getNetworkName(): string {
  return networkCache?.name || 'Ethereum';
}

/**
 * Get chain ID (client-safe)
 */
export function getChainId(): number {
  return networkCache?.chainId || 1;
}

/**
 * Get RPC URL (client-safe)
 */
export function getRpcUrl(): string {
  return networkCache?.rpcUrl || 'http://localhost:8545';
}

/**
 * Get explorer URL (client-safe)
 */
export function getExplorerUrl(): string {
  return networkCache?.explorer || '';
}

/**
 * Get full network config (client-safe)
 */
export function getNetworkConfig() {
  return {
    name: networkCache?.name || 'Ethereum',
    chainId: networkCache?.chainId || 1,
    rpcUrl: networkCache?.rpcUrl || 'http://localhost:8545',
    wsUrl: networkCache?.wsUrl || '',
    explorer: networkCache?.explorer || '',
    blockTime: networkCache?.blockTime ?? null,
  };
}
