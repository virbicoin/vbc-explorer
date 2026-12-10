/**
 * lib/openapi.ts: the OpenAPI 3.1 document of the API. Every name in it comes from the
 * configuration (nothing names a chain), the optional parts are described only while they are on,
 * and the paths and methods are those of the route files under app/api.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import packageJson from '../../package.json';
import {
  buildOpenApiSpec,
  ETHERSCAN_ACTIONS,
  ETHERSCAN_POST_ACTIONS,
  type OpenApiConfig,
  type OpenApiDocument,
  type OperationObject,
} from '@/lib/openapi';
import { featureOfPath, type Feature, type Features } from '@/lib/features';

const ACME: OpenApiConfig = {
  explorer: {
    name: 'Acme Chain Explorer',
    description: 'Blocks, transactions and tokens of Acme Chain',
    url: 'https://scan.acme.example/some/page',
  },
  network: { chainId: 4242, name: 'Acme Chain', rpcUrl: 'https://rpc.acme.example' },
  currency: { name: 'Acme', symbol: 'ACME', decimals: 18 },
};

const ALL_ON: Features = { dex: true, launchpad: true, bridge: true, richlist: true };
const ALL_OFF: Features = { dex: false, launchpad: false, bridge: false, richlist: false };

const METHODS = ['get', 'post'] as const;

function operations(doc: OpenApiDocument): Array<[string, string, OperationObject]> {
  return Object.entries(doc.paths).flatMap(([route, item]) =>
    METHODS.flatMap((method) => {
      const operation = item[method];
      return operation ? [[route, method, operation] as [string, string, OperationObject]] : [];
    })
  );
}

/** "/api/x/[a]/y" → "/api/x/{a}/y", with the HTTP methods the route file exports. */
function routesOnDisk(): Map<string, Set<string>> {
  const root = path.join(process.cwd(), 'app', 'api');
  const routes = new Map<string, Set<string>>();
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'route.ts') {
        const relative = path.relative(root, dir).split(path.sep).filter(Boolean);
        const route = ['/api', ...relative.map((part) => part.replace(/^\[(.+)\]$/, '{$1}'))]
          .join('/')
          .replace(/\/$/, '');
        const source = fs.readFileSync(full, 'utf8');
        const methods = [
          ...source.matchAll(
            /^export (?:async )?(?:function|const) (GET|POST|PUT|PATCH|DELETE)\b/gm
          ),
        ].map(([, method]) => method.toLowerCase());
        routes.set(route, new Set(methods));
      }
    }
  };
  walk(root);
  return routes;
}

