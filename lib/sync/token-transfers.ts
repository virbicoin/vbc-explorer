/**
 * VRC-20 and VRC-721 transfer events as `tokentransfers` documents (tools/tokens.ts).
 *
 * One document is stored per event, keyed by transaction hash and log index.
 * Before the log index was stored the key was transaction hash + token (VRC-20) or
 * token + id + block + recipient (VRC-721), so events that shared a key kept only one
 * document: a swap through a pair or a fee-on-transfer token moving the same token twice
 * in a transaction, an NFT going A → B → A → B within one block. Those documents carry no
 * `logIndex`; they are replaced the first time the full history of their token has been
 * stored again.
 */

export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

/** The fields of a node log the transfer document is built from. */
export interface TransferLog {
  topics?: ReadonlyArray<unknown>;
  data?: unknown;
  blockNumber?: unknown;
  transactionHash?: unknown;
  logIndex?: unknown;
}

/**
 * A wrapped coin (WETH9 and the contracts built like it) mints and burns without Transfer events:
 * deposit() emits Deposit(address indexed dst, uint wad), withdraw() Withdrawal(address indexed
 * src, uint wad). Read as transfers from and to the zero address, as Blockscout indexes them, its
 * holders and supply add up to the coins the contract holds.
 */
export const DEPOSIT_TOPIC = '0xe1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c';
export const WITHDRAWAL_TOPIC =
  '0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65';
const ZERO_TOPIC = `0x${'0'.repeat(64)}`;

/** A wrapped coin's Deposit as the Transfer of a mint, its Withdrawal as that of a burn. */
export function wrappedCoinTransferLog<T extends TransferLog>(log: T): T {
  const topics = log.topics ?? [];
  // the indexed account is the second topic; a log of another shape is no deposit or withdrawal
  if (topics.length !== 2) return log;
  const event = String(topics[0]).toLowerCase();
  if (event === DEPOSIT_TOPIC) return { ...log, topics: [TRANSFER_TOPIC, ZERO_TOPIC, topics[1]] };
  if (event === WITHDRAWAL_TOPIC)
    return { ...log, topics: [TRANSFER_TOPIC, topics[1], ZERO_TOPIC] };
  return log;
}

export interface Erc20TransferDoc {
  tokenAddress: string;
  transactionHash: string;
  logIndex: number;
  blockNumber: number;
  from: string;
  to: string;
  value: string;
  timestamp: Date;
}

export interface NftTransferDoc {
  tokenAddress: string;
  transactionHash: string;
  logIndex: number;
  blockNumber: number;
  from: string;
  to: string;
  /** One token per event. */
  value: '1';
  /** The id as nftTokenId() stores it. */
  tokenId: number | string;
  timestamp: Date;
}

const topicAddress = (topic: unknown) => `0x${String(topic).slice(26)}`.toLowerCase();

/**
 * A VRC-721 token id as it is stored: a number while it is exact as one (up to 2^53 − 1, what
 * every collection stored so far has), its decimal string above that. Ids are uint256; turned
 * into a number, 2^53 and 2^53 + 1 became the same id and two tokens counted as one.
 */
export function nftTokenId(id: bigint | number | string): number | string {
  const value = BigInt(id);
  return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString();
}

/** The same id from a decimal string of a URL or a request (null: not a token id). */
export function parseNftTokenId(text: unknown): number | string | null {
  return typeof text === 'string' && /^\d{1,78}$/.test(text) ? nftTokenId(text) : null;
}

