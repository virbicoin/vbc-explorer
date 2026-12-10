/**
 * GET /api/openapi, and its description of the Etherscan-style API checked against the
 * dispatcher (app/api/route.ts): every documented action is answered when sent with only the
 * parameters the document lists for it, every action handler is reached by a documented action,
 * and the proxy actions are the dispatcher's PROXY_ACTIONS.
 *
 * config.json is a file in a temporary directory (process.cwd() points there); the action
 * handlers and the node are stubs that record what was called.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { clearConfigCache } from '@/lib/config';
import { PROXY_ACTIONS } from '@/lib/api/blockscout/proxy';
import { GET as openapiGET, dynamic } from '@/app/api/openapi/route';
import { GET as apiGET, POST as apiPOST } from '@/app/api/route';

const recorder = vi.hoisted(() => {
  const stubbed = new Set<string>();
  const called = new Set<string>();
  const rpc: string[] = [];
  /** The module with each exported function (but `keep`) replaced by a recording stub. */
  function stubHandlers(module: Record<string, unknown>, keep: string[]) {
    return Object.fromEntries(
      Object.entries(module).map(([name, value]) => {
        if (typeof value !== 'function' || keep.includes(name)) return [name, value];
        stubbed.add(name);
        const stub = async () => {
          called.add(name);
          return Response.json({ status: '1', message: 'OK', result: name });
        };
        return [name, stub];
      })
    );
  }
  return { stubbed, called, rpc, stubHandlers };
});

vi.mock('@/lib/api/blockscout/account', async (original) =>
  recorder.stubHandlers(await original<Record<string, unknown>>(), ['transferKindFilter'])
);
vi.mock('@/lib/api/blockscout/handlers', async (original) =>
  recorder.stubHandlers(await original<Record<string, unknown>>(), ['proxyInfo'])
);
vi.mock('@/lib/api/blockscout/verification', async (original) =>
  recorder.stubHandlers(await original<Record<string, unknown>>(), [])
);
vi.mock('@/lib/api/blockscout/proxy', async (original) => ({
  ...(await original<typeof import('@/lib/api/blockscout/proxy')>()),
  forwardRpc: async ({ method }: { method: string }) => {
    recorder.rpc.push(method);
    return Response.json({ jsonrpc: '2.0', id: 1, result: '0x1', status: '1', message: 'OK' });
  },
}));

const ACME = {
  explorer: {
    name: 'Acme Chain Explorer',
    description: 'Blocks, transactions and tokens of Acme Chain',
    url: 'https://scan.acme.example',
  },
  network: { chainId: 4242, name: 'Acme Chain', rpcUrl: 'https://rpc.acme.example' },
  currency: { name: 'Acme', symbol: 'ACME', unit: 'wei', decimals: 18, gasUnit: 'Gwei' },
};

let dir: string;
let ipCounter = 0;

function writeConfig(config: object) {
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config));
  clearConfigCache();
}

const nextIp = () => {
  ipCounter += 1;
  return `198.51.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`;
};

async function openapi(
  headers: Record<string, string> = {},
  url = 'https://scan.acme.example/api/openapi'
) {
  return openapiGET(new NextRequest(url, { headers: { 'x-client-ip': nextIp(), ...headers } }));
}

interface ServedDocument {
  openapi: string;
  info: { title: string };
  servers: Array<{ url: string; description: string }>;
  paths: Record<
    string,
    Record<string, { 'x-etherscan-actions'?: Record<string, Record<string, string[]>> }>
  >;
  'x-chain': unknown;
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openapi-route-'));
  vi.spyOn(process, 'cwd').mockReturnValue(dir);
});

