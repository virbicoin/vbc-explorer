import { NextRequest, NextResponse } from 'next/server';
import { formatEther, formatGwei } from 'viem';
import { getClient, getCode } from '@/lib/web3/provider';
import { loadConfig } from '@/lib/config';
import { Transaction, Market } from '@/models/index';
import { connectToDatabase } from '@/lib/db';
import { enforceRateLimit } from '@/lib/security/rate-limits';
import { getSecurityHeaders } from '@/lib/security';

const config = loadConfig() as { settings?: { useFiat?: boolean } };

const HASH = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ADDRESS_OPTIONS = new Set(['balance', 'count', 'bytecode']);

/** JSON with the node's bigint quantities as decimal strings (JSON has no bigint). */
function reply(value: unknown, status = 200): NextResponse {
  return new NextResponse(
    JSON.stringify(value, (_key, item: unknown) =>
      typeof item === 'bigint' ? item.toString() : item
    ),
    { status, headers: { ...getSecurityHeaders(), 'content-type': 'application/json' } }
  );
}

const invalid = (message: string) => reply({ error: true, message }, 400);

/**
 * A quantity as a request, a stored record or the node gives it: a whole number, a bigint, or a
 * decimal / hex string (up to 256 bits). Null for anything else.
 */
function quantityOf(value: unknown): bigint | null {
  if (typeof value === 'bigint') return value >= 0n ? value : null;
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  }
  if (typeof value === 'string' && /^(\d{1,78}|0x[0-9a-fA-F]{1,64})$/.test(value)) {
    return BigInt(value);
  }
  return null;
}

/**
 * Legacy lookups for a transaction (`{ tx }`), an address (`{ addr, options }`) or a block
 * (`{ block }`). Malformed requests get a 400; what the node does not know is a 200 with
 * `error: true`. Amounts of the coin (`value`, `balance`, `gasPriceEther`, `txFee`) are in whole
 * coins, the gas price also in gwei; other quantities of the node are decimal strings. A figure
 * that is not known (a stored record without it, or with something that is no number) is null.
 */
export async function POST(request: NextRequest) {
  const limited = enforceRateLimit(request, 'relay');
  if (limited) return limited;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalid('The request body must be JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return invalid('The request body must be a JSON object');
  }
  const fields = body as Record<string, unknown>;

  try {
    if ('tx' in fields) {
      if (typeof fields.tx !== 'string' || !HASH.test(fields.tx)) {
        return invalid('tx must be a 32-byte hex hash');
      }
      return await relayTransaction(fields.tx.toLowerCase() as `0x${string}`);
    }
    if ('addr' in fields) {
      if (typeof fields.addr !== 'string' || !ADDRESS.test(fields.addr)) {
        return invalid('addr must be a 20-byte hex address');
      }
      const options = fields.options;
      if (
        !Array.isArray(options) ||
        options.some((option) => typeof option !== 'string' || !ADDRESS_OPTIONS.has(option))
      ) {
        return invalid('options must be a list of balance, count and bytecode');
      }
      return await relayAddress(fields.addr.toLowerCase() as `0x${string}`, options as string[]);
    }
    if ('block' in fields) {
      const number = quantityOf(fields.block);
      if (number === null) return invalid('block must be a block number');
      const block = await getClient()
        .getBlock({ blockNumber: number, includeTransactions: true })
        .catch(() => null);
      return reply(block ?? { error: true });
    }
    return invalid('Give tx, addr or block');
  } catch {
    return reply({ error: true }, 500);
  }
}

async function relayTransaction(hash: `0x${string}`): Promise<NextResponse> {
  let found: Record<string, unknown> | null = null;
  let database = true;
  try {
    await connectToDatabase();
    found = (await Transaction.findOne({ hash }).lean()) as Record<string, unknown> | null;
  } catch {
    // the database is unavailable: ask the node
    database = false;
  }

  let tx: Record<string, unknown>;
  if (found) {
    const value = quantityOf(found.value);
    tx = { ...found, value: value === null ? null : formatEther(value) };
  } else {
    const client = getClient();
    const fromNode = await client.getTransaction({ hash }).catch(() => null);
    if (!fromNode) {
      const block = await client.getBlock({ blockHash: hash }).catch(() => null);
      return reply(block ? { error: true, isBlock: true } : { error: true });
    }
    tx = { ...fromNode, value: formatEther(fromNode.value) };
    const receipt = await client.getTransactionReceipt({ hash }).catch(() => null);
    if (receipt) {
      tx.gasUsed = receipt.gasUsed;
      tx.status = receipt.status === 'success' ? 1 : 0;
      if (!fromNode.to && receipt.contractAddress) tx.creates = receipt.contractAddress;
    }
    const block =
      fromNode.blockNumber === null || fromNode.blockNumber === undefined
        ? null
        : await client.getBlock({ blockNumber: fromNode.blockNumber }).catch(() => null);
    if (block) tx.timestamp = block.timestamp;
    tx.isTrace = tx.input !== '0x';
  }

  // Without the node's head the confirmations are not known; the transaction still is, and a
  // stored one is answered while the node is away
  const head = await getClient()
    .getBlockNumber()
    .catch(() => null);
  const pending = tx.blockNumber === null || tx.blockNumber === undefined;
  const minedIn = quantityOf(tx.blockNumber);
  // Not mined: none. Mined, but the record's block number cannot be read or the node is not
  // there yet: not known.
  tx.confirmations = pending
    ? 0
    : minedIn === null || head === null || head < minedIn
      ? null
      : Number(head + 1n - minedIn);
  if (pending) tx.confirmation = 0;

  // What the record does not hold as a number is null, not 0: no gas price, no fee
  const gasPrice = quantityOf(tx.gasPrice);
  const gasUsed = quantityOf(tx.gasUsed);
  tx.gasPriceGwei = gasPrice === null ? null : formatGwei(gasPrice);
  tx.gasPriceEther = gasPrice === null ? null : formatEther(gasPrice);
  tx.txFee = gasPrice === null || gasUsed === null ? null : Number(formatEther(gasPrice * gasUsed));

  // The fiat figures are an extra: without the database, or when the price cannot be read, the
  // transaction is answered without them. Each needs its own figure in the coin.
  if (config.settings?.useFiat && database) {
    try {
      const latestPrice = await Market.findOne().sort({ timestamp: -1 }).lean();
      const quote = latestPrice?.quoteUSD;
      if (typeof quote === 'number' && Number.isFinite(quote) && quote > 0) {
        if (typeof tx.txFee === 'number') tx.txFeeUSD = tx.txFee * quote;
        if (typeof tx.value === 'string') tx.valueUSD = Number(tx.value) * quote;
      }
    } catch {
      // no fiat figures this time
    }
  }
  return reply(tx);
}

async function relayAddress(address: `0x${string}`, options: string[]): Promise<NextResponse> {
  const result: Record<string, unknown> = {};
  try {
    if (options.includes('balance')) {
      result.balance = formatEther(await getClient().getBalance({ address }));
    }
    if (options.includes('count')) {
      result.count = await getClient().getTransactionCount({ address });
    }
    if (options.includes('bytecode')) result.bytecode = await getCode(address);
  } catch {
    return reply({ error: true });
  }
  return reply(result);
}
