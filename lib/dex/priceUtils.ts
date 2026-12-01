/**
 * The DEX's contract addresses from the configuration. Prices, USD values and the other market
 * data are worked out in lib/dex/market.ts.
 */

import { configuredAddress } from './native-price';
import { loadConfig } from '@/lib/config';

type DexConfigLike = {
  factory?: string;
  router?: string;
  masterChef?: string | { address?: string };
  wrappedNative?: { address?: string; symbol?: string };
  rewardToken?: { address?: string; symbol?: string };
  tokens?: Record<string, { address?: string; symbol?: string } | undefined>;
  lpTokens?: Record<string, { address?: string; token0?: string; token1?: string } | undefined>;
};

/** A written address in lower case; '' when it is left out, malformed or the zero placeholder. */
const address = (value: unknown): string => configuredAddress(value) ?? '';

/**
 * Contract addresses of the DEX, from config.json (`dex`, `currency.priceApi.dex`, `dexInfo`).
 * They used to be hardcoded VirBiCoin addresses, which a change of the configuration did not
 * reach. A pair is found by its address in the price settings or by the token symbols of a
 * `dex.lpTokens` entry. Missing entries are '' (nothing matches them).
 */
export function dexAddresses(source: unknown = loadConfig()) {
  const config = source as {
    dex?: DexConfigLike;
    currency?: { priceApi?: { dex?: { pairAddress?: string; stablecoinAddress?: string } } };
    dexInfo?: { stablePoolAddress?: string };
  };
  const dex = config.dex ?? {};
  const priceDex = config.currency?.priceApi?.dex ?? {};
  const stable = Object.values(dex.tokens ?? {}).find(
    (token) => token?.symbol && STABLECOIN_SYMBOLS.has(token.symbol.toUpperCase())
  );
  const pairOf = (a?: string, b?: string): string => {
    if (!a || !b) return '';
    const want = new Set([a.toUpperCase(), b.toUpperCase()]);
    const pair = Object.values(dex.lpTokens ?? {}).find(
      (lp) =>
        lp?.token0 &&
        lp?.token1 &&
        want.has(lp.token0.toUpperCase()) &&
        want.has(lp.token1.toUpperCase()) &&
        lp.token0.toUpperCase() !== lp.token1.toUpperCase()
    );
    return address(pair?.address);
  };
  const wrappedNative = address(dex.wrappedNative?.address);
  const stablecoin = address(priceDex.stablecoinAddress) || address(stable?.address);
  const secondary = address(dex.rewardToken?.address);
  const nativeStablePair =
    address(priceDex.pairAddress) ||
    address(config.dexInfo?.stablePoolAddress) ||
    pairOf(dex.wrappedNative?.symbol, stable?.symbol);
  const nativeSecondaryPair = pairOf(dex.wrappedNative?.symbol, dex.rewardToken?.symbol);
  const masterChef = address(
    typeof dex.masterChef === 'string' ? dex.masterChef : dex.masterChef?.address
  );
  return {
    WRAPPED_NATIVE: wrappedNative,
    STABLECOIN: stablecoin,
    SECONDARY: secondary,
    NATIVE_STABLECOIN_PAIR: nativeStablePair,
    NATIVE_SECONDARY_PAIR: nativeSecondaryPair,
    MASTERCHEF: masterChef,
    FACTORY: address(dex.factory),
    ROUTER: address(dex.router),
    // Native token (zero address)
    NATIVE: '0x0000000000000000000000000000000000000000',
  };
}

// Known stablecoin symbols
export const STABLECOIN_SYMBOLS = new Set(['USDT', 'USDC', 'DAI', 'BUSD']);

/**
 * dexAddresses() of the settings in force, worked out on each use: part of them come from the
 * chain once the server has started (lib/dex/cache-service.ts) and are read again every ten
 * minutes, so a copy taken when this module loads could stay empty.
 */
export const ADDRESSES = new Proxy({} as ReturnType<typeof dexAddresses>, {
  get: (_target, key) => dexAddresses()[key as keyof ReturnType<typeof dexAddresses>],
});
