// API endpoint to get DEX configuration dynamically from blockchain
import { NextResponse } from 'next/server';
import { fetchDexConfig, getNativeToken } from '@/lib/dex/contract-service';
import { loadConfig, tokenLogoUrl } from '@/lib/config';
import { getTokenLogos, setServerDexConfig } from '@/lib/dex/cache-service';
import { enforceRateLimit } from '@/lib/security/rate-limits';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const isZeroAddress = (address: unknown) =>
  typeof address !== 'string' || /^0x0{40}$/i.test(address);

// Helper to convert BigInt to string in objects
function serializeForJson(obj: unknown): unknown {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === 'bigint') return obj.toString();
  if (Array.isArray(obj)) return obj.map(serializeForJson);
  if (typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      result[key] = serializeForJson(value);
    }
    return result;
  }
  return obj;
}

export async function GET(request: Request) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;
  try {
    // Load configuration from config.json
    const appConfig = loadConfig();

    setServerDexConfig();

    const { searchParams } = new URL(request.url);
    const refresh = searchParams.get('refresh') === 'true';

    const fetched = await fetchDexConfig(refresh);
    // Never the zero address while the server knows the wrapped coin (lib/config.ts has it from
    // config.json or from the router, read at start)
    const knownWrapped = appConfig.dex?.wrappedNative?.address;
    const config =
      isZeroAddress(fetched.wrappedNative) && knownWrapped && !isZeroAddress(knownWrapped)
        ? { ...fetched, wrappedNative: knownWrapped as `0x${string}` }
        : fetched;

    // The chain's coin with the icon config.json gives it
    const nativeToken = getNativeToken({
      ...appConfig.currency,
      icon: tokenLogoUrl(null) ?? undefined,
    });

    // Get wrapped native token info from config or blockchain
    const wrappedNativeConfig = appConfig.dex?.wrappedNative;
    const wrappedNative = {
      address: config.wrappedNative,
      name: wrappedNativeConfig?.name || `Wrapped ${nativeToken.symbol}`,
      symbol: wrappedNativeConfig?.symbol || `W${nativeToken.symbol}`,
      decimals: wrappedNativeConfig?.decimals || 18,
    };

    // The farm pools' tokens with their logos, by contract address
    const logos = await getTokenLogos(
      config.pools.flatMap((pool) => [pool.token0.address, pool.token1.address])
    );
    const poolsWithLogos = config.pools.map((pool) => ({
      ...pool,
      token0: { ...pool.token0, logoURI: logos.get(pool.token0.address.toLowerCase()) },
      token1: { ...pool.token1, logoURI: logos.get(pool.token1.address.toLowerCase()) },
    }));

    // Build response with all DEX info
    const responseData = {
      success: true,
      data: {
        network: {
          chainId: config.chainId,
          rpcUrl: config.rpcUrl,
          explorer: config.explorer,
        },
        contracts: {
          router: config.router,
          factory: config.factory,
          wrappedNative: config.wrappedNative,
          masterChef: config.masterChef,
        },
        rewardToken: config.rewardToken,
        farming: {
          rewardPerBlock: config.rewardPerBlock,
          rewardPerBlockFormatted: config.rewardPerBlockFormatted,
          pools: poolsWithLogos,
        },
        tokens: {
          native: nativeToken,
          wrappedNative,
          reward: config.rewardToken,
        },
        currency: appConfig.currency,
        lastUpdated: config.lastUpdated,
      },
    };

    return NextResponse.json(serializeForJson(responseData));
  } catch (error) {
    console.error('Error fetching DEX config:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to fetch DEX configuration',
        message: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    );
  }
}
