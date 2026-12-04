import { NextRequest, NextResponse } from 'next/server';
import { getTransactionTypeGlobal } from '../../../../lib/transaction-utils';
import { apiCache, CACHE_TTL } from '../../../../lib/cache';
import { isValidBlockNumber, isValidHash, getSecurityHeaders } from '../../../../lib/security';
import { enforceRateLimit } from '@/lib/security/rate-limits';
import { getClient } from '@/lib/web3/provider';
import type { BlockTag } from 'viem';

// Utility: recursively converts BigInt values inside unknown structures to string while preserving shape
function convertBigIntToString(obj: unknown): unknown {
  if (obj === null || obj === undefined) {
    return obj;
  }

  if (typeof obj === 'bigint') {
    return obj.toString();
  }

  if (Array.isArray(obj)) {
    return obj.map(convertBigIntToString);
  }

  if (typeof obj === 'object') {
    const converted: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      converted[key] = convertBigIntToString(value);
    }
    return converted;
  }

  return obj;
}

// Minimum subset of transaction fields we care about for formatting
interface EthTransaction {
  hash: string;
  from: string;
  to: string | null;
  value: bigint | string | number;
  gas: number | string | bigint;
  gasPrice: bigint | string | number;
  nonce: number;
  input?: string;
}

/**
 * What the path names: a block number, a block hash (the pages link blocks by hash too), or one
 * of the node's block tags such as `latest`. Null for anything else.
 */
function blockQuery(
  param: string
): { blockNumber: bigint } | { blockHash: `0x${string}` } | { blockTag: BlockTag } | null {
  if (isValidHash(param)) return { blockHash: param as `0x${string}` };
  if (/^\d+$/.test(param)) return { blockNumber: BigInt(param) };
  if (isValidBlockNumber(param)) return { blockTag: param as BlockTag };
  return null;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ number: string }> }
) {
  try {
    const limited = enforceRateLimit(request, 'api');
    if (limited) return limited;

    const query = blockQuery((await params).number);
    if (!query) {
      return NextResponse.json(
        { error: 'Invalid block number or hash' },
        { status: 400, headers: getSecurityHeaders() }
      );
    }

    // Get block information. The pending block is not a block yet (no hash; some clients give it
    // no number either): there is nothing to show for it.
    const block = await getClient()
      .getBlock({ ...query, includeTransactions: true })
      .catch(() => null);

    if (!block || block.number === null || block.hash === null) {
      return NextResponse.json(
        { error: 'Block not found' },
        { status: 404, headers: getSecurityHeaders() }
      );
    }

    // Get transactions for this block
    const transactions = block.transactions || [];

    // Format block data - convert BigInt to string
    const blockData = {
      number: Number(block.number),
      hash: block.hash,
      parentHash: block.parentHash,
      nonce: block.nonce,
      sha3Uncles: block.sha3Uncles,
      logsBloom: block.logsBloom,
      transactionsRoot: block.transactionsRoot,
      stateRoot: block.stateRoot,
      receiptsRoot: block.receiptsRoot,
      miner: block.miner,
      difficulty: block.difficulty ? block.difficulty.toString() : null,
      totalDifficulty: block.totalDifficulty ? block.totalDifficulty.toString() : null,
      extraData: block.extraData,
      size: Number(block.size),
      gasLimit: Number(block.gasLimit),
      gasUsed: Number(block.gasUsed),
      timestamp: Number(block.timestamp),
      transactions: transactions.length,
      uncles: block.uncles || [],
    };

    // Format transactions data - convert BigInt to string
    const formattedTransactions = await Promise.all(
      (transactions as unknown as EthTransaction[]).map(async (tx, index: number) => {
        // Status from the receipt; null when there is none or it could not be read (it used to
        // default to success, so the page showed unknown transactions as successful)
        let status: number | null = null;
        try {
          const receipt = await getClient()
            .getTransactionReceipt({ hash: tx.hash as `0x${string}` })
            .catch(() => null);
          status = receipt ? (receipt.status === 'success' ? 1 : 0) : null;
        } catch (error) {
          console.warn(`Failed to get receipt for tx ${tx.hash}:`, error);
        }

        // Determine transaction type
        const typeInfo = getTransactionTypeGlobal({
          from: tx.from,
          to: tx.to,
          value: tx.value ? tx.value.toString() : '0',
          input: tx.input,
          status: status ?? undefined,
        });

        return {
          hash: tx.hash,
          from: tx.from,
          to: tx.to,
          value: tx.value ? tx.value.toString() : '0',
          gas: Number(tx.gas),
          gasPrice: tx.gasPrice ? tx.gasPrice.toString() : '0',
          nonce: Number(tx.nonce),
          transactionIndex: index,
          blockNumber: Number(block.number),
          blockHash: block.hash,
          timestamp: Number(block.timestamp),
          status: status,
          type: typeInfo.type,
          action: typeInfo.action,
        };
      })
    );

    // Convert any remaining BigInt values
    const responseData = {
      block: convertBigIntToString(blockData),
      transactions: convertBigIntToString(formattedTransactions),
    };

    return NextResponse.json(responseData, { headers: getSecurityHeaders() });
  } catch (error) {
    console.error('Error fetching block data:', error);
    return NextResponse.json(
      {
        error: 'Failed to fetch block data',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500, headers: getSecurityHeaders() }
    );
  }
}