describe('buildOpenApiSpec', () => {
  it('is an OpenAPI 3.1.0 document titled with the configured explorer and chain', () => {
    const doc = buildOpenApiSpec({ config: ACME, features: ALL_OFF });
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBe('Acme Chain Explorer API');
    expect(doc.info.version).toBe(packageJson.version);
    expect(doc.info.description).toContain('Blocks, transactions and tokens of Acme Chain');
    expect(doc.info.description).toContain('Acme Chain (chain id 4242)');
    expect(doc.info.description).toContain('1 ACME = 10^18');
    expect(doc['x-chain']).toEqual({
      name: 'Acme Chain',
      chainId: 4242,
      currency: { name: 'Acme', symbol: 'ACME', decimals: 18 },
    });
    expect(doc.paths['/api/total_supply'].get?.summary).toBe('Total supply of Acme (ACME)');
  });

  it("always describes the Etherscan-style API, the Blockscout v2 API and the explorer's own API", () => {
    const doc = buildOpenApiSpec({ config: ACME, features: ALL_OFF });
    for (const route of [
      '/api',
      '/api/v2/main-page/blocks',
      '/api/v2/blocks',
      '/api/v2/blocks/{numberOrHash}',
      '/api/v2/transactions/{hash}',
      '/api/v2/addresses/{address}',
      '/api/v2/addresses/{address}/token-balances',
      '/api/v2/tokens/{address}',
      '/api/v2/smart-contracts/{address}',
      '/api/v2/search',
      '/api/health',
      '/api/blocks',
      '/api/block/{number}',
      '/api/tx/{hash}',
      '/api/address/{address}',
      '/api/tokens',
      '/api/contract/verify',
      '/api/stats',
      '/api/total_supply',
      '/api/openapi',
    ]) {
      expect(doc.paths, route).toHaveProperty([route]);
    }
    expect(doc.paths['/api'].get).toBeDefined();
    expect(doc.paths['/api'].post).toBeDefined();
    expect(
      doc.paths['/api/v2/smart-contracts/{address}/verification/via/standard-input'].post
    ).toBeDefined();
  });

  describe('names no chain of its own', () => {
    const BRANDING = [/virbicoin/i, /vbc/i, /\b329\b/];

    it('describes another chain with its names only', () => {
      const text = JSON.stringify(buildOpenApiSpec({ config: ACME, features: ALL_ON }));
      for (const pattern of BRANDING) expect(text).not.toMatch(pattern);
      expect(text).toContain('Acme Chain Explorer');
      expect(text).toContain('ACME');
      expect(text).toContain('4242');
    });

    it('falls back to Ethereum-compatible defaults without a configuration', () => {
      const doc = buildOpenApiSpec({ config: {}, features: ALL_ON });
      const text = JSON.stringify(doc);
      for (const pattern of BRANDING) expect(text).not.toMatch(pattern);
      expect(doc.info.title).toBe('Blockchain Explorer API');
      expect(doc['x-chain']).toEqual({
        name: 'Ethereum',
        chainId: 1,
        currency: { name: 'Ethereum', symbol: 'ETH', decimals: 18 },
      });
      expect(doc.servers).toEqual([{ url: '/', description: 'Blockchain Explorer' }]);
    });

    it('has no chain name, symbol or id in its source', () => {
      for (const file of ['lib/openapi.ts', 'app/api/openapi/route.ts']) {
        const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
        for (const pattern of BRANDING) expect(source, file).not.toMatch(pattern);
      }
    });
  });

  describe('the optional parts', () => {
    const PARTS: Array<[Feature, string[]]> = [
      [
        'dex',
        [
          '/api/dex/pairs',
          '/api/dex/chart/{pair}',
          '/api/dex/geckoterminal/pools',
          '/api/dex/cmc/summary',
          '/api/dex/defillama/tvl',
        ],
      ],
      ['launchpad', ['/api/launchpad/register', '/api/launchpad/sync']],
      ['richlist', ['/api/richlist', '/api/v2/addresses']],
    ];

    it.each(PARTS)('describes %s only while it is on', (feature, routes) => {
      const on = buildOpenApiSpec({ config: ACME, features: { ...ALL_OFF, [feature]: true } });
      const off = buildOpenApiSpec({ config: ACME, features: { ...ALL_ON, [feature]: false } });
      for (const route of routes) {
        expect(on.paths, route).toHaveProperty([route]);
        expect(off.paths, route).not.toHaveProperty([route]);
      }
      // nothing the proxy would answer 404 for is described
      expect(Object.keys(off.paths).filter((route) => featureOfPath(route) === feature)).toEqual(
        []
      );
    });

    it('leaves out the tags and the summary lines of parts that are off', () => {
      const off = buildOpenApiSpec({ config: ACME, features: ALL_OFF });
      const on = buildOpenApiSpec({ config: ACME, features: ALL_ON });
      const tags = (doc: OpenApiDocument) => doc.tags.map((tag) => tag.name);
      expect(tags(on)).toEqual(
        expect.arrayContaining(['DEX', 'DEX: GeckoTerminal format', 'Token Launchpad'])
      );
      expect(tags(off)).not.toContain('DEX');
      expect(tags(off)).not.toContain('Token Launchpad');
      expect(on.info.description).toContain('`/api/dex/…`');
      expect(off.info.description).not.toContain('/api/dex/');
      expect(off.info.description).not.toContain('/api/launchpad/');
    });

    it("follows the configuration's switches when no features are given", () => {
      const plain = buildOpenApiSpec({ config: ACME });
      expect(plain.paths).not.toHaveProperty(['/api/dex/pairs']);
      expect(plain.paths).not.toHaveProperty(['/api/launchpad/register']);
      expect(plain.paths).toHaveProperty(['/api/richlist']);

      const full = buildOpenApiSpec({
        config: {
          ...ACME,
          dex: { enabled: true, wrappedNative: { symbol: 'WACME' } },
          launchpad: { enabled: true },
          richlist: { enabled: false },
        },
      });
      expect(full.paths).toHaveProperty(['/api/dex/pairs']);
      expect(full.paths).toHaveProperty(['/api/launchpad/register']);
      expect(full.paths).not.toHaveProperty(['/api/richlist']);
      expect(full.paths).not.toHaveProperty(['/api/v2/addresses']);
      expect(full.tags.find((tag) => tag.name === 'DEX')?.description).toContain(
        'ACME through WACME'
      );
    });
  });

  describe('matches the route files', () => {
    const disk = routesOnDisk();
    const doc = buildOpenApiSpec({ config: ACME, features: ALL_ON });

    it('describes only routes that exist, with the methods they export', () => {
      for (const [route, method] of operations(doc)) {
        expect(disk.has(route), `${route} has no route file`).toBe(true);
        expect([...(disk.get(route) ?? [])], `${method.toUpperCase()} ${route}`).toContain(method);
      }
    });

    it('describes every route and method under app/api', () => {
      for (const [route, methods] of disk) {
        for (const method of methods) {
          expect(
            doc.paths[route]?.[method as 'get' | 'post'],
            `${method.toUpperCase()} ${route} is not described`
          ).toBeDefined();
        }
      }
    });
  });

  describe('is well formed', () => {
    const doc = buildOpenApiSpec({ config: ACME, features: ALL_ON });

    it('declares each path template variable once, as a required path parameter', () => {
      for (const [route, method, operation] of operations(doc)) {
        const variables = [...route.matchAll(/\{([^}]+)\}/g)].map(([, name]) => name);
        const pathParameters = (operation.parameters ?? []).filter((p) => p.in === 'path');
        expect(
          pathParameters.map((p) => p.name),
          `${method} ${route}`
        ).toEqual(variables);
        for (const parameter of pathParameters) expect(parameter.required).toBe(true);
        const keys = (operation.parameters ?? []).map((p) => `${p.in}:${p.name}`);
        expect(new Set(keys).size, `${method} ${route} repeats a parameter`).toBe(keys.length);
      }
    });

    it('resolves every $ref to a schema of the document', () => {
      const refs: string[] = [];
      const walk = (value: unknown) => {
        if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === 'object') {
          for (const [key, child] of Object.entries(value)) {
            if (key === '$ref' && typeof child === 'string') refs.push(child);
            else walk(child);
          }
        }
      };
      walk(doc);
      expect(refs.length).toBeGreaterThan(0);
      for (const ref of new Set(refs)) {
        const name = ref.replace('#/components/schemas/', '');
        expect(ref.startsWith('#/components/schemas/'), ref).toBe(true);
        expect(doc.components.schemas, ref).toHaveProperty([name]);
      }
      for (const name of [
        'ErrorResponse',
        'EtherscanResponse',
        'BlockSummary',
        'TransactionSummary',
        'TokenSummary',
      ]) {
        expect(doc.components.schemas).toHaveProperty([name]);
      }
    });

    it('gives every operation a unique id, a known tag, an answer and the rate limit', () => {
      const ids = operations(doc).map(([, , operation]) => operation.operationId);
      expect(new Set(ids).size).toBe(ids.length);
      const tags = new Set(doc.tags.map((tag) => tag.name));
      const used = new Set<string>();
      for (const [route, method, operation] of operations(doc)) {
        for (const tag of operation.tags) {
          expect(tags.has(tag), `${method} ${route}: ${tag}`).toBe(true);
          used.add(tag);
        }
        expect(operation.responses, `${method} ${route}`).toHaveProperty(['200']);
        expect(operation.responses['429'].headers, `${method} ${route}`).toHaveProperty([
          'Retry-After',
        ]);
      }
      expect([...tags].filter((tag) => !used.has(tag))).toEqual([]);
    });
  });

  describe('servers', () => {
    const serverOf = (config: OpenApiConfig, serverUrl?: string) =>
      buildOpenApiSpec({ config, features: ALL_OFF, serverUrl }).servers[0].url;

    it('is the origin of the configured explorer URL', () => {
      expect(serverOf(ACME)).toBe('https://scan.acme.example');
      expect(
        serverOf({
          ...ACME,
          explorer: { name: 'Acme' },
          network: { explorer: 'http://acme.example:8080/x/' },
        })
      ).toBe('http://acme.example:8080');
    });

    it('is relative ("/") without a configured URL', () => {
      expect(serverOf({ ...ACME, explorer: { name: 'Acme' } })).toBe('/');
    });

    it('prefers the URL given by the caller', () => {
      expect(serverOf(ACME, 'https://api.acme.example/')).toBe('https://api.acme.example');
      expect(serverOf(ACME, '/explorer/')).toBe('/explorer');
    });

    it('ignores what is not a plain http(s) URL or path', () => {
      for (const bad of [
        'javascript:alert(1)',
        'https://user:secret@acme.example',
        '//other.example',
        'ftp://acme.example',
        'not a url',
      ]) {
        expect(serverOf(ACME, bad), bad).toBe('https://scan.acme.example');
        expect(serverOf({ ...ACME, explorer: { name: 'Acme', url: bad } }), bad).toBe('/');
      }
    });
  });

  describe('the Etherscan-style API', () => {
    const doc = buildOpenApiSpec({ config: ACME, features: ALL_OFF });
    const get = doc.paths['/api'].get!;
    const post = doc.paths['/api'].post!;

    it('lists every action with the parameters it reads', () => {
      expect(get['x-etherscan-actions']).toEqual(ETHERSCAN_ACTIONS);
      expect(post['x-etherscan-actions']).toEqual(ETHERSCAN_POST_ACTIONS);
      const documented = new Set((get.parameters ?? []).map((parameter) => parameter.name));
      for (const actions of Object.values(ETHERSCAN_ACTIONS)) {
        for (const [action, parameters] of Object.entries(actions)) {
          expect(get.description).toContain(action);
          for (const parameter of parameters)
            expect(documented.has(parameter), parameter).toBe(true);
        }
      }
    });

    it("asks for this chain's id", () => {
      const chainid = get.parameters?.find((parameter) => parameter.name === 'chainid');
      expect(chainid?.description).toContain('(4242)');
      expect(chainid?.schema.examples).toEqual(['4242']);
    });

    it('answers errors in its envelope (200 with status "0") and 429 when limited', () => {
      expect(Object.keys(get.responses)).toEqual(['200', '429']);
      expect(get.responses['429'].content?.['application/json'].schema).toEqual({
        $ref: '#/components/schemas/EtherscanResponse',
      });
    });
  });
});
