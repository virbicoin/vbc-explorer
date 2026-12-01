/**
 * The GeckoTerminal API v2 shapes of the DEX's pools and tokens (app/api/dex/geckoterminal/*),
 * made from the market data of lib/dex/market.ts. A value that data does not give is null.
 */
import { NextResponse } from 'next/server';
import { getNetworkSlug } from '@/lib/config';
import { calculateTotalSupply } from '@/lib/supply';
import { callContract } from '@/lib/web3/provider';
import { getTokenLogos, type TokenInfo } from './cache-service';
import {
  displayName,
  displaySymbol,
  marketSnapshot,
  POOL_FEE_PERCENT,
  contractCreatedAt,
  poolWindows,
  tokenUsd,
  WINDOWS,
  type MarketPool,
  type WindowFigures,
  type WindowKey,
} from './market';
import { ADDRESSES } from './priceUtils';

export const API_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept, Content-Type',
  'Cache-Control': 'public, max-age=30',
  'X-API-Version': '20230203',
};

/** GeckoTerminal's error shape. */
export function errorResponse(status: number, title: string) {
  return NextResponse.json(
    { errors: [{ status: String(status), title }] },
    { status, headers: API_HEADERS }
  );
}

export function optionsResponse() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Accept, Content-Type',
    },
  });
}

/** A `page` parameter of 1 to 100 (GeckoTerminal lists 10 pools a page). */
export function pageParam(searchParams: URLSearchParams): number {
  const page = parseInt(searchParams.get('page') || '1', 10);
  return Math.max(1, Math.min(Number.isNaN(page) ? 1 : page, 100));
}

const text = (value: number | null | undefined): string | null =>
  value === null || value === undefined || !Number.isFinite(value) ? null : value.toString();
const fixed = (value: number | null | undefined): string | null =>
  value === null || value === undefined || !Number.isFinite(value) ? null : value.toFixed(2);

/** The base side: the native coin when the pool has it, else token0. */
export const baseSide = (pool: MarketPool): 0 | 1 =>
  pool.token1.address === ADDRESSES.WRAPPED_NATIVE &&
  pool.token0.address !== ADDRESSES.WRAPPED_NATIVE
    ? 1
    : 0;

/** The base token's figures over a period: buys are trades in which the trader got the base. */
function baseFigures(figures: WindowFigures, base: 0 | 1) {
  return base === 0
    ? {
        buys: figures.buys0,
        sells: figures.sells0,
        buyers: figures.buyers0,
        sellers: figures.sellers0,
        change: figures.usdChange0,
      }
    : {
        buys: figures.sells0,
        sells: figures.buys0,
        buyers: figures.sellers0,
        sellers: figures.buyers0,
        change: figures.usdChange1,
      };
}

/** Total supply of a token in whole units: the coin's own supply for the wrapped native coin. */
async function totalSupplyOf(
  token: TokenInfo
): Promise<{ raw: string | null; units: number | null }> {
  try {
    if (token.address === ADDRESSES.WRAPPED_NATIVE) {
      const units = await calculateTotalSupply();
      return { raw: null, units };
    }
    const raw = BigInt(
      await callContract(
        ['function totalSupply() view returns (uint256)'],
        token.address,
        'totalSupply'
      )
    );
    return { raw: raw.toString(), units: Number(raw) / 10 ** token.decimals };
  } catch {
    return { raw: null, units: null };
  }
}

