import { NextResponse } from 'next/server';
import { connectDB } from '@/models/index';
import { tryGetDb } from '@/lib/db/get-db';
import { loadConfig, tokenLogoUrl } from '@/lib/config';
import { fetchDexConfig, setMinimalConfig, getNativeToken } from '@/lib/dex/contract-service';
import { callContract } from '@/lib/web3/provider';

// Load blacklist from config
const config = loadConfig();
const blacklistConfig =
  (config as { blacklist?: { tokens?: { address: string }[]; lpPairs?: { address: string }[] } })
    .blacklist || {};
const BLACKLISTED_TOKENS = (blacklistConfig.tokens || []).map((t) => t.address.toLowerCase());
const BLACKLISTED_LP_PAIRS = (blacklistConfig.lpPairs || []).map((p) => p.address.toLowerCase());

// Helper function to check if address is blacklisted
const isBlacklisted = (address: string): boolean => {
  const addr = address.toLowerCase();
  return BLACKLISTED_TOKENS.includes(addr) || BLACKLISTED_LP_PAIRS.includes(addr);
};

// TokenFactoryV2 ABI for getting token metadata (logoUrl)
const TOKEN_FACTORY_V2_ABI = [
  {
    inputs: [{ name: 'token', type: 'address' }],
    name: 'tokenInfo',
    outputs: [
      { name: 'creator', type: 'address' },
      { name: 'name', type: 'string' },
      { name: 'symbol', type: 'string' },
      { name: 'decimals', type: 'uint8' },
      { name: 'totalSupply', type: 'uint256' },
      { name: 'createdAt', type: 'uint256' },
      { name: 'logoUrl', type: 'string' },
      { name: 'description', type: 'string' },
      { name: 'website', type: 'string' },
    ],
    stateMutability: 'view',
    type: 'function',
  },
  {
    inputs: [{ name: 'token', type: 'address' }],
    name: 'isFactoryToken',
    outputs: [{ name: '', type: 'bool' }],
    stateMutability: 'view',
    type: 'function',
  },
];

// Router ABI to get factory address
const ROUTER_ABI = [
  {
    inputs: [],
    name: 'factory',
    outputs: [{ name: '', type: 'address' }],
    stateMutability: 'view',
    type: 'function',
  },
  {
    inputs: [],
    name: 'WETH',
    outputs: [{ name: '', type: 'address' }],
    stateMutability: 'view',
    type: 'function',
  },
];

// Factory ABI for getting pairs
const FACTORY_ABI = [
  {
    inputs: [],
    name: 'allPairsLength',
    outputs: [{ name: '', type: 'uint256' }],
    stateMutability: 'view',
    type: 'function',
  },
  {
    inputs: [{ name: '', type: 'uint256' }],
    name: 'allPairs',
    outputs: [{ name: '', type: 'address' }],
    stateMutability: 'view',
    type: 'function',
  },
];

// Pair ABI for getting tokens
const PAIR_ABI = [
  {
    inputs: [],
    name: 'token0',
    outputs: [{ name: '', type: 'address' }],
    stateMutability: 'view',
    type: 'function',
  },
  {
    inputs: [],
    name: 'token1',
    outputs: [{ name: '', type: 'address' }],
    stateMutability: 'view',
    type: 'function',
  },
];

// ERC20 ABI for getting token info
const ERC20_ABI = [
  {
    inputs: [],
    name: 'name',
    outputs: [{ name: '', type: 'string' }],
    stateMutability: 'view',
    type: 'function',
  },
  {
    inputs: [],
    name: 'symbol',
    outputs: [{ name: '', type: 'string' }],
    stateMutability: 'view',
    type: 'function',
  },
  {
    inputs: [],
    name: 'decimals',
    outputs: [{ name: '', type: 'uint8' }],
    stateMutability: 'view',
    type: 'function',
  },
  {
    inputs: [],
    name: 'logoUrl',
    outputs: [{ name: '', type: 'string' }],
    stateMutability: 'view',
    type: 'function',
  },
];

