/**
 * /api/dex/config and the pages' DEX settings (lib/dex/contract-service.ts): the wrapped coin of
 * the router. Uniswap V2 names its getter WETH(); a fork names it after its coin (WVBC()). The
 * node is a local JSON-RPC server that answers the calls listed in `chain` and reverts the rest.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeAbiParameters, toFunctionSelector } from 'viem';

const address = (prefix: string) => `0x${prefix.padEnd(40, '0')}`;
const ZERO = address('');
const ROUTER = address('a1');
const FACTORY = address('fac');
const WRAPPED = address('3e7');
const CHEF = address('c4ef');
const REWARD = address('9e3a');

/** `${contract}:${selector}` → the encoded answer. */
const chain = new Map<string, string>();
function answers(to: string, signature: string, type: string, value: unknown) {
  chain.set(
    `${to}:${toFunctionSelector(`function ${signature}`)}`,
    encodeAbiParameters([{ type }], [value])
  );
}

/** What config.json (with what the server read from the chain at start) says about the DEX. */
const settings = vi.hoisted(() => ({
  rpcUrl: '',
  symbol: 'VBC',
  wrapped: undefined as string | undefined,
}));

vi.mock('@/lib/config', async (original) => ({
  ...(await original<typeof import('@/lib/config')>()),
  loadConfig: () => ({
    network: { chainId: 329, rpcUrl: settings.rpcUrl, explorer: 'https://explorer.example' },
    currency: { name: 'Coin', symbol: settings.symbol, decimals: 18 },
    dex: {
      enabled: true,
      router: '0xa100000000000000000000000000000000000000',
      masterChef: '0xc4ef000000000000000000000000000000000000',
      wrappedNative: settings.wrapped ? { address: settings.wrapped, symbol: 'WCOIN' } : undefined,
    },
  }),
  tokenLogoUrl: () => null,
}));
vi.mock('@/lib/dex/cache-service', async (original) => ({
  ...(await original<typeof import('@/lib/dex/cache-service')>()),
  getTokenLogos: async () => new Map(),
}));

import { GET } from '@/app/api/dex/config/route';
import { setServerDexConfig } from '@/lib/dex/cache-service';
import { fetchDexConfig, getMinimalConfig, setMinimalConfig } from '@/lib/dex/contract-service';

