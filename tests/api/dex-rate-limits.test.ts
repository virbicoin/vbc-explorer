/**
 * The DEX's feeds in the GeckoTerminal, CoinMarketCap and DefiLlama formats
 * (app/api/dex/geckoterminal, cmc and defillama) apply the `api` rate limit before they do
 * anything else. The routes are read from disk, so a route that is added to one of these
 * families without the limit fails here.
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

const routes = FAMILIES.flatMap((family) => routeFiles(`app/api/dex/${family}`));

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

describe('rate limit of the GeckoTerminal, CoinMarketCap and DefiLlama feeds', () => {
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
