/**
 * POST /api/contract/verify compiles and stores exactly the submitted source. It used to trim it,
 * drop block comments, other contracts and non-ASCII characters and rewrite `throw` / `var`
 * before compiling, so the metadata never matched (no full match), unicode string literals broke
 * and the stored "verified source" was not the developer's.
 *
 * The node is a local JSON-RPC server answering eth_getCode; the compiler is the bundled solc.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import solc from 'solc';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Contract, VerificationJob } from '@/models/index';
import { compileStandardJson, type CompileOptions } from '@/lib/contract/compile-worker';
import { compileSettings, requestedLicense, verifySubmission } from '@/lib/contract/verify';
import { POST as flattenedPost } from '@/app/api/v2/smart-contracts/[address]/verification/via/flattened-code/route';
import { POST as standardInputPost } from '@/app/api/v2/smart-contracts/[address]/verification/via/standard-input/route';

const BUNDLED = path.join(process.cwd(), 'node_modules', 'solc', 'soljson.js');
const bundled: CompileOptions['resolveCompiler'] = async () => ({
  path: BUNDLED,
  longVersion: `${(solc as unknown as { version: () => string }).version()}`,
  version: 'bundled',
});

/** What the verification flow asked the compiler for, in order. */
const compileRequests: Array<{ version: string; input: { settings?: Record<string, unknown> } }> =
  [];

// Whatever version the request names, compile with the bundled solc
vi.mock('@/lib/contract/compile-worker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/contract/compile-worker')>();
  return {
    ...actual,
    compileStandardJson: (request: Parameters<typeof actual.compileStandardJson>[0]) => {
      compileRequests.push(request as (typeof compileRequests)[number]);
      return actual.compileStandardJson(request, { resolveCompiler: bundled });
    },
  };
});

const ADDRESS = `0x${'9e7'.padEnd(40, '0')}`;
const SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

/**
 * @title Greeter
 * @notice 日本語のコメントも検証済みソースに残る
 */
contract Greeter {
    string public greeting = unicode"こんにちは";
    string public note = "never throw here";

    /// @param value the new greeting
    function set(string calldata value) external {
        greeting = value;
    }
}

contract Unused {
    uint256 public x;
}
`;

// The input the route built for a single file until 2026-12-13 (source key = contract name), with
// solc's defaults for `metadata` and `viaIR` spelled out. The route leaves the two out now; the
// deployed code below is compiled with them, so the full match of the first test also says that
// the code and the metadata are the same either way.
const routeInput = {
  language: 'Solidity',
  sources: { Greeter: { content: SOURCE } },
  settings: {
    outputSelection: {
      '*': { '*': ['abi', 'evm.bytecode', 'evm.deployedBytecode', 'evm.methodIdentifiers'] },
    },
    optimizer: { enabled: false, runs: 200 },
    evmVersion: 'paris',
    metadata: { bytecodeHash: 'ipfs', useLiteralContent: false },
    viaIR: false,
  },
};

let mongod: MongoMemoryServer;
let node: http.Server;
let onchainCode = '0x';
let POST: (request: NextRequest, context: never) => Promise<Response>;

beforeAll(async () => {
  const compiled = await compileStandardJson(
    { version: 'bundled', input: routeInput },
    { resolveCompiler: bundled }
  );
  const output = JSON.parse(compiled.output) as {
    contracts: Record<string, Record<string, { evm: { deployedBytecode: { object: string } } }>>;
  };
  onchainCode = `0x${output.contracts.Greeter.Greeter.evm.deployedBytecode.object}`;

  node = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const call = JSON.parse(raw) as { id: number; method: string };
      const result = call.method === 'eth_getCode' ? onchainCode : null;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, result }));
    });
  });
  await new Promise<void>((resolve) => node.listen(0, '127.0.0.1', resolve));
  process.env.WEB3_PROVIDER_URL = `http://127.0.0.1:${(node.address() as AddressInfo).port}`;

  mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri('explorerDB_verify_source');
  process.env.MONGODB_URI = uri;
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });

  ({ POST } = (await import('@/app/api/contract/verify/route')) as unknown as {
    POST: typeof POST;
  });
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
  await new Promise((resolve) => node?.close(resolve));
});

