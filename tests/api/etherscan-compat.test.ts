/**
 * Etherscan / Blockscout RPC-style API (`/api?module=&action=`): the list and
 * detail actions answer from the indexed data in the standard field layout.
 * Database actions run against mongodb-memory-server; the node is a spy on the
 * shared viem client, so nothing leaves the process.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  Account,
  Block,
  Contract,
  Log,
  Market,
  ScanProgress,
  Token,
  TokenHolder,
  TokenTransfer,
  Transaction,
  VerificationJob,
} from '@/models/index';
import { publicClient } from '@/lib/api/blockscout/shared';
import { MAX_NODE_LOG_BLOCKS } from '@/lib/api/blockscout/handlers';
import { hexToNumber, numberToHex } from 'viem';
import { GET, POST } from '@/app/api/route';
import { parseRewardSchedule } from '@/lib/reward-schedule';
import { getChainId } from '@/lib/config';
import { clearSupplyCache } from '@/lib/supply';
import { resetWithdrawalsCheck } from '@/lib/api/v2/common';
import { apiCache } from '@/lib/cache';

// Block rewards come from config.json; pin a flat 2-coin schedule for the mined-block actions
const REWARDS = parseRewardSchedule({ blockReward: { '0': '2' } });
/** config.json values a test sets for itself (`startBlock`: where the explorer's history starts). */
const configured = vi.hoisted(() => ({ startBlock: undefined as number | undefined }));
vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return {
    ...actual,
    getRewardSchedule: () => REWARDS,
    readConfig: () =>
      configured.startBlock === undefined
        ? actual.readConfig()
        : { ...actual.readConfig(), startBlock: configured.startBlock },
  };
});

let mongod: MongoMemoryServer;
let ipCounter = 0;

const pad = (prefix: string, length: number) => `0x${prefix.padEnd(length, '0')}`;
const ALICE = pad('a11ce', 40);
const BOB = pad('b0b', 40);
const CAROL = pad('ca401', 40);
const DAVE = pad('da4e', 40);
const DEPLOYED = pad('c0de', 40);
const ZERO = pad('', 40);
const FUNGIBLE = pad('f001', 40);
const NFT = pad('f002', 40);
const NO_DECIMALS = pad('f003', 40);
const SPAM = pad('f004', 40);
const TX_OK = pad('1', 64);
const TX_FAILED = pad('2', 64);
const TX_CREATE = pad('3', 64);
const TX_OTHER = pad('4', 64);
const TX_NO_RECEIPT = pad('5', 64);
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const BLOCK_TIME = 10;
const GENESIS_TIME = 1_760_000_000;
const HEAD = 10;

/** Calls the dispatcher from a fresh client IP (the rate limits are per IP). */
async function api(query: string) {
  ipCounter += 1;
  const request = new NextRequest(`https://explorer.example/api?${query}`, {
    headers: { 'x-client-ip': `198.51.${Math.floor(ipCounter / 250)}.${ipCounter % 250}` },
  });
  const response = await GET(request);
  return { status: response.status, body: await response.json() };
}

function nodeAnswers(answers: Record<string, unknown>) {
  return vi.spyOn(publicClient, 'request').mockImplementation((async (args: { method: string }) => {
    if (!(args.method in answers)) throw new Error(`unexpected node call: ${args.method}`);
    const answer = answers[args.method];
    if (answer instanceof Error) throw answer;
    return answer;
  }) as never);
}

const tx = (hash: string, blockNumber: number, transactionIndex: number, rest: object) => ({
  hash,
  blockNumber,
  transactionIndex,
  blockHash: pad(`b${blockNumber}`, 64),
  nonce: blockNumber,
  value: '0',
  gas: 90_000,
  gasUsed: 21_000,
  gasPrice: '1000000000',
  timestamp: GENESIS_TIME + blockNumber * BLOCK_TIME,
  input: '0x',
  status: 1,
  ...rest,
});

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri('explorerDB_etherscan');
  process.env.MONGODB_URI = uri;
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

afterEach(() => {
  vi.restoreAllMocks();
  configured.startBlock = undefined;
});

beforeEach(async () => {
  await mongoose.connection.db?.dropDatabase();
  await Block.collection.insertMany(
    Array.from({ length: HEAD + 1 }, (_, number) => ({
      number,
      hash: pad(`b${number}`, 64),
      miner: DAVE,
      timestamp: GENESIS_TIME + number * BLOCK_TIME,
      gasUsed: 2_000_000,
      gasLimit: 8_000_000,
    }))
  );
  await Transaction.collection.insertMany([
    tx(TX_OK, 5, 0, { from: ALICE, to: BOB, value: '100' }),
    tx(TX_FAILED, 6, 1, {
      from: BOB,
      to: ALICE,
      status: 0,
      gasUsed: 50_000,
      input: `0xa9059cbb${'0'.repeat(128)}`,
    }),
    tx(TX_CREATE, 7, 0, { from: ALICE, to: null, creates: DEPLOYED, input: '0x6080' }),
    tx(TX_OTHER, 8, 0, { from: CAROL, to: DAVE, gasPrice: '3000000000' }),
    tx(TX_NO_RECEIPT, 9, 0, { from: ALICE, to: BOB, status: null, gasPrice: '5000000000' }),
  ]);
  await Token.collection.insertMany([
    {
      address: FUNGIBLE,
      name: 'Good Token',
      symbol: 'GOOD',
      decimals: 6,
      totalSupply: '1000000000',
      holders: 2,
      type: 'VRC-20',
      metadata: { description: 'A good token', website: 'https://good.example' },
    },
    { address: NFT, name: 'Collectible', symbol: 'COL', decimals: 0, holders: 1, type: 'ERC721' },
    { address: NO_DECIMALS, name: 'Points', symbol: 'PTS', decimals: 0, type: 'ERC20' },
    {
      address: SPAM,
      name: 'http://127.0.0.1:2375/version',
      symbol: 'SPAM',
      type: 'ERC20',
      hidden: true,
      hiddenReason: 'url-name',
    },
  ]);
  const at = (blockNumber: number) => new Date((GENESIS_TIME + blockNumber * BLOCK_TIME) * 1000);
  await TokenTransfer.collection.insertMany([
    {
      tokenAddress: FUNGIBLE,
      transactionHash: TX_FAILED,
      from: BOB,
      to: ALICE,
      value: '2500000',
      blockNumber: 6,
      timestamp: at(6),
    },
    {
      tokenAddress: FUNGIBLE,
      transactionHash: TX_OTHER,
      from: CAROL,
      to: DAVE,
      value: '42',
      blockNumber: 8,
      timestamp: at(8),
    },
    {
      tokenAddress: NFT,
      transactionHash: TX_CREATE,
      from: ZERO,
      to: ALICE,
      tokenId: 7,
      blockNumber: 7,
      timestamp: at(7),
    },
    {
      tokenAddress: SPAM,
      transactionHash: TX_OTHER,
      from: CAROL,
      to: ALICE,
      value: '5',
      blockNumber: 8,
      timestamp: at(8),
    },
  ]);
  await TokenHolder.collection.insertMany([
    { tokenAddress: FUNGIBLE, holderAddress: ALICE, balance: '2500000', percentage: 99, rank: 1 },
    { tokenAddress: FUNGIBLE, holderAddress: BOB, balance: '500', percentage: 1, rank: 2 },
    { tokenAddress: FUNGIBLE, holderAddress: CAROL, balance: '0', percentage: 0, rank: 3 },
    { tokenAddress: NFT, holderAddress: ALICE, balance: '1', percentage: 100, rank: 1 },
    { tokenAddress: SPAM, holderAddress: ALICE, balance: '5', percentage: 100, rank: 1 },
  ]);
  await Market.collection.insertOne({
    symbol: 'VBC',
    timestamp: 1_764_000_000_000,
    quoteUSD: 0.000217,
    quoteBTC: 0.0000000021,
  });
});

describe('account/txlist', () => {
  it('lists the transactions of an address, newest first, with their real outcome', async () => {
    const { body } = await api(`module=account&action=txlist&address=${ALICE}`);
    expect(body.status).toBe('1');
    expect(body.result.map((row: { hash: string }) => row.hash)).toEqual([
      TX_NO_RECEIPT,
      TX_CREATE,
      TX_FAILED,
      TX_OK,
    ]);
    const [noReceipt, creation, failed, ok] = body.result;
    expect(ok).toMatchObject({
      blockNumber: '5',
      timeStamp: String(GENESIS_TIME + 50),
      from: ALICE,
      to: BOB,
      value: '100',
      gas: '90000',
      gasUsed: '21000',
      gasPrice: '1000000000',
      isError: '0',
      txreceipt_status: '1',
      contractAddress: '',
      confirmations: '6',
      methodId: '0x',
    });
    expect(failed).toMatchObject({
      isError: '1',
      txreceipt_status: '0',
      transactionIndex: '1',
      methodId: '0xa9059cbb',
    });
    expect(creation).toMatchObject({ to: '', contractAddress: DEPLOYED });
    // saved without a receipt: not an error, receipt status unknown
    expect(noReceipt).toMatchObject({ isError: '0', txreceipt_status: '' });
  });

  it('honours sort, the block range and paging', async () => {
    const range = await api(
      `module=account&action=txlist&address=${ALICE}&sort=asc&startblock=6&endblock=7`
    );
    expect(range.body.result.map((row: { hash: string }) => row.hash)).toEqual([
      TX_FAILED,
      TX_CREATE,
    ]);
    const page = await api(
      `module=account&action=txlist&address=${ALICE}&sort=asc&page=2&offset=2`
    );
    expect(page.body.result.map((row: { hash: string }) => row.hash)).toEqual([
      TX_CREATE,
      TX_NO_RECEIPT,
    ]);
  });

  it('answers an address without transactions the Etherscan way', async () => {
    const { body } = await api(`module=account&action=txlist&address=${pad('dead', 40)}`);
    expect(body).toEqual({ status: '0', message: 'No transactions found', result: [] });
  });

  it('refuses a malformed block range', async () => {
    const { body } = await api(`module=account&action=txlist&address=${ALICE}&startblock=abc`);
    expect(body.status).toBe('0');
    expect(body.message).toBe('Invalid startblock or endblock');
  });
});

