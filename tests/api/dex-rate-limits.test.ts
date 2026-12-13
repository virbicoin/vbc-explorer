/**
 * Every DEX API route (app/api/dex: the GeckoTerminal, CoinMarketCap and DefiLlama feeds and
 * the routes the DEX pages read) and the contract record route (app/api/contract/[address])
 * apply the `api` rate limit before they do anything else. The routes are read from disk, so a
 * route that is added below app/api/dex without the limit fails here.
 *
 * The two routes that read a whole history at once (the CSV export of an address and the token
 * approvals scan) count in the `scan` bucket instead: ten a minute.
 */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RATE_LIMITS, enforceRateLimit, resetRateLimitTracking } from '@/lib/security/rate-limits';

const ROOT = path.resolve(__dirname, '..', '..');
const FAMILIES = ['geckoterminal', 'cmc', 'defillama'];

type RouteHandler = (
  request: Request,
  context: { params: Promise<Record<string, string>> }
) => Promise<Response>;

/** Every route.ts below a directory, as paths from the project root. */
function routeFiles(directory: string): string[] {
  return readdirSync(path.join(ROOT, directory), { withFileTypes: true })
    .flatMap((entry) => {
      const child = `${directory}/${entry.name}`;
      if (entry.isDirectory()) return routeFiles(child);
      return entry.name === 'route.ts' ? [child] : [];
    })
    .sort();
}

const routes = [...routeFiles('app/api/dex'), 'app/api/contract/[address]/route.ts'];

/** The routes that had no limit before 2026-12-08. */
const LATE_ROUTES = [
  'app/api/dex/config/route.ts',
  'app/api/dex/pairs/route.ts',
  'app/api/dex/pools/[address]/route.ts',
  'app/api/dex/stats/route.ts',
  'app/api/dex/tokens/route.ts',
  'app/api/contract/[address]/route.ts',
];

/** `app/api/dex/cmc/trades/[pair]/route.ts` → `/api/dex/cmc/trades/x` */
const urlPath = (file: string) =>
  file
    .replace(/^app/, '')
    .replace(/\/route\.ts$/, '')
    .replace(/\[[^\]]+\]/g, 'x');

let ipCounter = 0;
/** A client of its own for every test: the buckets are shared by the whole file. */
const freshIp = () => {
  ipCounter += 1;
  return `198.51.${100 + Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`;
};

describe('rate limit of the DEX API and the contract record route', () => {
  const handlers = new Map<string, RouteHandler>();

  beforeAll(async () => {
    // A route that went on to work instead of refusing would ask the node and the database.
    // Neither may be the one config.json or the environment names: the node is a closed local
    // port and the database URI one that is refused before anything connects.
    vi.stubEnv('WEB3_PROVIDER_URL', 'http://127.0.0.1:9');
    vi.stubEnv('MONGODB_URI', 'none://dex-rate-limits.test');
    for (const file of routes) {
      const route = (await import(path.join(ROOT, file))) as { GET: RouteHandler };
      handlers.set(file, route.GET);
    }
  });
  afterAll(() => vi.unstubAllEnvs());

  beforeEach(() => {
    resetRateLimitTracking();
    // the clock stands still, so a bucket gets no token back between the calls
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
  });
  afterEach(() => vi.restoreAllMocks());

  it('finds the routes of every family', () => {
    for (const family of FAMILIES) {
      expect(routes.filter((file) => file.startsWith(`app/api/dex/${family}/`))).not.toEqual([]);
    }
  });

  it('covers the routes of the DEX pages and the contract record route', () => {
    expect(routes).toEqual(expect.arrayContaining(LATE_ROUTES));
  });

  it.each(routes)('%s refuses a client that is over the api limit', async (file) => {
    const ip = freshIp();
    const request = () =>
      new Request(`https://explorer.example${urlPath(file)}`, { headers: { 'x-client-ip': ip } });
    // the client uses up its minute of the `api` bucket, which these routes share with the
    // other read APIs
    for (let i = 0; i < RATE_LIMITS.api.perMinute; i++) {
      expect(enforceRateLimit(request(), 'api')).toBeNull();
    }

    const response = await handlers.get(file)!(request(), {
      params: Promise.resolve({ address: 'x', pair: 'x', pool: 'x' }),
    });

    expect(response.status).toBe(429);
    expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0);
    // each family in its own error shape
    expect(await response.json()).toEqual(
      file.includes('/geckoterminal/')
        ? { errors: [{ status: '429', title: 'Rate limit exceeded' }] }
        : { error: 'Rate limit exceeded', retryAfter: expect.any(Number) }
    );
  });
});

describe('scan limit of the CSV export and the approvals scan', () => {
  const SCAN_ROUTES = [
    'app/api/address/[address]/export/route.ts',
    'app/api/address/[address]/approvals/route.ts',
  ];
  const handlers = new Map<string, RouteHandler>();

  beforeAll(async () => {
    vi.stubEnv('WEB3_PROVIDER_URL', 'http://127.0.0.1:9');
    vi.stubEnv('MONGODB_URI', 'none://dex-rate-limits.test');
    for (const file of SCAN_ROUTES) {
      const route = (await import(path.join(ROOT, file))) as { GET: RouteHandler };
      handlers.set(file, route.GET);
    }
  });
  afterAll(() => vi.unstubAllEnvs());

  beforeEach(() => {
    resetRateLimitTracking();
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
  });
  afterEach(() => vi.restoreAllMocks());

  it.each(SCAN_ROUTES)('%s answers ten requests of a client in a minute', async (file) => {
    const ip = freshIp();
    const request = () =>
      new Request(`https://explorer.example${urlPath(file)}`, { headers: { 'x-client-ip': ip } });
    // "x" is no address: the route answers 400 right after the limit, and reads nothing
    const call = () =>
      handlers.get(file)!(request(), { params: Promise.resolve({ address: 'x' }) });

    expect(RATE_LIMITS.scan.perMinute).toBe(10);
    for (let i = 0; i < RATE_LIMITS.scan.perMinute; i++) expect((await call()).status).toBe(400);

    // The eleventh is refused. The export had a limit of its own, written as "10 a minute":
    // a burst of 60 that got ten tokens back every second. The approvals scan counted in `api`.
    const refused = await call();
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(await refused.json()).toEqual({
      error: 'Rate limit exceeded',
      retryAfter: expect.any(Number),
    });
    // the scans are counted apart: the client can still read the other APIs
    expect(enforceRateLimit(request(), 'api')).toBeNull();
  });
});