describe('POST /api/contract/verify (single file)', () => {
  it('verifies the exact submitted source as a full match and stores it unchanged', async () => {
    const request = new NextRequest('https://explorer.example/api/contract/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-client-ip': '198.51.100.7' },
      body: JSON.stringify({
        address: ADDRESS,
        sourceCode: SOURCE,
        compilerVersion: '0.8.30',
        contractName: 'Greeter',
        optimization: false,
        optimizationRuns: 200,
        evmVersion: 'paris',
      }),
    });
    const response = await POST(request, undefined as never);
    const body = await response.json();
    expect(body).toMatchObject({ verified: true, message: 'Contract successfully verified' });

    const stored = (await Contract.collection.findOne({ address: ADDRESS })) as {
      sourceCode?: string;
      contractName?: string;
    } | null;
    expect(stored?.contractName).toBe('Greeter');
    expect(stored?.sourceCode).toBe(SOURCE);
    // only what the form asks for: no key that says solc's default, which an older release
    // may not know
    expect(Object.keys(compileRequests.at(-1)?.input.settings ?? {}).sort()).toEqual([
      'evmVersion',
      'optimizer',
      'outputSelection',
    ]);
  }, 120_000);

  it('answers fields of the wrong type with a 400, before compiling', async () => {
    const send = (body: unknown) =>
      POST(
        new NextRequest('https://explorer.example/api/contract/verify', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-client-ip': nextIp() },
          body: JSON.stringify(body),
        }),
        undefined as never
      );
    const base = { address: addressFor('a08'), sourceCode: SOURCE, compilerVersion: '0.8.30' };
    const cases: Array<[unknown, RegExp]> = [
      [[base], /JSON object/],
      [{ ...base, sourceCode: { content: SOURCE } }, /sourceCode must be a string/],
      [{ ...base, compilerVersion: 830 }, /compilerVersion must be a string/],
      [{ ...base, evmVersion: '<paris>' }, /evmVersion/],
      [{ ...base, optimizationRuns: -1 }, /optimizationRuns/],
      [{ ...base, optimizationRuns: 'lots' }, /optimizationRuns/],
      [{ ...base, optimizationRuns: 1.5 }, /optimizationRuns/],
      // not counts either, whatever Number() would make of them
      [{ ...base, optimizationRuns: true }, /optimizationRuns/],
      [{ ...base, optimizationRuns: [200] }, /optimizationRuns/],
      [{ ...base, optimizationRuns: { toString: null } }, /optimizationRuns/],
      [{ ...base, optimization: { enabled: true } }, /optimization must be true or false/],
      [{ ...base, evmVersion: 'Paris' }, /evmVersion/],
      [{ ...base, evmVersion: 'paris-2' }, /evmVersion/],
    ];
    const compiledBefore = compileRequests.length;
    for (const [body, message] of cases) {
      const response = await send(body);
      expect(response.status).toBe(400);
      expect((await response.json()).error).toMatch(message);
    }
    // JSON, but no standard JSON input (these used to go on into the verification flow as they
    // were), and text that is not JSON at all
    for (const standardJsonInput of ['null', '[]', '7', '"text"', '{ "language": ']) {
      const response = await send({ ...base, sourceCode: undefined, standardJsonInput });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe('Invalid Standard JSON Input format');
    }
    expect(compileRequests).toHaveLength(compiledBefore);
    expect(await Contract.collection.findOne({ address: base.address })).toBeNull();
  });

  it("takes solc's EVM names with a capital inside, and a null run count as not given", async () => {
    const response = await POST(
      new NextRequest('https://explorer.example/api/contract/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-client-ip': nextIp() },
        body: JSON.stringify({
          address: addressFor('a0b'),
          sourceCode: SOURCE,
          compilerVersion: '0.8.30',
          contractName: 'Greeter',
          optimization: 'true',
          optimizationRuns: null,
          evmVersion: 'spuriousDragon',
        }),
      }),
      undefined as never
    );
    // compiled as asked: other code than the deployed one, which is all this test needs to see
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ verified: false });
    expect(body.details.note).toContain('(EVM: spuriousDragon, optimizer: enabled, 200 runs)');
    expect(compileRequests.at(-1)?.input.settings).toMatchObject({
      evmVersion: 'spuriousDragon',
      optimizer: { enabled: true, runs: 200 },
    });
  }, 120_000);
});