describe('account token transfers', () => {
  it('tokentx returns the token transfer events, not the transactions', async () => {
    const { body } = await api(`module=account&action=tokentx&address=${ALICE}`);
    expect(body.status).toBe('1');
    // the NFT transfer belongs to tokennfttx, the spam token is hidden
    expect(body.result).toHaveLength(1);
    expect(body.result[0]).toMatchObject({
      blockNumber: '6',
      timeStamp: String(GENESIS_TIME + 60),
      hash: TX_FAILED,
      from: BOB,
      to: ALICE,
      contractAddress: FUNGIBLE,
      value: '2500000',
      tokenName: 'Good Token',
      tokenSymbol: 'GOOD',
      tokenDecimal: '6',
      nonce: '6',
      transactionIndex: '1',
      gasUsed: '50000',
      confirmations: '5',
    });
    expect(body.result[0]).not.toHaveProperty('tokenID');
  });

  it('tokentx filters by contract, with or without an address', async () => {
    const all = await api(`module=account&action=tokentx&contractaddress=${FUNGIBLE}&sort=asc`);
    expect(all.body.result.map((row: { value: string }) => row.value)).toEqual(['2500000', '42']);
    const mine = await api(
      `module=account&action=tokentx&address=${DAVE}&contractaddress=${FUNGIBLE}`
    );
    expect(mine.body.result.map((row: { value: string }) => row.value)).toEqual(['42']);
    // a hidden token is still reported when it is asked for by address
    const spam = await api(`module=account&action=tokentx&contractaddress=${SPAM}`);
    expect(spam.body.result).toHaveLength(1);
  });

  it('tokentx needs an address or a contract', async () => {
    const { body } = await api('module=account&action=tokentx');
    expect(body).toMatchObject({
      status: '0',
      message: 'Missing address or contractaddress parameter',
    });
  });

  it('tokennfttx returns the NFT transfers with their token id', async () => {
    const { body } = await api(`module=account&action=tokennfttx&address=${ALICE}`);
    expect(body.result).toHaveLength(1);
    expect(body.result[0]).toMatchObject({
      hash: TX_CREATE,
      from: ZERO,
      to: ALICE,
      contractAddress: NFT,
      tokenID: '7',
      tokenName: 'Collectible',
      tokenSymbol: 'COL',
      tokenDecimal: '0',
    });
    expect(body.result[0]).not.toHaveProperty('value');
  });

  it('does not pass ordinary transactions off as internal or ERC-1155 ones', async () => {
    for (const action of ['txlistinternal', 'token1155tx']) {
      const { body } = await api(`module=account&action=${action}&address=${ALICE}`);
      expect(body).toEqual({ status: '0', message: 'No transactions found', result: [] });
    }
  });

  it('tokenlist returns the tokens an address holds', async () => {
    const { body } = await api(`module=account&action=tokenlist&address=${ALICE}`);
    expect(body.result).toEqual([
      {
        balance: '2500000',
        contractAddress: FUNGIBLE,
        decimals: '6',
        name: 'Good Token',
        symbol: 'GOOD',
        type: 'ERC-20',
      },
      {
        balance: '1',
        contractAddress: NFT,
        decimals: '0',
        name: 'Collectible',
        symbol: 'COL',
        type: 'ERC-721',
      },
    ]);
    const none = await api(`module=account&action=tokenlist&address=${DAVE}`);
    expect(none.body).toEqual({ status: '0', message: 'No tokens found', result: [] });
  });
});

describe('token module', () => {
  it('getToken reports zero decimals and the ERC type name', async () => {
    const { body } = await api(`module=token&action=getToken&contractaddress=${NO_DECIMALS}`);
    expect(body.result).toEqual({
      cataloged: true,
      contractAddress: NO_DECIMALS,
      name: 'Points',
      symbol: 'PTS',
      decimals: '0',
      totalSupply: '0',
      type: 'ERC-20',
    });
  });

  it('tokeninfo uses the Etherscan layout', async () => {
    const { body } = await api(`module=token&action=tokeninfo&contractaddress=${FUNGIBLE}`);
    expect(body.result).toEqual([
      {
        contractAddress: FUNGIBLE,
        tokenName: 'Good Token',
        symbol: 'GOOD',
        divisor: '6',
        tokenType: 'ERC20',
        totalSupply: '1000000000',
        blueCheckmark: 'false',
        description: 'A good token',
        website: 'https://good.example',
      },
    ]);
  });

  it('lists the holders from the holder collection in both layouts', async () => {
    const blockscout = await api(`module=token&action=getTokenHolders&contractaddress=${FUNGIBLE}`);
    expect(blockscout.body.result).toEqual([
      { address: ALICE, value: '2500000' },
      { address: BOB, value: '500' },
    ]);
    const etherscan = await api(
      `module=token&action=tokenholderlist&contractaddress=${FUNGIBLE}&page=2&offset=1`
    );
    expect(etherscan.body.result).toEqual([
      { TokenHolderAddress: BOB, TokenHolderQuantity: '500' },
    ]);
    const none = await api(`module=token&action=getTokenHolders&contractaddress=${NO_DECIMALS}`);
    expect(none.body).toEqual({ status: '0', message: 'No token holders found', result: [] });
  });

  it('leaves hidden tokens out of the token list', async () => {
    const { body } = await api('module=token&action=tokenlist');
    const addresses = body.result.map((row: { contractAddress: string }) => row.contractAddress);
    expect(addresses).toHaveLength(3);
    expect(addresses).not.toContain(SPAM);
  });
});

describe('contract module', () => {
  const VERIFIED = pad('5ec', 40);
  const VERIFIED_BEFORE = pad('01d', 40);

  it('getsourcecode reports the settings stored at verification', async () => {
    // Written the way the verification paths write it (findOneAndUpdate with upsert)
    await Contract.findOneAndUpdate(
      { address: VERIFIED },
      {
        address: VERIFIED,
        contractName: 'Token',
        compilerVersion: '0.8.28',
        optimization: true,
        optimizationRuns: 1000,
        evmVersion: 'constantinople',
        license: 'MIT',
        sourceCode: 'contract Token {}',
        abi: '[]',
        verified: true,
      },
      { upsert: true }
    );
    nodeAnswers({ eth_getCode: '0x' }); // not a proxy
    const { body } = await api(`module=contract&action=getsourcecode&address=${VERIFIED}`);
    expect(body.result[0]).toMatchObject({
      ContractName: 'Token',
      CompilerVersion: 'v0.8.28+commit.7893614a',
      OptimizationUsed: '1',
      Runs: '1000',
      EVMVersion: 'constantinople',
      LicenseType: 'MIT',
    });
  });

  it('verifysourcecode refuses a contract that is already verified', async () => {
    await Contract.collection.insertOne({
      address: VERIFIED,
      contractName: 'Token',
      sourceCode: 'contract Token {}',
      verified: true,
    });
    ipCounter += 1;
    const request = new NextRequest('https://explorer.example/api', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-client-ip': `198.51.200.${ipCounter % 250}`,
      },
      body: new URLSearchParams({
        module: 'contract',
        action: 'verifysourcecode',
        contractaddress: VERIFIED,
        sourceCode: 'contract Fake {}',
        contractname: 'Fake',
        compilerversion: 'v0.8.28+commit.7893614a',
      }).toString(),
    });
    const body = await (await POST(request, undefined)).json();
    expect(body).toEqual({
      status: '0',
      message: 'NOTOK',
      result: 'Contract source code already verified',
    });
    expect(await VerificationJob.countDocuments({ address: VERIFIED })).toBe(0);
    expect((await Contract.findOne({ address: VERIFIED }).lean())?.contractName).toBe('Token');
  });

  it('getsourcecode does not guess settings a record lacks', async () => {
    await Contract.collection.insertOne({
      address: VERIFIED_BEFORE,
      contractName: 'Old',
      compilerVersion: '0.8.20',
      optimization: false,
      sourceCode: 'contract Old {}',
      abi: '[]',
      verified: true,
    });
    nodeAnswers({ eth_getCode: '0x' }); // not a proxy
    const { body } = await api(`module=contract&action=getsourcecode&address=${VERIFIED_BEFORE}`);
    expect(body.result[0]).toMatchObject({
      ContractName: 'Old',
      Runs: '',
      EVMVersion: 'Default',
      LicenseType: '',
    });
  });
});

