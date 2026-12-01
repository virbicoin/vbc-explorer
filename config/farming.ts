// Farming (Yield Mining) Configuration
// Generic MasterChef V2 compatible configuration
// NOTE: Only the minimal static configuration is kept here. The farms come from the chain and
// their reward APR from the explorer's API (/api/dex/farms).
// All chain-specific configuration comes from config.json

// Static network configuration (cannot be fetched from blockchain)
export interface NetworkConfig {
  name: string;
  chainId: number;
  rpcUrl: string;
  explorer: string;
}

// Minimal static contracts (only what's needed to bootstrap)
export interface MinimalContracts {
  router: `0x${string}`;
  masterChef: `0x${string}`;
}

// Default network configuration (Ethereum mainnet as fallback)
// These values are overridden by config.json at runtime
const DEFAULT_NETWORK_CONFIG: NetworkConfig = {
  name: 'Ethereum',
  chainId: 1,
  rpcUrl: 'http://localhost:8545',
  explorer: 'https://etherscan.io',
};

// Default empty contracts (to be populated from config.json)
const DEFAULT_STATIC_CONTRACTS: MinimalContracts = {
  router: '0x0000000000000000000000000000000000000000' as `0x${string}`,
  masterChef: '0x0000000000000000000000000000000000000000' as `0x${string}`,
};

// Runtime mutable configuration (will be set from config.json)
let NETWORK_CONFIG: NetworkConfig = { ...DEFAULT_NETWORK_CONFIG };
let STATIC_CONTRACTS: MinimalContracts = { ...DEFAULT_STATIC_CONTRACTS };

// Function to initialize farming config from config.json
export function initFarmingConfig(config: {
  network?: {
    name?: string;
    chainId?: number;
    rpcUrl?: string;
    explorer?: string;
  };
  dex?: {
    router?: string;
    masterChef?: string;
  };
}): void {
  if (config.network) {
    NETWORK_CONFIG = {
      name: config.network.name ?? DEFAULT_NETWORK_CONFIG.name,
      chainId: config.network.chainId ?? DEFAULT_NETWORK_CONFIG.chainId,
      rpcUrl: config.network.rpcUrl ?? DEFAULT_NETWORK_CONFIG.rpcUrl,
      explorer: config.network.explorer ?? DEFAULT_NETWORK_CONFIG.explorer,
    };
  }
  if (config.dex) {
    STATIC_CONTRACTS = {
      router: (config.dex.router ?? DEFAULT_STATIC_CONTRACTS.router) as `0x${string}`,
      masterChef: (config.dex.masterChef ?? DEFAULT_STATIC_CONTRACTS.masterChef) as `0x${string}`,
    };
  }
}

// Getters for runtime configuration
export function getNetworkConfig(): NetworkConfig {
  return NETWORK_CONFIG;
}

export function getStaticContracts(): MinimalContracts {
  return STATIC_CONTRACTS;
}