/** A contract address of its own per test: a verified address is never verified again. */
const addressFor = (tag: string) => `0x${tag.padEnd(40, '0')}`;
let clientIp = 20;
const nextIp = () => `198.51.100.${(clientIp += 1)}`;
const v2Url = (address: string, via: string) =>
  `https://explorer.example/api/v2/smart-contracts/${address}/verification/via/${via}`;

describe('the shared verification flow (lib/contract/verify.ts)', () => {
  it('finds the deployed contract among several when no name is given', async () => {
    const address = addressFor('a01');
    const request = new NextRequest('https://explorer.example/api/contract/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-client-ip': nextIp() },
      body: JSON.stringify({
        address,
        sourceCode: SOURCE,
        compilerVersion: '0.8.30',
        optimization: false,
        optimizationRuns: 200,
        evmVersion: 'paris',
      }),
    });
    const body = await (await POST(request, undefined as never)).json();
    // the file's last contract (Unused) names the source unit, so only the metadata differs
    expect(body).toMatchObject({
      verified: true,
      message: 'Contract successfully verified (partial match: metadata differs)',
    });
    const stored = await Contract.collection.findOne({ address });
    expect(stored).toMatchObject({ contractName: 'Greeter', sourceCode: SOURCE, license: 'MIT' });
    // the release that compiled it, with its commit
    expect(String(stored?.compilerVersion)).toMatch(/^0\.8\.\d+\+commit\./);
  }, 120_000);

  it('reads a standard JSON file uploaded to the v2 route and stores the text as sent', async () => {
    const address = addressFor('a02');
    const text = JSON.stringify(
      {
        language: 'Solidity',
        sources: { Greeter: { content: SOURCE } },
        settings: {
          optimizer: { enabled: false, runs: 200 },
          evmVersion: 'paris',
          metadata: { bytecodeHash: 'ipfs', useLiteralContent: false },
          viaIR: false,
        },
      },
      null,
      2
    );
    const form = new FormData();
    form.set('compiler_version', 'v0.8.30+commit.73712a01');
    form.set('contract_name', 'Greeter:Greeter');
    form.set('license_type', 'mit');
    form.set('files[0]', new File([text], 'input.json', { type: 'application/json' }));
    const response = await standardInputPost(
      new NextRequest(v2Url(address, 'standard-input'), {
        method: 'POST',
        headers: { 'x-client-ip': nextIp() },
        body: form,
      }),
      { params: Promise.resolve({ address }) }
    );
    expect(await response.json()).toEqual({ message: 'Smart-contract verification started' });
    expect(response.status).toBe(200);
    const stored = await Contract.collection.findOne({ address });
    expect(stored).toMatchObject({ contractName: 'Greeter', sourceCode: text, license: 'MIT' });
  }, 120_000);

  it('takes a JSON boolean optimizer flag on the v2 flattened route', async () => {
    const address = addressFor('a03');
    const deployed = {
      language: 'Solidity',
      sources: { 'Greeter.sol': { content: SOURCE } },
      settings: {
        outputSelection: { '*': { '*': ['evm.deployedBytecode'] } },
        optimizer: { enabled: true, runs: 200 },
        evmVersion: 'paris',
      },
    };
    const compiled = await compileStandardJson(
      { version: 'bundled', input: deployed },
      { resolveCompiler: bundled }
    );
    const previous = onchainCode;
    onchainCode = `0x${JSON.parse(compiled.output).contracts['Greeter.sol'].Greeter.evm.deployedBytecode.object}`;
    try {
      const response = await flattenedPost(
        new NextRequest(v2Url(address, 'flattened-code'), {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-client-ip': nextIp() },
          body: JSON.stringify({
            compiler_version: 'v0.8.30+commit.73712a01',
            source_code: SOURCE,
            contract_name: 'Greeter',
            is_optimization_enabled: true,
            optimization_runs: 200,
            evm_version: 'paris',
          }),
        }),
        { params: Promise.resolve({ address }) }
      );
      expect(response.status).toBe(200);
      const stored = await Contract.collection.findOne({ address });
      expect(stored).toMatchObject({ verified: true, optimization: true, optimizationRuns: 200 });
    } finally {
      onchainCode = previous;
    }
  }, 120_000);

  it('answers a contract name the source does not declare', async () => {
    const address = addressFor('a04');
    const response = await flattenedPost(
      new NextRequest(v2Url(address, 'flattened-code'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-client-ip': nextIp() },
        body: JSON.stringify({
          compiler_version: 'v0.8.30+commit.73712a01',
          source_code: SOURCE,
          contract_name: 'Nope',
        }),
      }),
      { params: Promise.resolve({ address }) }
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      message: "Contract 'Nope' not found in compilation output",
    });
    expect(await Contract.collection.findOne({ address })).toBeNull();
  }, 120_000);

  it('stores only one of two verifications of an address that run at the same time', async () => {
    // the unique address index that ensureIndexes() creates in production
    await Contract.collection.createIndex({ address: 1 }, { unique: true });
    const address = addressFor('a07');
    const submission = (note: string) => ({
      address,
      compilerVersion: '0.8.30',
      input: routeInput,
      contractName: 'Greeter',
      source: `${SOURCE}// ${note}\n`,
    });
    const chain = { getCode: async () => onchainCode };
    // both pass the "already verified?" check before either has compiled
    const outcomes = await Promise.all([
      verifySubmission(submission('first'), chain),
      verifySubmission(submission('second'), chain),
    ]);
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual([
      'already-verified',
      'verified',
    ]);
    const winner = outcomes[0].status === 'verified' ? 'first' : 'second';
    const stored = await Contract.collection.find({ address }).toArray();
    expect(stored).toHaveLength(1);
    expect(stored[0].sourceCode).toBe(submission(winner).source);
  }, 120_000);

  it('saves on the second try when a record of the address appeared under the first', async () => {
    const chain = { getCode: async () => onchainCode };
    const submission = (address: string) => ({
      address,
      compilerVersion: '0.8.30',
      input: routeInput,
      contractName: 'Greeter',
      source: SOURCE,
    });
    const duplicate = () =>
      Object.assign(new Error('E11000 duplicate key error collection: Contract'), { code: 11000 });

    // The sync stores the (unverified) contract between the lookup of the upsert and its insert:
    // the insert meets the unique address once. That is not "already verified": the record it
    // met is not verified, and the second try updates it.
    const once = addressFor('a09');
    let save = vi.spyOn(Contract, 'findOneAndUpdate').mockRejectedValueOnce(duplicate());
    try {
      expect((await verifySubmission(submission(once), chain)).status).toBe('verified');
      expect(save).toHaveBeenCalledTimes(2);
    } finally {
      save.mockRestore();
    }
    expect(await Contract.collection.findOne({ address: once })).toMatchObject({
      verified: true,
      sourceCode: SOURCE,
    });

    // met again on the second try, the record in the way is a verified one
    const twice = addressFor('a0a');
    save = vi
      .spyOn(Contract, 'findOneAndUpdate')
      .mockRejectedValueOnce(duplicate())
      .mockRejectedValueOnce(duplicate());
    try {
      expect((await verifySubmission(submission(twice), chain)).status).toBe('already-verified');
      expect(save).toHaveBeenCalledTimes(2);
    } finally {
      save.mockRestore();
    }
    expect(await Contract.collection.findOne({ address: twice })).toBeNull();

    // any other failure of the save is not "already verified"
    save = vi.spyOn(Contract, 'findOneAndUpdate').mockRejectedValueOnce(new Error('write failed'));
    try {
      await expect(verifySubmission(submission(addressFor('a0d')), chain)).rejects.toThrow(
        'write failed'
      );
    } finally {
      save.mockRestore();
    }
  }, 120_000);

  it('answers a body the v2 routes cannot read with a 400, not as a server error', async () => {
    const address = addressFor('a0c');
    const context = { params: Promise.resolve({ address }) };
    const send = (via: 'flattened-code' | 'standard-input', body: string) =>
      (via === 'flattened-code' ? flattenedPost : standardInputPost)(
        new NextRequest(v2Url(address, via), {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-client-ip': nextIp() },
          body,
        }),
        context
      );
    for (const via of ['flattened-code', 'standard-input'] as const) {
      for (const body of ['[1, 2]', 'null', '"text"', '{ "compiler_version": ']) {
        const response = await send(via, body);
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ message: 'Invalid request body' });
      }
    }
    // a standard input that is JSON but no input object
    for (const standard_input of ['null', '[]', '7', '{"language":"Solidity"}']) {
      const response = await send(
        'standard-input',
        JSON.stringify({ standard_input, contract_name: 'Greeter:Greeter' })
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ message: 'Invalid Standard JSON Input format' });
    }
    expect(await Contract.collection.findOne({ address })).toBeNull();
  });

  it('compiles a single file sent in the Etherscan format with the same few settings', async () => {
    const { POST: apiPost } = await import('@/app/api/route');
    const address = addressFor('a0d');
    const fields = {
      module: 'contract',
      action: 'verifysourcecode',
      contractaddress: address,
      sourceCode: SOURCE,
      codeformat: 'solidity-single-file',
      contractname: 'Greeter',
      compilerversion: 'v0.8.30+commit.73712a01',
      optimizationUsed: '0',
      runs: '200',
      evmversion: 'paris',
    };
    const response = await apiPost(
      new NextRequest('https://explorer.example/api', {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'x-client-ip': nextIp(),
        },
        body: new URLSearchParams(fields).toString(),
      }),
      undefined
    );
    const submitted = (await response.json()) as { status: string; result: string };
    expect(submitted.status).toBe('1');

    const job = await vi.waitFor(
      async () => {
        const stored = await VerificationJob.findOne({ guid: submitted.result }).lean();
        expect(stored?.status).not.toBe('pending');
        return stored;
      },
      { timeout: 100_000, interval: 100 }
    );
    // The deployed code was compiled with `viaIR: false` and the `metadata` defaults spelled
    // out, as this path did until 2026-12-13; without the two keys the code is the same. (The
    // source is named Greeter.sol here and Greeter there, so the metadata hash differs.)
    expect(job).toMatchObject({ status: 'pass', message: expect.stringMatching(/verified/i) });
    const request = compileRequests.at(-1);
    expect(Object.keys(request?.input.settings ?? {}).sort()).toEqual([
      'evmVersion',
      'optimizer',
      'outputSelection',
    ]);
    expect(request?.input.settings).toMatchObject({
      evmVersion: 'paris',
      optimizer: { enabled: false, runs: 200 },
    });
    expect((await Contract.collection.findOne({ address }))?.sourceCode).toBe(SOURCE);
  }, 120_000);

  it('compiles with the settings that decide the code, not the model checker', () => {
    const settings = compileSettings({
      optimizer: { enabled: true, runs: 1 },
      evmVersion: 'constantinople',
      viaIR: true,
      debug: { revertStrings: 'strip' },
      metadata: { bytecodeHash: 'none' },
      libraries: { 'A.sol': { L: `0x${'1'.repeat(40)}` } },
      remappings: ['a/=b/'],
      modelChecker: { engine: 'all', timeout: 1_000_000 },
      stopAfter: 'parsing',
      outputSelection: { '*': { '*': ['*'] } },
      somethingElse: 1,
    });
    expect(Object.keys(settings).sort()).toEqual([
      'debug',
      'evmVersion',
      'libraries',
      'metadata',
      'optimizer',
      'outputSelection',
      'remappings',
      'viaIR',
    ]);
    expect(settings.outputSelection).toEqual({
      '*': { '*': ['abi', 'evm.bytecode', 'evm.deployedBytecode', 'evm.methodIdentifiers'] },
    });
    expect(compileSettings(undefined)).toEqual({ outputSelection: settings.outputSelection });
  });

  it('reads the license as an SPDX id, an Etherscan number or a Blockscout name', () => {
    expect(requestedLicense('3')).toBe('MIT');
    expect(requestedLicense('gnu_gpl_v3')).toBe('GPL-3.0');
    expect(requestedLicense('Apache-2.0')).toBe('Apache-2.0');
    expect(requestedLicense('1')).toBeNull();
    expect(requestedLicense('none')).toBeNull();
    expect(requestedLicense('')).toBeNull();
    expect(requestedLicense('not a <license>')).toBeNull();
  });
});
