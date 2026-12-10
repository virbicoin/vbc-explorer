/**
 * The optional Sourcify lookup (lib/sourcify.ts) and its setting: nothing is asked unless a server
 * is configured, and whatever that server does, a lookup answers "not verified" instead of failing.
 * fetch is a mock; no request leaves the test.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearConfigCache, getSourcifyConfig } from '@/lib/config';
import { fetchSourcifyContract, LOOKUP_TIMEOUT_MS } from '@/lib/sourcify';

const SERVER = 'https://sourcify.example/server';
const REPO = 'https://repo.sourcify.example';
const ADDRESS = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
const CHECKSUMMED = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const NOT_VERIFIED = { verified: false, match: null, repoUrl: null };

type FetchArgs = [input: string | URL | Request, init?: RequestInit];

/** Replaces fetch with a mock that answers every request the same way. */
function mockFetch(answer: (...args: FetchArgs) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (...args: FetchArgs) => answer(...args));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const jsonAnswer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

/** What a Sourcify server answers for a verified contract (API v2). */
const verifiedAnswer = (match: string) =>
  jsonAnswer(200, {
    matchId: '1605500',
    creationMatch: match,
    runtimeMatch: match,
    verifiedAt: '2024-08-08T13:28:37Z',
    match,
    chainId: '1',
    address: CHECKSUMMED,
  });

