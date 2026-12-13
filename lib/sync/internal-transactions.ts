/**
 * Internal transactions (calls, contract creations and selfdestructs made inside a
 * transaction) from the node's call traces, stored in `InternalTransaction`
 * (tools/internal-txs.ts).
 *
 * - The source is the Parity-style `trace_transaction` (OpenEthereum / Ovbc with
 *   `--tracing on`; Erigon and Nethermind answer it too). On Ovbc the trace API is
 *   usually only open on the IPC socket, which `createTraceSource()` accepts.
 *   A node without it (Geth and its forks: Gvbc, core-geth) is traced with
 *   `debug_traceTransaction` and the built-in `callTracer` (needs the `debug`
 *   namespace and, for old blocks, an archive node); `parityTracesFromGethCallTrace()`
 *   turns the call tree into the same frames, so everything after the source is
 *   the same for both kinds of node.
 * - Every frame except the top-level call is stored, as on Blockscout: the
 *   top-level call is the transaction itself, a top-level creation is kept
 *   because it names the created contract. Block rewards are not internal
 *   transactions.
 * - A call into a precompile that moves no value is not a frame here.
 *   OpenEthereum's trace leaves it out, and so did Geth's JS `callTracer` before
 *   1.10; Geth's native `callTracer` lists it (every ecrecover becomes a frame).
 *   `parityTracesFromGethCallTrace()` drops it, so both kinds of node give a
 *   transaction the same frames.
 * - `error` is the frame's own error; `reverted` also covers the frames below a
 *   failed one, whose effects (value moved, contract created) were undone.
 * - Writes go block range by block range and replace whatever the range held,
 *   so a run can be repeated, and a transaction that moved to another block in
 *   a reorganisation never keeps its old frames. The progress marker
 *   (scan_progress 'internal-transactions') is handled by lib/sync/range-scan.ts.
 */

import { createClient, http, webSocket, type Transport } from 'viem';
import { ipc } from 'viem/node';
import { InternalTransaction, type IInternalTransaction, type Plain } from '../../models/index';
import { blockTimes, loadRangeTransactions, type StoredTransaction } from './range-scan';

/** One frame of a `trace_transaction` answer. */
export interface ParityTrace {
  type: string;
  action: {
    callType?: string;
    from?: string;
    to?: string;
    value?: string;
    gas?: string;
    input?: string;
    init?: string;
    creationMethod?: string;
    address?: string;
    refundAddress?: string;
    balance?: string;
  };
  result?: { gasUsed?: string; output?: string; address?: string; code?: string } | null;
  error?: string;
  subtraces?: number;
  traceAddress?: number[];
  transactionHash?: string | null;
  transactionPosition?: number | null;
  blockHash?: string;
  blockNumber?: number;
}

/** The stored form of one frame (models/index.ts IInternalTransaction). */
export type InternalTransactionDoc = Plain<IInternalTransaction>;

/** The transaction a trace belongs to, as stored in `Transaction`. */
export interface TraceContext {
  transactionHash: string;
  blockNumber: number;
  blockHash: string;
  transactionIndex: number;
  timestamp: number;
}

const lower = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value.toLowerCase() : null;

/** Decimal string of a hex quantity ('0' for a missing or empty one). */
export function quantity(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return BigInt(value).toString();
  if (typeof value !== 'string' || value === '' || value === '0x') return '0';
  return BigInt(value).toString();
}

const pathKey = (path: number[]) => path.join(',');

/**
 * The documents of a transaction's trace. Frames keep their position in the
 * trace as `index`; the top-level call is left out and reward frames ignored.
 */
