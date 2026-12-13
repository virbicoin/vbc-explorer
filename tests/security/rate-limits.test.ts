import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkRateLimit,
  cleanupRateLimits,
  getClientIp,
  getTrustedIpHeaderName,
  normalizeIp,
  rateLimitEntryCount,
  rateLimitSubject,
  DEFAULT_TRUSTED_IP_HEADER,
  MAX_RATE_LIMIT_ENTRIES,
} from '@/lib/security/validation';
import {
  ABUSE_THRESHOLD,
  MAX_DENIED_IPS,
  RATE_LIMITS,
  deniedIpCount,
  effectiveLimit,
  enforceRateLimit,
  getDeniedInCurrentWindow,
  resetRateLimitTracking,
  withRateLimit,
} from '@/lib/security/rate-limits';

let counter = 0;
/** Unique public IP per test so the shared in-memory buckets never interfere. */
function freshIp(): string {
  counter += 1;
  return `203.0.113.${(counter % 200) + 1}`.replace(
    '203.0.113',
    `198.51.${100 + Math.floor(counter / 200)}`
  );
}

function makeRequest(headers: Record<string, string> = {}, path = '/api/test'): Request {
  return new Request(`https://explorer.example${path}`, { headers });
}

const testEnv = { NODE_ENV: 'test' } as Record<string, string | undefined>;

/** The moment at which the tests that stop the clock stop it. */
const T0 = 1_800_000_000_000;
/** Forgets every rate-limit entry: the table belongs to the whole file. */
const clearRateLimitTable = () => cleanupRateLimits(-1, Number.MAX_SAFE_INTEGER);

