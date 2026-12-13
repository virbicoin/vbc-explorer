/**
 * POST /api/web3relay: malformed requests are a 400, and the node's answers (full of bigints)
 * come back as JSON. Until 2026-12-13 the transaction and block lookups always failed (JSON has
 * no bigint) and amounts of the coin were divided by 10^18 twice (1 VBC read "1e-18").
 *
 * The database and the two models are stand-ins: `database.up` says whether the connection
 * succeeds, and a test that needs a stored document spies on the model.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const HASH = `0x${'ab'.repeat(32)}` as const;
const ADDRESS = `0x${'cd'.repeat(20)}` as const;

const client = {
  getTransaction: vi.fn(async ({ hash }: { hash: string }) =>
    hash === HASH
      ? {
          hash: HASH,
          blockNumber: 90n,
          from: ADDRESS,
          to: ADDRESS,
          value: 10n ** 18n,
          gas: 21_000n,
          gasPrice: 2_000_000_000n,
          input: '0x',
          nonce: 3,
        }
      : Promise.reject(new Error('not found'))
  ),
  getTransactionReceipt: vi.fn(async () => ({
    gasUsed: 21_000n,
    status: 'success',
    contractAddress: null,
  })),
  getBlock: vi.fn(async (args: { blockNumber?: bigint; blockHash?: string }) =>
    args.blockNumber === undefined
      ? null
      : { number: args.blockNumber, timestamp: 1_760_000_000n, transactions: [] }
  ),
  getBlockNumber: vi.fn(async () => 99n),
  getBalance: vi.fn(async () => 5n * 10n ** 17n),
  getTransactionCount: vi.fn(async () => 7),
};

/** `broken`: the node client cannot be made at all (a provider URL that is no URL). */
const provider = { broken: false };
vi.mock('@/lib/web3/provider', () => ({
  getClient: () => {
    if (provider.broken) throw new Error('no node client');
    return client;
  },
  getCode: vi.fn(async () => '0x6080'),
}));
const database = { up: false };
vi.mock('@/lib/db', () => ({
  connectToDatabase: vi.fn(async () => {
    if (!database.up) throw new Error('no database here');
  }),
}));
// settings.useFiat is read once, when the route is loaded
vi.mock('@/lib/config', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/config')>();
  return {
    ...original,
    loadConfig: () => ({ ...original.loadConfig(), settings: { useFiat: true } }),
  };
});

const { POST } = await import('@/app/api/web3relay/route');
const { Market, Transaction } = await import('@/models/index');

/** What Transaction.findOne({ hash }).lean() gives while the database is up. */
const storeTransaction = (stored: Record<string, unknown> | null) =>
  vi.spyOn(Transaction, 'findOne').mockReturnValue({ lean: async () => stored } as never);
/** What Market.findOne().sort().lean() gives: the latest price. */
const latestPrice = (price: { quoteUSD: number } | null) =>
  ({ sort: () => ({ lean: async () => price }) }) as never;

