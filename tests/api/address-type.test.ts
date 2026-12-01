/**
 * The address type check (/api/address/[address]/type) and the /address redirect of proxy.ts: a
 * registered token goes to /token/, a stored contract (or an account the richlist saw with code)
 * to /contract/, anything else stays on /address/. Until 2026-12 the check read a `contracts`
 * collection that does not exist, and proxy.ts asked it over https on the server's plain-HTTP
 * port, so no address was redirected. mongodb-memory-server.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Account, Contract, Token } from '@/models/index';
import { GET as typeGet } from '@/app/api/address/[address]/type/route';
import { proxy } from '@/proxy';

const pad = (prefix: string) => `0x${prefix.padEnd(40, '0')}`;
const TOKEN = pad('70c');
const LP = pad('1b');
const CONTRACT = pad('c0de');
const CODE_ACCOUNT = pad('acc');
const NO_CODE = pad('dead0');
const WALLET = pad('ee0a');

let ip = 0;
const typeOf = async (address: string) => {
  const response = await typeGet(
    new NextRequest(`https://explorer.example/api/address/${address}/type`, {
      headers: { 'x-client-ip': `198.51.100.${(ip = (ip % 250) + 1)}` },
    }),
    { params: Promise.resolve({ address }) }
  );
  return { status: response.status, body: await response.json() };
};

let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(), { autoIndex: false, autoCreate: false });
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  await mongoose.connection.db?.dropDatabase();
  await Token.collection.insertMany([
    { address: TOKEN, type: 'VRC-20', name: 'Token', symbol: 'TKN' },
    { address: LP, type: 'LP', name: 'Pair', symbol: 'LP' },
    // an address without code that an old register API stored as a token
    { address: NO_CODE, type: 'VRC-20', hidden: true, hiddenReason: 'no-code' },
  ]);
  await Contract.collection.insertMany([
    { address: CONTRACT, verified: false },
    { address: NO_CODE, hidden: true, hiddenReason: 'no-code' },
  ]);
  await Account.collection.insertMany([
    { address: CODE_ACCOUNT, type: 1, balance: '0' },
    { address: WALLET, type: 0, balance: '5' },
  ]);
});

afterEach(() => vi.restoreAllMocks());

describe('the address type check', () => {
  it('finds tokens (liquidity tokens too), contracts and wallets', async () => {
    expect((await typeOf(TOKEN)).body).toEqual({ type: 'token', tokenType: 'VRC-20' });
    expect((await typeOf(LP)).body).toEqual({ type: 'token', tokenType: 'LP' });
    expect((await typeOf(CONTRACT)).body).toEqual({ type: 'contract' });
    // an account the richlist saw with code, without a stored contract
    expect((await typeOf(CODE_ACCOUNT)).body).toEqual({ type: 'contract' });
    expect((await typeOf(WALLET)).body).toEqual({ type: 'wallet' });
    // never seen at all
    expect((await typeOf(pad('5ee'))).body).toEqual({ type: 'wallet' });
  });

  it('does not take an address without code for a token or a contract', async () => {
    expect((await typeOf(NO_CODE)).body).toEqual({ type: 'wallet' });
  });

  it('reads a checksummed address and refuses one that is not an address', async () => {
    expect((await typeOf(CONTRACT.toUpperCase().replace('0X', '0x'))).body).toEqual({
      type: 'contract',
    });
    expect(await typeOf('0x1234')).toEqual({ status: 400, body: { type: 'invalid' } });
  });
});

describe('the /address redirect', () => {
  // behind nginx, Next.js gives the request the server's own host and port with the visitor's
  // protocol (X-Forwarded-Proto): https://localhost:3000
  const visit = (address: string) =>
    proxy(
      new NextRequest(`https://localhost:3000/address/${address}`, {
        headers: { 'x-client-ip': '198.51.100.20' },
      })
    );

  it("asks this server over plain HTTP with the visitor's IP and redirects a contract", async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ type: 'contract' }));
    const response = await visit(CONTRACT);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`http://localhost:3000/api/address/${CONTRACT}/type`);
    expect(new Headers(init?.headers).get('x-client-ip')).toBe('198.51.100.20');
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get('location')!).pathname).toBe(`/contract/${CONTRACT}`);
  });

  it('redirects a token to its token page', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ type: 'token', tokenType: 'VRC-20' })
    );
    const response = await visit(TOKEN);
    expect(new URL(response.headers.get('location')!).pathname).toBe(`/token/${TOKEN}`);
  });

  it("lets a wallet's page render, and the page of an address the check cannot answer", async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ type: 'wallet' }));
    let response = await visit(WALLET);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('x-middleware-next')).toBe('1');

    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('fetch failed'));
    response = await visit(WALLET);
    expect(response.headers.get('location')).toBeNull();
  });
});
