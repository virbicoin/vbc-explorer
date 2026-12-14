/**
 * /api/tokens: the list of the Tokens page, built from the `tokens` collection alone, and the
 * icons config.json gives tokens (configuredTokenIcon, tokenLogoUrl, getTokenLogos).
 * mongodb-memory-server; a call to the node fails the test.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Contract, Token } from '@/models/index';

const pad = (prefix: string) => `0x${prefix.padEnd(40, '0')}`;
const WRAPPED = pad('3e7');
const REWARD = pad('4e3a');
const USDT = pad('05d7');
const FAKE_USDT = pad('fa4e');
const PINNED = pad('f721');
const OWN_LOGO = pad('1090');
const OLD_HOST_LOGO = pad('01d');
const BAD_LOGO = pad('bad');
const PAIR = pad('9a12');
const OLD_NFT = pad('f722');
const NO_HOLDERS = pad('0e1');
const NO_SUPPLY = pad('0e2');
const HIDDEN = pad('5ba3');
const BLOCKED = pad('b10c');
const BLOCKED_PAIR = pad('b10d');
const BLOCKED_SYMBOL = pad('b10e');

const CONFIG = {
  currency: { name: 'Coin', symbol: 'COIN', decimals: 18 },
  explorer: { url: 'https://explorer.example', legacyUrls: ['https://old.example'] },
  tokenIcons: {
    COIN: { icon: '/img/COIN.svg' },
    WCOIN: { icon: '/img/COIN.svg' },
    GOLD: { icon: '/img/GOLD.png' },
    USDT: { icon: '/img/USDT.svg' },
    // pinned to one contract, in the letter case the operator pasted
    [PINNED.toUpperCase().replace('0X', '0x')]: { icon: 'https://cdn.example/cats.webp' },
  },
  dex: {
    enabled: true,
    wrappedNative: { address: WRAPPED, name: 'Wrapped Coin', symbol: 'WCOIN', decimals: 18 },
    rewardToken: { address: REWARD, name: 'Gold', symbol: 'GOLD' },
    tokens: { usdt: { address: USDT, name: 'Tether', symbol: 'USDT', decimals: 6 } },
  },
  blacklist: {
    tokens: [{ address: BLOCKED.toUpperCase().replace('0X', '0x') }],
    lpPairs: [{ address: BLOCKED_PAIR }],
    symbols: ['TEST', 'a.b'],
  },
};

vi.mock('@/lib/config', async (original) => {
  const actual = await original<typeof import('@/lib/config')>();
  return { ...actual, readConfig: () => CONFIG, loadConfig: () => CONFIG };
});
vi.mock('@/lib/stats', () => ({
  getChainStats: vi.fn(async () => ({ totalSupply: 28981921.75, activeAddresses: 1123 })),
}));
vi.mock('@/lib/web3/provider', async (original) => ({
  ...(await original<typeof import('@/lib/web3/provider')>()),
  callContract: vi.fn(async () => {
    throw new Error('the token list must not ask the node');
  }),
}));

import { GET } from '@/app/api/tokens/route';
import { configuredTokenIcon, tokenLogoUrl, tokenNote, type AppConfig } from '@/lib/config';
import { getTokenLogos } from '@/lib/dex/cache-service';

let mongod: MongoMemoryServer;
let ipCounter = 0;

async function list(query = '') {
  ipCounter += 1;
  const response = await GET(
    new NextRequest(`https://explorer.example/api/tokens${query}`, {
      headers: { 'x-client-ip': `198.51.100.${ipCounter % 250}` },
    })
  );
  const body = await response.json();
  return { status: response.status, rows: body.data, pagination: body.meta?.pagination, body };
}
const symbols = (rows: Array<{ symbol: string }>) => rows.map((row) => row.symbol);

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri('explorerDB_tokens_list');
  process.env.MONGODB_URI = uri;
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  await Token.collection.insertMany([
    {
      address: WRAPPED,
      name: 'Wrapped Coin',
      symbol: 'WCOIN',
      type: 'VRC-20',
      decimals: 18,
      holders: 16,
      supply: '1275812500000000000000000',
    },
    {
      address: REWARD,
      name: 'Gold',
      symbol: 'GOLD',
      type: 'ERC20',
      decimals: 18,
      holders: 199,
      supply: '1000000000000000000000000',
    },
    {
      address: USDT,
      name: 'Tether',
      symbol: 'USDT',
      type: 'VRC-20',
      decimals: 6,
      holders: 29,
      supply: '10000000000',
    },
    // another contract with the same symbol: listed, without the icon
    {
      address: FAKE_USDT,
      name: 'Tether',
      symbol: 'USDT',
      type: 'VRC-20',
      decimals: 6,
      holders: 2,
      supply: '5000000',
    },
    {
      address: PINNED,
      name: 'Cats',
      symbol: 'CAT',
      type: 'VRC-721',
      decimals: 0,
      holders: 62,
      supply: '115',
      totalSupply: '115',
    },
    {
      address: OWN_LOGO,
      name: 'Own',
      symbol: 'OWN',
      type: 'VRC-20',
      decimals: 0,
      holders: 18,
      supply: '1000000000',
      logoUrl: 'https://img.example/own.png',
    },
    {
      address: OLD_HOST_LOGO,
      name: 'Old',
      symbol: 'OLD',
      type: 'VRC-20',
      decimals: 18,
      holders: 20,
      supply: '400000000000000000000000000',
      logoUrl: 'https://old.example/img/OLD.svg',
    },
    {
      address: BAD_LOGO,
      name: 'Bad',
      symbol: 'BAD',
      type: 'VRC-20',
      decimals: 18,
      holders: 3,
      supply: '1000000000000000000',
      logoUrl: 'http://127.0.0.1:2375/version',
    },
    {
      address: PAIR,
      name: 'WCOIN-GOLD LP',
      symbol: 'WCOIN-GOLD',
      type: 'LP',
      decimals: 18,
      holders: 2,
      supply: '650827057589670609040307',
    },
    {
      address: OLD_NFT,
      name: 'Old style',
      symbol: 'ONFT',
      type: 'ERC721',
      holders: 1,
      supply: '3',
    },
    // not listed: nobody holds it, no supply, hidden, on the blacklist by address / pair / symbol
    {
      address: NO_HOLDERS,
      name: 'Nobody',
      symbol: 'NOB',
      type: 'VRC-20',
      decimals: 18,
      holders: 0,
      supply: '1000',
    },
    {
      address: NO_SUPPLY,
      name: 'Empty',
      symbol: 'EMP',
      type: 'VRC-20',
      decimals: 18,
      holders: 1,
      supply: '0',
    },
    {
      address: HIDDEN,
      name: 'http://127.0.0.1:2375/version',
      symbol: 'SPAM',
      type: 'VRC-20',
      decimals: 18,
      holders: 5,
      supply: '10',
      hidden: true,
    },
    {
      address: BLOCKED,
      name: 'Blocked',
      symbol: 'BLK',
      type: 'VRC-20',
      decimals: 18,
      holders: 9,
      supply: '10',
    },
    {
      address: BLOCKED_PAIR,
      name: 'Blocked pair',
      symbol: 'BLK-LP',
      type: 'LP',
      decimals: 18,
      holders: 9,
      supply: '10',
    },
    {
      address: BLOCKED_SYMBOL,
      name: 'Test token',
      symbol: 'Test',
      type: 'VRC-20',
      decimals: 18,
      holders: 9,
      supply: '10',
    },
    // a symbol that only looks like the listed pattern 'a.b' when the dot is read as "any character"
    {
      address: pad('a0b'),
      name: 'Axb',
      symbol: 'axb',
      type: 'VRC-20',
      decimals: 0,
      holders: 1,
      supply: '7',
    },
  ]);
  await Contract.collection.insertMany([
    { address: WRAPPED, verified: true },
    { address: USDT, verified: true },
    { address: FAKE_USDT, verified: false },
  ]);
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

describe('GET /api/tokens', () => {
  it('lists the coin first, then the tokens with the most holders', async () => {
    const { status, rows, pagination } = await list();
    expect(status).toBe(200);
    expect(symbols(rows)).toEqual([
      'COIN',
      'GOLD',
      'CAT',
      'USDT',
      'OLD',
      'OWN',
      'WCOIN',
      'BAD',
      // two holders each: by address
      'WCOIN-GOLD',
      'USDT',
      'axb',
      'ONFT',
    ]);
    expect(pagination).toEqual({ page: 1, limit: 50, total: 12, totalPages: 1 });
    expect(rows[0]).toEqual({
      address: 'N/A',
      name: 'Coin',
      symbol: 'COIN',
      type: 'Native',
      holders: 1123,
      supply: '28981921.75',
      logoUrl: 'https://explorer.example/img/COIN.svg',
    });
  });

  it('gives each row its type, scaled supply and verification, and no database internals', async () => {
    const { rows } = await list();
    const row = (address: string) => rows.find((r: { address: string }) => r.address === address);
    expect(row(USDT)).toEqual({
      address: USDT,
      name: 'Tether',
      symbol: 'USDT',
      type: 'VRC-20',
      decimals: 6,
      holders: 29,
      supply: '10,000',
      totalSupply: '10000000000',
      verified: true,
      logoUrl: 'https://explorer.example/img/USDT.svg',
    });
    expect(row(REWARD)).toMatchObject({ type: 'VRC-20', supply: '1,000,000', verified: false });
    expect(row(PAIR)).toMatchObject({ type: 'LP', supply: '650,827.05759' });
    // an NFT collection's supply is a count
    expect(row(PINNED)).toMatchObject({ type: 'VRC-721', decimals: 0, supply: '115' });
    expect(row(OLD_NFT)).toMatchObject({ type: 'VRC-721', decimals: 0, supply: '3' });
    expect(row(OWN_LOGO)).toMatchObject({ decimals: 0, supply: '1,000,000,000' });
  });

  it('gives an icon by contract, never by symbol alone', async () => {
    const { rows } = await list();
    const logo = (address: string) =>
      rows.find((r: { address: string }) => r.address === address).logoUrl;
    expect(logo(WRAPPED)).toBe('https://explorer.example/img/COIN.svg');
    expect(logo(REWARD)).toBe('https://explorer.example/img/GOLD.png');
    expect(logo(USDT)).toBe('https://explorer.example/img/USDT.svg');
    expect(logo(FAKE_USDT)).toBeNull();
    expect(logo(PINNED)).toBe('https://cdn.example/cats.webp');
    // the token's own logo: kept, moved off a retired explorer host, dropped when it is no public https address
    expect(logo(OWN_LOGO)).toBe('https://img.example/own.png');
    expect(logo(OLD_HOST_LOGO)).toBe('https://explorer.example/img/OLD.svg');
    expect(logo(BAD_LOGO)).toBeNull();
  });

  it('filters by type: the coin with the VRC-20 tokens, or the NFT collections', async () => {
    const fungible = await list('?type=vrc20');
    expect(symbols(fungible.rows)).toEqual([
      'COIN',
      'GOLD',
      'USDT',
      'OLD',
      'OWN',
      'WCOIN',
      'BAD',
      'USDT',
      'axb',
    ]);
    expect(fungible.pagination.total).toBe(9);
    const nft = await list('?type=nft');
    expect(symbols(nft.rows)).toEqual(['CAT', 'ONFT']);
    expect(nft.pagination.total).toBe(2);
  });

  it('pages without a gap or a repeat, the coin taking the first place of page 1', async () => {
    const pages = [];
    for (let page = 1; page <= 4; page++) pages.push(await list(`?page=${page}&limit=5`));
    expect(pages.map((page) => page.rows.length)).toEqual([5, 5, 2, 0]);
    expect(pages.flatMap((page) => symbols(page.rows))).toEqual(symbols((await list()).rows));
    expect(pages[1].pagination).toEqual({ page: 2, limit: 5, total: 12, totalPages: 3 });

    const single = await list('?limit=1');
    expect(symbols(single.rows)).toEqual(['COIN']);
    expect(symbols((await list('?page=2&limit=1')).rows)).toEqual(['GOLD']);
    // the NFT list has no coin row
    expect(symbols((await list('?type=nft&limit=1')).rows)).toEqual(['CAT']);
    expect(symbols((await list('?type=nft&page=2&limit=1')).rows)).toEqual(['ONFT']);
  });

  it('rejects a page that is too deep', async () => {
    expect((await list('?page=100000&limit=100')).status).toBe(400);
  });
});

describe('configuredTokenIcon', () => {
  const config = CONFIG as unknown as AppConfig;

  it('finds the icon of the coin, of a pinned contract and of the tokens the DEX is set up with', () => {
    expect(configuredTokenIcon(null, config)).toBe('/img/COIN.svg');
    expect(configuredTokenIcon(PINNED, config)).toBe('https://cdn.example/cats.webp');
    expect(configuredTokenIcon(WRAPPED.toUpperCase().replace('0X', '0x'), config)).toBe(
      '/img/COIN.svg'
    );
    expect(configuredTokenIcon(REWARD, config)).toBe('/img/GOLD.png');
    expect(configuredTokenIcon(USDT, config)).toBe('/img/USDT.svg');
  });

  it('has none for any other contract, whatever its symbol', () => {
    expect(configuredTokenIcon(FAKE_USDT, config)).toBeNull();
    expect(configuredTokenIcon(OWN_LOGO, { ...config, tokenIcons: undefined })).toBeNull();
    expect(configuredTokenIcon(null, { ...config, tokenIcons: {} })).toBeNull();
  });
});

describe('tokenNote', () => {
  const config = {
    ...CONFIG,
    tokenNotes: {
      _comment: 'what the operator states about a token',
      // in the letter case the operator pasted
      [USDT.toUpperCase().replace('0X', '0x')]: '  A test token of the operator.  ',
      [PINNED]: '',
      [OWN_LOGO]: { text: 'not a line' },
    },
  } as unknown as AppConfig;

  it('is the line config.json gives the contract, whatever the letter case of the address', () => {
    expect(tokenNote(USDT, config)).toBe('A test token of the operator.');
    expect(tokenNote(USDT.toUpperCase().replace('0X', '0x'), config)).toBe(
      'A test token of the operator.'
    );
  });

  it('has none for another contract with the same symbol, for the coin, or for an entry that is no text', () => {
    expect(tokenNote(FAKE_USDT, config)).toBeNull();
    expect(tokenNote(null, config)).toBeNull();
    expect(tokenNote(PINNED, config)).toBeNull();
    expect(tokenNote(OWN_LOGO, config)).toBeNull();
    expect(tokenNote(USDT, CONFIG as unknown as AppConfig)).toBeNull();
  });
});

describe('tokenLogoUrl', () => {
  const config = CONFIG as unknown as AppConfig;

  it('prefers the icon of config.json for the contract, served by this explorer', () => {
    expect(tokenLogoUrl(USDT, 'https://img.example/other.png', config)).toBe(
      'https://explorer.example/img/USDT.svg'
    );
    expect(tokenLogoUrl(null, null, config)).toBe('https://explorer.example/img/COIN.svg');
    // a full URL in config.json is used as it is; without explorer.url a path stays a path
    expect(tokenLogoUrl(PINNED, null, config)).toBe('https://cdn.example/cats.webp');
    expect(tokenLogoUrl(USDT, null, { ...config, explorer: undefined })).toBe('/img/USDT.svg');
  });

  it("passes on the token's own logo only as an https address of a public host", () => {
    expect(tokenLogoUrl(FAKE_USDT, 'https://img.example/fake.png', config)).toBe(
      'https://img.example/fake.png'
    );
    expect(tokenLogoUrl(FAKE_USDT, 'https://old.example/img/X.svg', config)).toBe(
      'https://explorer.example/img/X.svg'
    );
    for (const own of [
      'http://127.0.0.1:2375/version',
      '/api/stats',
      'javascript:alert(1)',
      '',
      null,
      undefined,
    ]) {
      expect(tokenLogoUrl(FAKE_USDT, own, config)).toBeNull();
    }
  });
});

describe('getTokenLogos', () => {
  it('gives the DEX APIs the same logos, read from the database in one go', async () => {
    const logos = await getTokenLogos([
      WRAPPED.toUpperCase().replace('0X', '0x'),
      USDT,
      USDT,
      FAKE_USDT,
      OWN_LOGO,
      OLD_HOST_LOGO,
      BAD_LOGO,
      pad('404'),
    ]);
    expect(Object.fromEntries(logos)).toEqual({
      [WRAPPED]: 'https://explorer.example/img/COIN.svg',
      [USDT]: 'https://explorer.example/img/USDT.svg',
      [OWN_LOGO]: 'https://img.example/own.png',
      [OLD_HOST_LOGO]: 'https://explorer.example/img/OLD.svg',
    });
  });
});