/** A GeckoTerminal pool resource. */
export async function geckoPool(pool: MarketPool, nativeUsd: number | null) {
  const [windows, createdAt] = await Promise.all([
    poolWindows(pool),
    contractCreatedAt(pool.address),
  ]);
  const slug = getNetworkSlug();
  const base = baseSide(pool);
  const [baseToken, quoteToken] =
    base === 0 ? [pool.token0, pool.token1] : [pool.token1, pool.token0];
  const [baseUsd, quoteUsd] = base === 0 ? [pool.usd0, pool.usd1] : [pool.usd1, pool.usd0];
  const rate = pool.price === null ? null : base === 0 ? pool.price : 1 / pool.price;
  const perWindow = <T>(pick: (figures: WindowFigures) => T) =>
    Object.fromEntries(
      (Object.keys(WINDOWS) as WindowKey[]).map((key) => [key, pick(windows[key])])
    ) as Record<WindowKey, T>;
  return {
    id: `${slug}_${pool.address}`,
    type: 'pool',
    attributes: {
      name: `${displaySymbol(baseToken)}/${displaySymbol(quoteToken)}`,
      pool_name: null,
      address: pool.address,
      base_token_price_usd: text(baseUsd),
      quote_token_price_usd: text(quoteUsd),
      base_token_price_native_currency:
        baseUsd !== null && nativeUsd ? text(baseUsd / nativeUsd) : null,
      quote_token_price_native_currency:
        quoteUsd !== null && nativeUsd ? text(quoteUsd / nativeUsd) : null,
      base_token_price_quote_token: text(rate),
      quote_token_price_base_token: rate ? text(1 / rate) : null,
      pool_created_at: createdAt === null ? null : new Date(createdAt * 1000).toISOString(),
      reserve_in_usd: fixed(pool.tvlUsd),
      fdv_usd: null as string | null,
      market_cap_usd: null,
      locked_liquidity_percentage: null,
      pool_fee_percentage: String(POOL_FEE_PERCENT),
      price_change_percentage: perWindow((figures) => fixed(baseFigures(figures, base).change)),
      transactions: perWindow((figures) => {
        const { buys, sells, buyers, sellers } = baseFigures(figures, base);
        return { buys, sells, buyers, sellers };
      }),
      volume_usd: perWindow((figures) => fixed(figures.volumeUsd)),
    },
    relationships: {
      base_token: { data: { id: `${slug}_${baseToken.address}`, type: 'token' } },
      quote_token: { data: { id: `${slug}_${quoteToken.address}`, type: 'token' } },
      dex: { data: { id: `${slug}_dex`, type: 'dex' } },
    },
  };
}

/** The listed pools as GeckoTerminal pools, with their 24-hour volume for sorting. */
export async function geckoPools(pools?: MarketPool[]) {
  const snapshot = await marketSnapshot();
  const list = (pools ?? snapshot.pools).filter((pool) => pool.price !== null);
  return Promise.all(list.map((pool) => geckoPool(pool, snapshot.nativeUsd)));
}

/** A GeckoTerminal token resource: its price, supply, liquidity and 24-hour volume on the DEX. */
export async function geckoToken(token: TokenInfo) {
  const snapshot = await marketSnapshot();
  const slug = getNetworkSlug();
  const pools = snapshot.pools
    .filter(
      (pool) => pool.token0.address === token.address || pool.token1.address === token.address
    )
    .sort((a, b) => (b.tvlUsd ?? 0) - (a.tvlUsd ?? 0));
  const [priceUsd, supply, logos, windows] = await Promise.all([
    tokenUsd(token.address),
    totalSupplyOf(token),
    getTokenLogos([token.address]),
    Promise.all(pools.map((pool) => poolWindows(pool))),
  ]);
  const priced = pools.filter((pool) => pool.tvlUsd !== null);
  const counted = windows.filter((figures) => figures.h24.volumeUsd !== null);
  return {
    id: `${slug}_${token.address}`,
    type: 'token',
    attributes: {
      address: token.address,
      name: displayName(token),
      symbol: displaySymbol(token),
      decimals: token.decimals,
      image_url: logos.get(token.address) ?? null,
      coingecko_coin_id: null,
      websites: [],
      description: null,
      gt_score: null,
      discord_url: null,
      telegram_handle: null,
      twitter_handle: null,
      total_supply: supply.raw,
      price_usd: text(priceUsd),
      fdv_usd: priceUsd !== null && supply.units !== null ? fixed(supply.units * priceUsd) : null,
      // the token's side of each pool: half the pool's value
      total_reserve_in_usd:
        priced.length > 0 ? fixed(priced.reduce((sum, pool) => sum + pool.tvlUsd! / 2, 0)) : null,
      volume_usd: {
        h24:
          counted.length > 0
            ? fixed(counted.reduce((sum, figures) => sum + figures.h24.volumeUsd!, 0))
            : null,
      },
      market_cap_usd: null,
    },
    relationships: {
      top_pools: {
        data: pools.slice(0, 10).map((pool) => ({ id: `${slug}_${pool.address}`, type: 'pool' })),
      },
    },
  };
}