describe('transaction module', () => {
  it('getstatus and gettxreceiptstatus report a failed transaction as failed', async () => {
    const failed = await api(`module=transaction&action=getstatus&txhash=${TX_FAILED}`);
    expect(failed.body.result).toEqual({ isError: '1', errDescription: '' });
    const ok = await api(`module=transaction&action=getstatus&txhash=${TX_OK}`);
    expect(ok.body.result).toEqual({ isError: '0', errDescription: '' });
    const receipt = await api(`module=transaction&action=gettxreceiptstatus&txhash=${TX_FAILED}`);
    expect(receipt.body.result).toEqual({ status: '0' });
    const unknown = await api(
      `module=transaction&action=gettxreceiptstatus&txhash=${TX_NO_RECEIPT}`
    );
    expect(unknown.body.result).toEqual({ status: '' });
  });

  it('gettxinfo has the Blockscout fields, with the logs from the node', async () => {
    nodeAnswers({
      eth_getTransactionReceipt: {
        logs: [{ address: FUNGIBLE, data: '0x01', topics: [TRANSFER_TOPIC], logIndex: '0x3' }],
      },
    });
    const { body } = await api(`module=transaction&action=gettxinfo&txhash=${TX_FAILED}`);
    expect(body.result).toMatchObject({
      blockNumber: '6',
      confirmations: '5',
      from: BOB,
      to: ALICE,
      gasLimit: '90000',
      gasUsed: '50000',
      hash: TX_FAILED,
      success: false,
      timeStamp: String(GENESIS_TIME + 60),
      logs: [{ address: FUNGIBLE, data: '0x01', topics: [TRANSFER_TOPIC], index: '3' }],
    });
  });

  it('gettxinfo still answers when the node does not', async () => {
    nodeAnswers({ eth_getTransactionReceipt: new Error('node down') });
    const { body } = await api(`module=transaction&action=gettxinfo&txhash=${TX_OK}`);
    expect(body.result).toMatchObject({ hash: TX_OK, success: true, logs: [] });
  });
});

describe('block, stats and gas', () => {
  it('getminedblocks reports what the miner got: the scheduled reward plus fees', async () => {
    const { body } = await api(
      `module=account&action=getminedblocks&address=${DAVE}&page=1&offset=3`
    );
    const reward = 2n * 10n ** 18n;
    expect(body.result).toEqual([
      { blockNumber: '10', timeStamp: String(GENESIS_TIME + 100), blockReward: String(reward) },
      // 21,000 gas at 5 gwei and at 3 gwei
      {
        blockNumber: '9',
        timeStamp: String(GENESIS_TIME + 90),
        blockReward: String(reward + 21_000n * 5_000_000_000n),
      },
      {
        blockNumber: '8',
        timeStamp: String(GENESIS_TIME + 80),
        blockReward: String(reward + 21_000n * 3_000_000_000n),
      },
    ]);
  });

  it('getblockcountdown estimates the time to a future block', async () => {
    const { body } = await api(`module=block&action=getblockcountdown&blockno=${HEAD + 10}`);
    expect(body.result).toEqual({
      CurrentBlock: String(HEAD),
      CountdownBlock: String(HEAD + 10),
      RemainingBlock: '10',
      EstimateTimeInSec: '100.0',
    });
    const past = await api('module=block&action=getblockcountdown&blockno=5');
    expect(past.body).toEqual({
      status: '0',
      message: 'NOTOK',
      result: 'Error! Block number already pass',
    });
  });

  it('eth_block_number and eth_get_balance use the JSON-RPC envelope', async () => {
    const node = nodeAnswers({ eth_blockNumber: '0xa', eth_getBalance: '0x10' });
    const head = await api('module=block&action=eth_block_number');
    expect(head.body).toMatchObject({ jsonrpc: '2.0', id: 1, result: '0xa' });
    const balance = await api(`module=account&action=eth_get_balance&address=${ALICE}&block=5`);
    expect(balance.body).toMatchObject({ jsonrpc: '2.0', id: 1, result: '0x10' });
    expect(node).toHaveBeenLastCalledWith({ method: 'eth_getBalance', params: [ALICE, '0x5'] });
  });

  it('ethprice and coinprice return the stored price', async () => {
    const etherscan = await api('module=stats&action=ethprice');
    expect(etherscan.body.result).toEqual({
      ethbtc: '0.0000000021',
      ethbtc_timestamp: '1764000000',
      ethusd: '0.000217',
      ethusd_timestamp: '1764000000',
    });
    const blockscout = await api('module=stats&action=coinprice');
    expect(blockscout.body.result).toMatchObject({
      coin_usd: '0.000217',
      coin_btc: '0.0000000021',
    });
  });

  it('gasoracle derives the tiers from recent transactions', async () => {
    const { body } = await api('module=gastracker&action=gasoracle');
    expect(body.result).toMatchObject({
      LastBlock: String(HEAD),
      SafeGasPrice: '1',
      ProposeGasPrice: '1',
      FastGasPrice: '5',
      suggestBaseFee: '0',
    });
    expect(body.result.gasUsedRatio.split(',')).toHaveLength(5);
  });

  it("gasoracle's base fee is the latest block's on a chain that has one", async () => {
    await Block.collection.updateOne({ number: HEAD }, { $set: { baseFeePerGas: '7500000000' } });
    const { body } = await api('module=gastracker&action=gasoracle');
    expect(body.result.suggestBaseFee).toBe('7.5');
  });

  it('getcontractcreation reports the creator and the creating transaction', async () => {
    const { body } = await api(
      `module=contract&action=getcontractcreation&contractaddresses=${DEPLOYED}`
    );
    expect(body.result).toEqual([
      {
        contractAddress: DEPLOYED,
        contractCreator: ALICE,
        txHash: TX_CREATE,
        blockNumber: '7',
        timestamp: String(GENESIS_TIME + 70),
      },
    ]);
  });
});

