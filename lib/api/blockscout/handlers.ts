/**
 * Domain handlers for the Blockscout/Etherscan-compatible API.
 *
 * Groups the `block`, `transaction`, `token`, `stats`, `logs` and `contract`
 * read actions. Extracted from `app/api/route.ts` to keep the dispatcher thin;
 * the `account`, `proxy` and contract-`verification` actions live in sibling
 * modules.
 */

import { hexToNumber, numberToHex, type Hash } from 'viem';
import { countAll } from '../../db/count';
import {
  connectDB,
  Block,
  Transaction,
  Contract,
  Log,
  Market,
  ScanProgress,
  TokenHolder,
  type ILog,
  type Plain,
} from '@/models/index';
import { DEFAULT_MAX_OFFSET } from '@/lib/security/validation';
import { logger } from '@/lib/logger';
import { ercTokenType } from '@/lib/api/token-standard';
import {
  publicClient,
  Token,
  successResponse,
  errorResponse,
  emptyListResponse,
  rpcResponse,
  rpcErrorResponse,
  txStatusFields,
  getHeadNumber,
  confirmations,
} from './shared';
import { getUncleRewardWei, minerRewardWei, transactionFeesWei } from '@/lib/reward-schedule';
import { getRewardSchedule, readConfig } from '@/lib/config';
import { skippedHeights, type SkippedTransaction } from '@/lib/sync/range-scan';
import { calculateTotalSupplyWei } from '@/lib/supply';
import { chainHasWithdrawals } from '@/lib/api/v2/common';
import { detectProxy, type ProxyInfo, type ProxyNode } from '@/lib/contract/proxy-detect';
import { apiCache, CACHE_TTL } from '@/lib/cache';
import { etherscanEvmVersion, fullCompilerVersion } from '@/lib/contract/solc-utils';

// ============================================
// Block Module
// ============================================

export async function getBlockReward(blockno: string) {
  try {
    await connectDB();
    const blockNum = parseInt(blockno);
    const block = (await Block.findOne({ number: blockNum }).lean()) as {
      number: number;
      hash: string;
      miner?: string;
      timestamp?: number;
      uncles?: string[];
    } | null;

    if (!block) {
      return errorResponse('Block not found');
    }

    // The block lists only uncle hashes; the reward depends on each uncle's height.
    const uncles = await Promise.all(
      (block.uncles ?? []).map(async (_hash, index) => {
        const uncle = await publicClient.request({
          method: 'eth_getUncleByBlockHashAndIndex',
          params: [block.hash as Hash, numberToHex(index)],
        });
        if (!uncle?.number) throw new Error(`uncle ${index} of block ${blockNum} not found`);
        return {
          miner: uncle.miner.toLowerCase(),
          unclePosition: String(index),
          blockreward: getUncleRewardWei(
            getRewardSchedule(),
            hexToNumber(uncle.number),
            blockNum
          ).toString(),
        };
      })
    );
    const txs = (await Transaction.find({ blockNumber: blockNum })
      .select('gasUsed gasPrice')
      .lean()) as Array<{ gasUsed?: number; gasPrice?: string }>;
    const reward = minerRewardWei(
      getRewardSchedule(),
      blockNum,
      uncles.length,
      transactionFeesWei(txs)
    );

    // Etherscan semantics: blockReward = static reward + fees + uncle inclusion reward
    const result = {
      blockNumber: String(block.number),
      timeStamp: String(block.timestamp || ''),
      blockMiner: block.miner,
      blockReward: reward.total.toString(),
      uncles,
      uncleInclusionReward: reward.uncleInclusionReward.toString(),
    };

    return successResponse(result);
  } catch (error) {
    return errorResponse('Error fetching block reward');
  }
}

export async function getBlockNoByTime(timestamp: string, closest: string = 'before') {
  try {
    await connectDB();
    const ts = parseInt(timestamp);
    const sortOrder = closest === 'after' ? 1 : -1;
    const comparison = closest === 'after' ? { $gte: ts } : { $lte: ts };

    const block = await Block.findOne({ timestamp: comparison })
      .sort({ timestamp: sortOrder })
      .lean();

    if (!block) {
      return errorResponse('Block not found');
    }

    return successResponse(String(block.number));
  } catch (error) {
    return errorResponse('Error fetching block');
  }
}

/** Etherscan `getblockcountdown`: blocks and estimated seconds until a future height. */
/** Seconds per block over the stored blocks up to `head` (the last 1000), 0 when unknown. */
async function averageBlockTime(head: number): Promise<number> {
  const span = Math.min(1000, head);
  const [newest, oldest] = (await Promise.all([
    Block.findOne({ number: head }).select('timestamp').lean(),
    Block.findOne({ number: head - span })
      .select('timestamp')
      .lean(),
  ])) as Array<{ timestamp?: number } | null>;
  const elapsed = newest?.timestamp && oldest?.timestamp ? newest.timestamp - oldest.timestamp : 0;
  return span > 0 && elapsed > 0 ? elapsed / span : 0;
}

/**
 * Etherscan `gastracker/gasestimate`: the seconds until a transaction paying `gasprice` (wei) is
 * expected in a block. A price at least the one the node suggests (eth_gasPrice) is expected in
 * the next block: the answer is the average block time. A lower price is not estimated.
 */
export async function getGasEstimate(gasprice: string) {
  let price: bigint;
  try {
    price = BigInt(gasprice);
  } catch {
    return errorResponse('Invalid gasprice');
  }
  if (price <= 0n) return errorResponse('Invalid gasprice');
  try {
    await connectDB();
    const [suggested, blockTime] = await Promise.all([
      publicClient
        .request({ method: 'eth_gasPrice' } as never)
        .then((hex) => BigInt(hex as string)),
      getHeadNumber().then(averageBlockTime),
    ]);
    if (price < suggested) {
      return errorResponse(
        'Gas price too low',
        `Error! The gas price is below the ${suggested} wei the node suggests; no time can be estimated`
      );
    }
    if (blockTime <= 0) return errorResponse('Error estimating the confirmation time');
    return successResponse(String(Math.round(blockTime)));
  } catch (error) {
    return errorResponse('Error estimating the confirmation time');
  }
}

