/**
 * Node → database document normalization shared by tools/sync.ts and
 * tools/repair-chain.ts (lib/sync/reorg.ts).
 *
 * Every hash and address is stored lowercase. Quantities come from viem as bigint and from raw
 * JSON-RPC answers as hex strings; both are converted here.
 */

import type { IBlock, ITransaction, Plain } from '../../models/index';

export interface RawBlockHeader {
  number: number;
  hash: string;
  parentHash: string;
  /** The header's receipts root (repair-chain --fill-headers stores it on older blocks). */
  receiptsRoot?: string;
}

/** Block as returned by the node (viem's shapes: quantities as bigint). */
export interface RawBlock {
  number?: unknown;
  hash?: unknown;
  parentHash?: unknown;
  nonce?: unknown;
  sha3Uncles?: unknown;
  logsBloom?: unknown;
  transactionsRoot?: unknown;
  stateRoot?: unknown;
  receiptsRoot?: unknown;
  miner?: unknown;
  difficulty?: unknown;
  totalDifficulty?: unknown;
  extraData?: unknown;
  size?: unknown;
  gasLimit?: unknown;
  gasUsed?: unknown;
  timestamp?: unknown;
  /** London (EIP-1559) and later only. */
  baseFeePerGas?: unknown;
  transactions?: ReadonlyArray<RawTransaction | string>;
  uncles?: ReadonlyArray<unknown>;
}

/** Uncle header fields the sync needs (eth_getUncleByBlockHashAndIndex). */
export interface RawUncle {
  number?: unknown;
  hash?: unknown;
  miner?: unknown;
}

export interface RawTransaction {
  hash?: unknown;
  nonce?: unknown;
  blockHash?: unknown;
  blockNumber?: unknown;
  transactionIndex?: unknown;
  from?: unknown;
  to?: unknown;
  value?: unknown;
  gas?: unknown;
  gasPrice?: unknown;
  input?: unknown;
  data?: unknown;
  creates?: unknown;
}

export interface RawReceipt {
  status?: unknown;
  gasUsed?: unknown;
  contractAddress?: unknown;
}

/**
 * What the sync code needs from a node (chain-node.ts over viem; tests use a fake). null means
 * the node answered that it has no such object; a request that got no answer throws.
 */
export interface ChainNode {
  getBlockNumber(): Promise<number>;
  /** Full block with transaction objects, or null when the node has no block at that height. */
  getBlock(height: number): Promise<RawBlock | null>;
  /** Header only (hash / parentHash), or null. */
  getBlockHeader(height: number): Promise<RawBlockHeader | null>;
  /** null when the node does not know the transaction (a node that indexes recent ones only). */
  getTransactionReceipt(hash: string): Promise<RawReceipt | null>;
  /** Uncle `index` of the block with hash `blockHash`, or null. */
  getUncle(blockHash: string, index: number): Promise<RawUncle | null>;
}

/** A block as stored (models/index.ts IBlock), with the hashes of its transactions. */
export type BlockDoc = Plain<IBlock> & { transactions: string[] };

/** A transaction as stored (models/index.ts ITransaction). */
export type TransactionDoc = Plain<ITransaction>;

const HEX_QUANTITY = /^0x[0-9a-f]+$/i;

/** A number from a bigint, a decimal string or a JSON-RPC quantity ('0x886a2', as raw node answers carry). */
export const toNumber = (value: unknown): number => {
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string')
    return HEX_QUANTITY.test(value) ? Number(BigInt(value)) : parseInt(value, 10) || 0;
  return Number(value) || 0;
};

/** The PoW nonce as the decimal string the database has always held (viem returns it in hex). */
const toDecimalText = (value: unknown): string => {
  const text = toText(value);
  return HEX_QUANTITY.test(text) ? BigInt(text).toString() : text;
};

export const toText = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return `0x${Buffer.from(value).toString('hex')}`;
  return String(value);
};

export const toHex = (value: unknown): string => toText(value).toLowerCase();

const toStatus = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return value > 0n ? 1 : 0;
  if (typeof value === 'string')
    // viem reports 'success' / 'reverted'; raw JSON-RPC '0x1' / '0x0'
    return value === '1' || value === '0x1' || value === 'success' || value.toLowerCase() === 'true'
      ? 1
      : 0;
  return value ? 1 : 0;
};

/** Transaction hashes of a raw block (objects or bare hashes). */
export function blockTransactionHashes(block: RawBlock): string[] {
  return (block.transactions ?? []).map((tx) => toHex(typeof tx === 'string' ? tx : tx.hash));
}

/** Transaction objects of a raw block (bare hashes are skipped). */
export function blockTransactionObjects(block: RawBlock): RawTransaction[] {
  return (block.transactions ?? []).filter(
    (tx): tx is RawTransaction => typeof tx === 'object' && tx !== null
  );
}

export function normalizeBlock(raw: RawBlock): BlockDoc {
  return {
    number: toNumber(raw.number),
    hash: toHex(raw.hash),
    parentHash: toHex(raw.parentHash),
    nonce: toDecimalText(raw.nonce),
    sha3Uncles: toText(raw.sha3Uncles),
    logsBloom: toText(raw.logsBloom),
    transactionsRoot: toText(raw.transactionsRoot),
    stateRoot: toText(raw.stateRoot),
    receiptRoot: toText(raw.receiptsRoot),
    miner: raw.miner ? toHex(raw.miner) : null,
    difficulty: toText(raw.difficulty),
    totalDifficulty: toText(raw.totalDifficulty),
    extraData: toText(raw.extraData),
    size: toNumber(raw.size),
    gasLimit: toNumber(raw.gasLimit),
    gasUsed: toNumber(raw.gasUsed),
    timestamp: toNumber(raw.timestamp),
    transactions: blockTransactionHashes(raw),
    uncles: (raw.uncles ?? []).map(toText),
    ...(raw.baseFeePerGas !== undefined && raw.baseFeePerGas !== null
      ? { baseFeePerGas: BigInt(toText(raw.baseFeePerGas)).toString() }
      : {}),
  };
}

export function normalizeTransaction(
  tx: RawTransaction,
  receipt: RawReceipt | null,
  block: RawBlock
): TransactionDoc {
  const created = receipt?.contractAddress ?? tx.creates;
  return {
    hash: toHex(tx.hash),
    nonce: toNumber(tx.nonce),
    blockHash: toHex(tx.blockHash || block.hash),
    blockNumber: toNumber(tx.blockNumber ?? block.number),
    transactionIndex: toNumber(tx.transactionIndex),
    from: tx.from ? toHex(tx.from) : null,
    to: tx.to ? toHex(tx.to) : null,
    creates: created ? toHex(created) : null,
    value: toText(tx.value || '0'),
    gas: toNumber(tx.gas),
    gasUsed: receipt ? toNumber(receipt.gasUsed) : 0,
    gasPrice: toText(tx.gasPrice || '0'),
    input: toText(tx.input ?? tx.data ?? '0x'),
    timestamp: toNumber(block.timestamp),
    status: receipt ? toStatus(receipt.status) : null,
  };
}