describe('logs/getLogs', () => {
  const log = {
    address: FUNGIBLE,
    topics: [TRANSFER_TOPIC],
    data: '0x01',
    blockNumber: '0x6',
    blockHash: pad('b6', 64),
    logIndex: '0x0',
    transactionHash: TX_FAILED,
    transactionIndex: '0x1',
  };
  const topic2 = pad('a11ce', 64);
  /** A stored log (collection `Log`) of block `height`, one of TX_OK..TX_OTHER. */
  const storedLog = (height: number, logIndex: number, rest: object = {}) => ({
    address: FUNGIBLE,
    blockNumber: height,
    blockHash: pad(`b${height}`, 64),
    transactionHash: pad(String(height - 4), 64),
    transactionIndex: 0,
    logIndex,
    topics: [TRANSFER_TOPIC, pad('b0b', 64), topic2],
    data: `0x0${height}`,
    timestamp: GENESIS_TIME + height * BLOCK_TIME,
    ...rest,
  });
  const nodeLog = (height: number, logIndex = 0) => ({
    ...log,
    blockNumber: numberToHex(height),
    blockHash: pad(`b${height}`, 64),
    logIndex: numberToHex(logIndex),
    transactionHash: pad(`e${height}`, 64),
    transactionIndex: '0x0',
  });
  const indexedUpTo = (height: number) =>
    ScanProgress.collection.insertOne({ scanType: 'logs', lastScannedBlock: height });
  const heights = (rows: Array<{ blockNumber: string }>) =>
    rows.map((row) => hexToNumber(row.blockNumber as `0x${string}`));

  it('asks the node for the blocks the index has not reached, topics by position', async () => {
    const node = nodeAnswers({ eth_blockNumber: numberToHex(HEAD), eth_getLogs: [log] });
    const { body } = await api(
      `module=logs&action=getLogs&address=${FUNGIBLE}&fromBlock=1&toBlock=latest&topic0=${TRANSFER_TOPIC}&topic2=${topic2}`
    );
    expect(node).toHaveBeenCalledWith({
      method: 'eth_getLogs',
      params: [
        {
          fromBlock: '0x1',
          toBlock: numberToHex(HEAD),
          address: FUNGIBLE,
          topics: [TRANSFER_TOPIC, null, topic2],
        },
      ],
    });
    expect(body.result).toEqual([
      {
        address: FUNGIBLE,
        topics: [TRANSFER_TOPIC],
        data: '0x01',
        blockNumber: '0x6',
        blockHash: pad('b6', 64),
        timeStamp: `0x${(GENESIS_TIME + 60).toString(16)}`,
        gasPrice: '0x3b9aca00',
        gasUsed: '0xc350',
        logIndex: '0x0',
        transactionHash: TX_FAILED,
        transactionIndex: '0x1',
      },
    ]);
  });

  it('reads the indexed blocks from Log and asks the node only for the blocks after them', async () => {
    await indexedUpTo(7);
    await Log.collection.insertMany([
      storedLog(6, 1),
      storedLog(5, 0),
      storedLog(6, 0),
      storedLog(6, 2, { address: NFT }),
      storedLog(7, 0, { topics: [TRANSFER_TOPIC] }),
    ]);
    const node = nodeAnswers({
      eth_blockNumber: numberToHex(HEAD),
      eth_getLogs: [nodeLog(9)],
    });
    const { body } = await api(
      `module=logs&action=getLogs&address=${FUNGIBLE}&topic0=${TRANSFER_TOPIC}&topic2=${topic2}`
    );
    expect(heights(body.result)).toEqual([5, 6, 6, 9]);
    expect(body.result.map((row: { logIndex: string }) => row.logIndex)).toEqual([
      '0x0',
      '0x0',
      '0x1',
      '0x0',
    ]);
    // the stored log carries its block time; the gas figures come from its transaction
    expect(body.result[0]).toEqual({
      address: FUNGIBLE,
      topics: [TRANSFER_TOPIC, pad('b0b', 64), topic2],
      data: '0x05',
      blockNumber: '0x5',
      blockHash: pad('b5', 64),
      timeStamp: `0x${(GENESIS_TIME + 50).toString(16)}`,
      gasPrice: '0x3b9aca00',
      gasUsed: '0x5208',
      logIndex: '0x0',
      transactionHash: TX_OK,
      transactionIndex: '0x0',
    });
    expect(node).toHaveBeenCalledWith({
      method: 'eth_getLogs',
      params: [
        {
          fromBlock: '0x8',
          toBlock: numberToHex(HEAD),
          address: FUNGIBLE,
          topics: [TRANSFER_TOPIC, null, topic2],
        },
      ],
    });
  });

  it('answers a range below the index from Log alone', async () => {
    await indexedUpTo(7);
    await Log.collection.insertMany([storedLog(5, 0), storedLog(6, 0)]);
    const node = nodeAnswers({});
    const { body } = await api(
      `module=logs&action=getLogs&address=${FUNGIBLE}&fromBlock=0x0&toBlock=6`
    );
    expect(heights(body.result)).toEqual([5, 6]);
    expect(node).not.toHaveBeenCalled();
  });

  it('pages across the index and the node', async () => {
    await indexedUpTo(7);
    await Log.collection.insertMany([storedLog(5, 0), storedLog(6, 0), storedLog(7, 0)]);
    nodeAnswers({ eth_blockNumber: numberToHex(HEAD), eth_getLogs: [nodeLog(9), nodeLog(10)] });
    const pages = [];
    for (const page of [1, 2, 3, 4]) {
      const { body } = await api(
        `module=logs&action=getLogs&address=${FUNGIBLE}&page=${page}&offset=2`
      );
      pages.push(body.status === '1' ? heights(body.result) : body.message);
    }
    expect(pages).toEqual([[5, 6], [7, 9], [10], 'No records found']);
  });

  /** A node whose eth_getLogs answer is made by `answer` (given the filter's fromBlock). */
  const nodeLogs = (answer: (fromBlock: string, call: number) => unknown) => {
    const ranges: string[] = [];
    vi.spyOn(publicClient, 'request').mockImplementation((async (args: {
      method: string;
      params?: [{ fromBlock: string }];
    }) => {
      if (args.method === 'eth_blockNumber') return numberToHex(HEAD);
      if (args.method !== 'eth_getLogs') throw new Error(`unexpected node call: ${args.method}`);
      const fromBlock = args.params?.[0].fromBlock ?? '';
      ranges.push(fromBlock);
      return answer(fromBlock, ranges.length);
    }) as never);
    return ranges;
  };

  it('reads the page again when the index is rewound while it is being read', async () => {
    await ScanProgress.collection.insertOne({
      scanType: 'logs',
      lastScannedBlock: 7,
      generation: 3,
    });
    await Log.collection.insertMany([storedLog(5, 0), storedLog(6, 0), storedLog(7, 0)]);
    const ranges = nodeLogs(async (_fromBlock, call) => {
      if (call > 1) return [nodeLog(6), nodeLog(9)];
      // A reorganisation at height 6 while the first read is under way: replaceBlock() moves the
      // marker, then deletes what was indexed for the orphans. The read already holds their rows.
      await ScanProgress.collection.updateOne(
        { scanType: 'logs' },
        { $set: { lastScannedBlock: 5 }, $inc: { generation: 1 } }
      );
      await Log.collection.deleteMany({ blockNumber: { $gte: 6 } });
      return [nodeLog(9)];
    });

    const { body } = await api(`module=logs&action=getLogs&address=${FUNGIBLE}`);

    // the second read goes by the marker as it stands then: the node from block 6 on
    expect(ranges).toEqual(['0x8', '0x6']);
    expect(heights(body.result)).toEqual([5, 6, 9]);
    expect(body.result.map((row: { transactionHash: string }) => row.transactionHash)).toEqual([
      TX_OK,
      pad('e6', 64),
      pad('e9', 64),
    ]);
  });

  it('keeps the page it read when the index only moved on', async () => {
    await ScanProgress.collection.insertOne({
      scanType: 'logs',
      lastScannedBlock: 7,
      generation: 3,
    });
    await Log.collection.insertMany([storedLog(5, 0), storedLog(7, 0)]);
    const ranges = nodeLogs(async () => {
      // the indexer finishes its next range meanwhile: rows above the marker, then the marker
      await Log.collection.insertOne(storedLog(8, 0));
      await ScanProgress.collection.updateOne(
        { scanType: 'logs' },
        { $set: { lastScannedBlock: 9 } }
      );
      return [nodeLog(8)];
    });

    const { body } = await api(`module=logs&action=getLogs&address=${FUNGIBLE}`);

    expect(ranges).toEqual(['0x8']);
    // block 8 once, from the node: the read took the index up to 7 and the node after it
    expect(heights(body.result)).toEqual([5, 7, 8]);
    expect(body.result[2].transactionHash).toBe(pad('e8', 64));
  });

  it('says so when the index keeps moving back under three reads', async () => {
    await ScanProgress.collection.insertOne({
      scanType: 'logs',
      lastScannedBlock: 7,
      generation: 0,
    });
    await Log.collection.insertOne(storedLog(5, 0));
    const ranges = nodeLogs(async () => {
      await ScanProgress.collection.updateOne({ scanType: 'logs' }, { $inc: { generation: 1 } });
      return [nodeLog(9)];
    });
    const limits = vi.spyOn(mongoose.Query.prototype, 'maxTimeMS');
    const started = Date.now();

    const { status, body } = await api(`module=logs&action=getLogs&address=${FUNGIBLE}`);

    expect(ranges).toHaveLength(3);
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: '0', message: 'Logs are being re-indexed: try again' });
    // It waits before it reads again (0.2 s, then 0.4 s): whatever moved the marker is still at
    // work. And the three reads share the time of one call: each gets what the ones before left.
    expect(Date.now() - started).toBeGreaterThanOrEqual(550);
    const given = limits.mock.calls.map(([ms]) => ms as number);
    expect(given).toHaveLength(3);
    expect(given[0]).toBeLessThanOrEqual(10_000);
    expect(given[1]).toBeLessThanOrEqual(given[0] - 150);
    expect(given[2]).toBeLessThanOrEqual(given[1] - 350);
  });

  it('reads no more once the time of the call is used up', async () => {
    await ScanProgress.collection.insertOne({
      scanType: 'logs',
      lastScannedBlock: 7,
      generation: 0,
    });
    await Log.collection.insertOne(storedLog(5, 0));
    const ranges = nodeLogs(async () => {
      await ScanProgress.collection.updateOne({ scanType: 'logs' }, { $inc: { generation: 1 } });
      // the first read took all the time the call has
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000);
      return [nodeLog(9)];
    });

    const { body } = await api(`module=logs&action=getLogs&address=${FUNGIBLE}`);

    expect(ranges).toHaveLength(1);
    expect(body).toMatchObject({ status: '0', message: 'Logs are being re-indexed: try again' });
  });

  it('gives each index query what is left of the time of the call', async () => {
    await indexedUpTo(7);
    await Log.collection.insertMany([storedLog(5, 0), storedLog(6, 0), storedLog(7, 0)]);
    const limits = vi.spyOn(mongoose.Query.prototype, 'maxTimeMS');
    nodeLogs(() => {
      // the node took six of the ten seconds to answer
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6_000);
      return [nodeLog(9), nodeLog(10)];
    });

    // page 3 of two rows starts past the three indexed ones: the page is read, then counted
    const { body } = await api(`module=logs&action=getLogs&address=${FUNGIBLE}&page=3&offset=2`);

    expect(heights(body.result)).toEqual([10]);
    // the page, the count, and the lookups of the block times and of the gas figures
    const given = limits.mock.calls.map(([ms]) => ms as number);
    expect(given).toHaveLength(4);
    expect(given[0]).toBeGreaterThan(9_000);
    expect(given[0]).toBeLessThanOrEqual(10_000);
    expect(given[1]).toBeGreaterThan(0);
    expect(given[1]).toBeLessThanOrEqual(4_000);
    expect(given.slice(2)).toEqual([10_000, 10_000]);
  });

  it('does not start the count once the time of the call is used up', async () => {
    await indexedUpTo(7);
    await Log.collection.insertMany([storedLog(5, 0), storedLog(6, 0), storedLog(7, 0)]);
    const count = vi.spyOn(Log, 'countDocuments');
    nodeLogs(() => {
      // the node took all the time the call has
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000);
      return [nodeLog(9), nodeLog(10)];
    });

    const { body } = await api(`module=logs&action=getLogs&address=${FUNGIBLE}&page=3&offset=2`);

    // refused, not counted without a limit (MongoDB reads maxTimeMS(0) as "no limit")
    expect(body).toMatchObject({ status: '0', message: 'Query timed out: narrow the block range' });
    expect(count).not.toHaveBeenCalled();
  });

  it('does not start the page once the time of the call is used up', async () => {
    await indexedUpTo(7);
    await Log.collection.insertOne(storedLog(5, 0));
    const find = vi.spyOn(Log, 'find');
    // the node's head is asked for first (toBlock is latest), and takes all the time the call has
    vi.spyOn(publicClient, 'request').mockImplementation((async (args: { method: string }) => {
      if (args.method !== 'eth_blockNumber')
        throw new Error(`unexpected node call: ${args.method}`);
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000);
      return numberToHex(HEAD);
    }) as never);

    const { body } = await api(`module=logs&action=getLogs&address=${FUNGIBLE}`);

    expect(body).toMatchObject({ status: '0', message: 'Query timed out: narrow the block range' });
    expect(find).not.toHaveBeenCalled();
  });

  it('says that a query was cut off at its time limit, not that it failed', async () => {
    await indexedUpTo(7);
    await Log.collection.insertOne(storedLog(5, 0));
    nodeAnswers({ eth_blockNumber: numberToHex(HEAD), eth_getLogs: [] });
    const query = `module=logs&action=getLogs&address=${FUNGIBLE}`;
    // MaxTimeMSExpired, as the driver reports it
    const cutOff = Object.assign(new Error('operation exceeded time limit'), { code: 50 });
    const find = vi.spyOn(Log, 'find').mockImplementationOnce(() => {
      throw cutOff;
    });
    expect((await api(query)).body).toMatchObject({
      status: '0',
      message: 'Query timed out: narrow the block range',
    });
    find.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    expect((await api(query)).body).toMatchObject({ status: '0', message: 'Error fetching logs' });
  });

  it('takes a page the index has no part in as it is, whatever the marker does', async () => {
    await ScanProgress.collection.insertOne({
      scanType: 'logs',
      lastScannedBlock: 7,
      generation: 3,
    });
    await Log.collection.insertOne(storedLog(5, 0));
    const marker = vi.spyOn(ScanProgress, 'findOne');
    // The index is rewound while the node is asked. The range starts past the index: every row
    // of the page is the node's, and none of them depends on where the index stands.
    const ranges = nodeLogs(async () => {
      await ScanProgress.collection.updateOne(
        { scanType: 'logs' },
        { $set: { lastScannedBlock: 5 }, $inc: { generation: 1 } }
      );
      return [nodeLog(9)];
    });

    const { body } = await api(
      `module=logs&action=getLogs&address=${FUNGIBLE}&fromBlock=8&toBlock=9`
    );

    expect(ranges).toEqual(['0x8']);
    expect(heights(body.result)).toEqual([9]);
    expect(marker).toHaveBeenCalledTimes(1);
  });

  it('does not count the indexed rows when the node has nothing past the index', async () => {
    await indexedUpTo(7);
    await Log.collection.insertMany([storedLog(5, 0), storedLog(6, 0), storedLog(7, 0)]);
    const count = vi.spyOn(Log, 'countDocuments');
    // page 3 of two rows starts past the three indexed ones
    const query = `module=logs&action=getLogs&address=${FUNGIBLE}&page=3&offset=2`;

    nodeAnswers({ eth_blockNumber: numberToHex(HEAD), eth_getLogs: [] });
    expect((await api(query)).body.message).toBe('No records found');
    expect(count).not.toHaveBeenCalled();

    // with rows past the index, the page has to know how many indexed rows come before them
    nodeAnswers({ eth_blockNumber: numberToHex(HEAD), eth_getLogs: [nodeLog(9), nodeLog(10)] });
    expect(heights((await api(query)).body.result)).toEqual([10]);
    expect(count).toHaveBeenCalledTimes(1);
  });

  it('leaves out a figure that is not stored instead of failing', async () => {
    await indexedUpTo(9);
    // a log stored without its block time, of a transaction stored without its receipt
    await Log.collection.insertMany([
      storedLog(9, 0, { timestamp: null, logIndex: null, transactionIndex: null }),
      storedLog(8, 0, { timestamp: null }),
    ]);
    await Transaction.collection.updateOne(
      { hash: TX_NO_RECEIPT },
      { $set: { gasUsed: null, gasPrice: 'unknown' } }
    );
    await Block.collection.deleteOne({ number: 8 });
    const node = nodeAnswers({});

    const { body } = await api(
      `module=logs&action=getLogs&address=${FUNGIBLE}&fromBlock=8&toBlock=9`
    );

    expect(body.status).toBe('1');
    expect(body.result).toMatchObject([
      // its block is not stored: no time
      { blockNumber: '0x8', timeStamp: '', gasPrice: '0xb2d05e00', gasUsed: '0x5208' },
      {
        blockNumber: '0x9',
        timeStamp: `0x${(GENESIS_TIME + 90).toString(16)}`,
        gasPrice: '',
        gasUsed: '',
        logIndex: '0x0',
        transactionIndex: '0x0',
      },
    ]);
    expect(node).not.toHaveBeenCalled();
  });

  it('adds the block time and the gas figures only from the block a log names', async () => {
    // The node's rows of blocks past the index, where what is stored at a height may still be the
    // block the node has just replaced. Until 2026-12-13 the time came by the height and the gas
    // by the transaction hash, whichever block they were stored for.
    await indexedUpTo(7);
    // and a row of the index whose transaction is stored for another block by now
    await Log.collection.insertOne(storedLog(7, 0, { blockHash: pad('c7', 64) }));
    await Transaction.collection.insertOne(tx(pad('6', 64), 10, 0, { from: ALICE, to: BOB }));
    await Transaction.collection.updateOne({ hash: pad('6', 64) }, { $unset: { blockHash: '' } });
    const row = (height: number, logIndex: number, rest: object) => ({
      ...nodeLog(height, logIndex),
      ...rest,
    });
    nodeAnswers({
      eth_blockNumber: numberToHex(HEAD),
      eth_getLogs: [
        // the stored block, its hash in another case
        row(8, 0, {
          blockHash: `0x${'b8'.padEnd(64, '0').toUpperCase()}`,
          transactionHash: TX_OTHER,
        }),
        // a log that does not say which block it is in
        row(8, 1, { blockHash: null, transactionHash: TX_OTHER }),
        // another block than the one stored at the height
        row(9, 0, { blockHash: pad('c9', 64), transactionHash: TX_NO_RECEIPT }),
        // a transaction stored without its block hash
        row(10, 0, { transactionHash: pad('6', 64) }),
      ],
    });
    const query = `module=logs&action=getLogs&address=${FUNGIBLE}&fromBlock=7&toBlock=10`;
    const time = (height: number) => `0x${(GENESIS_TIME + height * BLOCK_TIME).toString(16)}`;
    const ofStoredBlock = { gasUsed: '0x5208', gasPrice: '0xb2d05e00' };

    const { body } = await api(query);

    expect(body.result).toMatchObject([
      // the time is the indexed row's own
      { blockNumber: '0x7', timeStamp: time(7), gasUsed: '', gasPrice: '' },
      { blockNumber: '0x8', logIndex: '0x0', timeStamp: time(8), ...ofStoredBlock },
      { blockNumber: '0x8', logIndex: '0x1', blockHash: '', timeStamp: time(8), ...ofStoredBlock },
      // the gas price too: on a chain with a base fee it is the price paid in the stored block
      { blockNumber: '0x9', timeStamp: '', gasUsed: '', gasPrice: '' },
      { blockNumber: '0xa', timeStamp: time(10), gasUsed: '0x5208', gasPrice: '0x3b9aca00' },
    ]);

    // a stored block without its time: no time, not 1970
    await Block.collection.updateOne({ number: 8 }, { $unset: { timestamp: '' } });
    expect((await api(query)).body.result[1]).toMatchObject({ blockNumber: '0x8', timeStamp: '' });
  });

  it('reads earliest and latest in any case, and answers an inverted range without looking', async () => {
    await indexedUpTo(7);
    await Log.collection.insertMany([storedLog(5, 0), storedLog(6, 0)]);
    const node = nodeAnswers({ eth_blockNumber: numberToHex(HEAD), eth_getLogs: [nodeLog(9)] });
    const { body } = await api(
      `module=logs&action=getLogs&address=${FUNGIBLE}&fromBlock=EARLIEST&toBlock=Latest`
    );
    expect(heights(body.result)).toEqual([5, 6, 9]);

    node.mockClear();
    const marker = vi.spyOn(ScanProgress, 'findOne');
    const inverted = await api(
      `module=logs&action=getLogs&address=${FUNGIBLE}&fromBlock=9&toBlock=0x3`
    );
    expect(inverted.body).toEqual({ status: '0', message: 'No records found', result: [] });
    expect(node).not.toHaveBeenCalled();
    expect(marker).not.toHaveBeenCalled();
  });

  it('refuses a range reaching more than MAX_NODE_LOG_BLOCKS blocks past the index', async () => {
    await indexedUpTo(7);
    const node = nodeAnswers({ eth_blockNumber: numberToHex(5000), eth_getLogs: [] });
    const marker = vi.spyOn(ScanProgress, 'findOne');
    const { body } = await api(`module=logs&action=getLogs&address=${FUNGIBLE}&fromBlock=0`);
    expect(body.status).toBe('0');
    expect(body.message).toBe(
      `Logs are indexed up to block 7: ask for at most ${MAX_NODE_LOG_BLOCKS} blocks after it`
    );
    expect(node).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'eth_getLogs' }));
    // nothing was read from the index: the marker is not looked at a second time
    expect(marker).toHaveBeenCalledTimes(1);
    // a window just past the index is fine
    const recent = await api(
      `module=logs&action=getLogs&address=${FUNGIBLE}&fromBlock=${5000 - MAX_NODE_LOG_BLOCKS + 1}`
    );
    expect(recent.body.message).toBe('No records found');
  });

  it('refuses blocks below the first one this explorer has, and counts earliest from there', async () => {
    // An explorer that starts at a later block (config.json `startBlock`) has no logs of the
    // blocks before it. Until 2026-12-13 it answered a range over them from what it had, as if
    // those blocks held no logs.
    configured.startBlock = 5;
    await indexedUpTo(7);
    await Log.collection.insertMany([storedLog(5, 0), storedLog(6, 0)]);
    const node = nodeAnswers({});
    const range = (bounds: string) =>
      api(`module=logs&action=getLogs&address=${FUNGIBLE}&${bounds}`);

    for (const bounds of ['fromBlock=4&toBlock=6', 'fromBlock=0x0&toBlock=6', 'toBlock=4']) {
      expect((await range(bounds)).body).toMatchObject({
        status: '0',
        message: 'Logs are indexed from block 5: ask from there (earliest)',
      });
    }
    expect(heights((await range('fromBlock=earliest&toBlock=6')).body.result)).toEqual([5, 6]);
    expect(heights((await range('toBlock=6')).body.result)).toEqual([5, 6]);
    expect(heights((await range('fromBlock=5&toBlock=6')).body.result)).toEqual([5, 6]);
    expect(node).not.toHaveBeenCalled();
  });

  it('refuses a range with a block the index gave up on, and answers the ranges around it', async () => {
    // The node had no usable receipt for a transaction of block 6, and the index went on
    // without its logs. Until 2026-12-13 a range over the block was answered as if the
    // transaction had none.
    await ScanProgress.collection.insertOne({
      scanType: 'logs',
      lastScannedBlock: 7,
      skipped: [
        {
          blockNumber: 6,
          transactionHash: TX_FAILED,
          blockHash: pad('b6', 64),
          reason: 'the node has no receipt for this transaction',
        },
        // above the index: the node answers for that block
        {
          blockNumber: 9,
          transactionHash: TX_NO_RECEIPT,
          blockHash: pad('b9', 64),
          reason: 'the node has no receipt for this transaction',
        },
      ],
    });
    await Log.collection.insertMany([storedLog(5, 0), storedLog(7, 0)]);
    const node = nodeAnswers({ eth_blockNumber: numberToHex(HEAD), eth_getLogs: [nodeLog(9)] });
    const range = (bounds: string) =>
      api(`module=logs&action=getLogs&address=${FUNGIBLE}&${bounds}`);

    for (const bounds of ['fromBlock=5&toBlock=7', 'fromBlock=6&toBlock=6', '']) {
      expect((await range(bounds)).body).toMatchObject({
        status: '0',
        message:
          'Logs of block 6 are not indexed (a receipt could not be read): ask for the blocks before and after it',
      });
    }
    expect(node).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'eth_getLogs' }));
    expect(heights((await range('fromBlock=0&toBlock=5')).body.result)).toEqual([5]);
    expect(heights((await range('fromBlock=7&toBlock=10')).body.result)).toEqual([7, 9]);
  });

  it('answers a range again once the transaction given up on is no longer in that block', async () => {
    await ScanProgress.collection.insertOne({
      scanType: 'logs',
      lastScannedBlock: 7,
      skipped: [
        // the block was replaced, and the transaction is stored in the one that took its place
        { blockNumber: 6, transactionHash: TX_FAILED, blockHash: pad('0b6', 64), reason: 'test' },
        // the transaction left the chain with its block
        {
          blockNumber: 5,
          transactionHash: pad('99', 64),
          blockHash: pad('b5', 64),
          reason: 'test',
        },
      ],
    });
    await Log.collection.insertMany([storedLog(5, 0), storedLog(6, 0)]);
    const node = nodeAnswers({});

    const { body } = await api(
      `module=logs&action=getLogs&address=${FUNGIBLE}&fromBlock=5&toBlock=7`
    );

    expect(heights(body.result)).toEqual([5, 6]);
    expect(node).not.toHaveBeenCalled();
  });

  it('refuses an unfiltered scan, a malformed topic or block and the unsupported "or"', async () => {
    const node = nodeAnswers({ eth_getLogs: [] });
    const unfiltered = await api('module=logs&action=getLogs&fromBlock=1');
    expect(unfiltered.body.message).toBe('Missing address or topic parameter');
    const malformed = await api(`module=logs&action=getLogs&address=${FUNGIBLE}&topic0=0x12`);
    expect(malformed.body.message).toBe('Invalid topic format');
    const block = await api(`module=logs&action=getLogs&address=${FUNGIBLE}&fromBlock=soon`);
    expect(block.body.message).toBe('Invalid fromBlock or toBlock');
    const or = await api(
      `module=logs&action=getLogs&address=${FUNGIBLE}&topic0=${TRANSFER_TOPIC}&topic0_1_opr=or`
    );
    expect(or.body.status).toBe('0');
    const deep = await api(`module=logs&action=getLogs&address=${FUNGIBLE}&page=101&offset=1000`);
    expect(deep.body.message).toBe('Page too deep: page × offset must not exceed 100000');
    expect(node).not.toHaveBeenCalled();
  });

  it('answers an empty result the Etherscan way', async () => {
    nodeAnswers({ eth_blockNumber: numberToHex(HEAD), eth_getLogs: [] });
    const { body } = await api(`module=logs&action=getLogs&address=${FUNGIBLE}`);
    expect(body).toEqual({ status: '0', message: 'No records found', result: [] });
  });
});