let server: http.Server;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const reply = (call: {
        id: number;
        method: string;
        params: Array<{ to: string; data: string }>;
      }) => {
        if (call.method === 'eth_chainId') return { jsonrpc: '2.0', id: call.id, result: '0x149' };
        const [{ to, data }] = call.params;
        const result = chain.get(`${to.toLowerCase()}:${data.slice(0, 10)}`);
        return result
          ? { jsonrpc: '2.0', id: call.id, result }
          : { jsonrpc: '2.0', id: call.id, error: { code: 3, message: 'execution reverted' } };
      };
      const parsed = JSON.parse(body);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(Array.isArray(parsed) ? parsed.map(reply) : reply(parsed)));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  settings.rpcUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => {
  chain.clear();
  settings.symbol = 'VBC';
  settings.wrapped = undefined;
  answers(ROUTER, 'factory()', 'address', FACTORY);
  // a farm without pools, paying REWARD
  answers(CHEF, 'rewardToken()', 'address', REWARD);
  answers(CHEF, 'rewardPerBlock()', 'uint256', 10n ** 18n);
  answers(CHEF, 'poolLength()', 'uint256', 0n);
  answers(REWARD, 'name()', 'string', 'Reward');
  answers(REWARD, 'symbol()', 'string', 'RWD');
  answers(REWARD, 'decimals()', 'uint8', 18);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

async function contracts() {
  // refresh: the route keeps what it read for a minute
  const response = await GET(new Request('http://example.test/api/dex/config?refresh=true'));
  const body = await response.json();
  expect(body.success).toBe(true);
  return {
    factory: String(body.data.contracts.factory).toLowerCase(),
    wrapped: String(body.data.contracts.wrappedNative).toLowerCase(),
    wrappedToken: String(body.data.tokens.wrappedNative.address).toLowerCase(),
  };
}

describe('/api/dex/config', () => {
  it("reads the wrapped coin from a router that names the getter after the chain's coin", async () => {
    answers(ROUTER, 'WVBC()', 'address', WRAPPED);
    // it answered the zero address here: the getter's name was built without the coin's symbol
    expect(await contracts()).toEqual({
      factory: FACTORY,
      wrapped: WRAPPED,
      wrappedToken: WRAPPED,
    });
  });

  it('reads it from a standard router (WETH())', async () => {
    settings.symbol = 'ETH';
    answers(ROUTER, 'WETH()', 'address', WRAPPED);
    expect((await contracts()).wrapped).toBe(WRAPPED);
  });

  it('follows the symbol of the coin, whatever the chain', async () => {
    settings.symbol = 'bnb';
    answers(ROUTER, 'WBNB()', 'address', WRAPPED);
    expect((await contracts()).wrapped).toBe(WRAPPED);
  });

  it('gives the address the server knows when the router answers no getter', async () => {
    settings.wrapped = WRAPPED;
    expect(await contracts()).toMatchObject({ wrapped: WRAPPED, wrappedToken: WRAPPED });
  });

  it('gives the zero address only when nothing is known', async () => {
    expect((await contracts()).wrapped).toBe(ZERO);
  });
});

describe('the DEX settings every server route sets (setServerDexConfig)', () => {
  it('hands the reads the currency and the wrapped coin the server knows', () => {
    settings.wrapped = WRAPPED;
    setServerDexConfig();
    expect(getMinimalConfig().currency?.symbol).toBe('VBC');
    expect(getMinimalConfig().wrappedNative?.address).toBe(WRAPPED);
  });

  it('reads the right wrapped coin whichever DEX route is the first after a start', async () => {
    answers(ROUTER, 'WVBC()', 'address', WRAPPED);
    // what /api/dex/pairs and /api/dex/tokens set until 2026-12: no currency
    setMinimalConfig({ ...getMinimalConfig(), currency: undefined, wrappedNative: undefined });
    expect((await fetchDexConfig(true)).wrappedNative).toBe(ZERO);
    setServerDexConfig();
    expect((await fetchDexConfig(true)).wrappedNative.toLowerCase()).toBe(WRAPPED);
  });
});

describe('the DEX settings of the pages (initializeDexConfig)', () => {
  const clientConfig = {
    network: { chainId: 329, rpcUrl: 'http://rpc.example', explorer: 'http://explorer.example' },
    currency: { name: 'Coin', symbol: 'VBC', decimals: 18 },
    dex: {
      router: ROUTER,
      masterChef: CHEF,
      factory: FACTORY,
      wrappedNative: { address: WRAPPED, name: 'Wrapped Coin', symbol: 'WVBC', decimals: 18 },
    },
  };

  /** A browser's module state: nothing loaded yet, and the two APIs answer `dexContracts`. */
  async function loadWith(dexContracts: Record<string, unknown>) {
    vi.resetModules();
    vi.stubGlobal('fetch', async (url: string) =>
      Response.json(
        url.includes('/api/config/client')
          ? clientConfig
          : { success: true, data: { contracts: dexContracts } }
      )
    );
    const service = await import('@/lib/dex/contract-service');
    await service.initializeDexConfig();
    const { getDexContracts } = await import('@/lib/dex/config');
    vi.unstubAllGlobals();
    return getDexContracts();
  }

  it('keeps the wrapped coin it has when the DEX API answers the zero address', async () => {
    // every pair and path of the coin was built with the zero address then
    const loaded = await loadWith({ factory: FACTORY, wrappedNative: ZERO });
    expect(loaded.wrappedNative).toBe(WRAPPED);
    expect(loaded.factory).toBe(FACTORY);
  });

  it('takes the addresses the DEX API read from the chain', async () => {
    const other = address('0123');
    const loaded = await loadWith({ factory: address('fac2'), wrappedNative: other });
    expect(loaded.wrappedNative).toBe(other);
    expect(loaded.factory).toBe(address('fac2'));
  });

  it('ignores what is no address', async () => {
    const loaded = await loadWith({ factory: '', wrappedNative: { address: ZERO } });
    expect(loaded.wrappedNative).toBe(WRAPPED);
  });
});
