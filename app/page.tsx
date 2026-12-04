'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/Link';
import {
  CubeIcon,
  ArrowPathIcon,
  ClockIcon,
  ChartBarIcon,
  GlobeAltIcon,
  CalendarIcon,
  UserGroupIcon,
  FireIcon,
} from '@heroicons/react/24/outline';
import { formatVBC, initializeCurrency } from '../lib/bigint-utils';
import Image from 'next/image';
import AddNetworkButton from './components/AddNetworkButton';
import { useNewBlocks } from '@/hooks/useNewBlocks';

interface Config {
  miners: Record<string, string>;
  networkName?: string;
  currencySymbol?: string;
}

/** The figures of /api/stats; one the server does not have is null (shown as "--"). */
interface StatsData {
  latestBlock: number | null;
  avgBlockTime: string | null;
  networkHashrate: string | null;
  networkDifficulty: string | null;
  isConnected: boolean;
  totalTransactions: number | null;
  avgGasPrice?: string | null;
  activeMiners?: number | null;
  lastBlockTimestamp?: number | null;
  avgTransactionFee?: string | null;
  lastBlockTime?: string | null;
}

interface GasStats {
  slow: string;
  standard: string;
  fast: string;
  instant: string;
  baseFee?: string;
}

interface Block {
  number: number;
  hash: string;
  timestamp: number;
  miner: string;
}

interface Transaction {
  hash: string;
  from: string;
  to: string;
  value: string;
  timestamp: number;
  type?: string;
  action?: string;
}

const SummaryCard = ({
  title,
  value,
  sub,
  icon,
  isLive,
  trend,
}: {
  title: string;
  value: string;
  sub: string;
  icon?: React.ReactNode;
  isLive?: boolean;
  trend?: 'up' | 'down' | 'stable';
}) => (
  <div className="bg-gray-800 rounded-lg border border-gray-700 p-6 flex items-center gap-4 min-h-[140px] h-full transition-all duration-300 hover:shadow-lg hover:bg-gray-700/80 hover:border-gray-600">
    {icon && <div className="flex-shrink-0">{icon}</div>}
    <div className="space-y-2">
      <h3 className="text-lg font-semibold text-gray-300 mb-1">{title}</h3>
      <p className="text-2xl font-bold text-blue-500">{value}</p>
      {sub && (
        <div className="flex items-center gap-2">
          {isLive !== undefined && (
            <div className="flex items-center gap-1">
              <div
                className={`w-2 h-2 rounded-full ${
                  isLive ? 'bg-green-400 animate-pulse' : 'bg-red-400'
                }`}
              ></div>
              <span
                className={`text-xs font-medium ${
                  isLive ? 'text-green-400 animate-pulse' : 'text-red-400'
                }`}
              >
                {isLive ? 'LIVE' : 'OFFLINE'}
              </span>
            </div>
          )}
          {trend && (
            <div
              className={`text-xs font-medium ${
                trend === 'up'
                  ? 'text-green-400'
                  : trend === 'down'
                    ? 'text-red-400'
                    : 'text-gray-400'
              }`}
            >
              {trend === 'up' ? '↗' : trend === 'down' ? '↘' : '→'}
            </div>
          )}
          <p className="text-sm text-gray-400">{sub}</p>
        </div>
      )}
    </div>
  </div>
);

