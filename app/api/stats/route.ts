import { NextResponse } from 'next/server';
import { getChainStats } from '@/lib/stats';
import { getGasUnitServer } from '@/lib/config';
import { enforceRateLimit } from '@/lib/security/rate-limits';
import { logger } from '@/lib/logger';

/**
 * The chain figures of the home page and /stats (lib/stats.ts, read at most once a minute).
 * `?enhanced=true` adds the gas price with its unit. A figure the database cannot give is null.
 * Until 2026-12 the first answer after a start had `activeMiners: 0` (worked out afterwards in
 * the background), and a slow read answered zeros for every figure.
 */
export async function GET(request: Request) {
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;

  const enhanced = new URL(request.url).searchParams.get('enhanced') === 'true';
  try {
    const stats = await getChainStats();
    if (!enhanced) return NextResponse.json(stats);
    const gasUnit = getGasUnitServer();
    return NextResponse.json({
      latestBlock: stats.latestBlock,
      avgBlockTime: stats.avgBlockTime,
      networkHashrate: stats.networkHashrate,
      networkDifficulty: stats.networkDifficulty,
      isConnected: stats.isConnected,
      totalTransactions: stats.totalTransactions,
      avgGasPrice: stats.avgTransactionFee,
      avgTransactionFee:
        stats.avgTransactionFee === null ? null : `${stats.avgTransactionFee} ${gasUnit}`,
      activeMiners: stats.activeMiners,
      lastBlockTime: stats.lastBlockTime,
      lastBlockTimestamp: stats.lastBlockTimestamp,
    });
  } catch (error) {
    logger.error('[Stats] API error', { error });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'API error' },
      { status: 500 }
    );
  }
}