let ip = 0;
async function relay(body: unknown) {
  ip += 1;
  const response = await POST(
    new NextRequest('https://explorer.example/api/web3relay', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-client-ip': `198.51.100.${ip}` },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  );
  return { status: response.status, headers: response.headers, body: await response.json() };
}

describe('POST /api/web3relay', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    database.up = false;
    provider.broken = false;
  });

  it('answers malformed requests with a 400 and asks the node nothing', async () => {
    for (const body of [
      'not json',
      [HASH],
      { tx: 'nope' },
      { tx: 12 },
      { addr: '0x1234', options: ['balance'] },
      { addr: ADDRESS },
      { addr: ADDRESS, options: ['balance', 'storage'] },
      { block: -1 },
      { block: '1e9' },
      { block: { $gt: 1 } },
      {},
    ]) {
      const { status, body: answer } = await relay(body);
      expect(status).toBe(400);
      expect(answer.error).toBe(true);
    }
    expect(client.getBalance).not.toHaveBeenCalled();
    expect(client.getBlock).not.toHaveBeenCalled();
  });

  it('returns a transaction from the node, with bigints as decimal strings', async () => {
    const { status, body } = await relay({ tx: HASH.toUpperCase().replace('0X', '0x') });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      hash: HASH,
      blockNumber: '90',
      value: '1',
      gasUsed: '21000',
      status: 1,
      timestamp: '1760000000',
      confirmations: 10,
      gasPriceGwei: '2',
      gasPriceEther: '0.000000002',
      txFee: 0.000042,
    });
  });

  it('returns a block (the lookup used to fail on every block)', async () => {
    const { status, body } = await relay({ block: 42 });
    expect(status).toBe(200);
    expect(body).toEqual({ number: '42', timestamp: '1760000000', transactions: [] });
    expect((await relay({ block: '0x2a' })).body.number).toBe('42');
  });

  it('reads the asked facts of an address', async () => {
    const { status, body } = await relay({
      addr: ADDRESS,
      options: ['balance', 'count', 'bytecode'],
    });
    expect(status).toBe(200);
    expect(body).toEqual({ balance: '0.5', count: 7, bytecode: '0x6080' });
  });

  it('says error for what the node does not know', async () => {
    expect((await relay({ tx: `0x${'ef'.repeat(32)}` })).body).toEqual({ error: true });
  });

  it('sends the security headers with every reply', async () => {
    const replies = [await relay({ block: 42 }), await relay({ tx: 'nope' })];
    // no node client: the one way to a 500
    provider.broken = true;
    replies.push(await relay({ tx: HASH }));
    expect(replies.map(({ status }) => status)).toEqual([200, 400, 500]);
    for (const { headers } of replies) {
      expect(headers.get('x-content-type-options')).toBe('nosniff');
      expect(headers.get('x-frame-options')).toBe('DENY');
      expect(headers.get('cache-control')).toBe('no-store, max-age=0');
      expect(headers.get('content-type')).toBe('application/json');
    }
  });

  it('answers null for the figures a stored transaction does not hold as numbers', async () => {
    database.up = true;
    vi.spyOn(Market, 'findOne').mockReturnValue(latestPrice({ quoteUSD: 2 }));
    // A gas price that is no number used to be a 500 (BigInt() of it), and a missing figure
    // counted as 0: no fee, no value.
    storeTransaction({ hash: HASH, blockNumber: 90, gasPrice: 'unknown', gasUsed: 21_000 });
    const unread = await relay({ tx: HASH });
    expect(unread.status).toBe(200);
    expect(unread.body).toMatchObject({
      hash: HASH,
      confirmations: 10,
      value: null,
      gasPriceGwei: null,
      gasPriceEther: null,
      txFee: null,
    });
    expect(unread.body).not.toHaveProperty('txFeeUSD');
    expect(unread.body).not.toHaveProperty('valueUSD');

    // no receipt was stored (gasUsed null): the price is known, the fee is not
    storeTransaction({
      hash: HASH,
      blockNumber: '0x5a',
      value: '0x0de0b6b3a7640000',
      gasPrice: 2_000_000_000,
      gasUsed: null,
    });
    const noReceipt = await relay({ tx: HASH });
    expect(noReceipt.body).toMatchObject({
      confirmations: 10,
      value: '1',
      valueUSD: 2,
      gasPriceGwei: '2',
      txFee: null,
    });
    expect(noReceipt.body).not.toHaveProperty('txFeeUSD');

    // A block number that cannot be read, or one the node has not reached: the confirmations
    // are not known (0 is what a transaction that is not mined has).
    storeTransaction({ hash: HASH, blockNumber: 'ninety', gasPrice: '1', gasUsed: 1 });
    expect((await relay({ tx: HASH })).body.confirmations).toBeNull();
    storeTransaction({ hash: HASH, blockNumber: 200, gasPrice: '1', gasUsed: 1 });
    expect((await relay({ tx: HASH })).body.confirmations).toBeNull();
  });

  it('answers a transaction without confirmations when the node does not give its head', async () => {
    client.getBlockNumber.mockRejectedValueOnce(new Error('the node is away'));
    const fromNode = await relay({ tx: HASH });
    expect(fromNode.status).toBe(200);
    expect(fromNode.body).toMatchObject({ hash: HASH, blockNumber: '90', confirmations: null });

    // A stored transaction is known without the node: it is answered, without its confirmations.
    database.up = true;
    storeTransaction({
      hash: HASH,
      blockNumber: 90,
      value: '1000000000000000000',
      gasPrice: '2000000000',
      gasUsed: 21_000,
      status: 1,
    });
    vi.spyOn(Market, 'findOne').mockReturnValue(latestPrice(null));
    client.getBlockNumber.mockRejectedValueOnce(new Error('the node is away'));
    client.getTransaction.mockClear();
    const stored = await relay({ tx: HASH });
    expect(stored.status).toBe(200);
    expect(stored.body).toMatchObject({
      hash: HASH,
      blockNumber: 90,
      value: '1',
      confirmations: null,
      gasPriceGwei: '2',
      txFee: 0.000042,
    });
    expect(client.getTransaction).not.toHaveBeenCalled();

    // with the head, the same transaction has its confirmations; one that is not mined has none
    expect((await relay({ tx: HASH })).body.confirmations).toBe(10);
    storeTransaction({ hash: HASH, blockNumber: null, gasPrice: '2000000000' });
    client.getBlockNumber.mockRejectedValueOnce(new Error('the node is away'));
    expect((await relay({ tx: HASH })).body).toMatchObject({ confirmations: 0, confirmation: 0 });
  });

  it('adds the fiat figures only when the database and the price can be read', async () => {
    const price = vi.spyOn(Market, 'findOne').mockImplementation(() => {
      throw new Error('the price was asked for');
    });
    // No database (the lookup of the transaction found that out): the price is not asked for.
    // Asking waited for the connection until the driver gave up, and the answer was a 500.
    const without = await relay({ tx: HASH });
    expect(without.status).toBe(200);
    expect(without.body).toMatchObject({ hash: HASH, value: '1', txFee: 0.000042 });
    expect(without.body).not.toHaveProperty('txFeeUSD');
    expect(price).not.toHaveBeenCalled();

    database.up = true;
    storeTransaction(null);
    price.mockReturnValueOnce(latestPrice({ quoteUSD: 2 }));
    const withPrice = await relay({ tx: HASH });
    expect(withPrice.body).toMatchObject({ value: '1', valueUSD: 2, txFeeUSD: 0.000084 });

    // no price stored yet, or the read fails: the transaction without the figures, not a 500
    price.mockReturnValueOnce(latestPrice(null));
    for (let i = 0; i < 2; i++) {
      const plain = await relay({ tx: HASH });
      expect(plain.status).toBe(200);
      expect(plain.body).toMatchObject({ hash: HASH, value: '1' });
      expect(plain.body).not.toHaveProperty('valueUSD');
      expect(plain.body).not.toHaveProperty('txFeeUSD');
    }
    expect(price).toHaveBeenCalledTimes(3);
  });
});