export function internalTransactionsFromTraces(
  traces: ParityTrace[],
  context: TraceContext
): InternalTransactionDoc[] {
  const frames = traces.filter((trace) => trace.type !== 'reward');
  const failed = new Set(
    frames.filter((trace) => trace.error).map((trace) => pathKey(trace.traceAddress ?? []))
  );
  const docs: InternalTransactionDoc[] = [];

  frames.forEach((trace, index) => {
    const path = trace.traceAddress ?? [];
    if (trace.type === 'call' && path.length === 0) return; // the transaction itself

    let reverted = Boolean(trace.error);
    for (let depth = 0; !reverted && depth < path.length; depth++) {
      if (failed.has(pathKey(path.slice(0, depth)))) reverted = true;
    }

    const { action } = trace;
    const result = trace.result ?? null;
    const base = {
      transactionHash: context.transactionHash,
      index,
      traceAddress: path,
      blockNumber: context.blockNumber,
      blockHash: context.blockHash,
      transactionIndex: context.transactionIndex,
      timestamp: context.timestamp,
      gasUsed: result?.gasUsed !== undefined ? quantity(result.gasUsed) : null,
      error: trace.error ?? null,
      reverted,
    };

    if (trace.type === 'call') {
      docs.push({
        ...base,
        type: 'call',
        callType: action.callType ?? 'call',
        from: lower(action.from) ?? '',
        to: lower(action.to),
        value: quantity(action.value),
        gas: quantity(action.gas),
      });
    } else if (trace.type === 'create') {
      const created = trace.error ? null : lower(result?.address);
      docs.push({
        ...base,
        type: action.creationMethod === 'create2' ? 'create2' : 'create',
        callType: null,
        from: lower(action.from) ?? '',
        to: null,
        ...(created ? { createdContract: created } : {}),
        value: quantity(action.value),
        gas: quantity(action.gas),
      });
    } else if (trace.type === 'suicide' || trace.type === 'selfdestruct') {
      docs.push({
        ...base,
        type: 'selfdestruct',
        callType: null,
        from: lower(action.address) ?? '',
        to: lower(action.refundAddress),
        value: quantity(action.balance),
        gas: '0',
        gasUsed: null,
      });
    }
  });
  return docs;
}

// ---------------------------------------------------------------------------
// Geth call traces

/** One frame of Geth's `callTracer` (debug_traceTransaction with `{ tracer: 'callTracer' }`). */
export interface GethCallFrame {
  type: string;
  from?: string;
  to?: string;
  value?: string;
  gas?: string;
  gasUsed?: string;
  input?: string;
  output?: string;
  error?: string;
  calls?: GethCallFrame[];
}

/**
 * Precompiled contracts on Ethereum and the chains that follow it: 0x01-0x11 (up to the BLS12-381
 * set) and P256VERIFY at 0x100.
 */
const PRECOMPILE_ADDRESSES = new Set(
  [...Array.from({ length: 0x11 }, (_, i) => i + 1), 0x100].map(
    (n) => `0x${n.toString(16).padStart(40, '0')}`
  )
);

/**
 * A call into a precompile that moves no value and calls nothing. OpenEthereum's
 * `trace_transaction` leaves these out below the top level, and so did Geth's JS `callTracer`
 * before 1.10; Geth's native `callTracer` lists them.
 */
function isPrecompileCall(frame: GethCallFrame): boolean {
  const kind = (frame.type || 'CALL').toUpperCase();
  if (!['CALL', 'CALLCODE', 'STATICCALL', 'DELEGATECALL'].includes(kind)) return false;
  if (frame.calls?.length) return false;
  const movesValue = kind === 'CALL' || kind === 'CALLCODE';
  if (movesValue && quantity(frame.value) !== '0') return false;
  return PRECOMPILE_ADDRESSES.has((frame.to ?? '').toLowerCase());
}

/**
 * Parity-style frames, depth first as `trace_transaction` lists them, from a Geth call tree:
 * `traceAddress` is the path of child indices and `subtraces` the number of children. Value is
 * only moved by CALL / CALLCODE frames, so DELEGATECALL and STATICCALL get 0 whatever the tracer
 * repeats from the caller. Calls into a precompile that move no value are left out
 * (`isPrecompileCall()`), and the frames after them are numbered as OpenEthereum numbers them.
 */
