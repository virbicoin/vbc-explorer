/**
 * ChainNode over the shared node client (lib/web3/provider.ts), for tools/sync.ts,
 * tools/repair-chain.ts and the uncle reward backfill. Blocks and receipts keep viem's formats
 * (quantities as bigint), which normalize.ts stores as decimal strings.
 *
 * null means the node answered that it has no such block or receipt. A request that got no
 * answer (the node restarting, a timeout) throws: until 2026-12-13 both were null, so a receipt
 * lost to a restart was stored as "status unknown" for good, and a header lost to one could look
 * like a reorganisation.
 */
import { BlockNotFoundError, TransactionReceiptNotFoundError, numberToHex } from 'viem';
import { getClient } from '../web3/provider';
import { toHex, toNumber, type ChainNode, type RawBlock, type RawReceipt } from './normalize';

/** The value, or null when viem says the node has no such object (other errors are thrown). */
async function orNullWhenUnknown<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof BlockNotFoundError || error instanceof TransactionReceiptNotFoundError) {
      return null;
    }
    throw error;
  }
}

export function createChainNode(): ChainNode {
  const client = getClient();
  return {
    async getBlockNumber() {
      // asked every time: viem keeps a block number for 4 s by default, which held the
      // listener's 2-second poll to one request every 4 s and answered for a node already gone
      return toNumber(await client.getBlockNumber({ cacheTime: 0 }));
    },
    async getBlock(height) {
      const block = await orNullWhenUnknown(
        client.getBlock({ blockNumber: BigInt(height), includeTransactions: true })
      );
      return block ? (block as unknown as RawBlock) : null;
    },
    async getBlockHeader(height) {
      const block = await orNullWhenUnknown(client.getBlock({ blockNumber: BigInt(height) }));
      if (!block) return null;
      return {
        number: toNumber(block.number),
        hash: toHex(block.hash),
        parentHash: toHex(block.parentHash),
        receiptsRoot: toHex(block.receiptsRoot),
      };
    },
    async getTransactionReceipt(hash) {
      const receipt = await orNullWhenUnknown(
        client.getTransactionReceipt({ hash: hash as `0x${string}` })
      );
      return receipt ? (receipt as unknown as RawReceipt) : null;
    },
    async getUncle(blockHash, index) {
      const uncle = (await client.request({
        method: 'eth_getUncleByBlockHashAndIndex',
        params: [blockHash, numberToHex(index)],
      } as never)) as { number?: string; hash?: string; miner?: string } | null;
      return uncle ? { number: uncle.number, hash: uncle.hash, miner: uncle.miner } : null;
    },
  };
}