describe('proxy module', () => {
  it('returns the node result unchanged in the JSON-RPC envelope', async () => {
    const block = { number: '0xa', hash: pad('b10', 64), transactions: [] };
    const node = nodeAnswers({ eth_blockNumber: '0xa', eth_getBlockByNumber: block });
    const head = await api('module=proxy&action=eth_blockNumber');
    expect(head.body).toEqual({ jsonrpc: '2.0', id: 1, result: '0xa', status: '1', message: 'OK' });
    const byNumber = await api('module=proxy&action=eth_getBlockByNumber&tag=10&boolean=true');
    expect(byNumber.body.result).toEqual(block);
    expect(node).toHaveBeenLastCalledWith({
      method: 'eth_getBlockByNumber',
      params: ['0xa', true],
    });
  });

  it('forwards the added actions with normalized parameters', async () => {
    const node = nodeAnswers({
      eth_getTransactionCount: '0x7',
      eth_getStorageAt: pad('1', 64),
      eth_getBlockTransactionCountByNumber: '0x2',
      eth_call: '0x',
    });
    await api(`module=proxy&action=eth_getTransactionCount&address=${ALICE}&tag=latest`);
    expect(node).toHaveBeenLastCalledWith({
      method: 'eth_getTransactionCount',
      params: [ALICE, 'latest'],
    });
    await api(`module=proxy&action=eth_getStorageAt&address=${FUNGIBLE}&position=0x00&tag=0x0a`);
    expect(node).toHaveBeenLastCalledWith({
      method: 'eth_getStorageAt',
      params: [FUNGIBLE, '0x0', '0xa'],
    });
    await api('module=proxy&action=eth_getBlockTransactionCountByNumber&tag=0x6');
    expect(node).toHaveBeenLastCalledWith({
      method: 'eth_getBlockTransactionCountByNumber',
      params: ['0x6'],
    });
    await api(`module=proxy&action=eth_call&to=${FUNGIBLE}&data=0x18160ddd&tag=pending`);
    expect(node).toHaveBeenLastCalledWith({
      method: 'eth_call',
      params: [{ to: FUNGIBLE, data: '0x18160ddd' }, 'pending'],
    });
  });

  it('refuses malformed parameters without calling the node', async () => {
    const node = nodeAnswers({});
    const tag = await api('module=proxy&action=eth_getBlockByNumber&tag=newest');
    expect(tag.body).toMatchObject({ status: '0', message: 'Invalid tag parameter' });
    const data = await api(`module=proxy&action=eth_call&to=${FUNGIBLE}&data=0x123`);
    expect(data.body).toMatchObject({ status: '0', message: 'Invalid data parameter' });
    const hash = await api('module=proxy&action=eth_getTransactionByHash&txhash=0x12');
    expect(hash.body).toMatchObject({ status: '0', message: 'Invalid txhash format' });
    expect(node).not.toHaveBeenCalled();
  });

  it('reports a node error with the node message only', async () => {
    nodeAnswers({
      eth_call: Object.assign(new Error('URL: http://node:8329'), {
        details: 'execution reverted',
      }),
    });
    const { body } = await api(`module=proxy&action=eth_call&to=${FUNGIBLE}&data=0x`);
    expect(body).toMatchObject({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'execution reverted' },
      status: '0',
    });
    expect(JSON.stringify(body)).not.toContain('8329');
  });
});