// Token interface for DEX
interface DexToken {
  address: `0x${string}`;
  name: string;
  symbol: string;
  decimals: number;
  logoURI?: string;
  verified?: boolean;
  holders?: number;
}

// Get all tokens that have pairs in the DEX (dynamically fetches factory from router)
async function getTokensWithPairs(
  appConfig: ReturnType<typeof loadConfig>
): Promise<{ tokens: Set<string>; wrappedNativeAddress: string }> {
  const tokensWithPairs = new Set<string>();
  // the public RPC URL: it also goes to the browser through the DEX settings
  const RPC_URL =
    appConfig.network?.rpcUrl || appConfig.web3Provider?.url || 'http://localhost:8545';

  // Set minimal config for dex service
  setMinimalConfig({
    chainId: appConfig.network?.chainId || 1,
    rpcUrl: RPC_URL,
    explorer: appConfig.network?.explorer || 'https://etherscan.io',
    routerV2: (appConfig.dex?.router ||
      '0x0000000000000000000000000000000000000000') as `0x${string}`,
    masterChefV2: (appConfig.dex?.masterChef ||
      '0x0000000000000000000000000000000000000000') as `0x${string}`,
  });

  // Fetch dynamic config from blockchain
  const dexConfig = await fetchDexConfig();
  const DEX_FACTORY = dexConfig.factory;
  const WRAPPED_NATIVE_ADDRESS = dexConfig.wrappedNative.toLowerCase();

  try {
    // Get total number of pairs
    const pairsLength = await callContract(FACTORY_ABI, DEX_FACTORY, 'allPairsLength', []);
    const numPairs = Number(pairsLength);

    console.log(`Found ${numPairs} pairs in DEX factory`);

    // Get all pairs and extract tokens
    for (let i = 0; i < numPairs; i++) {
      try {
        const pairAddress = (await callContract(FACTORY_ABI, DEX_FACTORY, 'allPairs', [
          i,
        ])) as string;

        const [token0, token1] = await Promise.all([
          callContract(PAIR_ABI, pairAddress, 'token0', []),
          callContract(PAIR_ABI, pairAddress, 'token1', []),
        ]);

        // Add both tokens to the set (lowercase for consistency)
        tokensWithPairs.add(String(token0).toLowerCase());
        tokensWithPairs.add(String(token1).toLowerCase());
      } catch (pairError) {
        console.error(`Error getting pair ${i}:`, pairError);
      }
    }

    // If wrapped native is in a pair, also add native token (address 0x0)
    if (tokensWithPairs.has(WRAPPED_NATIVE_ADDRESS)) {
      tokensWithPairs.add('0x0000000000000000000000000000000000000000');
    }
  } catch (error) {
    console.error('Error fetching pairs from factory:', error);
  }

  return { tokens: tokensWithPairs, wrappedNativeAddress: WRAPPED_NATIVE_ADDRESS };
}

