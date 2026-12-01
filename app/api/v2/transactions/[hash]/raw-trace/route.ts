import { NextRequest } from 'next/server';
import { Transaction } from '@/models/index';
import { getTraceSourceUrl } from '@/lib/config';
import { apiCache } from '@/lib/cache';
import { isValidHash } from '@/lib/security';
import { enforceRateLimit } from '@/lib/security/rate-limits';
import { createTraceSource, type TraceSource } from '@/lib/sync/internal-transactions';
import { invalidParameter, json, notFound, v2Route } from '@/lib/api/v2/common';

let source: { url: string; trace: TraceSource } | null = null;

/** The trace source of the internal transaction indexer (traces.url / TRACE_RPC_URL), kept open. */
function traceSource(): TraceSource | null {
  const url = getTraceSourceUrl();
  if (!url) return null;
  if (source?.url !== url) {
    source?.trace.close();
    source = { url, trace: createTraceSource(url) };
  }
  return source.trace;
}

// Blockscout API v2 - the call trace of a transaction as the node gives it (Parity / OpenEthereum
// frames: Ovbc's trace_transaction, or Gvbc's callTracer converted to them), without the block and
// transaction fields Blockscout leaves out. Needs the trace source of the internal transactions.
export async function GET(request: NextRequest, { params }: { params: Promise<{ hash: string }> }) {
  return v2Route(request, async () => {
    const { hash } = await params;
    if (!isValidHash(hash)) return invalidParameter('Invalid transaction hash');
    const txHash = hash.toLowerCase();
    if (!(await Transaction.exists({ hash: txHash }))) return notFound();
    const trace = traceSource();
    if (!trace) {
      return json({ message: 'Raw traces are not available: no trace source is configured' }, 501);
    }
    const limited = enforceRateLimit(request, 'trace', { format: 'v2' });
    if (limited) return limited;

    const frames = await apiCache.getOrSet(
      `v2:raw-trace:${txHash}`,
      () => trace.traceTransaction(txHash),
      10 * 60 * 1000
    );
    if (!frames || frames.length === 0) return notFound();
    // Blockscout leaves out where the frame is (block and transaction)
    return json(
      frames.map((frame) => {
        const shown: Record<string, unknown> = { ...frame };
        for (const key of ['blockHash', 'blockNumber', 'transactionHash', 'transactionPosition']) {
          delete shown[key];
        }
        return shown;
      })
    );
  });
}
