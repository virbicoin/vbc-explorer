import { NextResponse } from 'next/server';
import { formatUnits } from 'viem';
import { callContract } from '@/lib/web3/provider';
import { loadConfig, getNetworkName } from '@/lib/config';
import { getCachedTokenInfo, getWrappedNativeAddress } from '@/lib/dex/cache-service';
import { ADDRESSES } from '@/lib/dex/priceUtils';
import {
  displaySymbol,
  marketSnapshot,
  POOL_FEE_PERCENT,
  poolWindows,
  tokenUsd,
  tradedUsd,
  type MarketPool,
} from '@/lib/dex/market';
import { logger } from '@/lib/logger';
import { measuredBlockTime } from '@/lib/stats';

/**
 * DefiLlama Pools API (DefiLlama yields format, https://yields.llama.fi/pools): the listed pools
 * with their TVL, trading-fee APY of the last 24 hours, farming APY from the MasterChef, and their
 * 1-day and 7-day volume (lib/dex/market.ts). A pool without a USD value is not listed. Until
 * 2026-12 the 7-day volume was the 1-day volume times 7 and the farm's reward token was priced at
 * the native coin's price.
 *
 * GET /api/dex/defillama/pools
 */

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const MASTERCHEF_ABI = [
  'function rewardPerBlock() view returns (uint256)',
  'function totalAllocPoint() view returns (uint256)',
  'function poolInfo(uint256) view returns (address lpToken, uint256 allocPoint, uint256 lastRewardBlock, uint256 accRewardPerShare, uint256 totalStaked)',
  'function poolLength() view returns (uint256)',
];

/** Uniswap V2 liquidity tokens have 18 decimals. */
const LP_DECIMALS = 18;
const SECONDS_PER_YEAR = 31_536_000;

/** The MasterChef's farms: LP token → its share of the rewards and the LP staked in it. */
async function farms(masterChef: string) {
  const result = new Map<string, { share: number; staked: bigint }>();
  const [totalAllocPoint, poolLength] = await Promise.all([
    callContract(MASTERCHEF_ABI, masterChef, 'totalAllocPoint'),
    callContract(MASTERCHEF_ABI, masterChef, 'poolLength'),
  ]);
  if (Number(totalAllocPoint) === 0) return result;
  for (let pid = 0; pid < Number(poolLength); pid++) {
    const info = await callContract(MASTERCHEF_ABI, masterChef, 'poolInfo', [BigInt(pid)]);
    result.set(String(info.lpToken).toLowerCase(), {
      share: Number(info.allocPoint) / Number(totalAllocPoint),
      staked: BigInt(info.totalStaked),
    });
  }
  return result;
}

interface Pool {
  pool: string;
  chain: string;
  project: string;
  symbol: string;
  tvlUsd: number;
  apyBase: number;
  apyReward: number | null;
  apy: number | null;
  rewardTokens: string[];
  underlyingTokens: string[];
  poolMeta?: string;
  volumeUsd1d: number;
  volumeUsd7d: number | null;
}

export async function GET() {
  try {
    const config = loadConfig();
    const chainName = getNetworkName();
    const now = Math.floor(Date.now() / 1000);
    const wrapped = getWrappedNativeAddress();
    const snapshot = await marketSnapshot();
    const listed = snapshot.pools.filter((pool) => pool.tvlUsd !== null && pool.tvlUsd > 0);

    // the farm rewards: per block, in USD (null when the reward token has no price)
    const reward = ADDRESSES.SECONDARY;
    let rewardFarms = new Map<string, { share: number; staked: bigint }>();
    let rewardPerYearUsd: number | null = null;
    if (ADDRESSES.MASTERCHEF && reward) {
      try {
        const [perBlock, rewardToken, rewardUsd] = await Promise.all([
          callContract(MASTERCHEF_ABI, ADDRESSES.MASTERCHEF, 'rewardPerBlock'),
          getCachedTokenInfo(reward),
          tokenUsd(reward),
        ]);
        rewardFarms = await farms(ADDRESSES.MASTERCHEF);
        // config.json's block time, else the one measured on the stored chain
        const blockTime = config.network?.blockTime ?? (await measuredBlockTime());
        if (rewardToken && rewardUsd !== null && blockTime) {
          rewardPerYearUsd =
            Number(formatUnits(BigInt(perBlock), rewardToken.decimals)) *
            (SECONDS_PER_YEAR / blockTime) *
            rewardUsd;
        }
      } catch (error) {
        logger.warn('Could not read the farms', { error: error });
      }
    }

    const apyReward = (pool: MarketPool): number | null => {
      const farm = rewardFarms.get(pool.address);
      if (!farm || farm.share === 0) return 0;
      if (rewardPerYearUsd === null || pool.totalSupply === 0n || farm.staked === 0n) return null;
      const stakedUsd =
        (Number(formatUnits(farm.staked, LP_DECIMALS)) /
          Number(formatUnits(pool.totalSupply, LP_DECIMALS))) *
        pool.tvlUsd!;
      return stakedUsd > 0 ? ((rewardPerYearUsd * farm.share) / stakedUsd) * 100 : null;
    };

    const data: Pool[] = await Promise.all(
      listed.map(async (pool) => {
        const [windows, week] = await Promise.all([
          poolWindows(pool, now),
          tradedUsd(pool, now - 7 * 86_400),
        ]);
        const volumeUsd1d = windows.h24.volumeUsd ?? 0;
        const apyBase = ((volumeUsd1d * POOL_FEE_PERCENT) / 100) * 365 * (100 / pool.tvlUsd!);
        const rewardApy = apyReward(pool);
        const [base, quote] =
          pool.token0.address === wrapped ? [pool.token1, pool.token0] : [pool.token0, pool.token1];
        return {
          pool: `${chainName.toLowerCase()}-${pool.address}`,
          chain: chainName,
          project: `${chainName} DEX`,
          symbol: `${displaySymbol(base)}/${displaySymbol(quote)}`,
          tvlUsd: pool.tvlUsd!,
          apyBase,
          apyReward: rewardApy,
          apy: rewardApy === null ? null : apyBase + rewardApy,
          rewardTokens: reward ? [reward] : [],
          underlyingTokens: [base.address, quote.address],
          poolMeta: undefined,
          volumeUsd1d,
          volumeUsd7d: week,
        };
      })
    );

    return NextResponse.json(
      { status: 'ok', data },
      {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Cache-Control': 'public, max-age=300', // 5 minute cache
        },
      }
    );
  } catch (error) {
    logger.error('DefiLlama pools API error:', { error: error });
    return NextResponse.json({ status: 'error', data: [] }, { status: 500 });
  }
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}