describe('error envelope', () => {
  it("answers unknown modules and actions with Etherscan's result text", async () => {
    expect((await api('module=account&action=nosuchaction')).body).toEqual({
      status: '0',
      message: 'Unknown action',
      result: 'Error! Missing Or invalid Action name',
    });
    expect((await api('module=nosuch&action=x')).body).toEqual({
      status: '0',
      message: 'Unknown module',
      result: 'Error! Missing Or invalid Module name',
    });
    // chainsize answered 500 bytes a block and 300 a transaction: a node's database size is not
    // readable over JSON-RPC, so the action is not offered
    expect((await api('module=stats&action=chainsize')).body).toEqual({
      status: '0',
      message: 'Unknown action',
      result: 'Error! Missing Or invalid Action name',
    });
  });

  it('keeps the reason in message (Blockscout) and the Etherscan text in result', async () => {
    expect((await api('module=account&action=balance&address=0xZZ')).body).toEqual({
      status: '0',
      message: 'Invalid address format',
      result: 'Error! Invalid address format',
    });
    expect((await api('module=account&action=balance')).body).toMatchObject({
      status: '0',
      message: 'Missing address parameter',
    });
    expect((await api(`module=contract&action=getabi&address=${DAVE}`)).body).toEqual({
      status: '0',
      message: 'Contract source code not verified',
      result: 'Contract source code not verified',
    });
  });

  it('refuses proxy parameters with a JSON-RPC invalid-params error', async () => {
    const node = nodeAnswers({});
    const { body } = await api('module=proxy&action=eth_getTransactionByHash&txhash=0x12');
    expect(body).toMatchObject({ jsonrpc: '2.0', id: 1, error: { code: -32602 }, status: '0' });
    expect(body.error.message).toBe('Invalid txhash format');
    expect(node).not.toHaveBeenCalled();
  });
});