export async function getBlockCountdown(blockno: string) {
  try {
    await connectDB();
    const target = parseInt(blockno, 10);
    if (!Number.isSafeInteger(target) || target < 0) return errorResponse('Invalid blockno');
    const head = await getHeadNumber();
    if (target <= head) return errorResponse('NOTOK', 'Error! Block number already pass');

    const blockTime = await averageBlockTime(head);
    if (blockTime <= 0) return errorResponse('Error estimating the countdown time');
    const remaining = target - head;

    return successResponse({
      CurrentBlock: String(head),
      CountdownBlock: String(target),
      RemainingBlock: String(remaining),
      EstimateTimeInSec: (remaining * blockTime).toFixed(1),
    });
  } catch (error) {
    return errorResponse('Error fetching block countdown');
  }
}

/** Blockscout `eth_block_number`: the node's head in the JSON-RPC envelope. */
export async function getEthBlockNumber() {
  try {
    return rpcResponse(await publicClient.request({ method: 'eth_blockNumber' }));
  } catch (error) {
    return rpcErrorResponse('Error fetching block number');
  }
}

// ============================================
// Transaction Module
// ============================================

export async function getTxInfo(txhash: string) {
  try {
    await connectDB();
    const [tx, head] = await Promise.all([
      Transaction.findOne({ hash: txhash.toLowerCase() }).lean() as Promise<Record<
        string,
        unknown
      > | null>,
      getHeadNumber(),
    ]);

    if (!tx) {
      return errorResponse('Transaction not found');
    }

    // Logs come from the node; the transaction is still reported without them
    let logs: Array<{ address: string; data: string; topics: string[]; index: string }> = [];
    try {
      const receipt = await publicClient.request({
        method: 'eth_getTransactionReceipt',
        params: [txhash.toLowerCase() as Hash],
      });
      logs = (receipt?.logs ?? []).map((log) => ({
        address: log.address,
        data: log.data,
        topics: log.topics,
        index: String(hexToNumber(log.logIndex ?? '0x0')),
      }));
    } catch {
      logs = [];
    }

    // Blockscout `gettxinfo` fields, followed by the Etherscan-style ones this action used to return
    const result = {
      blockNumber: String(tx.blockNumber),
      confirmations: confirmations(head, tx.blockNumber),
      from: tx.from,
      gasLimit: String(tx.gas ?? 0),
      gasPrice: tx.gasPrice?.toString() || '0',
      gasUsed: String(tx.gasUsed ?? 0),
      hash: tx.hash,
      input: tx.input || '0x',
      logs,
      revertReason: '',
      success: tx.status !== 0,
      timeStamp: String(tx.timestamp ?? ''),
      to: tx.to || '',
      value: tx.value?.toString() || '0',
      nonce: String(tx.nonce ?? 0),
      blockHash: tx.blockHash || '',
      transactionIndex: String(tx.transactionIndex ?? 0),
      gas: String(tx.gas ?? 0),
      ...txStatusFields(tx.status),
      contractAddress: tx.creates || '',
    };

    return successResponse(result);
  } catch (error) {
    return errorResponse('Error fetching transaction');
  }
}

/** Etherscan `getstatus`: whether the contract execution failed. */
export async function getTxStatus(txhash: string) {
  try {
    await connectDB();
    const tx = (await Transaction.findOne({ hash: txhash.toLowerCase() })
      .select('status')
      .lean()) as { status?: number | null } | null;

    // Etherscan answers an unknown hash like a successful one
    return successResponse({ isError: tx?.status === 0 ? '1' : '0', errDescription: '' });
  } catch (error) {
    return errorResponse('Error fetching transaction status');
  }
}

export async function getTxReceiptStatus(txhash: string) {
  try {
    await connectDB();
    const tx = (await Transaction.findOne({
      hash: txhash.toLowerCase(),
    }).lean()) as Record<string, unknown> | null;

    if (!tx) {
      return successResponse({ status: '' });
    }

    return successResponse({ status: txStatusFields(tx.status).txreceipt_status });
  } catch (error) {
    return errorResponse('Error fetching transaction status');
  }
}

// ============================================
// Token Module
// ============================================

function tokenFields(token: Record<string, unknown>) {
  return {
    contractAddress: token.address,
    name: token.name || '',
    symbol: token.symbol || '',
    decimals: String(token.decimals ?? 18),
    totalSupply: token.totalSupply?.toString() || '0',
    type: ercTokenType(token.type as string | undefined),
  };
}

/** Blockscout `getToken`. */
export async function getTokenInfo(contractaddress: string) {
  try {
    await connectDB();
    const token = (await Token.findOne({
      address: contractaddress.toLowerCase(),
    }).lean()) as Record<string, unknown> | null;

    if (!token) {
      return errorResponse('Token not found');
    }

    return successResponse({ cataloged: true, ...tokenFields(token) });
  } catch (error) {
    return errorResponse('Error fetching token info');
  }
}

/** Etherscan `tokeninfo`: a one-element array with Etherscan's field names. */
export async function getTokenInfoEtherscan(contractaddress: string) {
  try {
    await connectDB();
    const token = (await Token.findOne({
      address: contractaddress.toLowerCase(),
    }).lean()) as Record<string, unknown> | null;

    if (!token) {
      return errorResponse('No data found', []);
    }

    const fields = tokenFields(token);
    const metadata = (token.metadata ?? {}) as { description?: string; website?: string };
    return successResponse([
      {
        contractAddress: fields.contractAddress,
        tokenName: fields.name,
        symbol: fields.symbol,
        divisor: fields.decimals,
        tokenType: fields.type.replace('-', ''),
        totalSupply: fields.totalSupply,
        blueCheckmark: 'false',
        description: metadata.description || '',
        website: metadata.website || '',
      },
    ]);
  } catch (error) {
    return errorResponse('Error fetching token info');
  }
}