const BlockList = ({
  blocks,
  newBlockNumbers,
  now,
  config,
}: {
  blocks: Block[];
  newBlockNumbers: Set<number>;
  now: number;
  config: Config | null;
}) => (
  <div className="bg-gray-800 rounded-lg border border-gray-700 p-6 h-full flex flex-col">
    <div className="flex items-center justify-between mb-4">
      <div className="flex items-center gap-2">
        <CubeIcon className="w-6 h-6 text-green-400" />
        <h3 className="text-xl font-semibold text-gray-100">Latest Blocks</h3>
      </div>
      <Link href="/blocks" className="text-blue-400 hover:text-blue-300 text-sm transition-colors">
        View all →
      </Link>
    </div>
    <div className="space-y-2 flex-1">
      {Array.isArray(blocks) && blocks.length > 0 ? (
        blocks.map((block) => (
          <div
            key={block.number}
            className={`flex justify-between items-center p-2.5 bg-gray-700/50 rounded border border-gray-600/50 hover:bg-gray-700 transition-all duration-500 ${
              newBlockNumbers.has(block.number)
                ? 'new-block-animation !bg-green-500/20 !border-green-400/50 !shadow-lg !shadow-green-400/25'
                : ''
            }`}
          >
            <div className="flex items-center gap-3">
              <Link
                href={`/block/${block.number}`}
                className={`font-mono font-bold text-base hover:underline transition-colors ${
                  newBlockNumbers.has(block.number)
                    ? 'text-green-400 hover:text-green-300'
                    : 'text-blue-400 hover:text-blue-300'
                }`}
              >
                #{block.number}
              </Link>
              {block.number === 0 && (
                <span className="bg-yellow-600/20 text-yellow-400 text-xs font-bold px-1.5 py-0.5 rounded border border-yellow-600/50">
                  GENESIS
                </span>
              )}
            </div>
            <div className="flex-1 text-center">
              <Link
                href={`/block/${block.hash}`}
                className={`hover:text-blue-300 font-mono text-xs transition-colors ${
                  newBlockNumbers.has(block.number) ? 'text-green-400' : 'text-blue-400'
                }`}
                title={block.hash}
              >
                {block.hash.slice(0, 16)}...{block.hash.slice(-16)}
              </Link>
              <div className="text-xs text-gray-400">
                Mined by{' '}
                {(() => {
                  if (!block.miner) return 'Unknown';
                  if (config?.miners && Object.keys(config.miners).length > 0) {
                    const minerKey = Object.keys(config.miners).find(
                      (key) => key.toLowerCase() === block.miner.toLowerCase()
                    );
                    if (minerKey) {
                      return (
                        <Link
                          href={`/address/${block.miner}`}
                          className="text-blue-400 hover:text-blue-300 transition-colors hover:underline"
                        >
                          {config.miners[minerKey]}
                        </Link>
                      );
                    }
                  }
                  return (
                    <Link
                      href={`/address/${block.miner}`}
                      className="text-blue-400 hover:text-blue-300 transition-colors hover:underline"
                    >
                      {`${block.miner.slice(0, 6)}...${block.miner.slice(-4)}`}
                    </Link>
                  );
                })()}
              </div>
            </div>
            <div className="flex flex-col items-end gap-1">
              <div className="text-xs text-gray-400">
                <span className="flex gap-1 justify-end">
                  {block.timestamp ? (
                    <div className="flex items-center">
                      <ClockIcon className="w-4 h-4 text-gray-400 mr-1" />
                      <div>
                        <div className="text-xs text-gray-300">
                          {(() => {
                            const secondsAgo = Math.floor(now / 1000 - block.timestamp);
                            if (secondsAgo < 60) return `${secondsAgo}s ago`;
                            if (secondsAgo < 3600) return `${Math.floor(secondsAgo / 60)}m ago`;
                            if (secondsAgo < 86400) return `${Math.floor(secondsAgo / 3600)}h ago`;
                            return `${Math.floor(secondsAgo / 86400)}d ago`;
                          })()}
                        </div>
                        <div className="text-xs text-gray-500">
                          {new Date(block.timestamp * 1000).toLocaleString(undefined, {
                            timeZoneName: 'short',
                          }) || 'N/A'}
                        </div>
                      </div>
                    </div>
                  ) : (
                    'Unknown'
                  )}
                </span>
              </div>
            </div>
          </div>
        ))
      ) : (
        <div className="text-center py-8">
          <p className="text-gray-400">No blocks available</p>
        </div>
      )}
    </div>
  </div>
);