describe('getClientIp', () => {
  it('reads only the trusted header and never X-Forwarded-For / X-Real-IP', () => {
    const a = getClientIp(makeRequest({ 'x-forwarded-for': '1.1.1.1' }), testEnv);
    const b = getClientIp(
      makeRequest({ 'x-forwarded-for': '2.2.2.2', 'x-real-ip': '3.3.3.3' }),
      testEnv
    );
    expect(a).toBe('unknown');
    expect(b).toBe('unknown');
    expect(a).toBe(b); // both land in the same (unknown) bucket
  });

  it('keys on the trusted header value', () => {
    expect(getClientIp(makeRequest({ 'x-client-ip': '203.0.113.5' }), testEnv)).toBe('203.0.113.5');
    expect(getClientIp(makeRequest({ 'x-client-ip': '203.0.113.6' }), testEnv)).toBe('203.0.113.6');
    expect(getClientIp(makeRequest({ 'x-client-ip': '[2001:DB8::1]' }), testEnv)).toBe(
      '2001:db8:0:0::/64'
    );
  });

  it('counts an IPv6 address by its /64 and an IPv4-mapped address as IPv4', () => {
    expect(rateLimitSubject('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(rateLimitSubject('2001:0db8:0001:0002:ffff:ffff:ffff:ffff')).toBe('2001:db8:1:2::/64');
    expect(rateLimitSubject('2001:db8:1:3::1')).toBe('2001:db8:1:3::/64');
    expect(rateLimitSubject('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(rateLimitSubject('::ffff:cb00:7107')).toBe('203.0.113.7');
    expect(rateLimitSubject('203.0.113.7')).toBe('203.0.113.7');
    expect(rateLimitSubject('unknown')).toBe('unknown');
  });

  it('returns unknown for missing or malformed values', () => {
    expect(getClientIp(makeRequest(), testEnv)).toBe('unknown');
    expect(getClientIp(makeRequest({ 'x-client-ip': 'evil' }), testEnv)).toBe('unknown');
    expect(getClientIp(makeRequest({ 'x-client-ip': '1.2.3.4, 5.6.7.8' }), testEnv)).toBe(
      'unknown'
    );
    expect(getClientIp(makeRequest({ 'x-client-ip': '999.1.1.1' }), testEnv)).toBe('unknown');
  });

  it('honours TRUSTED_IP_HEADER', () => {
    const env = { TRUSTED_IP_HEADER: 'CF-Connecting-IP', NODE_ENV: 'test' };
    expect(getTrustedIpHeaderName(env)).toBe('cf-connecting-ip');
    expect(getTrustedIpHeaderName({})).toBe(DEFAULT_TRUSTED_IP_HEADER);
    expect(getClientIp(makeRequest({ 'cf-connecting-ip': '203.0.113.9' }), env)).toBe(
      '203.0.113.9'
    );
    expect(getClientIp(makeRequest({ 'x-client-ip': '203.0.113.9' }), env)).toBe('unknown');
  });

  it('falls back to loopback only in development when the header is absent', () => {
    const dev = { NODE_ENV: 'development' };
    expect(getClientIp(makeRequest(), dev)).toBe('127.0.0.1');
    expect(getClientIp(makeRequest({ 'x-client-ip': 'garbage' }), dev)).toBe('unknown');
    expect(getClientIp(makeRequest(), { NODE_ENV: 'production' })).toBe('unknown');
  });

  it('normalizeIp accepts IPv4/IPv6 only', () => {
    expect(normalizeIp(' 10.0.0.1 ')).toBe('10.0.0.1');
    expect(normalizeIp('::1')).toBe('::1');
    expect(normalizeIp('')).toBeNull();
    expect(normalizeIp('host.example')).toBeNull();
  });
});

describe('enforceRateLimit', () => {
  beforeEach(() => resetRateLimitTracking());
  afterEach(() => vi.restoreAllMocks());

  it('allows up to the bucket limit per minute and then returns 429 with Retry-After', async () => {
    const ip = freshIp();
    const request = makeRequest({ 'x-client-ip': ip }, '/api/compile');
    const limit = RATE_LIMITS.verify.perMinute;
    for (let i = 0; i < limit; i++) {
      expect(enforceRateLimit(request, 'verify')).toBeNull();
    }
    const denied = enforceRateLimit(request, 'verify');
    expect(denied).not.toBeNull();
    expect(denied?.status).toBe(429);
    expect(Number(denied?.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(await denied?.json()).toMatchObject({ error: 'Rate limit exceeded' });
    expect(getDeniedInCurrentWindow(ip)).toBe(1);
  });

  it('gives clients without a trusted IP a tenth of the limit in one shared bucket', () => {
    expect(effectiveLimit('api', 'unknown')).toBe(RATE_LIMITS.api.perMinute / 10);
    expect(effectiveLimit('api', '203.0.113.1')).toBe(RATE_LIMITS.api.perMinute);
    expect(effectiveLimit('verify', 'unknown')).toBe(1);
  });

  it('uses the response format of the API family', async () => {
    const ip = freshIp();
    const request = makeRequest({ 'x-client-ip': ip });
    for (let i = 0; i < RATE_LIMITS.verify.perMinute; i++) enforceRateLimit(request, 'verify');
    const v2 = enforceRateLimit(request, 'verify', { format: 'v2' });
    expect(await v2?.json()).toEqual({ message: 'Rate limit exceeded' });
    const etherscan = enforceRateLimit(request, 'verify', { format: 'etherscan' });
    expect(await etherscan?.json()).toEqual({
      status: '0',
      message: 'Rate limit exceeded',
      result: null,
    });
    // GeckoTerminal's JSON:API errors, with the same status and Retry-After as the other formats
    const jsonapi = enforceRateLimit(request, 'verify', { format: 'jsonapi' });
    expect(jsonapi?.status).toBe(429);
    expect(Number(jsonapi?.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(await jsonapi?.json()).toEqual({
      errors: [{ status: '429', title: 'Rate limit exceeded' }],
    });
  });

  it('counts repeated denials per IP across buckets (abuse warning threshold)', () => {
    const ip = freshIp();
    const request = makeRequest({ 'x-client-ip': ip });
    for (let i = 0; i < RATE_LIMITS.verify.perMinute + ABUSE_THRESHOLD; i++) {
      enforceRateLimit(request, 'verify');
    }
    for (let i = 0; i < RATE_LIMITS.interact.perMinute + 5; i++) {
      enforceRateLimit(request, 'interact');
    }
    expect(getDeniedInCurrentWindow(ip)).toBe(ABUSE_THRESHOLD + 5);
  });
});

describe('withRateLimit', () => {
  beforeEach(() => resetRateLimitTracking());

  it('passes allowed requests to the handler and blocks the rest', async () => {
    const ip = freshIp();
    const handler = vi.fn(async () => new Response('ok'));
    const wrapped = withRateLimit('interact', handler);
    const request = makeRequest({ 'x-client-ip': ip });
    for (let i = 0; i < RATE_LIMITS.interact.perMinute; i++) {
      expect((await wrapped(request, undefined)).status).toBe(200);
    }
    expect((await wrapped(request, undefined)).status).toBe(429);
    expect(handler).toHaveBeenCalledTimes(RATE_LIMITS.interact.perMinute);
  });

  it('does not serialize the verify bucket (compiles are queued by the worker module instead)', async () => {
    const order: string[] = [];
    const wrapped = withRateLimit('verify', async (request: Request) => {
      const id = new URL(request.url).searchParams.get('id');
      order.push(`start ${id}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
      order.push(`end ${id}`);
      return new Response('ok');
    });
    await Promise.all([
      wrapped(makeRequest({ 'x-client-ip': freshIp() }, '/api/compile?id=a'), undefined),
      wrapped(makeRequest({ 'x-client-ip': freshIp() }, '/api/compile?id=b'), undefined),
    ]);
    expect(order.slice(0, 2)).toEqual(['start a', 'start b']);
  });
});

describe('the rate-limit table', () => {
  beforeEach(() => clearRateLimitTable());
  afterEach(() => {
    vi.restoreAllMocks();
    clearRateLimitTable();
  });

  it('lets no address of a /64 step past the limit of another', async () => {
    const handler = vi.fn(async () => new Response('ok'));
    const wrapped = withRateLimit('interact', handler);
    for (let i = 0; i < RATE_LIMITS.interact.perMinute; i++) {
      const request = makeRequest({ 'x-client-ip': `2001:db8:77:1::${(i + 1).toString(16)}` });
      expect((await wrapped(request, undefined)).status).toBe(200);
    }
    const next = makeRequest({ 'x-client-ip': '2001:db8:77:1:ffff::1' });
    expect((await wrapped(next, undefined)).status).toBe(429);
    const otherNetwork = makeRequest({ 'x-client-ip': '2001:db8:77:2::1' });
    expect((await wrapped(otherNetwork, undefined)).status).toBe(200);
  });

  it('holds at most MAX_RATE_LIMIT_ENTRIES and keeps the newest', () => {
    for (let i = 0; i < MAX_RATE_LIMIT_ENTRIES + 10; i++) checkRateLimit(`fill:${i}`, 5, 1);
    expect(rateLimitEntryCount()).toBeLessThanOrEqual(MAX_RATE_LIMIT_ENTRIES);
    // the newest key is still counted: its token was spent
    const newest = `fill:${MAX_RATE_LIMIT_ENTRIES + 9}`;
    expect(checkRateLimit(newest, 5, 1).remaining).toBe(3);
  });

  it('makes room by forgetting what was used longest ago, not what was made first', () => {
    // the clock stands still: no bucket gets a token back
    vi.spyOn(Date, 'now').mockReturnValue(T0);
    const take = (key: string) => checkRateLimit(key, 1, 1 / 60).allowed;

    // the first entry of the table belongs to a client that is at its limit
    expect(take('lru:busy')).toBe(true);
    expect(take('lru:busy')).toBe(false);
    for (let i = 1; i < MAX_RATE_LIMIT_ENTRIES; i++) take(`lru:${i}`);
    expect(rateLimitEntryCount()).toBe(MAX_RATE_LIMIT_ENTRIES);
    // and it comes again while the table fills
    expect(take('lru:busy')).toBe(false);

    // room for a new client: the tenth that was used longest ago goes
    expect(take('lru:new')).toBe(true);
    const kept = Math.floor(MAX_RATE_LIMIT_ENTRIES * 0.9);
    expect(rateLimitEntryCount()).toBe(kept + 1);
    // The busy client is still refused. In the order of creation its entry would be the first to
    // go, and filling the table with new addresses would let it in again.
    expect(take('lru:busy')).toBe(false);
    // what went are the entries nobody came back for
    const dropped = MAX_RATE_LIMIT_ENTRIES - kept;
    expect(take(`lru:${dropped}`)).toBe(true);
    expect(take(`lru:${dropped + 1}`)).toBe(false);
  });

  it('lets go of everything left alone for two minutes before it takes an entry in use', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(T0);
    const take = (key: string) => checkRateLimit(key, 1, 1 / 60).allowed;
    const idle = 20_000;
    for (let i = 0; i < idle; i++) take(`idle:${i}`);
    // two minutes and a second later the rest of the table fills
    clock.mockReturnValue(T0 + 121_000);
    for (let i = idle; i < MAX_RATE_LIMIT_ENTRIES; i++) take(`used:${i}`);
    expect(rateLimitEntryCount()).toBe(MAX_RATE_LIMIT_ENTRIES);

    expect(take('used:new')).toBe(true);
    // The idle ones made room enough: no entry in use went with them (with a grace of ten
    // minutes none would be idle yet, and a tenth would go whatever its state).
    expect(rateLimitEntryCount()).toBe(MAX_RATE_LIMIT_ENTRIES - idle + 1);
    expect(take(`used:${idle}`)).toBe(false);
    // an idle client that comes back has a full bucket, as it would have had anyway
    expect(take('idle:0')).toBe(true);
  });
});

describe('the denial counters', () => {
  beforeEach(() => {
    resetRateLimitTracking();
    clearRateLimitTable();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetRateLimitTracking();
    clearRateLimitTable();
  });

  /** An address of its own for every number (freshIp() hands out another network). */
  const address = (n: number) => `198.18.${(n >> 8) & 255}.${n & 255}`;
  /** Uses up the minute of the address's `verify` bucket and returns the refusal after it. */
  const refuse = (n: number) => {
    const request = makeRequest({ 'x-client-ip': address(n) });
    for (let i = 0; i < RATE_LIMITS.verify.perMinute; i++) enforceRateLimit(request, 'verify');
    return enforceRateLimit(request, 'verify');
  };

  it('counts the denials of at most MAX_DENIED_IPS addresses at one time', () => {
    vi.spyOn(Date, 'now').mockReturnValue(T0);
    for (let n = 0; n < MAX_DENIED_IPS; n++) refuse(n);
    expect(deniedIpCount()).toBe(MAX_DENIED_IPS);

    // One more address within the same minute. No counter has expired, so the oldest go: the
    // map used to grow with the flood, and was walked from end to end on every denial.
    expect(refuse(MAX_DENIED_IPS)?.status).toBe(429);
    const kept = Math.floor(MAX_DENIED_IPS * 0.9);
    expect(deniedIpCount()).toBe(kept);
    expect(getDeniedInCurrentWindow(address(MAX_DENIED_IPS))).toBe(1);
    expect(getDeniedInCurrentWindow(address(MAX_DENIED_IPS - kept + 1))).toBe(1);
    expect(getDeniedInCurrentWindow(address(MAX_DENIED_IPS - kept))).toBe(0);

    // An address that lost its counter lost its count towards the warning, nothing else: it is
    // refused as before, and counted from one again.
    const again = enforceRateLimit(makeRequest({ 'x-client-ip': address(0) }), 'verify');
    expect(again?.status).toBe(429);
    expect(getDeniedInCurrentWindow(address(0))).toBe(1);
    expect(deniedIpCount()).toBe(kept + 1);
  });

  it('lets the counters of a minute that is over go first', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(T0);
    const early = 4_000;
    for (let n = 0; n < early; n++) refuse(n);
    clock.mockReturnValue(T0 + 60_000);
    for (let n = early; n <= MAX_DENIED_IPS; n++) refuse(n);
    // the counters of the minute before made room: none of this minute went
    expect(deniedIpCount()).toBe(MAX_DENIED_IPS + 1 - early);
    expect(getDeniedInCurrentWindow(address(early))).toBe(1);
    expect(getDeniedInCurrentWindow(address(0))).toBe(0);
  });

  it('keeps the counter of an address whose minute has just started when the oldest go', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(T0);
    refuse(0);
    clock.mockReturnValue(T0 + 30_000);
    for (let n = 1; n < MAX_DENIED_IPS; n++) refuse(n);
    // The first address is refused again after its minute is over: its count starts anew. Left
    // at its old place in the table, it would be the first of "the oldest" below.
    clock.mockReturnValue(T0 + 61_000);
    expect(refuse(0)?.status).toBe(429);
    expect(getDeniedInCurrentWindow(address(0))).toBe(1);

    // one address more, and no minute but that first one has run out: a tenth goes
    clock.mockReturnValue(T0 + 62_000);
    expect(refuse(MAX_DENIED_IPS)?.status).toBe(429);
    const kept = Math.floor(MAX_DENIED_IPS * 0.9);
    expect(deniedIpCount()).toBe(kept);
    expect(getDeniedInCurrentWindow(address(0))).toBe(1);
    // what went are the counters that started longest ago
    expect(getDeniedInCurrentWindow(address(1))).toBe(0);
    expect(getDeniedInCurrentWindow(address(MAX_DENIED_IPS - kept + 1))).toBe(0);
    expect(getDeniedInCurrentWindow(address(MAX_DENIED_IPS - kept + 2))).toBe(1);
  });

  it('reads no more of the table than it removes when a minute has run out', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(T0);
    refuse(0);
    clock.mockReturnValue(T0 + 30_000);
    for (let n = 1; n < MAX_DENIED_IPS; n++) refuse(n);
    expect(deniedIpCount()).toBe(MAX_DENIED_IPS);

    // One address more, when only the first counter has run out. Looking for what had run out
    // used to read the whole table, and with one counter gone the table was back at its limit:
    // every refused new address read all of it again.
    clock.mockReturnValue(T0 + 61_000);
    let read = 0;
    const entries = Map.prototype[Symbol.iterator];
    const counting = vi.spyOn(Map.prototype, Symbol.iterator).mockImplementation(function (
      this: Map<unknown, unknown>
    ) {
      const iterator = entries.call(this);
      const next = iterator.next.bind(iterator);
      iterator.next = () => {
        read += 1;
        return next();
      };
      return iterator;
    });
    try {
      expect(refuse(MAX_DENIED_IPS)?.status).toBe(429);
    } finally {
      counting.mockRestore();
    }
    expect(deniedIpCount()).toBe(MAX_DENIED_IPS);
    expect(getDeniedInCurrentWindow(address(0))).toBe(0);
    expect(getDeniedInCurrentWindow(address(1))).toBe(1);
    expect(read).toBeLessThan(MAX_DENIED_IPS / 10);
  });
});