/**
 * Holders of a token from the `tokenholders` collection, by rank.
 * `blockscout`: `[{ address, value }]` (getTokenHolders);
 * `etherscan`: `[{ TokenHolderAddress, TokenHolderQuantity }]` (tokenholderlist).
 */
export async function getTokenHolders(
  contractaddress: string,
  page = 1,
  offset = 10,
  format: 'blockscout' | 'etherscan' = 'blockscout'
) {
  try {
    await connectDB();
    const holders = (await TokenHolder.find({
      tokenAddress: contractaddress.toLowerCase(),
      balance: { $nin: ['0', ''], $exists: true },
    })
      .sort({ rank: 1 })
      .skip((page - 1) * offset)
      .limit(offset)
      .lean()) as Array<Record<string, unknown>>;

    if (holders.length === 0) return emptyListResponse('No token holders found');

    return successResponse(
      holders.map((holder) =>
        format === 'etherscan'
          ? {
              TokenHolderAddress: holder.holderAddress,
              TokenHolderQuantity: String(holder.balance),
            }
          : { address: holder.holderAddress, value: String(holder.balance) }
      )
    );
  } catch (error) {
    return errorResponse('Error fetching token holders');
  }
}

// ============================================
// Stats Module
// ============================================

export async function getEthSupply() {
  try {
    // Same figure as /api/total_supply (block rewards + uncle issuance + pre-mine), in wei
    return successResponse((await calculateTotalSupplyWei()).toString());
  } catch (error) {
    return errorResponse('Error fetching supply');
  }
}

/**
 * Etherscan `stats/ethsupply2`: the supply in wei, with the fees burned under EIP-1559 (the base fee
 * times the gas of every stored block that has one; none on a chain without London) and the
 * beacon chain fields, which are 0 on a chain without beacon withdrawals and null (not indexed) on
 * one with them.
 */
export async function getEthSupply2() {
  try {
    await connectDB();
    const [supply, beacon, burnt] = await Promise.all([
      calculateTotalSupplyWei(),
      chainHasWithdrawals(),
      apiCache.getOrSet('etherscan:burnt-fees', burntFeesWei, CACHE_TTL.LONG),
    ]);
    return successResponse({
      EthSupply: supply.toString(),
      Eth2Staking: beacon ? null : '0',
      BurntFees: burnt,
      WithdrawnTotal: beacon ? null : '0',
    });
  } catch (error) {
    return errorResponse('Error fetching supply');
  }
}

/** The base fee times the gas used, summed over the stored blocks that have a base fee. */
async function burntFeesWei(): Promise<string> {
  const newest = (await Block.findOne().sort({ number: -1 }).select('baseFeePerGas').lean()) as {
    baseFeePerGas?: string;
  } | null;
  // the base fee came with London and stays: a chain whose newest block has none never had one
  if (!newest?.baseFeePerGas) return '0';
  const [total] = (await Block.aggregate([
    { $match: { baseFeePerGas: { $exists: true, $ne: null } } },
    {
      $group: {
        _id: null,
        wei: {
          $sum: {
            $multiply: [
              { $toDecimal: '$baseFeePerGas' },
              { $toDecimal: { $ifNull: ['$gasUsed', 0] } },
            ],
          },
        },
      },
    },
  ]).allowDiskUse(true)) as Array<{ wei: { toString(): string } }>;
  return total ? total.wei.toString().split('.')[0] : '0';
}

export async function getTokenSupply(contractaddress: string) {
  try {
    await connectDB();
    const token = (await Token.findOne({
      address: contractaddress.toLowerCase(),
    }).lean()) as Record<string, unknown> | null;

    if (!token) {
      return errorResponse('Token not found');
    }

    return successResponse(token.totalSupply?.toString() || '0');
  } catch (error) {
    return errorResponse('Error fetching token supply');
  }
}