afterAll(() => {
  vi.restoreAllMocks();
  clearConfigCache();
  fs.rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => writeConfig(ACME));

describe('GET /api/openapi', () => {
  it('answers the OpenAPI 3.1 document of the configured chain, cacheable by anyone', async () => {
    const response = await openapi();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');

    const text = await response.text();
    const doc = JSON.parse(text) as ServedDocument;
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBe('Acme Chain Explorer API');
    expect(doc['x-chain']).toEqual({
      name: 'Acme Chain',
      chainId: 4242,
      currency: { name: 'Acme', symbol: 'ACME', decimals: 18 },
    });
    for (const pattern of [/virbicoin/i, /vbc/i, /\b329\b/]) expect(text).not.toMatch(pattern);
  });

  it('takes the server URL from config.json, never from the request', async () => {
    const response = await openapi(
      { host: 'evil.example', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'http' },
      'https://localhost:3000/api/openapi'
    );
    const text = await response.text();
    expect((JSON.parse(text) as ServedDocument).servers).toEqual([
      { url: 'https://scan.acme.example', description: 'Acme Chain Explorer' },
    ]);
    expect(text).not.toContain('evil.example');
    expect(text).not.toContain('localhost');
  });

  it('gives a relative server ("/") when config.json names no URL', async () => {
    writeConfig({ ...ACME, explorer: { name: 'Acme Chain Explorer' } });
    const response = await openapi({ 'x-forwarded-host': 'evil.example' });
    expect(((await response.json()) as ServedDocument).servers).toEqual([
      { url: '/', description: 'Acme Chain Explorer' },
    ]);
  });

  it('reads config.json at each request (a part switched on or off needs no rebuild)', async () => {
    expect(dynamic).toBe('force-dynamic');
    writeConfig({ ...ACME, dex: { enabled: true } });
    expect(((await (await openapi()).json()) as ServedDocument).paths).toHaveProperty([
      '/api/dex/pairs',
    ]);
    writeConfig({ ...ACME, dex: { enabled: false } });
    expect(((await (await openapi()).json()) as ServedDocument).paths).not.toHaveProperty([
      '/api/dex/pairs',
    ]);
  });

  it('counts against the API rate limit', async () => {
    const ip = '203.0.113.77';
    for (let i = 0; i < 100; i += 1) {
      expect((await openapi({ 'x-client-ip': ip })).status).toBe(200);
    }
    const limited = await openapi({ 'x-client-ip': ip });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toMatch(/^\d+$/);
  });
});

describe('the documented Etherscan-style actions and the dispatcher', () => {
  const ADDRESS = '0x00000000000000000000000000000000000000a1';
  const OTHER = '0x00000000000000000000000000000000000000b2';
  const HASH = `0x${'ab'.repeat(32)}`;
  /** A valid value of every parameter the document names. */
  const SAMPLE: Record<string, string> = {
    address: ADDRESS,
    contractaddress: ADDRESS,
    contractaddresses: `${ADDRESS},${OTHER}`,
    txhash: HASH,
    blockno: '1',
    block: 'latest',
    tag: 'latest',
    timestamp: '1700000000',
    closest: 'before',
    boolean: 'true',
    index: '0x0',
    position: '0x0',
    to: ADDRESS,
    from: OTHER,
    data: '0x70a08231',
    value: '0x0',
    gas: '0x5208',
    gasPrice: '0x3b9aca00',
    startblock: '0',
    endblock: '99999999',
    page: '1',
    // small pages: no `bulk` rate limit
    offset: '10',
    sort: 'asc',
    fromBlock: '0',
    toBlock: 'latest',
    topic0: HASH,
    topic1: HASH,
    topic2: HASH,
    topic3: HASH,
    topic0_1_opr: 'and',
    topic0_2_opr: 'and',
    topic0_3_opr: 'and',
    topic1_2_opr: 'and',
    topic1_3_opr: 'and',
    topic2_3_opr: 'and',
    startdate: '2024-01-01',
    enddate: '2024-01-07',
    date: '2024-01-01',
    gasprice: '1000000000',
    filter: 'verified',
    guid: 'test-guid',
    // POST (contract verification)
    sourceCode: 'contract A {}',
    codeformat: 'solidity-single-file',
    contractname: 'A',
    compilerversion: 'v0.8.30+commit.73712a01',
    optimizationUsed: '0',
    runs: '200',
    constructorArguements: '',
    evmversion: '',
    licenseType: '3',
    libraryname1: '',
    libraryaddress1: '',
    expectedimplementation: OTHER,
  };

  let getActions: Record<string, Record<string, string[]>>;
  let postActions: Record<string, Record<string, string[]>>;

  beforeAll(async () => {
    writeConfig(ACME);
    const doc = (await (await openapi()).json()) as ServedDocument;
    getActions = doc.paths['/api'].get['x-etherscan-actions']!;
    postActions = doc.paths['/api'].post['x-etherscan-actions']!;
  });

  /** The values of the parameters the document lists for an action. */
  function documented(parameters: string[]): Record<string, string> {
    return Object.fromEntries(
      parameters.map((name) => {
        expect(SAMPLE, `no sample value of ${name}`).toHaveProperty([name]);
        return [name, SAMPLE[name]];
      })
    );
  }

  it('answers every documented action, and every action handler is reached by one', async () => {
    for (const [module, actions] of Object.entries(getActions)) {
      for (const [action, parameters] of Object.entries(actions)) {
        const query = new URLSearchParams({ module, action, ...documented(parameters) });
        const rpcBefore = recorder.rpc.length;
        const response = await apiGET(
          new NextRequest(`https://scan.acme.example/api?${query}`, {
            headers: { 'x-client-ip': nextIp() },
          })
        );
        const body = (await response.json()) as Record<string, unknown>;
        // a handler's answer, or Etherscan's empty list (txsBeaconWithdrawal on a chain without
        // withdrawals); an unknown action or a missing parameter is a status "0" with a text
        const answered =
          body.status === '1' || (Array.isArray(body.result) && body.result.length === 0);
        expect(answered, `${module}.${action}: ${JSON.stringify(body)}`).toBe(true);
        // a proxy action is the JSON-RPC method of the same name
        if (module === 'proxy') expect(recorder.rpc.slice(rpcBefore)).toEqual([action]);
      }
    }

    for (const [module, actions] of Object.entries(postActions)) {
      for (const [action, parameters] of Object.entries(actions)) {
        // Hardhat sends a form; other clients send JSON
        const fields = { module, action, ...documented(parameters) };
        const form = action === 'verifysourcecode';
        const response = await apiPOST(
          new NextRequest('https://scan.acme.example/api', {
            method: 'POST',
            headers: {
              'x-client-ip': nextIp(),
              'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json',
            },
            body: form ? new URLSearchParams(fields).toString() : JSON.stringify(fields),
          }),
          undefined
        );
        const body = (await response.json()) as Record<string, unknown>;
        expect(body.status, `POST ${module}.${action}: ${JSON.stringify(body)}`).toBe('1');
      }
    }

    expect(recorder.stubbed.size).toBeGreaterThan(40);
    expect([...recorder.stubbed].filter((name) => !recorder.called.has(name))).toEqual([]);
  });

  it("lists exactly the dispatcher's proxy actions", () => {
    expect(
      Object.keys(getActions.proxy)
        .map((action) => action.toLowerCase())
        .sort()
    ).toEqual(Object.keys(PROXY_ACTIONS).sort());
  });

  it('refuses another chain id, as the document says', async () => {
    for (const [chainid, status] of [
      ['4242', '1'],
      ['1', '0'],
    ]) {
      const query = new URLSearchParams({ module: 'block', action: 'eth_block_number', chainid });
      const response = await apiGET(
        new NextRequest(`https://scan.acme.example/api?${query}`, {
          headers: { 'x-client-ip': nextIp() },
        })
      );
      expect(((await response.json()) as { status: string }).status, chainid).toBe(status);
    }
  });
});
