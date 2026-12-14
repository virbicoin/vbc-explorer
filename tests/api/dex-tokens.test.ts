/**
 * /api/dex/tokens: the tokens the swap and liquidity forms offer. Each carries what config.json
 * says about its contract (`tokenNotes`), so the forms can show it next to the token.
 * The factory, the database and the note are stand-ins: this file is about what the route hands on.
 */
import { describe, expect, it, vi } from 'vitest';

const pad = (prefix: string) => `0x${prefix.padEnd(40, '0')}`;
const FACTORY = pad('fac');
const WRAPPED = pad('3e7');
const NOTED = pad('05d7');
const PLAIN = pad('9a1');
const NOT_STORED = pad('7e57');
const PAIRS = [
  { address: pad('a1'), token0: WRAPPED, token1: NOTED },
  { address: pad('a2'), token0: PLAIN, token1: WRAPPED },
  { address: pad('a3'), token0: NOT_STORED, token1: WRAPPED },
];
const NOTES: Record<string, string> = {
  [NOTED]: 'A test token of the operator, not issued by the company its name suggests.',
  [NOT_STORED]: 'Read from the chain: not in the database yet.',
};

vi.mock('@/lib/config', async (original) => ({
  ...(await original<typeof import('@/lib/config')>()),
  loadConfig: () => ({ currency: { name: 'Coin', symbol: 'COIN', decimals: 18 } }),
  tokenLogoUrl: () => null,
  tokenNote: (address: string | null) => (address && NOTES[address.toLowerCase()]) || null,
}));
vi.mock('@/lib/dex/contract-service', async (original) => ({
  ...(await original<typeof import('@/lib/dex/contract-service')>()),
  fetchDexConfig: async () => ({ factory: FACTORY, wrappedNative: WRAPPED }),
}));
vi.mock('@/lib/dex/cache-service', async (original) => ({
  ...(await original<typeof import('@/lib/dex/cache-service')>()),
  setServerDexConfig: () => undefined,
}));
vi.mock('@/lib/web3/provider', async (original) => ({
  ...(await original<typeof import('@/lib/web3/provider')>()),
  callContract: vi.fn(async (_abi: unknown, address: string, name: string, args: unknown[]) => {
    if (address === FACTORY && name === 'allPairsLength') return BigInt(PAIRS.length);
    if (address === FACTORY && name === 'allPairs') return PAIRS[Number(args[0])].address;
    const pair = PAIRS.find((entry) => entry.address === address);
    if (pair && (name === 'token0' || name === 'token1')) return pair[name];
    if (address === NOT_STORED) {
      if (name === 'name') return 'Fresh Token';
      if (name === 'symbol') return 'FRESH';
      if (name === 'decimals') return 18;
    }
    throw new Error(`unexpected call ${name} on ${address}`);
  }),
}));
vi.mock('@/models/index', async (original) => ({
  ...(await original<typeof import('@/models/index')>()),
  connectDB: async () => undefined,
}));
vi.mock('@/lib/db/get-db', async (original) => ({
  ...(await original<typeof import('@/lib/db/get-db')>()),
  tryGetDb: () => ({
    collection: () => ({
      find: () => ({
        toArray: async () => [
          { address: NOTED, name: 'Dollar', symbol: 'USDX', decimals: 6, holders: 12 },
          { address: PLAIN, name: 'Plain', symbol: 'PLN', decimals: 18, holders: 3 },
        ],
      }),
    }),
  }),
}));

import { GET } from '@/app/api/dex/tokens/route';

describe('/api/dex/tokens', () => {
  it("hands on what config.json says about a token's contract, and nothing for the others", async () => {
    const response = await GET(
      new Request('https://explorer.example/api/dex/tokens', {
        headers: { 'x-client-ip': '198.51.100.7' },
      })
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    const bySymbol = Object.fromEntries(
      (body.tokens as Array<{ symbol: string }>).map((token) => [token.symbol, token])
    );
    expect(Object.keys(bySymbol).sort()).toEqual(['COIN', 'FRESH', 'PLN', 'USDX']);
    expect(body.total).toBe(4);

    // a token of the database and one read from the chain both carry their note
    expect(bySymbol.USDX).toMatchObject({ address: NOTED, decimals: 6, note: NOTES[NOTED] });
    expect(bySymbol.FRESH).toMatchObject({ address: NOT_STORED, note: NOTES[NOT_STORED] });
    // no entry in config.json: no `note` key at all (the forms show a line only when there is one)
    expect(bySymbol.PLN).not.toHaveProperty('note');
    expect(bySymbol.COIN).not.toHaveProperty('note');
  });
});