/** Plain decimal string (no exponent) for a price figure. */
function plainNumber(value: unknown): string {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return '0';
  return amount.toFixed(18).replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * Latest stored price of the native coin (collection `Market`, written by
 * tools/price.ts). `etherscan`: `ethusd` / `ethbtc` (ethprice); `blockscout`:
 * `coin_usd` / `coin_btc` (coinprice). Zeros when no price has been stored.
 */
export async function getEthPrice(format: 'etherscan' | 'blockscout' = 'etherscan') {
  let usd = '0';
  let btc = '0';
  let timestamp = String(Math.floor(Date.now() / 1000));
  try {
    await connectDB();
    const latest = (await Market.findOne().sort({ timestamp: -1 }).lean()) as {
      timestamp?: number;
      quoteUSD?: number;
      quoteBTC?: number;
    } | null;
    if (latest) {
      usd = plainNumber(latest.quoteUSD);
      btc = plainNumber(latest.quoteBTC);
      const stored = Number(latest.timestamp);
      if (Number.isFinite(stored) && stored > 0) {
        timestamp = String(Math.floor(stored > 1e12 ? stored / 1000 : stored));
      }
    }
  } catch (error) {
    // fall through with zeros
  }

  return successResponse(
    format === 'blockscout'
      ? {
          coin_btc: btc,
          coin_btc_timestamp: timestamp,
          coin_usd: usd,
          coin_usd_timestamp: timestamp,
        }
      : { ethbtc: btc, ethbtc_timestamp: timestamp, ethusd: usd, ethusd_timestamp: timestamp }
  );
}

/** Longest period one dailytx call counts (a year and a day). */
const DAILY_TX_MAX_DAYS = 366;
const DAY_MS = 86_400_000;

/** 00:00 UTC of a YYYY-MM-DD day in ms, or null when the text is not a real day in that form. */
function utcDayStart(text: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const start = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return new Date(start).toISOString().slice(0, 10) === text ? start : null;
}

/**
 * Etherscan `stats/dailytx`: transactions per UTC day from `startdate` through `enddate`
 * (YYYY-MM-DD, both included; by default the last 30 days and today), at most a year and a day per
 * call. Counts are kept for a minute.
 */
export async function getDailyTx(startdate?: string, enddate?: string, sort = 'asc') {
  const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  const from = startdate ? utcDayStart(startdate) : today - 30 * DAY_MS;
  const last = enddate ? utcDayStart(enddate) : today;
  if (from === null || last === null) {
    return errorResponse('Invalid startdate or enddate: use YYYY-MM-DD');
  }
  if (last < from) return errorResponse('enddate is before startdate');
  if ((last - from) / DAY_MS + 1 > DAILY_TX_MAX_DAYS) {
    return errorResponse(`Date range too long: at most ${DAILY_TX_MAX_DAYS} days per call`);
  }
  const order: 1 | -1 = sort === 'desc' ? -1 : 1;
  try {
    const days = await apiCache.getOrSet(
      `etherscan:dailytx:${from}:${last}`,
      async () => {
        await connectDB();
        return (await Transaction.aggregate([
          { $match: { timestamp: { $gte: from / 1000, $lt: (last + DAY_MS) / 1000 } } },
          {
            $group: {
              _id: {
                $dateToString: {
                  format: '%Y-%m-%d',
                  date: { $toDate: { $multiply: ['$timestamp', 1000] } },
                },
              },
              transactionCount: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
        ]).option({ maxTimeMS: 10_000 })) as Array<{ _id: string; transactionCount: number }>;
      },
      CACHE_TTL.MEDIUM
    );
    const rows = days.map((day) => ({
      UTCDate: day._id,
      unixTimeStamp: String(Math.floor(Date.parse(day._id) / 1000)),
      transactionCount: day.transactionCount,
    }));
    return successResponse(order === 1 ? rows : [...rows].reverse());
  } catch (error) {
    // MaxTimeMSExpired: the count is cut off after 10 s
    if ((error as { code?: number }).code === 50) {
      return errorResponse('Query timed out: narrow the date range');
    }
    return errorResponse('Error fetching daily transactions');
  }
}

// Get all tokens list (spam-hidden tokens are left out, as in every list API)
export async function getTokenList(page = 1, offset = 100) {
  try {
    await connectDB();
    const skip = (page - 1) * offset;

    const tokens = await Token.find({ hidden: { $ne: true } })
      .sort({ holders: -1, address: 1 })
      .skip(skip)
      .limit(offset)
      .lean();

    return successResponse(tokens.map((token: Record<string, unknown>) => tokenFields(token)));
  } catch (error) {
    return errorResponse('Error fetching token list');
  }
}

/** Etherscan `gasoracle`: gas price tiers in gwei from the latest transactions. */
export async function getGasOracle() {
  try {
    await connectDB();
    const [recent, blocks] = (await Promise.all([
      Transaction.find({})
        .sort({ blockNumber: -1, transactionIndex: -1 })
        .limit(200)
        .select('gasPrice')
        .lean(),
      Block.find({})
        .sort({ number: -1 })
        .limit(5)
        .select('number gasUsed gasLimit baseFeePerGas')
        .lean(),
    ])) as [
      Array<{ gasPrice?: string }>,
      Array<{ number?: number; gasUsed?: number; gasLimit?: number; baseFeePerGas?: string }>,
    ];

    let prices = recent
      .map((tx) => {
        try {
          return BigInt(tx.gasPrice || '0');
        } catch {
          return 0n;
        }
      })
      .filter((price) => price > 0n)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (prices.length === 0) {
      prices = [await publicClient.getGasPrice()];
    }
    const percentile = (p: number) =>
      prices[Math.min(prices.length - 1, Math.floor((prices.length * p) / 100))];
    const gwei = (wei: bigint) => {
      const whole = wei / 1_000_000_000n;
      const fraction = (wei % 1_000_000_000n).toString().padStart(9, '0').replace(/0+$/, '');
      return fraction ? `${whole}.${fraction}` : whole.toString();
    };

    return successResponse({
      LastBlock: String(blocks[0]?.number ?? 0),
      SafeGasPrice: gwei(percentile(10)),
      ProposeGasPrice: gwei(percentile(50)),
      FastGasPrice: gwei(percentile(90)),
      // the latest block's base fee (EIP-1559); "0" on a chain without one. Until 2026-12 this was
      // "0" whatever the chain
      suggestBaseFee: blocks[0]?.baseFeePerGas ? gwei(BigInt(blocks[0].baseFeePerGas)) : '0',
      gasUsedRatio: blocks
        .map((block) =>
          block.gasLimit
            ? ((block.gasUsed ?? 0) / block.gasLimit).toFixed(6).replace(/0+$/, '0')
            : '0'
        )
        .join(','),
    });
  } catch (error) {
    return errorResponse('Error fetching gas oracle');
  }
}

// ============================================
// Contract Module (Extended)
// ============================================

// Get contract creation info
export async function getContractCreation(addresses: string) {
  try {
    await connectDB();
    const addressList = addresses
      .split(',')
      .slice(0, 5) // Max 5 addresses
      .map((addr) => addr.trim().toLowerCase());

    const txs = (await Transaction.find({ creates: { $in: addressList } })
      .select('creates from hash blockNumber timestamp')
      .lean()) as Array<Record<string, unknown>>;
    const txByContract = new Map(txs.map((tx) => [String(tx.creates), tx]));

    const result = addressList
      .filter((addr) => txByContract.has(addr))
      .map((addr) => {
        const tx = txByContract.get(addr) as Record<string, unknown>;
        return {
          contractAddress: addr,
          contractCreator: tx.from,
          txHash: tx.hash,
          blockNumber: String(tx.blockNumber),
          timestamp: String(tx.timestamp ?? ''),
        };
      });

    if (result.length === 0) return errorResponse('No data found');
    return successResponse(result);
  } catch (error) {
    return errorResponse('Error fetching contract creation info');
  }
}

// ============================================
// Logs Module
// ============================================

/** Etherscan returns at most 1000 log records per call. */
export const MAX_LOG_ROWS = 1000;
/**
 * Blocks past the log index (scan_progress 'logs') that one getLogs call asks the node for. The
 * confirmation window and a briefly lagging indexer fit; a whole history does not.
 */
export const MAX_NODE_LOG_BLOCKS = 1000;
/**
 * How long the index queries of one call (its page reads and counts) may take together, however
 * often the page is read. The two lookups of the block time and the gas figures get as long each.
 */
const LOG_QUERY_MS = 10_000;
/** What a call is told when the index could not answer within that. */
const LOG_TIMED_OUT = 'Query timed out: narrow the block range';
/** How often one call reads its page again when the log index moved under it. */
const LOG_INDEX_ATTEMPTS = 3;
/** The wait before the second read; twice that before the third. */
const LOG_RETRY_PAUSE_MS = 200;

/**
 * A block parameter of getLogs: a height, 'latest' (the node's head), or null when malformed.
 * 'earliest' is `earliest`, the first block this explorer has.
 */
function logBlockParameter(
  value: string | undefined,
  fallback: 'earliest' | 'latest',
  earliest: number
): number | 'latest' | null {
  const text = value === undefined || value === '' ? fallback : value;
  const keyword = text.toLowerCase();
  if (keyword === 'earliest') return earliest;
  if (keyword === 'latest') return 'latest';
  if (/^\d{1,15}$/.test(text)) return Number(text);
  if (/^0x[0-9a-fA-F]{1,12}$/.test(text)) return hexToNumber(text as Hash);
  return null;
}

/**
 * Where the log index stands: its last block (-1 before its first range), its generation, and
 * the transactions it gave up on (the node had no usable receipt: their logs are not in it).
 */
interface LogIndexPosition {
  height: number;
  generation: number | null;
  skipped: SkippedTransaction[];
}

/** The marker of the log index (scan_progress 'logs'). Read only: no marker is created. */
async function logIndexPosition(): Promise<LogIndexPosition> {
  const marker = (await ScanProgress.findOne({ scanType: 'logs' })
    .select('lastScannedBlock generation skipped')
    .lean()) as {
    lastScannedBlock?: number;
    generation?: number | null;
    skipped?: SkippedTransaction[];
  } | null;
  return {
    height: typeof marker?.lastScannedBlock === 'number' ? marker.lastScannedBlock : -1,
    generation: typeof marker?.generation === 'number' ? marker.generation : null,
    skipped: Array.isArray(marker?.skipped) ? marker.skipped : [],
  };
}

interface RawLog {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string | null;
  blockHash: string | null;
  logIndex: string | null;
  transactionHash: string | null;
  transactionIndex: string | null;
}

/** A record of the answer before the block time and gas are added. */
interface LogRow {
  address: string;
  topics: string[];
  data: string;
  height?: number;
  blockHash: string;
  timestamp?: number;
  logIndex: string;
  transactionHash: string;
  transactionIndex: string;
}

/** A stored index or position as a JSON-RPC quantity; 0x0 for a value that is not one. */
const quantity = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? numberToHex(value)
    : '0x0';

/** A stored figure in hex as Etherscan gives it; empty for one that is missing or not a count. */
const hexFigure = (value: unknown): string => {
  if (typeof value === 'bigint') return value >= 0n ? numberToHex(value) : '';
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? numberToHex(value)
    : '';
};

function storedLogRow(log: Plain<ILog>): LogRow {
  return {
    address: log.address ?? '',
    topics: log.topics ?? [],
    data: log.data ?? '0x',
    height: log.blockNumber,
    blockHash: log.blockHash ?? '',
    timestamp: log.timestamp ?? undefined,
    logIndex: quantity(log.logIndex),
    transactionHash: log.transactionHash ?? '',
    transactionIndex: quantity(log.transactionIndex),
  };
}

function nodeLogRow(log: RawLog): LogRow {
  return {
    address: log.address,
    topics: log.topics,
    data: log.data,
    height: log.blockNumber ? hexToNumber(log.blockNumber as Hash) : undefined,
    blockHash: log.blockHash || '',
    logIndex: log.logIndex || '0x0',
    transactionHash: log.transactionHash || '',
    transactionIndex: log.transactionIndex || '0x0',
  };
}

/**
 * One read of a page: its records, or why the range is refused. `indexed` says that the read
 * took rows (or their count) from the log index: only then does it depend on where the index
 * stood.
 */
type LogPage = { rows: LogRow[]; indexed: boolean } | { refused: string };

/**
 * What an index query that starts now may take of a call's time (`deadline`, in ms since the
 * epoch), or null once that is used up. Never 0: MongoDB reads maxTimeMS(0) as "no limit".
 */
function timeLeft(deadline: number): number | null {
  const left = deadline - Date.now();
  return left > 0 ? left : null;
}

/**
 * A page of getLogs with the log index standing at `index`: the index's rows of the range
 * first, then the node's for the blocks after the index. An index query gets what is left of the
 * call's time when it starts (the node's answers take their share of it), and is not started
 * once the time is used up.
 */
async function readLogPage(
  index: LogIndexPosition,
  from: number | 'latest',
  to: number | 'latest',
  address: string | undefined,
  topicList: Array<string | undefined>,
  start: number,
  pageSize: number,
  deadline: number
): Promise<LogPage> {
  const indexedTo = index.height;
  // the node's head matters only for blocks past the index
  const head =
    from === 'latest' || to === 'latest' || to > indexedTo
      ? hexToNumber((await publicClient.request({ method: 'eth_blockNumber' } as never)) as Hash)
      : undefined;
  const first = from === 'latest' ? (head as number) : from;
  const last = to === 'latest' ? (head as number) : Math.min(to, head ?? to);
  if (last < first) return { rows: [], indexed: false };

  const storedLast = Math.min(last, indexedTo);
  const nodeFirst = Math.max(first, indexedTo + 1);
  const nodeBlocks = last >= nodeFirst ? last - nodeFirst + 1 : 0;
  if (nodeBlocks > MAX_NODE_LOG_BLOCKS) {
    return {
      refused:
        indexedTo < 0
          ? `Logs are not indexed yet: ask for at most ${MAX_NODE_LOG_BLOCKS} blocks`
          : `Logs are indexed up to block ${indexedTo}: ask for at most ${MAX_NODE_LOG_BLOCKS} blocks after it`,
    };
  }

  const query: Record<string, unknown> = { blockNumber: { $gte: first, $lte: storedLast } };
  if (address) query.address = address.toLowerCase();
  topicList.forEach((topic, position) => {
    if (topic) query[`topics.${position}`] = topic.toLowerCase();
  });
  const indexed = first <= storedLast;
  if (indexed) {
    // A transaction the index gave up on has no rows in it, and the range would read as if the
    // transaction had no logs. Said instead, like a range the index has not reached.
    const [unread] = await skippedHeights(index.skipped, first, storedLast);
    if (unread !== undefined) {
      return {
        refused: `Logs of block ${unread} are not indexed (a receipt could not be read): ask for the blocks before and after it`,
      };
    }
  }
  let stored: Plain<ILog>[] = [];
  if (indexed) {
    const left = timeLeft(deadline);
    if (left === null) return { refused: LOG_TIMED_OUT };
    stored = (await Log.find(query)
      .sort({ blockNumber: 1, logIndex: 1 })
      .skip(start)
      .limit(pageSize)
      .maxTimeMS(left)
      .lean()) as Plain<ILog>[];
  }
  const rows = stored.map(storedLogRow);

  if (rows.length < pageSize && nodeBlocks > 0) {
    // topics are positional: null matches anything, trailing wildcards are dropped
    const lastTopic = topicList.reduce((last, topic, index) => (topic ? index : last), -1);
    const filter: Record<string, unknown> = {
      fromBlock: numberToHex(nodeFirst),
      toBlock: numberToHex(last),
    };
    if (address) filter.address = address;
    if (lastTopic >= 0) {
      filter.topics = topicList.slice(0, lastTopic + 1).map((topic) => topic ?? null);
    }
    const fresh = (await publicClient.request({
      method: 'eth_getLogs',
      params: [filter],
    } as never)) as RawLog[];
    // The node is asked first: when it has nothing past the index, a page that starts past the
    // index's rows is empty, and those rows need no counting (a count reads every match).
    if (fresh.length > 0) {
      // the index's rows before this page: known from this page unless it starts past them
      let storedCount = 0;
      if (indexed && (rows.length > 0 || start === 0)) {
        storedCount = start + rows.length;
      } else if (indexed) {
        const left = timeLeft(deadline);
        if (left === null) return { refused: LOG_TIMED_OUT };
        storedCount = await Log.countDocuments(query).maxTimeMS(left);
      }
      const skip = Math.max(0, start - storedCount);
      rows.push(...fresh.slice(skip, skip + pageSize - rows.length).map(nodeLogRow));
    }
  }
  return { rows, indexed };
}

/**
 * Etherscan `logs/getLogs`: the logs of `fromBlock` .. `toBlock` (heights, `earliest`, `latest`)
 * matching the address and the topics by position, oldest first, `offset` (at most 1000) a page.
 * The blocks the log index covers are read from `Log`; only the blocks after it (the confirmation
 * window, at most MAX_NODE_LOG_BLOCKS) are asked of the node, so a whole-history query never
 * makes the node collect every log of an address into one answer.
 *
 * The index is trusted by its marker, read before the page and again after it. replaceBlock()
 * (lib/sync/reorg.ts) moves the marker before it deletes the rows of an orphaned block, so a
 * marker that did not move says that no row of the page went missing while it was read. One that
 * moved has the page read again after a short wait, from the marker as it stands then; the index
 * queries of one call (its page reads and counts) share its time limit. A page that took nothing
 * from the index (all of it past the index, or refused) does not depend on the marker and is not
 * checked against it.
 *
 * The block time and the gas figures (price and gas used) are added from what is stored for the
 * block a log names. At a height the node has just replaced, what is stored is still the other
 * block: the record then has none of them, instead of another block's figures.
 */
export async function getLogs(
  address?: string,
  fromBlock?: string,
  toBlock?: string,
  topic0?: string,
  topic1?: string,
  topic2?: string,
  topic3?: string,
  page = 1,
  offset = MAX_LOG_ROWS
) {
  // this explorer's history, and with it the log index, starts at config.json `startBlock`
  const firstBlock = Math.max(0, Math.floor(Number(readConfig().startBlock)) || 0);
  const from = logBlockParameter(fromBlock, 'earliest', firstBlock);
  const to = logBlockParameter(toBlock, 'latest', firstBlock);
  if (from === null || to === null) return errorResponse('Invalid fromBlock or toBlock');
  // Below it there is nothing to answer from. Said, instead of an empty list for blocks that may
  // well hold logs.
  if ([from, to].some((bound) => typeof bound === 'number' && bound < firstBlock)) {
    return errorResponse(`Logs are indexed from block ${firstBlock}: ask from there (earliest)`);
  }

  const topicList = [topic0, topic1, topic2, topic3];
  if (topicList.some((topic) => topic !== undefined && !/^0x[0-9a-fA-F]{64}$/.test(topic))) {
    return errorResponse('Invalid topic format');
  }
  // an unfiltered scan of the whole chain is not something to run
  if (!address && !topicList.some(Boolean)) {
    return errorResponse('Missing address or topic parameter');
  }
  const pageSize = Math.min(Math.max(1, Math.floor(Number(offset)) || MAX_LOG_ROWS), MAX_LOG_ROWS);
  const start = (Math.max(1, Math.floor(Number(page)) || 1) - 1) * pageSize;
  if (start + pageSize > DEFAULT_MAX_OFFSET) {
    return errorResponse(`Page too deep: page × offset must not exceed ${DEFAULT_MAX_OFFSET}`);
  }
  // an empty range needs neither the index nor the node
  if (typeof from === 'number' && typeof to === 'number' && to < from) {
    return emptyListResponse('No records found');
  }

  try {
    await connectDB();
    const deadline = Date.now() + LOG_QUERY_MS;
    let settled: LogPage | null = null;
    for (let attempt = 0; attempt < LOG_INDEX_ATTEMPTS && settled === null; attempt++) {
      // whatever moved the marker is still at work: a read right after it meets it again
      if (attempt > 0) await new Promise((done) => setTimeout(done, LOG_RETRY_PAUSE_MS * attempt));
      if (Date.now() >= deadline) break;
      const before = await logIndexPosition();
      const read = await readLogPage(
        before,
        from,
        to,
        address,
        topicList,
        start,
        pageSize,
        deadline
      );
      if ('refused' in read || !read.indexed) {
        settled = read;
        break;
      }
      const after = await logIndexPosition();
      if (after.generation === before.generation && after.height >= before.height) settled = read;
    }
    // a repair or a long reorganisation is rewriting the indexed blocks right now
    if (settled === null) return errorResponse('Logs are being re-indexed: try again');
    if ('refused' in settled) return errorResponse(settled.refused);
    const rows = settled.rows;
    if (rows.length === 0) return emptyListResponse('No records found');

    // Etherscan adds the block time and the transaction's gas figures to every record. They are
    // those of one block (the gas price too: on a chain with a base fee, what is stored is the
    // price paid in that block), so they are taken from what is stored only when it is stored
    // for the block the log names (a hash that is not known is not held against it).
    const ofBlock = (stored: string | null | undefined, named: string) =>
      !stored || !named || stored.toLowerCase() === named.toLowerCase();
    const blockByHeight = new Map<number, { hash?: string; timestamp?: number }>();
    const txByHash = new Map<
      string,
      { blockHash?: string; gasPrice?: string; gasUsed?: number | null }
    >();
    const heights = [
      ...new Set(
        rows
          .filter((row) => row.timestamp == null && row.height !== undefined)
          .map((row) => row.height as number)
      ),
    ];
    const hashes = [
      ...new Set(rows.filter((row) => row.transactionHash).map((row) => row.transactionHash)),
    ].map((hash) => hash.toLowerCase());
    const [blocks, txs] = (await Promise.all([
      heights.length > 0
        ? Block.find({ number: { $in: heights } })
            .select('number hash timestamp')
            .maxTimeMS(LOG_QUERY_MS)
            .lean()
        : [],
      Transaction.find({ hash: { $in: hashes } })
        .select('hash blockHash gasPrice gasUsed')
        .maxTimeMS(LOG_QUERY_MS)
        .lean(),
    ])) as [
      Array<{ number: number; hash?: string; timestamp?: number }>,
      Array<{ hash: string; blockHash?: string; gasPrice?: string; gasUsed?: number | null }>,
    ];
    for (const block of blocks) blockByHeight.set(block.number, block);
    for (const tx of txs) txByHash.set(tx.hash, tx);

    const result = rows.map((row) => {
      const stored = txByHash.get(row.transactionHash.toLowerCase());
      const tx = stored && ofBlock(stored.blockHash, row.blockHash) ? stored : undefined;
      const block = row.height !== undefined ? blockByHeight.get(row.height) : undefined;
      const time =
        row.timestamp ??
        (block && ofBlock(block.hash, row.blockHash) ? block.timestamp : undefined);
      let gasPrice: string;
      try {
        gasPrice = tx?.gasPrice ? numberToHex(BigInt(tx.gasPrice)) : '';
      } catch {
        gasPrice = '';
      }
      return {
        address: row.address,
        topics: row.topics,
        data: row.data,
        blockNumber: row.height !== undefined ? numberToHex(row.height) : '0x0',
        blockHash: row.blockHash,
        timeStamp: hexFigure(time),
        gasPrice,
        gasUsed: hexFigure(tx?.gasUsed),
        logIndex: row.logIndex,
        transactionHash: row.transactionHash,
        transactionIndex: row.transactionIndex,
      };
    });

    return successResponse(result);
  } catch (error) {
    if ((error as { code?: number }).code === 50) return errorResponse(LOG_TIMED_OUT);
    logger.error('getLogs failed', {
      error: error instanceof Error ? error.message.split('\n')[0] : String(error),
    });
    return errorResponse('Error fetching logs');
  }
}

// ============================================
// Contract Module
// ============================================

export async function getAbi(address: string) {
  try {
    await connectDB();
    const contract = (await Contract.findOne({
      address: address.toLowerCase(),
      verified: true,
    }).lean()) as Record<string, unknown> | null;

    if (!contract || !contract.abi) {
      // Etherscan returns NOTOK status for unverified contracts
      return errorResponse('Contract source code not verified');
    }

    // Etherscan returns ABI as a string (already JSON stringified)
    const abiString =
      typeof contract.abi === 'string' ? contract.abi : JSON.stringify(contract.abi);
    return successResponse(abiString);
  } catch (error) {
    return errorResponse('Error fetching ABI');
  }
}

/** Proxy detection's node calls, made through the same JSON-RPC client as the proxy module. */
const nodeForProxies: ProxyNode = {
  getStorageAt: ({ address, slot }) =>
    publicClient.request({
      method: 'eth_getStorageAt',
      params: [address, slot, 'latest'],
    } as never) as Promise<`0x${string}`>,
  getCode: ({ address }) =>
    publicClient.request({
      method: 'eth_getCode',
      params: [address, 'latest'],
    } as never) as Promise<`0x${string}`>,
  call: async ({ to, data }) => ({
    data: (await publicClient.request({
      method: 'eth_call',
      params: [{ to, data }, 'latest'],
    } as never)) as `0x${string}`,
  }),
};

/**
 * The implementation a proxy delegates to, read from the chain (cached for five minutes); null
 * when the address is not a recognised proxy or the node cannot answer.
 */
export async function proxyInfo(address: string): Promise<ProxyInfo | null> {
  return apiCache.getOrSet(
    `proxy:${address.toLowerCase()}`,
    async () => {
      try {
        return await detectProxy(nodeForProxies, address);
      } catch {
        return null;
      }
    },
    CACHE_TTL.LONG
  );
}

export async function getSourceCode(address: string) {
  try {
    await connectDB();
    const [contract, proxy] = await Promise.all([
      Contract.findOne({ address: address.toLowerCase(), verified: true }).lean() as Promise<Record<
        string,
        unknown
      > | null>,
      proxyInfo(address),
    ]);

    // Etherscan's shape for an unverified contract; a detected proxy is reported either way
    const unverified = {
      SourceCode: '',
      ABI: 'Contract source code not verified',
      ContractName: '',
      CompilerVersion: '',
      OptimizationUsed: '',
      Runs: '',
      ConstructorArguments: '',
      EVMVersion: '',
      Library: '',
      LicenseType: '',
      Proxy: proxy ? '1' : '0',
      Implementation: proxy?.implementation ?? '',
      SwarmSource: '',
    };
    if (!contract) return successResponse([unverified]);

    return successResponse([
      {
        ...unverified,
        SourceCode: contract.sourceCode || '',
        ABI: typeof contract.abi === 'string' ? contract.abi : JSON.stringify(contract.abi || []),
        ContractName: contract.contractName || '',
        CompilerVersion: fullCompilerVersion(contract.compilerVersion) ?? '',
        OptimizationUsed: contract.optimization ? '1' : '0',
        // Records verified before 2026-11 lack the settings (they were dropped on save): empty
        // rather than a guessed 200, and 'Default' as Etherscan reports an unspecified version
        Runs:
          typeof contract.optimizationRuns === 'number' ? String(contract.optimizationRuns) : '',
        ConstructorArguments: contract.constructorArguments || '',
        EVMVersion: etherscanEvmVersion(contract.evmVersion),
        LicenseType: contract.license || '',
      },
    ]);
  } catch (error) {
    return errorResponse('Error fetching source code');
  }
}

// ============================================
// listcontracts, tokenholdercount, totalfees
// ============================================

const LIST_CONTRACT_FILTERS = new Set(['verified', 'unverified', 'decompiled', 'not_decompiled']);

/**
 * Blockscout `contract/listcontracts`: contracts with their verified source, newest first.
 * `filter` is verified / unverified / not_decompiled (all) / decompiled (none: nothing here is
 * decompiled).
 */
export async function listContracts(filter: string | undefined, page: number, offset: number) {
  if (filter !== undefined && !LIST_CONTRACT_FILTERS.has(filter)) {
    return errorResponse('Invalid filter: use verified, unverified, decompiled or not_decompiled');
  }
  if (filter === 'decompiled') return emptyListResponse('No contracts found');
  try {
    await connectDB();
    const query: Record<string, unknown> = { hidden: { $ne: true } };
    if (filter === 'verified') query.verified = true;
    if (filter === 'unverified') query.verified = { $ne: true };
    const contracts = (await Contract.find(query)
      // an unverified contract answers with its address alone
      .select(
        filter === 'unverified'
          ? 'address verified'
          : 'address verified abi compilerVersion contractName optimization sourceCode'
      )
      .sort({ blockNumber: -1, address: 1 })
      .skip((page - 1) * offset)
      .limit(offset)
      .lean()) as Array<Record<string, unknown>>;
    if (contracts.length === 0) return emptyListResponse('No contracts found');
    return successResponse(
      contracts.map((contract) =>
        contract.verified
          ? {
              ABI:
                typeof contract.abi === 'string'
                  ? contract.abi
                  : JSON.stringify(contract.abi || []),
              Address: String(contract.address),
              CompilerVersion: fullCompilerVersion(contract.compilerVersion) ?? '',
              ContractName: String(contract.contractName ?? ''),
              FileName: '',
              OptimizationUsed: contract.optimization ? 'true' : 'false',
              SourceCode: String(contract.sourceCode ?? ''),
            }
          : { ABI: 'Contract source code not verified', Address: String(contract.address) }
      )
    );
  } catch {
    return errorResponse('Error fetching contracts');
  }
}

/** Etherscan `token/tokenholdercount`: holders with a positive balance. */
export async function getTokenHolderCount(contractaddress: string) {
  try {
    await connectDB();
    const count = await TokenHolder.countDocuments({
      tokenAddress: contractaddress,
      balance: { $nin: ['0', '', null] },
    });
    return successResponse(String(count));
  } catch {
    return errorResponse('Error fetching holder count');
  }
}

/** Blockscout `stats/totalfees`: transaction fees paid on a UTC day (YYYY-MM-DD), in wei. */
export async function getTotalFees(date: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const start = match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : NaN;
  if (!match || Number.isNaN(start) || new Date(start).toISOString().slice(0, 10) !== date) {
    return errorResponse('Invalid date: use YYYY-MM-DD');
  }
  try {
    await connectDB();
    const from = Math.floor(start / 1000);
    const [row] = (await Transaction.aggregate([
      { $match: { timestamp: { $gte: from, $lt: from + 86400 } } },
      {
        $group: {
          _id: null,
          fees: {
            $sum: {
              $multiply: [
                { $toDecimal: { $ifNull: ['$gasUsed', 0] } },
                { $toDecimal: { $ifNull: ['$gasPrice', '0'] } },
              ],
            },
          },
        },
      },
    ])) as Array<{ fees?: { toString(): string } }>;
    const fees = row?.fees ? row.fees.toString().split('.')[0] : '0';
    return successResponse(fees);
  } catch {
    return errorResponse('Error calculating total fees');
  }
}
