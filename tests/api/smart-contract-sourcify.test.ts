/**
 * GET /api/v2/smart-contracts/{address} and the optional Sourcify lookup: while no server is
 * configured the answer is the one from before the setting existed and no request leaves the
 * explorer; with a server, only a contract this explorer has not verified is looked up.
 * mongodb-memory-server; the node's code and the Sourcify server are mocks.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { getAddress } from 'viem';
import { Contract } from '@/models/index';
import { apiCache } from '@/lib/cache';
import { GET } from '@/app/api/v2/smart-contracts/[address]/route';

const CHAIN_ID = 4242;
const SERVER = 'https://sourcify.example/server';
const REPO = 'https://repo.sourcify.example';

const pad = (prefix: string) => `0x${prefix.padEnd(40, '0')}`;
const UNVERIFIED = pad('c0de');
const VERIFIED_HERE = pad('beef');
const WALLET = pad('a11ce');

const sourcify = vi.hoisted(() => ({
  current: null as { url: string; repoUrl: string | null } | null,
}));

vi.mock('@/lib/config', async (original) => ({
  ...(await original<typeof import('@/lib/config')>()),
  getSourcifyConfig: () => sourcify.current,
  getChainId: () => 4242,
}));

// the node: every address but the wallet holds code
vi.mock('@/lib/web3/provider', async (original) => ({
  ...(await original<typeof import('@/lib/web3/provider')>()),
  getCode: vi.fn(async (address: string) =>
    address.startsWith('0xa11ce') ? '0x' : '0x6080604052'
  ),
}));

let mongod: MongoMemoryServer;
let ipCounter = 0;

async function smartContract(address: string) {
  ipCounter += 1;
  const request = new NextRequest(`https://explorer.example/api/v2/smart-contracts/${address}`, {
    headers: { 'x-client-ip': `198.53.${Math.floor(ipCounter / 250)}.${ipCounter % 250}` },
  });
  const response = await GET(request, { params: Promise.resolve({ address }) });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** The Sourcify server: answers every lookup with `match` (null: not verified there). */