/** Order of two stored ids by value (numbers and decimal strings mixed). */
export function compareNftTokenIds(a: number | string, b: number | string): number {
  const [x, y] = [BigInt(a), BigInt(b)];
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * The `tokentransfers` document of a VRC-721 Transfer event (sender, recipient and id are the
 * indexed topics; a contract that does not index the id has it as the event data); null when
 * the log lacks what identifies the event.
 */
export function nftTransferFromLog(
  log: TransferLog,
  tokenAddress: string,
  blockTimestamp: number | bigint
): NftTransferDoc | null {
  const topics = log.topics ?? [];
  if (topics.length < 3 || !log.transactionHash) return null;
  if (log.logIndex === undefined || log.logIndex === null || log.blockNumber === undefined) {
    return null;
  }
  const logIndex = Number(log.logIndex);
  const blockNumber = Number(log.blockNumber);
  if (!Number.isSafeInteger(logIndex) || !Number.isSafeInteger(blockNumber)) return null;
  const id = topics[3] ?? log.data;
  if (typeof id !== 'string' || !/^0x[0-9a-fA-F]+$/.test(id)) return null;
  return {
    tokenAddress: tokenAddress.toLowerCase(),
    transactionHash: String(log.transactionHash).toLowerCase(),
    logIndex,
    blockNumber,
    from: topicAddress(topics[1]),
    to: topicAddress(topics[2]),
    value: '1',
    tokenId: nftTokenId(BigInt(id)),
    timestamp: new Date(Number(blockTimestamp) * 1000),
  };
}

/**
 * The `tokentransfers` document of a VRC-20 Transfer event; null when the log
 * lacks what identifies the event (sender and recipient topics, transaction
 * hash, log index).
 */
export function erc20TransferFromLog(
  log: TransferLog,
  tokenAddress: string,
  blockTimestamp: number | bigint
): Erc20TransferDoc | null {
  const topics = log.topics ?? [];
  if (topics.length < 3 || !log.transactionHash) return null;
  if (log.logIndex === undefined || log.logIndex === null || log.blockNumber === undefined) {
    return null;
  }
  const logIndex = Number(log.logIndex);
  const blockNumber = Number(log.blockNumber);
  if (!Number.isSafeInteger(logIndex) || !Number.isSafeInteger(blockNumber)) return null;

  const data = typeof log.data === 'string' ? log.data : '';
  return {
    tokenAddress: tokenAddress.toLowerCase(),
    transactionHash: String(log.transactionHash).toLowerCase(),
    logIndex,
    blockNumber,
    from: topicAddress(topics[1]),
    to: topicAddress(topics[2]),
    // the amount is the event data; an event without data moved nothing
    value: data && data !== '0x' ? BigInt(data).toString() : '0',
    timestamp: new Date(Number(blockTimestamp) * 1000),
  };
}

/** Bulk operations storing one document per event (transaction hash + log index). */
export function erc20TransferUpserts(transfers: Array<Erc20TransferDoc | NftTransferDoc>) {
  return transfers.map((transfer) => ({
    updateOne: {
      filter: { transactionHash: transfer.transactionHash, logIndex: transfer.logIndex },
      update: { $set: transfer },
      upsert: true,
    },
  }));
}

/**
 * The documents of a token written before the log index was stored (see the
 * file comment). `tokenId: null` keeps NFT transfers out of the match.
 */
export function legacyErc20TransferFilter(tokenAddress: string) {
  return { tokenAddress: tokenAddress.toLowerCase(), tokenId: null, logIndex: { $exists: false } };
}

/**
 * The VRC-721 documents of a token written before the log index was stored. VRC-1155 documents
 * always had one.
 */
export function legacyNftTransferFilter(tokenAddress: string) {
  return {
    tokenAddress: tokenAddress.toLowerCase(),
    tokenId: { $ne: null },
    tokenType: { $ne: 'VRC-1155' },
    logIndex: { $exists: false },
  };
}

/** The collection operations used here (a MongoDB driver collection satisfies it). */
export interface TransferCollection {
  bulkWrite(operations: ReturnType<typeof erc20TransferUpserts>): Promise<unknown>;
  deleteMany(filter: Record<string, unknown>): Promise<{ deletedCount?: number }>;
}

export interface StoreTransfersResult {
  stored: number;
  legacyRemoved: number;
}

/**
 * Stores the transfer history of a VRC-20 token (or, with `nft`, of a VRC-721 collection), one
 * document per event.
 *
 * `complete` says that `transfers` is every Transfer event of the token since
 * its first block. Only then are the token's documents without a log index
 * removed: every event they stood for has just been written, so nothing is
 * lost, and on an incomplete run they stay as the only record of the events
 * that could not be read. The new documents are written before the old ones
 * are removed, so an interrupted run leaves duplicates for the next run to
 * clear, never a gap.
 */
export async function storeErc20Transfers(
  collection: TransferCollection,
  tokenAddress: string,
  transfers: Array<Erc20TransferDoc | NftTransferDoc>,
  options: { complete: boolean; batchSize?: number; nft?: boolean }
): Promise<StoreTransfersResult> {
  const batchSize = options.batchSize ?? 200;
  for (let start = 0; start < transfers.length; start += batchSize) {
    await collection.bulkWrite(erc20TransferUpserts(transfers.slice(start, start + batchSize)));
  }

  let legacyRemoved = 0;
  if (options.complete) {
    const removed = await collection.deleteMany(
      options.nft ? legacyNftTransferFilter(tokenAddress) : legacyErc20TransferFilter(tokenAddress)
    );
    legacyRemoved = removed.deletedCount ?? 0;
  }
  return { stored: transfers.length, legacyRemoved };
}
