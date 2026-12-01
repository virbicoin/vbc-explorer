import { NextRequest } from 'next/server';
import { Block } from '@/models/index';
import { getClient } from '@/lib/web3/provider';
import { json, v2Route } from '@/lib/api/v2/common';

/** The newest stored block must be younger than this (Blockscout's default healthy period). */
const HEALTHY_AGE_SECONDS = 5 * 60;

const blockTime = (seconds: number) =>
  `${new Date(seconds * 1000).toISOString().slice(0, 19).replace('T', ' ')}Z`;

// Blockscout's health check: healthy while the node answers and the newest stored block is less
// than five minutes old. 200 when healthy, 503 when not (with the reason in `error`).
export async function GET(request: NextRequest) {
  return v2Route(request, async () => {
    const [stored, node] = await Promise.all([
      Block.findOne().sort({ number: -1 }).select('number timestamp').lean() as Promise<{
        number: number;
        timestamp?: number;
      } | null>,
      getClient()
        .request({ method: 'eth_blockNumber' } as never)
        .then((hex) => BigInt(hex as string))
        .catch(() => null),
    ]);
    const age = stored?.timestamp ? Math.floor(Date.now() / 1000) - stored.timestamp : null;
    const error =
      node === null
        ? 'The node does not answer'
        : !stored
          ? 'No block is stored'
          : age === null || age > HEALTHY_AGE_SECONDS
            ? `The newest stored block is ${age ?? 'of unknown'} seconds old`
            : null;
    return json(
      {
        error: error ? { code: 5001, message: error } : null,
        metadata: {
          blocks: {
            healthy: error === null,
            latest_block: {
              node: { number: node === null ? null : node.toString() },
              db: {
                timestamp: stored?.timestamp ? blockTime(stored.timestamp) : null,
                number: stored ? String(stored.number) : null,
              },
            },
          },
        },
        healthy: error === null,
      },
      error ? 503 : 200
    );
  });
}
