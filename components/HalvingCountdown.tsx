'use client';

import { useState, useEffect, useMemo } from 'react';
import { ArrowTrendingDownIcon } from '@heroicons/react/24/outline';
import {
  formatCoins,
  getNextRewardChange,
  parseRewardSchedule,
  blockRewardWei,
  type RewardScheduleConfig,
} from '@/lib/reward-schedule';

const pad2 = (value: number): string => String(value).padStart(2, '0');

interface TimerUnitsProps {
  days: string;
  hours: string;
  minutes: string;
  seconds: string;
}

function TimerUnits({ days, hours, minutes, seconds }: TimerUnitsProps) {
  const units = [
    { value: days, label: 'Days' },
    { value: hours, label: 'Hrs' },
    { value: minutes, label: 'Min' },
    { value: seconds, label: 'Sec' },
  ];
  return (
    <div className="grid grid-cols-4 gap-2 sm:gap-3">
      {units.map((unit) => (
        <div key={unit.label} className="text-center p-3 bg-gray-700/50 rounded-lg min-w-16">
          <div className="text-2xl font-bold text-teal-400 tabular-nums">{unit.value}</div>
          <div className="text-xs text-gray-400 mt-1 uppercase tracking-wide">{unit.label}</div>
        </div>
      ))}
    </div>
  );
}

interface CountdownTimerProps {
  blocksRemaining: number;
  blockTime: number;
}

// Mounted with key={latestBlock} so the countdown re-anchors to the wall clock
// each time a new block arrives (state initializers run once per mount).
function CountdownTimer({ blocksRemaining, blockTime }: CountdownTimerProps) {
  const [targetTime] = useState<number>(() => Date.now() + blocksRemaining * blockTime * 1000);
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const remainingSec = Math.max(0, Math.floor((targetTime - now) / 1000));
  const estimatedDate = new Date(targetTime).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  return (
    <div className="flex flex-col items-center gap-2 lg:items-end">
      <TimerUnits
        days={pad2(Math.floor(remainingSec / 86400))}
        hours={pad2(Math.floor((remainingSec % 86400) / 3600))}
        minutes={pad2(Math.floor((remainingSec % 3600) / 60))}
        seconds={pad2(remainingSec % 60)}
      />
      <div className="text-xs text-gray-400">Est. {estimatedDate}</div>
    </div>
  );
}

interface HalvingCountdownProps {
  latestBlock?: number;
  /**
   * Seconds per block for the time left (config.json's `network.blockTime`, else measured over the
   * last 200,000 stored blocks: /api/config/client). Without one no time is shown, only the blocks.
   */
  blockTime?: number | null;
  /** config.json `rewards` (from /api/config/client); null or missing = Ethereum's schedule */
  rewards?: RewardScheduleConfig | null;
  /** Native currency symbol from config.json */
  symbol?: string;
}

/** Countdown to the next block where the block reward changes, from the configured schedule. */
export default function HalvingCountdown({
  latestBlock,
  blockTime,
  rewards,
  symbol = '',
}: HalvingCountdownProps) {
  const schedule = useMemo(() => {
    try {
      return parseRewardSchedule(rewards);
    } catch {
      return null; // the server logs the configuration error
    }
  }, [rewards]);
  const hasBlock = schedule !== null && typeof latestBlock === 'number' && latestBlock > 0;
  const currentReward = hasBlock ? formatCoins(blockRewardWei(schedule, latestBlock)) : null;
  const change = hasBlock ? getNextRewardChange(schedule, latestBlock) : null;
  const nextBlock = change?.block ?? null;
  const noFurtherChange = hasBlock && change === null;
  const unit = symbol ? ` ${symbol}` : '';

  // A proof-of-work chain has no fixed block time: none known, no time (until 2026-12 an unknown
  // one was taken as 12 s)
  const secondsPerBlock = typeof blockTime === 'number' && blockTime > 0 ? blockTime : null;

  const blocksRemaining = hasBlock && nextBlock !== null ? nextBlock - latestBlock : null;
  const progress =
    hasBlock && change !== null
      ? Math.min(
          100,
          Math.max(
            0,
            ((latestBlock - change.periodStart) / (change.block - change.periodStart)) * 100
          )
        )
      : null;

  return (
    <div className="bg-gray-800 rounded-lg border border-gray-700 p-6">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
        {/* Reward transition */}
        <div className="flex items-center gap-3">
          <ArrowTrendingDownIcon className="w-8 h-8 text-teal-400" />
          <div>
            <div className="text-gray-400 text-sm">Block Reward</div>
            <div className="text-2xl font-bold flex items-center gap-2">
              {currentReward !== null ? (
                change === null ? (
                  <span className="text-teal-400">
                    {currentReward}
                    {unit}
                  </span>
                ) : (
                  <>
                    <span className="text-gray-100">
                      {currentReward}
                      {unit}
                    </span>
                    <span className="text-gray-500">→</span>
                    <span className="text-teal-400">
                      {formatCoins(change.nextReward)}
                      {unit}
                    </span>
                  </>
                )
              ) : (
                <span className="text-gray-100">N/A</span>
              )}
            </div>
            {change !== null && (
              <div className="text-xs text-gray-400 mt-1">
                Next change: {change.name ? `${change.name} fork at block` : 'block'}{' '}
                {change.block.toLocaleString()}
              </div>
            )}
          </div>
        </div>

        {/* Countdown timer */}
        {noFurtherChange ? (
          <div className="text-lg font-semibold text-gray-400">
            No further reward change scheduled
          </div>
        ) : blocksRemaining !== null && hasBlock && secondsPerBlock !== null ? (
          <CountdownTimer
            key={`${latestBlock}-${secondsPerBlock}`}
            blocksRemaining={blocksRemaining}
            blockTime={secondsPerBlock}
          />
        ) : (
          <TimerUnits days="--" hours="--" minutes="--" seconds="--" />
        )}
      </div>

      {/* Progress bar */}
      {!noFurtherChange && (
        <div className="mt-6">
          <div className="w-full bg-gray-700 rounded-full h-2 overflow-hidden">
            <div
              className="bg-gradient-to-r from-blue-500 to-teal-400 h-2 rounded-full transition-all duration-300"
              style={{ width: `${progress !== null ? progress.toFixed(2) : 0}%` }}
            ></div>
          </div>
          <div className="mt-2 flex flex-col gap-1 text-xs text-gray-400 sm:flex-row sm:items-center sm:justify-between">
            <span>
              {hasBlock && nextBlock !== null
                ? `Block ${latestBlock.toLocaleString()} / ${nextBlock.toLocaleString()}`
                : 'N/A'}
              {progress !== null && ` (${progress.toFixed(1)}%)`}
            </span>
            <span>
              {blocksRemaining !== null && `${blocksRemaining.toLocaleString()} blocks remaining`}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