const lookup = (options: Partial<Parameters<typeof fetchSourcifyContract>[0]> = {}) =>
  fetchSourcifyContract({
    sourcifyUrl: SERVER,
    repoUrl: REPO,
    chainId: 1,
    address: ADDRESS,
    ...options,
  });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a lookup that is never sent', () => {
  it.each([undefined, null, '', '   '])('without a server URL (%j)', async (sourcifyUrl) => {
    const fetchMock = mockFetch(() => verifiedAnswer('exact_match'));
    expect(await lookup({ sourcifyUrl })).toEqual(NOT_VERIFIED);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([undefined, null, '', 0, -1, 1.5, Number.NaN, 'mainnet', '1/../2'])(
    'without a chain id (%j)',
    async (chainId) => {
      const fetchMock = mockFetch(() => verifiedAnswer('exact_match'));
      expect(await lookup({ chainId })).toEqual(NOT_VERIFIED);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it.each([
    '',
    'not-an-address',
    '0x1234',
    `${ADDRESS}00`,
    ADDRESS.slice(2),
    // mixed case that is not the EIP-55 checksum
    CHECKSUMMED.replace('0xC02aaA', '0xc02AAa'),
    `${ADDRESS}/../../admin`,
  ])('for a malformed address (%j)', async (address) => {
    const fetchMock = mockFetch(() => verifiedAnswer('exact_match'));
    expect(await lookup({ address })).toEqual(NOT_VERIFIED);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    'sourcify.example/server',
    'ftp://sourcify.example/server',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://user:secret@sourcify.example/server',
  ])('to a server URL that is not plain http(s) (%j)', async (sourcifyUrl) => {
    const fetchMock = mockFetch(() => verifiedAnswer('exact_match'));
    expect(await lookup({ sourcifyUrl })).toEqual(NOT_VERIFIED);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('a contract the server has verified', () => {
  it('reports a full match as perfect, with its page in the configured repository', async () => {
    const fetchMock = mockFetch(() => verifiedAnswer('exact_match'));
    expect(await lookup()).toEqual({
      verified: true,
      match: 'perfect',
      repoUrl: `${REPO}/1/${CHECKSUMMED}`,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${SERVER}/v2/contract/1/${CHECKSUMMED}`);
    expect(init?.method).toBe('GET');
    expect(init?.redirect).toBe('error');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('reports a bytecode match as partial', async () => {
    mockFetch(() => verifiedAnswer('match'));
    expect(await lookup()).toEqual({
      verified: true,
      match: 'partial',
      repoUrl: `${REPO}/1/${CHECKSUMMED}`,
    });
  });

  it('accepts a checksummed address and a chain id given as text', async () => {
    const fetchMock = mockFetch(() =>
      jsonAnswer(200, { match: 'exact_match', chainId: '61', address: CHECKSUMMED })
    );
    expect(await lookup({ address: CHECKSUMMED, chainId: '61' })).toEqual({
      verified: true,
      match: 'perfect',
      repoUrl: `${REPO}/61/${CHECKSUMMED}`,
    });
    expect(fetchMock.mock.calls[0][0]).toBe(`${SERVER}/v2/contract/61/${CHECKSUMMED}`);
  });

  it('ignores trailing slashes and a query in the configured URLs', async () => {
    const fetchMock = mockFetch(() => verifiedAnswer('exact_match'));
    const result = await lookup({ sourcifyUrl: `${SERVER}//?x=1`, repoUrl: `${REPO}/` });
    expect(fetchMock.mock.calls[0][0]).toBe(`${SERVER}/v2/contract/1/${CHECKSUMMED}`);
    expect(result.repoUrl).toBe(`${REPO}/1/${CHECKSUMMED}`);
  });

  it.each([undefined, null, '', 'javascript:alert(1)', 'https://user:secret@repo.example'])(
    'gives no link without a usable repository URL (%j)',
    async (repoUrl) => {
      mockFetch(() => verifiedAnswer('exact_match'));
      expect(await lookup({ repoUrl })).toEqual({
        verified: true,
        match: 'perfect',
        repoUrl: null,
      });
    }
  );

  it('builds the link from the configuration, never from the answer', async () => {
    mockFetch(() =>
      jsonAnswer(200, {
        match: 'exact_match',
        chainId: '1',
        address: CHECKSUMMED,
        repoUrl: 'https://evil.example/phish',
        url: 'https://evil.example/phish',
      })
    );
    expect((await lookup()).repoUrl).toBe(`${REPO}/1/${CHECKSUMMED}`);
  });
});

describe('a lookup that finds nothing or fails', () => {
  it('reads 404 as not verified', async () => {
    const fetchMock = mockFetch(() =>
      jsonAnswer(404, {
        match: null,
        creationMatch: null,
        runtimeMatch: null,
        chainId: '1',
        address: CHECKSUMMED,
      })
    );
    expect(await lookup()).toEqual(NOT_VERIFIED);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([400, 429, 500, 502, 503])('reads HTTP %i as not verified', async (status) => {
    mockFetch(() => jsonAnswer(status, { customCode: 'internal_error', message: 'failed' }));
    expect(await lookup()).toEqual(NOT_VERIFIED);
  });

  it('does not take an error answer for a match, whatever its body says', async () => {
    mockFetch(() => jsonAnswer(500, { match: 'exact_match', chainId: '1', address: CHECKSUMMED }));
    expect(await lookup()).toEqual(NOT_VERIFIED);
  });

  it.each(['<html>Bad gateway</html>', '', '{"match":"exact_match"', 'null', '[]', '"match"', '7'])(
    'reads a body that is not the expected JSON as not verified (%j)',
    async (body) => {
      mockFetch(() => new Response(body, { status: 200 }));
      expect(await lookup()).toEqual(NOT_VERIFIED);
    }
  );

  it.each([null, undefined, '', 'perfect', 'full', 'MATCH', true, 1, { match: 'exact_match' }])(
    'reads an unknown match value as not verified (%j)',
    async (match) => {
      mockFetch(() => jsonAnswer(200, { match, chainId: '1', address: CHECKSUMMED }));
      expect(await lookup()).toEqual(NOT_VERIFIED);
    }
  );

  it('does not accept an answer about another chain or address', async () => {
    mockFetch(() => jsonAnswer(200, { match: 'exact_match', chainId: '5', address: CHECKSUMMED }));
    expect(await lookup()).toEqual(NOT_VERIFIED);

    mockFetch(() =>
      jsonAnswer(200, {
        match: 'exact_match',
        chainId: '1',
        address: '0x000000000000000000000000000000000000dEaD',
      })
    );
    expect(await lookup()).toEqual(NOT_VERIFIED);
  });

  it('reads an oversized answer as not verified', async () => {
    mockFetch(
      () =>
        new Response(
          JSON.stringify({ match: 'exact_match', chainId: '1', padding: 'x'.repeat(70_000) }),
          { status: 200 }
        )
    );
    expect(await lookup()).toEqual(NOT_VERIFIED);
  });

  it('reads a failed request as not verified, without throwing', async () => {
    mockFetch(() => {
      throw new TypeError('fetch failed');
    });
    await expect(lookup()).resolves.toEqual(NOT_VERIFIED);

    mockFetch(() => Promise.reject(new DOMException('The operation timed out', 'TimeoutError')));
    await expect(lookup()).resolves.toEqual(NOT_VERIFIED);

    mockFetch(() => Promise.reject('not even an Error'));
    await expect(lookup()).resolves.toEqual(NOT_VERIFIED);
  });

  it('reads a body that breaks off as not verified', async () => {
    mockFetch(() => {
      const response = new Response('{}', { status: 200 });
      vi.spyOn(response, 'text').mockRejectedValue(new TypeError('terminated'));
      return response;
    });
    await expect(lookup()).resolves.toEqual(NOT_VERIFIED);
  });
});

describe('how long a lookup may take', () => {
  /** A server that never answers: the request ends only when its signal aborts. */
  const never = (...[, init]: FetchArgs) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) return;
      if (signal.aborted) return reject(signal.reason);
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });

  it('gives up after the timeout', async () => {
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(() =>
        AbortSignal.abort(new DOMException('The operation timed out', 'TimeoutError'))
      );
    const fetchMock = mockFetch(never);

    await expect(lookup()).resolves.toEqual(NOT_VERIFIED);
    expect(LOOKUP_TIMEOUT_MS).toBe(3000);
    expect(timeout).toHaveBeenCalledWith(LOOKUP_TIMEOUT_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("ends with the caller's signal", async () => {
    const fetchMock = mockFetch(never);
    const controller = new AbortController();
    const pending = lookup({ signal: controller.signal });
    controller.abort();

    await expect(pending).resolves.toEqual(NOT_VERIFIED);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the timeout when the caller's signal never fires", async () => {
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() =>
      AbortSignal.abort(new DOMException('The operation timed out', 'TimeoutError'))
    );
    mockFetch(never);
    await expect(lookup({ signal: new AbortController().signal })).resolves.toEqual(NOT_VERIFIED);
  });
});

describe('the sourcify setting in config.json', () => {
  const dirs: string[] = [];

  /** Points readConfig() at a directory holding `config` as config.json. */
  function useConfig(config: object | null) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'explorer-sourcify-'));
    dirs.push(dir);
    if (config) fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config));
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    clearConfigCache();
  }

  afterEach(() => {
    vi.restoreAllMocks();
    clearConfigCache();
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('is off by default', () => {
    useConfig(null);
    expect(getSourcifyConfig()).toBeNull();

    useConfig({ network: { name: 'Acme Chain', chainId: 4242 } });
    expect(getSourcifyConfig()).toBeNull();
  });

  it.each([{}, { url: '' }, { url: '   ' }, { url: 7 }, { repoUrl: REPO }])(
    'stays off without a server URL (%j)',
    (sourcify) => {
      useConfig({ sourcify });
      expect(getSourcifyConfig()).toBeNull();
    }
  );

  it('is on with a server URL, with or without a repository URL', () => {
    useConfig({ sourcify: { url: ` ${SERVER} ` } });
    expect(getSourcifyConfig()).toEqual({ url: SERVER, repoUrl: null });

    useConfig({ sourcify: { url: SERVER, repoUrl: ` ${REPO} ` } });
    expect(getSourcifyConfig()).toEqual({ url: SERVER, repoUrl: REPO });
  });
});