function sourcifyAnswers(match: 'exact_match' | 'match' | null) {
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const [chainId, address] = String(input).split('/').slice(-2);
    return new Response(JSON.stringify({ match, chainId, address }), {
      status: match ? 200 : 404,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri('explorerDB_sourcify');
  process.env.MONGODB_URI = uri;
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  await mongoose.connection.db?.dropDatabase();
  apiCache.clear();
  sourcify.current = null;
  await Contract.collection.insertMany([
    { address: UNVERIFIED, verified: false },
    {
      address: VERIFIED_HERE,
      contractName: 'Vault',
      verified: true,
      abi: '[]',
      sourceCode: 'contract Vault {}',
    },
  ]);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('without a Sourcify server (the default)', () => {
  it('asks nobody and answers as before', async () => {
    const fetchMock = sourcifyAnswers('exact_match');
    const { status, body } = await smartContract(UNVERIFIED);

    expect(status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(body).toMatchObject({
      hash: UNVERIFIED,
      is_contract: true,
      is_verified: false,
      is_verified_via_sourcify: false,
      is_verified_via_eth_bytecode_db: false,
      sourcify_repo_url: null,
      deployed_bytecode: '0x6080604052',
    });
    // the fields of the answer, as they were before the setting existed
    expect(Object.keys(body)).toEqual([
      'hash',
      'is_contract',
      'is_verified',
      'name',
      'compiler_version',
      'optimization_enabled',
      'optimization_runs',
      'evm_version',
      'source_code',
      'abi',
      'creation_bytecode',
      'deployed_bytecode',
      'constructor_args',
      'license_type',
      'verified_at',
      'is_verified_via_sourcify',
      'is_verified_via_eth_bytecode_db',
      'sourcify_repo_url',
      'is_self_destructed',
      'is_changed_bytecode',
      'minimal_proxy_address_hash',
      'implementation_address',
      'implementations',
      'file_path',
      'additional_sources',
      'external_libraries',
      'verified_twin_address_hash',
      'creation_tx_hash',
      'language',
    ]);
  });
});

describe('with a Sourcify server', () => {
  beforeEach(() => {
    sourcify.current = { url: SERVER, repoUrl: REPO };
  });

  it('marks a contract the server has verified, with its repository page', async () => {
    const fetchMock = sourcifyAnswers('exact_match');
    const { status, body } = await smartContract(UNVERIFIED);

    expect(status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${SERVER}/v2/contract/${CHAIN_ID}/${getAddress(UNVERIFIED)}`
    );
    expect(body).toMatchObject({
      hash: UNVERIFIED,
      // verified there, not here: the explorer holds no source or ABI for it
      is_verified: false,
      source_code: null,
      abi: null,
      is_verified_via_sourcify: true,
      sourcify_repo_url: `${REPO}/${CHAIN_ID}/${getAddress(UNVERIFIED)}`,
    });
  });

  it('marks a partial match the same way', async () => {
    sourcifyAnswers('match');
    const { body } = await smartContract(UNVERIFIED);
    expect(body.is_verified_via_sourcify).toBe(true);
    expect(body.sourcify_repo_url).toBe(`${REPO}/${CHAIN_ID}/${getAddress(UNVERIFIED)}`);
  });

  it('gives no link when no repository URL is configured', async () => {
    sourcify.current = { url: SERVER, repoUrl: null };
    sourcifyAnswers('exact_match');
    const { body } = await smartContract(UNVERIFIED);
    expect(body.is_verified_via_sourcify).toBe(true);
    expect(body.sourcify_repo_url).toBeNull();
  });

  it('also looks up a contract the database does not know', async () => {
    const fetchMock = sourcifyAnswers('exact_match');
    const unknown = pad('f00d');
    const { status, body } = await smartContract(unknown);
    expect(status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(body).toMatchObject({ is_verified: false, is_verified_via_sourcify: true });
  });

  it('answers as unverified when the server does not know the contract', async () => {
    const fetchMock = sourcifyAnswers(null);
    const { status, body } = await smartContract(UNVERIFIED);
    expect(status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(body).toMatchObject({ is_verified_via_sourcify: false, sourcify_repo_url: null });
  });

  it('answers as unverified when the server cannot be reached', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    vi.stubGlobal('fetch', fetchMock);

    const { status, body } = await smartContract(UNVERIFIED);
    expect(status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(body).toMatchObject({
      hash: UNVERIFIED,
      is_verified: false,
      is_verified_via_sourcify: false,
      sourcify_repo_url: null,
    });
  });

  it('does not ask about a contract verified here', async () => {
    const fetchMock = sourcifyAnswers('exact_match');
    const { status, body } = await smartContract(VERIFIED_HERE);
    expect(status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(body).toMatchObject({
      is_verified: true,
      name: 'Vault',
      source_code: 'contract Vault {}',
      is_verified_via_sourcify: false,
      sourcify_repo_url: null,
    });
  });

  it('does not ask about an address without code or a malformed one', async () => {
    const fetchMock = sourcifyAnswers('exact_match');
    expect((await smartContract(WALLET)).status).toBe(404);
    expect((await smartContract('0x1234')).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps an answer for a while instead of asking on every request', async () => {
    const fetchMock = sourcifyAnswers('exact_match');
    await smartContract(UNVERIFIED);
    const again = await smartContract(UNVERIFIED.toUpperCase().replace('0X', '0x'));
    expect(again.body.is_verified_via_sourcify).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    apiCache.clear();
    await smartContract(UNVERIFIED);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps a failed lookup too, so a server that is down is not asked again at once', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    vi.stubGlobal('fetch', fetchMock);

    await smartContract(UNVERIFIED);
    await smartContract(UNVERIFIED);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