describe('further account, token, stats and contract actions', () => {
  it('listaccounts orders addresses by balance', async () => {
    await Account.collection.insertMany([
      { address: ALICE, balance: '300', type: 0 },
      { address: BOB, balance: '1000000000000000000000', type: 0 },
      { address: CAROL, balance: '0', type: 0 },
    ]);
    const { body } = await api('module=account&action=listaccounts&page=1&offset=10');
    expect(body.result).toEqual([
      { address: BOB, balance: '1000000000000000000000' },
      { address: ALICE, balance: '300' },
    ]);
  });

  it('fundedby names the first transfer of the native coin into the address', async () => {
    const { body } = await api(`module=account&action=fundedby&address=${BOB}`);
    expect(body.result).toEqual({
      block: '5',
      timeStamp: String(GENESIS_TIME + 50),
      fundingAddress: ALICE,
      fundingTxn: TX_OK,
      value: '100',
    });
    const none = await api(`module=account&action=fundedby&address=${DAVE}`);
    expect(none.body.status).toBe('0');
  });

  it('addresstokenbalance and addresstokennftbalance split fungible and NFT holdings', async () => {
    const fungible = await api(`module=account&action=addresstokenbalance&address=${ALICE}`);
    expect(fungible.body.result).toEqual([
      {
        TokenAddress: FUNGIBLE,
        TokenName: 'Good Token',
        TokenSymbol: 'GOOD',
        TokenQuantity: '2500000',
        TokenDivisor: '6',
      },
    ]);
    const nft = await api(`module=account&action=addresstokennftbalance&address=${ALICE}`);
    expect(nft.body.result).toEqual([
      { TokenAddress: NFT, TokenName: 'Collectible', TokenSymbol: 'COL', TokenQuantity: '1' },
    ]);
    const inventory = await api(
      `module=account&action=addresstokennftinventory&address=${ALICE}&contractaddress=${NFT}`
    );
    expect(inventory.body.result).toEqual([{ TokenAddress: NFT, TokenId: '7' }]);
  });

  it('balancehistory asks the node for the balance at the block', async () => {
    const node = nodeAnswers({ eth_getBalance: '0x10' });
    const { body } = await api(`module=account&action=balancehistory&address=${ALICE}&blockno=5`);
    expect(body).toMatchObject({ status: '1', result: '16' });
    expect(node).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'eth_getBalance', params: [ALICE, '0x5'] })
    );
  });

  it('txsbeaconwithdrawal is an empty list on a proof-of-work chain', async () => {
    const { body } = await api(`module=account&action=txsBeaconWithdrawal&address=${ALICE}`);
    expect(body).toEqual({ status: '0', message: 'No transactions found', result: [] });
  });

  it('tokenholdercount counts holders with a balance', async () => {
    const { body } = await api(`module=token&action=tokenholdercount&contractaddress=${FUNGIBLE}`);
    expect(body).toMatchObject({ status: '1', result: '2' });
  });

  it('totalfees sums the fees of a UTC day', async () => {
    const day = new Date(GENESIS_TIME * 1000).toISOString().slice(0, 10);
    const { body } = await api(`module=stats&action=totalfees&date=${day}`);
    // 21,000 gas at 1, 1 and 3 gwei, 50,000 at 1 gwei and 21,000 at 5 gwei
    expect(body).toMatchObject({ status: '1', result: '260000000000000' });
    expect((await api('module=stats&action=totalfees&date=2025-02-30')).body.status).toBe('0');
  });

  it('listcontracts filters verified and unverified contracts', async () => {
    await Contract.collection.insertMany([
      {
        address: DEPLOYED,
        contractName: 'Token',
        compilerVersion: '0.8.30',
        optimization: true,
        sourceCode: 'contract Token {}',
        abi: '[]',
        verified: true,
        blockNumber: 7,
      },
      { address: CAROL, verified: false, blockNumber: 8 },
    ]);
    const verified = await api('module=contract&action=listcontracts&filter=verified');
    expect(verified.body.result).toEqual([
      {
        ABI: '[]',
        Address: DEPLOYED,
        CompilerVersion: 'v0.8.30+commit.73712a01',
        ContractName: 'Token',
        FileName: '',
        OptimizationUsed: 'true',
        SourceCode: 'contract Token {}',
      },
    ]);
    // an unverified contract answers with its address alone: nothing else of it is read
    const select = vi.spyOn(mongoose.Query.prototype, 'select');
    const unverified = await api('module=contract&action=listcontracts&filter=unverified');
    expect(unverified.body.result).toEqual([
      { ABI: 'Contract source code not verified', Address: CAROL },
    ]);
    expect(select).toHaveBeenCalledWith('address verified');
    select.mockRestore();
    expect(
      (await api('module=contract&action=listcontracts&filter=decompiled')).body.result
    ).toEqual([]);
  });

  it('getsourcecode reports the implementation behind an EIP-1967 proxy', async () => {
    const implementation = pad('1a7e', 40);
    nodeAnswers({
      eth_getCode: '0x6080',
      eth_getStorageAt: `0x${implementation.slice(2).padStart(64, '0')}`,
    });
    const proxy = pad('9a0c', 40);
    const { body } = await api(`module=contract&action=getsourcecode&address=${proxy}`);
    expect(body.result[0]).toMatchObject({ Proxy: '1', Implementation: implementation });
  });

  it('verifyproxycontract and checkproxyverification follow the Etherscan flow', async () => {
    const implementation = pad('1b7e', 40);
    const proxy = pad('9b0c', 40);
    nodeAnswers({
      eth_getCode: '0x6080',
      eth_getStorageAt: `0x${implementation.slice(2).padStart(64, '0')}`,
    });
    ipCounter += 1;
    const request = new NextRequest('https://explorer.example/api', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-client-ip': `198.51.201.${ipCounter % 250}`,
      },
      body: new URLSearchParams({
        module: 'contract',
        action: 'verifyproxycontract',
        address: proxy,
      }).toString(),
    });
    const submitted = await (await POST(request, undefined)).json();
    expect(submitted.status).toBe('1');
    const { body } = await api(
      `module=contract&action=checkproxyverification&guid=${submitted.result}`
    );
    expect(body).toEqual({
      status: '1',
      message: 'OK',
      result: `The proxy's (${proxy}) implementation contract is found at ${implementation} and is successfully updated.`,
    });
  });
});