const TransactionList = ({
  transactions,
  newTransactionHashes,
  now,
}: {
  transactions: Transaction[];
  newTransactionHashes: Set<string>;
  now: number;
}) => {
  // Generate a MetaMask-style transaction type badge
  const getTransactionTypeBadge = (type?: string, action?: string) => {
    const typeConfig: Record<string, { bg: string; text: string; icon: string }> = {
      send: { bg: 'bg-red-100', text: 'text-red-700', icon: '↑' },
      receive: { bg: 'bg-green-100', text: 'text-green-700', icon: '↓' },
      token_transfer: { bg: 'bg-purple-100', text: 'text-purple-700', icon: '⇆' },
      nft_transfer: { bg: 'bg-pink-100', text: 'text-pink-700', icon: '🖼' },
      approve: { bg: 'bg-yellow-100', text: 'text-yellow-700', icon: '✓' },
      swap: { bg: 'bg-blue-100', text: 'text-blue-700', icon: '⇋' },
      liquidity: { bg: 'bg-cyan-100', text: 'text-cyan-700', icon: '💧' },
      stake: { bg: 'bg-orange-100', text: 'text-orange-700', icon: '📌' },
      unstake: { bg: 'bg-amber-100', text: 'text-amber-700', icon: '📤' },
      harvest: { bg: 'bg-lime-100', text: 'text-lime-700', icon: '🌾' },
      mint: { bg: 'bg-emerald-100', text: 'text-emerald-700', icon: '✨' },
      burn: { bg: 'bg-red-200', text: 'text-red-800', icon: '🔥' },
      contract_creation: { bg: 'bg-indigo-100', text: 'text-indigo-700', icon: '📄' },
      contract_interaction: { bg: 'bg-violet-100', text: 'text-violet-700', icon: '📝' },
      mining_reward: { bg: 'bg-yellow-100', text: 'text-yellow-700', icon: '⛏️' },
    };

    const config = typeConfig[type || 'contract_interaction'] || typeConfig.contract_interaction;
    const displayAction = action || type || 'Tx';

    return (
      <span
        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-xs font-medium ${config.bg} ${config.text}`}
      >
        <span>{config.icon}</span>
        <span className="hidden sm:inline">{displayAction}</span>
      </span>
    );
  };

  return (
    <div className="bg-gray-800 rounded-lg border border-gray-700 p-6 h-full flex flex-col">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <ArrowPathIcon className="w-6 h-6 text-blue-400" />
          <h3 className="text-xl font-semibold text-gray-100">Latest Transactions</h3>
        </div>
        <Link
          href="/transactions"
          className="text-blue-400 hover:text-blue-300 text-sm transition-colors"
        >
          View all →
        </Link>
      </div>
      <div className="space-y-2 flex-1">
        {Array.isArray(transactions) && transactions.length > 0 ? (
          transactions.map((tx) => (
            <div
              key={tx.hash}
              className={`flex justify-between items-center p-2.5 bg-gray-700/50 rounded border border-gray-600/50 hover:bg-gray-700 transition-all duration-500 ${
                newTransactionHashes.has(tx.hash)
                  ? 'new-block-animation !bg-green-500/20 !border-green-400/50 !shadow-lg !shadow-green-400/25'
                  : ''
              }`}
            >
              <div className="flex items-center gap-2">
                {getTransactionTypeBadge(tx.type, tx.action)}
                <Link
                  href={`/tx/${tx.hash}`}
                  className="font-mono font-bold text-sm text-blue-400 hover:text-blue-300 hover:underline transition-colors"
                  title={tx.hash}
                >
                  {tx.hash.slice(0, 10)}...{tx.hash.slice(-8)}
                </Link>
                <span className="text-sm text-green-400 font-bold">
                  {formatVBC(tx.value || '0')}
                </span>
              </div>
              <div className="flex-1 text-center">
                <div className="text-xs text-gray-400">
                  <div>
                    From:{' '}
                    {tx.from ? (
                      <Link
                        href={`/address/${tx.from}`}
                        className="text-blue-400 hover:text-blue-300 transition-colors hover:underline"
                      >
                        {`${tx.from.slice(0, 6)}...${tx.from.slice(-4)}`}
                      </Link>
                    ) : (
                      'Unknown'
                    )}
                  </div>
                  <div>
                    To:{' '}
                    {tx.to ? (
                      <Link
                        href={`/address/${tx.to}`}
                        className="text-blue-400 hover:text-blue-300 transition-colors hover:underline"
                      >
                        {`${tx.to.slice(0, 6)}...${tx.to.slice(-4)}`}
                      </Link>
                    ) : (
                      'Unknown'
                    )}
                  </div>
                </div>
              </div>
              <div className="flex flex-col items-end gap-1">
                <div className="text-xs text-gray-400">
                  <span className="flex gap-1 justify-end">
                    {tx.timestamp ? (
                      <div className="flex items-center">
                        <ClockIcon className="w-4 h-4 text-gray-400 mr-1" />
                        <div>
                          <div className="text-xs text-gray-300">
                            {(() => {
                              const secondsAgo = Math.floor(now / 1000 - tx.timestamp);
                              if (secondsAgo < 60) return `${secondsAgo}s ago`;
                              if (secondsAgo < 3600) return `${Math.floor(secondsAgo / 60)}m ago`;
                              if (secondsAgo < 86400)
                                return `${Math.floor(secondsAgo / 3600)}h ago`;
                              return `${Math.floor(secondsAgo / 86400)}d ago`;
                            })()}
                          </div>
                          <div className="text-xs text-gray-500">
                            {new Date(tx.timestamp * 1000).toLocaleString(undefined, {
                              timeZoneName: 'short',
                            }) || 'N/A'}
                          </div>
                        </div>
                      </div>
                    ) : (
                      'Unknown'
                    )}
                  </span>
                </div>
              </div>
            </div>
          ))
        ) : (
          <div className="text-center py-8">
            <p className="text-gray-400">No transactions available</p>
          </div>
        )}
      </div>
    </div>
  );
};

// Fetch helper with timeout
const fetchWithTimeout = async (url: string, timeout = 10000): Promise<Response> => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);
    return response;
  } catch (error) {
    clearTimeout(timeoutId);
    throw error;
  }
};

// Loading skeleton
const SkeletonCard = () => (
  <div className="bg-gray-800 rounded-lg border border-gray-700 p-6 flex items-center gap-4 min-h-[140px] h-full animate-pulse">
    <div className="flex-shrink-0 w-8 h-8 bg-gray-700 rounded"></div>
    <div className="space-y-2 flex-1">
      <div className="h-4 bg-gray-700 rounded w-24"></div>
      <div className="h-6 bg-gray-700 rounded w-32"></div>
      <div className="h-3 bg-gray-700 rounded w-20"></div>
    </div>
  </div>
);

const SkeletonList = ({ title }: { title: string }) => (
  <div className="bg-gray-800 rounded-lg border border-gray-700 p-6 h-full flex flex-col">
    <div className="flex items-center gap-2 mb-4">
      <div className="w-6 h-6 bg-gray-700 rounded animate-pulse"></div>
      <h3 className="text-xl font-semibold text-gray-100">{title}</h3>
    </div>
    <div className="space-y-2 flex-1">
      {[...Array(5)].map((_, i) => (
        <div
          key={i}
          className="flex justify-between items-center p-2.5 bg-gray-700/50 rounded border border-gray-600/50 animate-pulse"
        >
          <div className="h-4 bg-gray-600 rounded w-16"></div>
          <div className="h-4 bg-gray-600 rounded w-48"></div>
          <div className="h-4 bg-gray-600 rounded w-12"></div>
        </div>
      ))}
    </div>
  </div>
);

export default function Page() {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState('');
  const [stats, setStats] = useState<StatsData>({
    latestBlock: null,
    avgBlockTime: null,
    networkHashrate: null,
    networkDifficulty: null,
    isConnected: false,
    totalTransactions: null,
  });
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [newBlockNumbers, setNewBlockNumbers] = useState<Set<number>>(new Set());
  const [newTransactionHashes, setNewTransactionHashes] = useState<Set<string>>(new Set());
  // what the last read showed, to mark what is new in the next one (not rendered: refs)
  const lastTopBlock = useRef(0);
  const lastTopTransactionHash = useRef('');
  const initialLoad = useRef(true);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [now, setNow] = useState(() => Date.now());
  const [config, setConfig] = useState<Config | null>(null);
  const [gasStats, setGasStats] = useState<GasStats | null>(null);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      router.push(`/search?q=${encodeURIComponent(searchQuery.trim())}`);
    }
  };

  useEffect(() => {
    // Fetch config
    const fetchConfig = async () => {
      try {
        // Initialize currency conversion factors
        await initializeCurrency();

        // Fetch config from API
        const response = await fetch('/api/config/client');
        if (response.ok) {
          const configData = await response.json();
          setConfig({
            miners: configData.miners || {},
            networkName: configData.network?.name || configData.currency?.name || 'Network',
            currencySymbol: configData.currency?.symbol || 'ETH',
          });
        } else {
          // API failed, use empty miners config
          setConfig({ miners: {}, networkName: 'Network', currencySymbol: 'ETH' });
        }
      } catch (err) {
        console.error('Error loading config:', err);
        // Fallback to empty miners config
        setConfig({ miners: {}, networkName: 'Network', currencySymbol: 'ETH' });
      }
    };

    fetchConfig();
  }, []);

  // The newest blocks and transactions: read again when the node announces a block over its
  // WebSocket (hooks/useNewBlocks.ts), and on a timer (every 3 seconds without the WebSocket)
  const loadRealtime = useRef<() => Promise<number>>(async () => 0);
  const live = useNewBlocks(() => loadRealtime.current());
  useEffect(() => {
    /** Resolves to the newest block the page now shows. */
    const fetchRealtimeData = async (): Promise<number> => {
      try {
        const response = await fetchWithTimeout('/api/realtime', 5000);
        const realtimeData = await response.json();

        // Keep existing data when in loading or error state
        if (realtimeData.loading || realtimeData.error) {
          console.log('[Realtime] API returned loading/error state, keeping existing data');
          return 0;
        }

        // Update latestBlock and lastBlockTimestamp in real time
        if (realtimeData.latestBlock && realtimeData.latestBlock > 0) {
          const latestBlockTimestamp = realtimeData.blocks?.[0]?.timestamp || 0;
          setStats((prev) => ({
            ...prev,
            latestBlock: realtimeData.latestBlock,
            lastBlockTimestamp: latestBlockTimestamp,
          }));
        }

        // Check for new blocks to animate (only after initial load)
        const newTopBlock = realtimeData.blocks?.[0]?.number;

        const first = initialLoad.current;
        const previousTop = lastTopBlock.current;
        if (first) {
          if (newTopBlock) lastTopBlock.current = newTopBlock;
          initialLoad.current = false;
        } else if (newTopBlock && previousTop > 0 && newTopBlock > previousTop) {
          setNewBlockNumbers(new Set());
          const newBlocks =
            realtimeData.blocks?.filter((block: Block) => block.number > previousTop) || [];
          const newBlockNums = new Set<number>(newBlocks.map((block: Block) => block.number));
          setTimeout(() => setNewBlockNumbers(newBlockNums), 100);
          setTimeout(() => setNewBlockNumbers(new Set()), 3100);
          lastTopBlock.current = newTopBlock;
        }

        // Keep existing data when empty
        const blocksArray = Array.isArray(realtimeData.blocks)
          ? realtimeData.blocks.slice(0, 25)
          : [];
        if (blocksArray.length > 0) {
          setBlocks(blocksArray);
        }

        // Handle transactions (keep existing data when empty)
        const transactionsData = Array.isArray(realtimeData.transactions)
          ? realtimeData.transactions
          : [];
        const newTopTransactionHash = transactionsData[0]?.hash;

        const previousHash = lastTopTransactionHash.current;
        if (
          !first &&
          newTopTransactionHash &&
          previousHash &&
          newTopTransactionHash !== previousHash
        ) {
          setNewTransactionHashes(new Set());
          const newTransactions = transactionsData.filter(
            (tx: Transaction) => tx.hash !== previousHash
          );
          const newTransactionHashesSet = new Set<string>(
            newTransactions.map((tx: Transaction) => tx.hash)
          );
          setTimeout(() => setNewTransactionHashes(newTransactionHashesSet), 100);
          setTimeout(() => setNewTransactionHashes(new Set()), 3100);
        }
        if (newTopTransactionHash) lastTopTransactionHash.current = newTopTransactionHash;

        // Keep existing data when empty
        if (transactionsData.length > 0) {
          const transactionsArray = transactionsData.slice(0, 25);
          setTransactions(transactionsArray);
        }
        setIsLoading(false);
        return Number(realtimeData.latestBlock) || 0;
      } catch (error) {
        console.error('Error fetching realtime data:', error);
        setIsLoading(false);
        return 0;
      }
    };

    loadRealtime.current = fetchRealtimeData;
    fetchRealtimeData();
    // with the WebSocket the timer only covers an announcement that was missed
    const realtimeInterval = setInterval(fetchRealtimeData, live ? 15000 : 3000);

    return () => clearInterval(realtimeInterval);
  }, [live]);

  // Polling for stats data (every 30 seconds - less frequent since it's heavy)
  useEffect(() => {
    const fetchStatsData = async () => {
      try {
        const response = await fetchWithTimeout('/api/stats?enhanced=true', 10000);
        const statsData = await response.json();
        // Merge while excluding latestBlock (prefer the realtime API)
        setStats((prev) => ({
          ...statsData,
          latestBlock: prev.latestBlock ?? statsData.latestBlock,
        }));
      } catch (error) {
        console.error('Error fetching stats:', error);
      }
    };

    fetchStatsData();
    const statsInterval = setInterval(fetchStatsData, 30000); // Every 30 seconds

    return () => clearInterval(statsInterval);
  }, []);

  // Polling for gas stats data (every 15 seconds)
  useEffect(() => {
    const fetchGasStats = async () => {
      try {
        const response = await fetchWithTimeout('/api/stats/gas', 5000);
        if (response.ok) {
          const gasData = await response.json();
          setGasStats(gasData);
        }
      } catch (error) {
        console.error('Error fetching gas stats:', error);
      }
    };

    fetchGasStats();
    const gasInterval = setInterval(fetchGasStats, 15000); // Every 15 seconds

    return () => clearInterval(gasInterval);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <>
      <main className="container mx-auto px-4 py-8">
        {/* Unified Card: Blockchain Search + Add Network */}
        <div className="mb-8 bg-gray-800 border border-gray-700 rounded-lg shadow flex flex-col sm:flex-row items-center gap-6 sm:gap-8 p-4 sm:p-6">
          {/* Left: Title + Description + Search */}
          <div className="w-full sm:flex-1 min-w-[220px]">
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-4 mb-1">
              <div className="text-lg text-gray-100 font-bold">Blockchain Search</div>
              <div className="text-gray-400 text-sm">
                Search for blocks, transactions, or wallet addresses on the{' '}
                {config?.networkName || 'blockchain'} network
              </div>
            </div>
            <form
              onSubmit={handleSearch}
              className="flex gap-2 items-center bg-gray-800 rounded-lg px-2 sm:px-3 py-2 h-[44px] sm:h-[48px] shadow max-w-full w-full"
              style={{ marginBottom: 0 }}
            >
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search blocks, transactions, addresses..."
                className="flex-1 bg-gray-700 border border-gray-600 text-gray-200 rounded px-2 py-1 focus:border-blue-500 focus:outline-none text-sm h-8 max-w-full w-full"
                style={{ minWidth: 0 }}
              />
              <button
                type="submit"
                className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 rounded transition-colors text-sm h-8 border border-blue-700 min-w-[70px]"
                disabled={!searchQuery.trim()}
              >
                Search
              </button>
            </form>
          </div>
          {/* Right: Add Network Button */}
          <AddNetworkButton />
        </div>
        {/* Summary Cards */}
        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
          {isLoading ? (
            <>
              <SkeletonCard />
              <SkeletonCard />
              <SkeletonCard />
              <SkeletonCard />
            </>
          ) : (
            <>
              <SummaryCard
                title="Latest Block"
                value={stats.latestBlock === null ? '--' : stats.latestBlock.toLocaleString()}
                sub="Live updates"
                icon={<CubeIcon className="w-8 h-8 text-green-400" />}
                isLive={stats.isConnected}
              />
              <SummaryCard
                title="Average Block Time"
                value={stats.avgBlockTime === null ? '--' : `${stats.avgBlockTime}s`}
                sub="Last 100 blocks"
                icon={<ClockIcon className="w-8 h-8 text-yellow-400" />}
              />
              <SummaryCard
                title="Network Hashrate"
                value={stats.networkHashrate || 'N/A'}
                sub="Current mining power"
                icon={<GlobeAltIcon className="w-8 h-8 text-orange-400" />}
              />
              <SummaryCard
                title="Last Block Found"
                value={
                  stats.lastBlockTimestamp && stats.lastBlockTimestamp > 0
                    ? (() => {
                        const secondsAgo = Math.floor(now / 1000 - stats.lastBlockTimestamp);
                        if (secondsAgo < 0) return '0s ago';
                        if (secondsAgo < 60) return `${secondsAgo}s ago`;
                        if (secondsAgo < 3600) return `${Math.floor(secondsAgo / 60)}m ago`;
                        if (secondsAgo < 86400) return `${Math.floor(secondsAgo / 3600)}h ago`;
                        return `${Math.floor(secondsAgo / 86400)}d ago`;
                      })()
                    : stats.lastBlockTime || 'Unknown'
                }
                sub="Time since last block"
                icon={<CalendarIcon className="w-8 h-8 text-emerald-400" />}
              />
            </>
          )}
        </section>

        {/* Gas Tracker */}
        <section className="mb-8">
          <div className="bg-gray-800 rounded-lg border border-gray-700 p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <FireIcon className="w-6 h-6 text-orange-400" />
                <h3 className="text-xl font-semibold text-gray-100">Gas Tracker</h3>
                <span className="text-xs text-gray-500">gas prices of recent transactions</span>
              </div>
              <Link
                href="/stats"
                className="text-blue-400 hover:text-blue-300 text-sm transition-colors"
              >
                View all stats →
              </Link>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="text-center p-4 bg-gray-700/50 rounded-lg">
                <div className="text-gray-400 text-sm mb-2">🐢 Slow</div>
                <div className="text-xl font-bold text-gray-300">
                  {gasStats?.slow || stats.avgGasPrice || 'N/A'}
                </div>
                <div className="text-xs text-gray-500 mt-1">10th percentile</div>
              </div>
              <div className="text-center p-4 bg-gray-700/50 rounded-lg">
                <div className="text-gray-400 text-sm mb-2">🚗 Standard</div>
                <div className="text-xl font-bold text-blue-400">
                  {gasStats?.standard || stats.avgGasPrice || 'N/A'}
                </div>
                <div className="text-xs text-gray-500 mt-1">median</div>
              </div>
              <div className="text-center p-4 bg-gray-700/50 rounded-lg">
                <div className="text-gray-400 text-sm mb-2">🚀 Fast</div>
                <div className="text-xl font-bold text-green-400">
                  {gasStats?.fast || stats.avgGasPrice || 'N/A'}
                </div>
                <div className="text-xs text-gray-500 mt-1">75th percentile</div>
              </div>
              <div className="text-center p-4 bg-gray-700/50 rounded-lg">
                <div className="text-gray-400 text-sm mb-2">⚡ Instant</div>
                <div className="text-xl font-bold text-orange-400">
                  {gasStats?.instant || stats.avgGasPrice || 'N/A'}
                </div>
                <div className="text-xs text-gray-500 mt-1">95th percentile</div>
              </div>
            </div>
          </div>
        </section>

        {/* Additional Stats Row */}
        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
          {isLoading ? (
            <>
              <SkeletonCard />
              <SkeletonCard />
              <SkeletonCard />
              <SkeletonCard />
            </>
          ) : (
            <>
              <SummaryCard
                title="Total Transactions"
                value={
                  stats.totalTransactions === null ? '--' : stats.totalTransactions.toLocaleString()
                }
                sub="All time"
                icon={<ArrowPathIcon className="w-8 h-8 text-blue-400" />}
              />
              <SummaryCard
                title="Network Difficulty"
                value={stats.networkDifficulty || 'N/A'}
                sub="Current difficulty"
                icon={<ChartBarIcon className="w-8 h-8 text-orange-400" />}
              />
              <SummaryCard
                title="Active Miners"
                value={stats.activeMiners == null ? '--' : stats.activeMiners.toString()}
                sub="Last 100 blocks"
                icon={<UserGroupIcon className="w-8 h-8 text-cyan-400" />}
              />
              <SummaryCard
                title="Avg Gas Price"
                value={stats.avgTransactionFee ?? '--'}
                sub="Average gas price for transactions"
                icon={<ChartBarIcon className="w-8 h-8 text-rose-400" />}
              />
            </>
          )}
        </section>

        {/* Latest Blocks & Transactions */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
          {isLoading ? (
            <>
              <SkeletonList title="Latest Blocks" />
              <SkeletonList title="Latest Transactions" />
            </>
          ) : (
            <>
              <BlockList
                blocks={blocks}
                newBlockNumbers={newBlockNumbers}
                now={now}
                config={config}
              />
              <TransactionList
                transactions={transactions}
                newTransactionHashes={newTransactionHashes}
                now={now}
              />
            </>
          )}
        </section>
      </main>
    </>
  );
}