export function parityTracesFromGethCallTrace(root: GethCallFrame): ParityTrace[] {
  const frames: ParityTrace[] = [];
  const walk = (frame: GethCallFrame, traceAddress: number[]) => {
    const kind = (frame.type || 'CALL').toUpperCase();
    const calls = (frame.calls ?? []).filter((child) => !isPrecompileCall(child));
    const base = {
      subtraces: calls.length,
      traceAddress,
      ...(frame.error ? { error: frame.error } : {}),
    };
    if (kind === 'CREATE' || kind === 'CREATE2') {
      frames.push({
        ...base,
        type: 'create',
        action: {
          from: frame.from,
          value: frame.value ?? '0x0',
          gas: frame.gas,
          init: frame.input,
          creationMethod: kind.toLowerCase(),
        },
        result: frame.error
          ? null
          : { gasUsed: frame.gasUsed, address: frame.to, code: frame.output ?? '0x' },
      });
    } else if (kind === 'SELFDESTRUCT') {
      frames.push({
        ...base,
        type: 'suicide',
        action: { address: frame.from, refundAddress: frame.to, balance: frame.value ?? '0x0' },
        result: null,
      });
    } else {
      const movesValue = kind === 'CALL' || kind === 'CALLCODE';
      frames.push({
        ...base,
        type: 'call',
        action: {
          callType: kind.toLowerCase(),
          from: frame.from,
          to: frame.to,
          value: movesValue ? (frame.value ?? '0x0') : '0x0',
          gas: frame.gas,
          input: frame.input ?? '0x',
        },
        result: frame.error
          ? null
          : { gasUsed: frame.gasUsed ?? '0x0', output: frame.output ?? '0x' },
      });
    }
    calls.forEach((child, index) => walk(child, [...traceAddress, index]));
  };
  walk(root, []);
  return frames;
}

/** True when the node says it has no such method (JSON-RPC -32601 or the usual wording). */
export function isMethodMissing(error: unknown): boolean {
  const seen = new Set<unknown>();
  const visit = (value: unknown): boolean => {
    if (!value || typeof value !== 'object' || seen.has(value)) return false;
    seen.add(value);
    const record = value as {
      code?: unknown;
      message?: unknown;
      error?: unknown;
      info?: unknown;
      cause?: unknown;
    };
    if (record.code === -32601) return true;
    if (
      typeof record.message === 'string' &&
      /method .*(does not exist|not available|not found|not supported)|unknown method/i.test(
        record.message
      )
    ) {
      return true;
    }
    return visit(record.error) || visit(record.info) || visit(record.cause);
  };
  return visit(error);
}

// ---------------------------------------------------------------------------
// Trace source

export interface TraceSource {
  /**
   * The trace of a transaction; null or [] when the node does not know it. Throws
   * TraceFailedError when the node cannot trace this one transaction; any other error means the
   * node could not be reached.
   */
  traceTransaction(hash: string): Promise<ParityTrace[] | null>;
  close(): void;
}

/**
 * The node could not trace this transaction: it answered with an error (Geth's tracer limit,
 * a transaction it does not know), or it kept the trace past the time limit while it answers
 * other requests. The indexer counts it against the transaction and skips it after a while;
 * until 2026-12-13 it was taken for a connection error, and one transaction too heavy to trace
 * held the indexer at its range for good.
 */
export class TraceFailedError extends Error {
  override name = 'TraceFailedError';
}

type ErrorLink = { name?: unknown; code?: unknown; details?: unknown; cause?: unknown };

/** The node's JSON-RPC error inside a viem error (so the request reached the node), or null. */
function nodeAnswer(error: unknown): { code: unknown; message: string } | null {
  let link = error as ErrorLink | undefined;
  for (let depth = 0; link && depth < 10; depth++, link = link.cause as ErrorLink | undefined) {
    // viem's transports (http, ipc, ws) make this from an answer that carries an error
    if (link.name === 'RpcRequestError') {
      return { code: link.code, message: typeof link.details === 'string' ? link.details : '' };
    }
  }
  return null;
}

function isTimeout(error: unknown): boolean {
  let link = error as ErrorLink | undefined;
  for (let depth = 0; link && depth < 10; depth++, link = link.cause as ErrorLink | undefined) {
    if (link.name === 'TimeoutError') return true;
  }
  return false;
}

const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * Where the traces come from, without credentials: an IPC socket path
 * (optionally `ipc://`-prefixed) or an http(s) / ws(s) URL.
 */
export function describeTraceSource(url: string): string {
  if (/^(https?|wss?):\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      return `${parsed.protocol}//${parsed.host}`;
    } catch {
      return 'invalid URL';
    }
  }
  return `ipc ${url.replace(/^ipc:\/\//i, '')}`;
}

/**
 * A trace source over the node's IPC socket or JSON-RPC URL. The socket is closed (and opened
 * again by the next call) only when the node could not be reached: an error the node answered,
 * or a trace that ran out of time while the node answers, leaves the other calls on it alone.
 */