describe('chainid, gas estimate, token supply history, ethsupply2', () => {
  beforeEach(() => {
    resetWithdrawalsCheck();
    clearSupplyCache();
    apiCache.clear();
  });

  it("answers for this chain's chainid and refuses another one (Etherscan API v2)", async () => {
    nodeAnswers({ eth_blockNumber: '0xa' });
    const ours = await api(`module=stats&action=ethsupply&chainid=${getChainId()}`);
    expect(ours.body.status).toBe('1');
    const other = await api(`module=stats&action=ethsupply&chainid=${getChainId() + 1}`);
    expect(other.body).toEqual({
      status: '0',
      message: 'Unsupported chainid',
      result: `Missing or unsupported chainid parameter: this API serves chainid ${getChainId()}`,
    });
    // a verification sent with another chain id is not even read
    ipCounter += 1;
    const request = new NextRequest(`https://explorer.example/api?chainid=${getChainId() + 1}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-client-ip': `198.51.202.${ipCounter % 250}`,
      },
      body: new URLSearchParams({ module: 'contract', action: 'verifysourcecode' }).toString(),
    });
    expect((await (await POST(request, undefined)).json()).message).toBe('Unsupported chainid');
  });

  it('gasestimate: the average block time for a price the node accepts, nothing for a lower one', async () => {
    nodeAnswers({ eth_gasPrice: '0x3b9aca00' });
    expect((await api('module=gastracker&action=gasestimate&gasprice=2000000000')).body).toEqual({
      status: '1',
      message: 'OK',
      result: String(BLOCK_TIME),
    });
    const low = await api('module=gastracker&action=gasestimate&gasprice=1');
    expect(low.body).toMatchObject({ status: '0', message: 'Gas price too low' });
    expect(low.body.result).toContain('1000000000 wei');
    expect((await api('module=gastracker&action=gasestimate&gasprice=abc')).body).toMatchObject({
      status: '0',
      message: 'Invalid gasprice',
    });
    expect((await api('module=gastracker&action=gasestimate')).body.status).toBe('0');
  });

  it("tokensupplyhistory asks the token's totalSupply at the block", async () => {
    const node = nodeAnswers({ eth_call: `0x${1234n.toString(16).padStart(64, '0')}` });
    const { body } = await api(
      `module=stats&action=tokensupplyhistory&contractaddress=${FUNGIBLE}&blockno=5`
    );
    expect(body).toEqual({ status: '1', message: 'OK', result: '1234' });
    expect(node).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'eth_call',
        params: [{ to: FUNGIBLE, data: '0x18160ddd' }, '0x5'],
      })
    );
    expect(
      (await api(`module=stats&action=tokensupplyhistory&contractaddress=${FUNGIBLE}`)).body.status
    ).toBe('0');
  });

  it('ethsupply2: the supply, no burnt fees before London, and 0 beacon fields without withdrawals', async () => {
    nodeAnswers({ eth_blockNumber: '0xa', eth_getBlockByNumber: { number: '0xa' } });
    const plain = (await api('module=stats&action=ethsupply')).body.result;
    const { body } = await api('module=stats&action=ethsupply2');
    expect(body).toEqual({
      status: '1',
      message: 'OK',
      result: { EthSupply: plain, Eth2Staking: '0', BurntFees: '0', WithdrawnTotal: '0' },
    });
  });

  it('ethsupply2: the burnt base fees of a London chain; beacon fields unknown with withdrawals', async () => {
    await Block.collection.updateMany({ number: { $gte: 9 } }, [{ $set: { baseFeePerGas: '7' } }]);
    nodeAnswers({
      eth_blockNumber: '0xa',
      eth_getBlockByNumber: { number: '0xa', withdrawalsRoot: `0x${'0'.repeat(64)}` },
    });
    const { body } = await api('module=stats&action=ethsupply2');
    // blocks 9 and 10: 2,000,000 gas at a base fee of 7 wei each
    expect(body.result).toMatchObject({
      BurntFees: '28000000',
      Eth2Staking: null,
      WithdrawnTotal: null,
    });
  });
});

describe('action tables, listcontracts pages and dailytx', () => {
  it('answers names that only a plain object knows as unknown, not with a 500', async () => {
    for (const [query, message] of [
      ['module=constructor&action=x', 'Unknown module'],
      ['module=__proto__&action=x', 'Unknown module'],
      ['module=account&action=toString', 'Unknown action'],
      ['module=account&action=hasOwnProperty', 'Unknown action'],
      ['module=proxy&action=constructor', 'Unknown action'],
      // these two reached a call: Object(...) and Object.keys(...) answered, and not with a response
      ['module=account&action=constructor', 'Unknown action'],
      ['module=constructor&action=keys', 'Unknown module'],
    ]) {
      const { status, body } = await api(query);
      expect(status).toBe(200);
      expect(body).toMatchObject({ status: '0', message });
    }
  });

  it('counts a listcontracts page of more than 100 rows in the bulk bucket', async () => {
    const { RATE_LIMITS } = await import('@/lib/security/rate-limits');
    const ask = (offset?: number) =>
      GET(
        new NextRequest(
          `https://explorer.example/api?module=contract&action=listcontracts${offset ? `&offset=${offset}` : ''}`,
          { headers: { 'x-client-ip': '203.0.113.251' } }
        )
      );
    // up to 100 rows a page is an ordinary request
    for (let i = 0; i < RATE_LIMITS.bulk.perMinute + 2; i++) {
      expect((await ask(100)).status).toBe(200);
    }
    // A row carries a whole verified source. The bucket used to start above 1000 rows as for the
    // other lists, which this list (1000 rows at most) never reached. No offset at all means the
    // full page.
    const large = [101, 999, 1000, undefined];
    for (let i = 0; i < RATE_LIMITS.bulk.perMinute; i++) {
      expect((await ask(large[i % large.length])).status).toBe(200);
    }
    expect((await ask(101)).status).toBe(429);
    expect((await ask()).status).toBe(429);
    expect((await ask(100)).status).toBe(200);
  });

  it('reads a JSON body as text fields, whatever the JSON types', async () => {
    const post = async (body: unknown) => {
      ipCounter += 1;
      const response = await POST(
        new NextRequest('https://explorer.example/api', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-client-ip': `198.51.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`,
          },
          body: JSON.stringify(body),
        }),
        undefined
      );
      return { status: response.status, body: await response.json() };
    };
    // a list or a bare value is not a set of fields
    for (const body of [['contract'], 'contract', 7, null]) {
      expect((await post(body)).body.message).toMatch(/^Invalid content type/);
    }
    // names that are not text are names nobody knows
    expect((await post({ module: ['contract'], action: { toString: null } })).body).toMatchObject({
      status: '0',
      message: 'Unknown module',
    });
    expect(
      (await post({ module: 'contract', action: 'verifysourcecode', contractaddress: 12345 })).body
    ).toMatchObject({ status: '0', message: 'Invalid contract address' });

    // flags, counts and an input sent as JSON values instead of their text reach the job as text
    const target = pad('7e57', 40);
    const { body } = await post({
      module: 'contract',
      action: 'verifysourcecode',
      contractaddress: target,
      codeformat: 'solidity-standard-json-input',
      sourceCode: ['not', 'an', 'input'],
      compilerversion: 'v0.8.30+commit.73712a01',
      optimizationUsed: true,
      runs: 300,
      evmversion: null,
    });
    expect(body).toMatchObject({ status: '1', message: 'OK' });
    const job = await vi.waitFor(async () => {
      const stored = await VerificationJob.findOne({ guid: body.result }).lean();
      expect(stored?.status).toBe('fail');
      return stored;
    });
    expect(job).toMatchObject({
      address: target,
      sourceCode: '["not","an","input"]',
      optimizationUsed: true,
      runs: 300,
      evmVersion: '',
      message: 'Invalid Standard JSON Input format',
    });
  });

  it('dailytx says that its count was cut off, not that it failed', async () => {
    const cutOff = Object.assign(new Error('operation exceeded time limit'), { code: 50 });
    const aggregate = vi
      .spyOn(Transaction, 'aggregate')
      .mockReturnValue({ option: () => Promise.reject(cutOff) } as never);
    expect(
      (await api('module=stats&action=dailytx&startdate=2023-03-01&enddate=2023-03-02')).body
    ).toMatchObject({ status: '0', message: 'Query timed out: narrow the date range' });
    aggregate.mockReturnValue({ option: () => Promise.reject(new Error('boom')) } as never);
    expect(
      (await api('module=stats&action=dailytx&startdate=2023-03-01&enddate=2023-03-02')).body
    ).toMatchObject({ status: '0', message: 'Error fetching daily transactions' });
  });

  it('dailytx counts the UTC days from startdate through enddate, at most 366 of them', async () => {
    const dayStart = Math.floor(GENESIS_TIME / 86_400) * 86_400;
    const day = new Date(dayStart * 1000).toISOString().slice(0, 10);
    const before = new Date((dayStart - 86_400) * 1000).toISOString().slice(0, 10);
    const expected = await Transaction.collection.countDocuments({
      timestamp: { $gte: dayStart, $lt: dayStart + 86_400 },
    });
    expect(expected).toBeGreaterThan(0);
    const row = { UTCDate: day, unixTimeStamp: String(dayStart), transactionCount: expected };
    // the end date is a whole day (only its first second used to count)
    expect(
      (await api(`module=stats&action=dailytx&startdate=${day}&enddate=${day}`)).body
    ).toMatchObject({ status: '1', result: [row] });
    expect(
      (await api(`module=stats&action=dailytx&startdate=${before}&enddate=${day}&sort=desc`)).body
        .result
    ).toEqual([row]);
    for (const [query, message] of [
      ['startdate=2025-02-30&enddate=2025-03-01', /YYYY-MM-DD/],
      ['startdate=yesterday', /YYYY-MM-DD/],
      [`startdate=${day}&enddate=${before}`, /before startdate/],
      ['startdate=2024-01-01&enddate=2025-01-01', /at most 366 days/],
    ] as const) {
      const { body } = await api(`module=stats&action=dailytx&${query}`);
      expect(body.status).toBe('0');
      expect(`${body.message} ${body.result}`).toMatch(message);
    }
    // 2024 has 366 days: allowed, and empty here
    expect(
      (await api('module=stats&action=dailytx&startdate=2024-01-01&enddate=2024-12-31')).body
    ).toMatchObject({ status: '1', result: [] });
  });
});