export async function GET() {
  try {
    // Load configuration
    const appConfig = loadConfig();
    // the public RPC URL: it also goes to the browser through the DEX settings
    const RPC_URL =
      appConfig.network?.rpcUrl || appConfig.web3Provider?.url || 'http://localhost:8545';

    // The chain's coin with the icon config.json gives it
    const nativeToken = getNativeToken({
      ...appConfig.currency,
      icon: tokenLogoUrl(null) ?? undefined,
    });

    // Get tokens that have pairs (also returns wrapped native address)
    const { tokens: tokensWithPairs, wrappedNativeAddress } = await getTokensWithPairs(appConfig);

    if (tokensWithPairs.size === 0) {
      // If no pairs found, return only native token as fallback
      return NextResponse.json({
        tokens: [nativeToken],
        total: 1,
        message: 'No pairs found in DEX',
      });
    }
    await connectDB();
    const db = tryGetDb();

    const resultTokens: DexToken[] = [];

    // Always add native token if wrapped native has pairs
    if (
      tokensWithPairs.has('0x0000000000000000000000000000000000000000') ||
      tokensWithPairs.has(wrappedNativeAddress)
    ) {
      resultTokens.push(nativeToken);
    }

    // Don't show wrapped native - users interact with native directly and
    // the router automatically wraps/unwraps as needed

    if (db) {
      // Get token info from database for tokens that have pairs
      // Exclude wrapped native (we show native instead) and blacklisted tokens
      const pairTokenAddresses = Array.from(tokensWithPairs).filter(
        (addr) =>
          addr !== '0x0000000000000000000000000000000000000000' &&
          addr !== wrappedNativeAddress &&
          !isBlacklisted(addr)
      );

      if (pairTokenAddresses.length > 0) {
        // Get tokens from tokens collection
        const dbTokens = await db
          .collection('tokens')
          .find({
            address: { $in: pairTokenAddresses },
          })
          .toArray();

        for (const token of dbTokens) {
          // the icon config.json gives the contract, else the token's own logo as stored
          const logoURI = tokenLogoUrl(token.address, token.logoUrl) ?? undefined;
          // Use decimals from DB, only default to 18 if undefined/null (not if 0)
          const decimals =
            token.decimals !== undefined && token.decimals !== null ? token.decimals : 18;
          resultTokens.push({
            address: token.address as `0x${string}`,
            name: token.name || 'Unknown Token',
            symbol: token.symbol || '???',
            decimals,
            logoURI,
            verified: token.verified || false,
            holders: token.holders || 0,
          });
        }

        // For tokens in pairs but not in DB, fetch info from blockchain
        const tokensNotInDb = pairTokenAddresses.filter(
          (addr) => !dbTokens.some((t) => t.address.toLowerCase() === addr.toLowerCase())
        );

        if (tokensNotInDb.length > 0) {
          // Fetch token info from blockchain in parallel
          const tokenInfoPromises = tokensNotInDb.map(async (addr) => {
            try {
              const tokenContract = {
                abi: ERC20_ABI as readonly unknown[],
                address: addr as string,
              };
              const [name, symbol, decimals, logoUrl] = await Promise.all([
                callContract(tokenContract.abi, tokenContract.address, 'name', []).catch(
                  () => 'Unknown Token'
                ),
                callContract(tokenContract.abi, tokenContract.address, 'symbol', []).catch(
                  () => '???'
                ),
                callContract(tokenContract.abi, tokenContract.address, 'decimals', []).catch(
                  () => 18
                ),
                callContract(tokenContract.abi, tokenContract.address, 'logoUrl', []).catch(
                  () => ''
                ),
              ]);
              return {
                address: addr as `0x${string}`,
                name: String(name),
                symbol: String(symbol),
                decimals: Number(decimals),
                // the icon config.json gives the contract, else the logo the token names itself
                logoURI:
                  tokenLogoUrl(addr, typeof logoUrl === 'string' ? logoUrl : null) ?? undefined,
              };
            } catch (err) {
              console.error(`Error fetching token info for ${addr}:`, err);
              return {
                address: addr as `0x${string}`,
                name: 'Unknown Token',
                symbol: '???',
                decimals: 18,
              };
            }
          });

          const tokenInfoResults = await Promise.all(tokenInfoPromises);
          for (const tokenInfo of tokenInfoResults) {
            resultTokens.push(tokenInfo);
          }
        }
      }
    }

    return NextResponse.json({
      tokens: resultTokens,
      total: resultTokens.length,
      pairsCount: tokensWithPairs.size,
    });
  } catch (error) {
    console.error('Error fetching DEX tokens:', error);
    // Return empty list on error
    return NextResponse.json({
      tokens: [],
      total: 0,
      error: 'Failed to fetch tokens',
    });
  }
}