export function createTraceSource(url: string, timeoutMs = DEFAULT_TIMEOUT_MS): TraceSource {
  // one request per call and no retries: the indexer decides what a failure means
  const options = { timeout: timeoutMs, retryCount: 0 };
  const transport: Transport = /^https?:\/\//i.test(url)
    ? http(url, options)
    : /^wss?:\/\//i.test(url)
      ? webSocket(url, options)
      : ipc(url.replace(/^ipc:\/\//i, ''), options);
  const client = createClient({ transport });
  // a socket (ws / ipc) is closed so that the next call connects again; http has none
  const close = () => {
    const socket = client.transport as { getRpcClient?: () => Promise<{ close(): void }> };
    socket.getRpcClient?.().then(
      (rpc) => rpc.close(),
      () => undefined
    );
  };
  // 'parity' once trace_transaction answered, 'geth' once the node said it has no such method
  let flavor: 'parity' | 'geth' | null = null;
  const send = (method: string, params: unknown[]) =>
    client.request({ method, params } as never) as Promise<unknown>;
  const answers = () =>
    send('eth_blockNumber', []).then(
      () => true,
      () => false
    );
  return {
    async traceTransaction(hash) {
      try {
        if (flavor !== 'geth') {
          try {
            const result = await send('trace_transaction', [hash]);
            flavor = 'parity';
            return Array.isArray(result) ? (result as ParityTrace[]) : null;
          } catch (error) {
            // calls run in parallel: every one that was already on its way when the first
            // answer came back fails the same way and takes the same turn
            if (flavor === 'parity' || !isMethodMissing(error)) throw error;
            flavor = 'geth';
          }
        }
        // callTracer names neither the transaction nor its block; the indexer checks both
        // (a trace of another transaction, or of a block that was reorganised away, is not
        // stored), so they come from the node's view of the transaction
        // the tracer's own limit ends before ours: a trace too heavy for the node then comes
        // back as the node's error instead of a timeout of this client
        const tracerSeconds = Math.max(1, Math.ceil(timeoutMs / 1000) - 5);
        const [tree, tx] = (await Promise.all([
          send('debug_traceTransaction', [
            hash,
            { tracer: 'callTracer', timeout: `${tracerSeconds}s` },
          ]),
          send('eth_getTransactionByHash', [hash]),
        ])) as [
          GethCallFrame | null,
          {
            hash?: string;
            blockHash?: string;
            blockNumber?: string;
            transactionIndex?: string;
          } | null,
        ];
        if (!tree || typeof tree !== 'object' || !tx?.blockHash) return null;
        const located = {
          transactionHash: (tx.hash ?? hash).toLowerCase(),
          blockHash: tx.blockHash.toLowerCase(),
          blockNumber: tx.blockNumber ? Number(tx.blockNumber) : undefined,
          transactionPosition: tx.transactionIndex ? Number(tx.transactionIndex) : undefined,
        };
        return parityTracesFromGethCallTrace(tree).map((frame) => ({ ...frame, ...located }));
      } catch (error) {
        // The node answered for this transaction: the connection is fine (closing it here cut
        // the traces of the other transactions in flight on it as well). A missing method is
        // the node's set-up, not this transaction: it stays an error that stops the indexer.
        const answer = nodeAnswer(error);
        if (answer && !isMethodMissing(error)) {
          const text = answer.message.slice(0, 200);
          throw new TraceFailedError(
            `the node could not trace it (${String(answer.code)}: ${text})`
          );
        }
        // No answer in time, while the node answers a block number: the trace is the problem
        if (isTimeout(error) && (await answers())) {
          throw new TraceFailedError(
            `no trace within ${timeoutMs / 1000} s, while the node answers other requests`
          );
        }
        close(); // the next call opens a new connection
        throw error;
      }
    },
    close,
  };
}

// ---------------------------------------------------------------------------
// Indexing

export interface IndexRangeOptions {
  /** Transactions traced at the same time (default 4). */
  concurrency?: number;
  /** A range is cut after the block that brings it over this many transactions (default 500). */
  maxTransactions?: number;
  /** Transactions to treat as having no internal transactions (they could not be traced). */
  skip?: ReadonlySet<string>;
}

export interface IndexRangeFailure {
  blockNumber: number;
  transactionHash: string;
  /** The block the transaction is stored in (given up on there, it is tried again in any other). */
  blockHash?: string;
  reason: string;
}

export interface IndexRangeResult {
  from: number;
  /** Last block written; from - 1 when nothing could be written. */
  committedTo: number;
  transactions: number;
  internalTransactions: number;
  /** Contracts created inside the committed transactions (successful creations only). */
  createdContracts: Array<{
    address: string;
    creator: string;
    transactionHash: string;
    blockNumber: number;
  }>;
  /** The first transaction that could not be traced; blocks from its block on are not written. */
  failure: IndexRangeFailure | null;
}

/**
 * Trace the stored transactions of blocks [from, to] and replace the range's
 * internal transactions. Only whole blocks below the first transaction that
 * cannot be traced (unknown to the node, an error or no answer for this one
 * transaction: TraceFailedError, or traced in another block than the stored one)
 * are written. Other errors (the node could not be reached) are thrown.
 */
export async function indexInternalTransactions(
  source: TraceSource,
  from: number,
  to: number,
  options: IndexRangeOptions = {}
): Promise<IndexRangeResult> {
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const { rows, to: rangeEnd } = await loadRangeTransactions(
    from,
    to,
    Math.max(1, options.maxTransactions ?? 500)
  );
  const missingTimes = await blockTimes([
    ...new Set(rows.filter((row) => !row.timestamp).map((row) => row.blockNumber)),
  ]);

  const traced = new Map<string, InternalTransactionDoc[]>();
  let failure: IndexRangeFailure | null = null;
  const fail = (row: StoredTransaction, reason: string) => {
    if (!failure || row.blockNumber < failure.blockNumber) {
      failure = {
        blockNumber: row.blockNumber,
        transactionHash: row.hash,
        ...(row.blockHash ? { blockHash: row.blockHash.toLowerCase() } : {}),
        reason,
      };
    }
  };

  let next = 0;
  const worker = async () => {
    while (next < rows.length) {
      const row = rows[next++];
      const hash = row.hash.toLowerCase();
      if (failure && row.blockNumber >= failure.blockNumber) continue;
      if (options.skip?.has(hash)) {
        traced.set(hash, []);
        continue;
      }
      let traces: ParityTrace[] | null;
      try {
        traces = await source.traceTransaction(hash);
      } catch (error) {
        if (!(error instanceof TraceFailedError)) throw error; // the node is away
        fail(row, error.message);
        continue;
      }
      if (!traces || traces.length === 0) {
        fail(row, 'the node has no trace for this transaction');
        continue;
      }
      const head = traces[0];
      const tracedBlockHash = lower(head.blockHash);
      const storedBlockHash = lower(row.blockHash);
      if (lower(head.transactionHash) !== hash) {
        fail(row, 'the trace belongs to another transaction');
        continue;
      }
      if (tracedBlockHash && storedBlockHash && tracedBlockHash !== storedBlockHash) {
        fail(row, `stored in block ${storedBlockHash}, traced in block ${tracedBlockHash}`);
        continue;
      }
      traced.set(
        hash,
        internalTransactionsFromTraces(traces, {
          transactionHash: hash,
          blockNumber: row.blockNumber,
          blockHash: storedBlockHash ?? tracedBlockHash ?? '',
          transactionIndex: Number(row.transactionIndex ?? head.transactionPosition ?? 0),
          timestamp: Number(row.timestamp) || missingTimes.get(row.blockNumber) || 0,
        })
      );
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, rows.length || 1) }, worker));

  const failedAt = (failure as IndexRangeFailure | null)?.blockNumber;
  const committedTo = failedAt !== undefined ? failedAt - 1 : rangeEnd;
  const committed = rows.filter((row) => row.blockNumber <= committedTo);
  const docs = committed.flatMap((row) => traced.get(row.hash.toLowerCase()) ?? []);

  if (committedTo >= from) {
    const hashes = committed.map((row) => row.hash.toLowerCase());
    // the range is rewritten as a whole: frames of transactions that left it go too
    await InternalTransaction.collection.deleteMany({
      $or: [
        { blockNumber: { $gte: from, $lte: committedTo } },
        ...(hashes.length > 0 ? [{ transactionHash: { $in: hashes } }] : []),
      ],
    });
    for (let start = 0; start < docs.length; start += 1000) {
      await InternalTransaction.collection.insertMany(docs.slice(start, start + 1000), {
        ordered: false,
      });
    }
  }

  return {
    from,
    committedTo,
    transactions: committed.length,
    internalTransactions: docs.length,
    createdContracts: docs
      .filter((doc) => doc.createdContract && !doc.reverted)
      .map((doc) => ({
        address: doc.createdContract as string,
        creator: doc.from,
        transactionHash: doc.transactionHash,
        blockNumber: doc.blockNumber,
      })),
    failure,
  };
}
