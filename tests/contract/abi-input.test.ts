/**
 * lib/contract/abi-input.ts: what the contract interaction page does with an ABI before a call
 * goes to the node or to the wallet.
 */
import { describe, expect, it } from 'vitest';
import {
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  parseAbi,
  UnknownRpcError,
  UserRejectedRequestError,
  type AbiFunction,
  type AbiParameter,
} from 'viem';
import {
  abiFunctions,
  describeCalldata,
  describeLog,
  encodeCall,
  failureText,
  findFunction,
  formatAbiValue,
  functionSignature,
  parseAbiArgument,
  parseAbiJson,
} from '@/lib/contract/abi-input';

// the functions of a multisig wallet with a time lock, and of a contract it governs
const MULTISIG = parseAbi([
  'function submitTransaction(address destination, uint256 value, bytes data) returns (uint256 transactionId)',
  'function confirmTransaction(uint256 transactionId)',
  'function executeTransaction(uint256 transactionId)',
  'function transactions(uint256) view returns (address destination, uint256 value, bytes data, bool executed, bool isPause, uint256 readyAt)',
  'function getOwners() view returns (address[])',
  'function replaceOwner(address owner, address newOwner)',
  'event Submission(uint256 indexed transactionId, address indexed submitter)',
]);
const GOVERNED = parseAbi([
  'function addValidator(address validator)',
  'function setThreshold(uint256 newThreshold)',
  'function pause()',
  'function deposit() payable',
  'function set(uint8 small, int16 signed, bool flag, bytes4 tag, string note)',
  'function batch(address[] to, uint256[2] amounts, (address token, uint256 amount) order)',
  'function transfer(address to, uint256 amount)',
  'function transfer(address to, uint256 amount, bytes data)',
  'event ThresholdChanged(uint256 oldThreshold, uint256 newThreshold)',
  'event Ping(uint256)',
]);
const A = '0x04fC2dd113b2111b8D04a8D644d2351d0B513e83';
const B = '0x1f11945A565aAe9f09AcfE121C37DdA28D57cf85';
const parameter = (type: string, extra: Partial<AbiParameter> = {}) =>
  ({ name: 'x', type, ...extra }) as AbiParameter;
const fn = (abi: readonly unknown[], signature: string) =>
  findFunction(
    abiFunctions(abi as never).read.concat(abiFunctions(abi as never).write),
    signature
  ) as AbiFunction;

describe('parseAbiJson', () => {
  it('reads a JSON ABI, or the abi of a build artifact', () => {
    const json = JSON.stringify(MULTISIG);
    expect(parseAbiJson(json)).toHaveLength(MULTISIG.length);
    expect(parseAbiJson(JSON.stringify({ contractName: 'X', abi: MULTISIG }))).toHaveLength(
      MULTISIG.length
    );
  });

  it('refuses what is no ABI', () => {
    expect(() => parseAbiJson('not json')).toThrow('not valid JSON');
    expect(() => parseAbiJson('{"a":1}')).toThrow('JSON array');
    expect(() => parseAbiJson('[1, 2]')).toThrow('needs a type');
    expect(() => parseAbiJson(JSON.stringify(Array(2001).fill({ type: 'function' })))).toThrow(
      'too large'
    );
  });
});

describe('abiFunctions and findFunction', () => {
  it('separates the functions that read from the ones that send a transaction', () => {
    const { read, write } = abiFunctions(MULTISIG);
    expect(read.map((f) => f.name)).toEqual(['transactions', 'getOwners']);
    expect(write.map((f) => f.name)).toEqual([
      'submitTransaction',
      'confirmTransaction',
      'executeTransaction',
      'replaceOwner',
    ]);
  });

  it('takes `constant` of an old ABI as reading', () => {
    const old = [{ type: 'function', name: 'owner', inputs: [], outputs: [], constant: true }];
    expect(abiFunctions(old as never).read).toHaveLength(1);
  });

  it('finds a function by signature, by selector, or by a name only one function has', () => {
    const all = abiFunctions(GOVERNED).write;
    expect(functionSignature(findFunction(all, 'addValidator')!)).toBe('addValidator(address)');
    expect(findFunction(all, 'transfer')).toBeUndefined(); // two of them
    expect(findFunction(all, 'transfer(address,uint256,bytes)')?.inputs).toHaveLength(3);
    expect(findFunction(all, '0x8456cb59')?.name).toBe('pause');
    expect(functionSignature(fn(GOVERNED, 'batch'))).toBe(
      'batch(address[],uint256[2],(address,uint256))'
    );
  });
});

describe('parseAbiArgument', () => {
  it('reads the plain types as they are typed', () => {
    expect(parseAbiArgument(parameter('address'), ` ${A} `)).toBe(A);
    expect(parseAbiArgument(parameter('address'), A.toLowerCase())).toBe(A.toLowerCase());
    expect(parseAbiArgument(parameter('uint256'), '7')).toBe(7n);
    expect(parseAbiArgument(parameter('uint256'), '0x10')).toBe(16n);
    expect(
      parseAbiArgument(
        parameter('uint256'),
        '115792089237316195423570985008687907853269984665640564039457584007913129639935'
      )
    ).toBe(2n ** 256n - 1n);
    expect(parseAbiArgument(parameter('int16'), '-5')).toBe(-5n);
    expect(parseAbiArgument(parameter('bool'), 'TRUE')).toBe(true);
    expect(parseAbiArgument(parameter('bool'), 'false')).toBe(false);
    expect(parseAbiArgument(parameter('bytes'), '0x')).toBe('0x');
    expect(parseAbiArgument(parameter('bytes4'), '0x8456cb59')).toBe('0x8456cb59');
    expect(parseAbiArgument(parameter('string'), ' as typed ')).toBe(' as typed ');
  });

  it('says what a field takes instead of sending something else', () => {
    expect(() => parseAbiArgument(parameter('address'), '0x1234')).toThrow('address');
    expect(() => parseAbiArgument(parameter('address'), '')).toThrow('address');
    expect(() => parseAbiArgument(parameter('uint256'), '')).toThrow('whole number');
    expect(() => parseAbiArgument(parameter('uint256'), '1.5')).toThrow('whole number');
    expect(() => parseAbiArgument(parameter('uint256'), '-1')).toThrow('out of range');
    expect(() => parseAbiArgument(parameter('uint8'), '256')).toThrow('out of range');
    expect(() => parseAbiArgument(parameter('int8'), '-129')).toThrow('out of range');
    expect(() => parseAbiArgument(parameter('bool'), 'yes')).toThrow('true or false');
    expect(() => parseAbiArgument(parameter('bytes'), '0x123')).toThrow('two digits a byte');
    expect(() => parseAbiArgument(parameter('bytes'), 'abcd')).toThrow('0x');
    expect(() => parseAbiArgument(parameter('bytes4'), '0x1234')).toThrow('4 bytes');
    expect(() => parseAbiArgument(parameter('function'), 'x')).toThrow('this form can fill');
  });

  it('reads arrays and tuples from JSON, big numbers as strings', () => {
    expect(parseAbiArgument(parameter('address[]'), JSON.stringify([A, B]))).toEqual([A, B]);
    expect(parseAbiArgument(parameter('uint256[2]'), '["1", 2]')).toEqual([1n, 2n]);
    expect(parseAbiArgument(parameter('uint256[][]'), '[["1"], []]')).toEqual([[1n], []]);
    const order = parameter('tuple', {
      components: [
        parameter('address', { name: 'token' }),
        parameter('uint256', { name: 'amount' }),
      ],
    } as never);
    expect(parseAbiArgument(order, JSON.stringify([A, '1000000000000000000000']))).toEqual([
      A,
      10n ** 21n,
    ]);
    expect(parseAbiArgument(order, JSON.stringify({ token: A, amount: '5' }))).toEqual({
      token: A,
      amount: 5n,
    });
    expect(() => parseAbiArgument(parameter('uint256[2]'), '[1]')).toThrow('2 items');
    expect(() => parseAbiArgument(parameter('address[]'), A)).toThrow('JSON');
    expect(() => parseAbiArgument(parameter('uint256[]'), '[9007199254740993]')).toThrow(
      'whole number'
    );
    expect(() => parseAbiArgument(order, '[1]')).toThrow('2 fields');
  });
});

describe('call data', () => {
  it('encodes a call from the fields and describes it again', () => {
    const data = encodeCall(fn(GOVERNED, 'addValidator'), [A]);
    expect(data).toBe(`0x4d238c8e000000000000000000000000${A.slice(2).toLowerCase()}`);
    expect(describeCalldata(GOVERNED, data)).toEqual({
      signature: 'addValidator(address)',
      text: `addValidator(${A})`,
      args: [{ name: 'validator', type: 'address', value: A }],
    });
    expect(describeCalldata(GOVERNED, encodeCall(fn(GOVERNED, 'pause'), []))?.text).toBe('pause()');
    expect(
      describeCalldata(GOVERNED, encodeCall(fn(GOVERNED, 'setThreshold'), ['3']))?.args
    ).toEqual([{ name: 'newThreshold', type: 'uint256', value: '3' }]);
  });

  it('describes what a multisig transaction will call, nested call data included', () => {
    // submitTransaction(vault, 0, addValidator(A)) as an owner sends it
    const inner = encodeCall(fn(GOVERNED, 'addValidator'), [A]);
    const outer = encodeCall(fn(MULTISIG, 'submitTransaction'), [B, '0', inner]);
    const described = describeCalldata(MULTISIG, outer);
    expect(described?.signature).toBe('submitTransaction(address,uint256,bytes)');
    expect(described?.args[2]).toEqual({ name: 'data', type: 'bytes', value: inner });
    expect(describeCalldata(GOVERNED, described!.args[2].value)?.text).toBe(`addValidator(${A})`);
  });

  it('tells overloads apart by the selector', () => {
    const three = encodeCall(fn(GOVERNED, 'transfer(address,uint256,bytes)'), [A, '1', '0x']);
    expect(describeCalldata(GOVERNED, three)?.signature).toBe('transfer(address,uint256,bytes)');
  });

  it('is null for call data of no function of the ABI', () => {
    expect(describeCalldata(GOVERNED, '0xdeadbeef')).toBeNull();
    expect(describeCalldata(GOVERNED, '0x')).toBeNull();
    expect(describeCalldata(GOVERNED, 'hello')).toBeNull();
    // the selector of addValidator with arguments cut short
    expect(describeCalldata(GOVERNED, '0x4d238c8e0000')).toBeNull();
  });

  it('refuses to encode a call with a field it cannot read', () => {
    expect(() => encodeCall(fn(GOVERNED, 'addValidator'), ['0x12'])).toThrow('address');
    expect(() => encodeCall(fn(GOVERNED, 'setThreshold'), [])).toThrow('whole number');
  });
});

describe('describeLog', () => {
  it('reads a log as the event it is, indexed arguments and data', () => {
    const submission = {
      topics: encodeEventTopics({
        abi: MULTISIG,
        eventName: 'Submission',
        args: { transactionId: 7n, submitter: A },
      }),
      data: '0x',
    };
    expect(describeLog(MULTISIG, submission as never)).toBe(
      `Submission(transactionId: 7, submitter: ${A})`
    );

    const changed = {
      topics: encodeEventTopics({ abi: GOVERNED, eventName: 'ThresholdChanged' }),
      data: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [2n, 3n]),
    };
    expect(describeLog(GOVERNED, changed as never)).toBe(
      'ThresholdChanged(oldThreshold: 2, newThreshold: 3)'
    );

    const ping = {
      topics: encodeEventTopics({ abi: GOVERNED, eventName: 'Ping' }),
      data: encodeAbiParameters([{ type: 'uint256' }], [5n]),
    };
    expect(describeLog(GOVERNED, ping as never)).toBe('Ping(5)');
  });

  it('is null for a log of no event of the ABI', () => {
    const submission = {
      topics: encodeEventTopics({
        abi: MULTISIG,
        eventName: 'Submission',
        args: { transactionId: 7n, submitter: A },
      }),
      data: '0x',
    };
    expect(describeLog(GOVERNED, submission as never)).toBeNull();
    expect(describeLog(MULTISIG, { topics: [], data: '0x' })).toBeNull();
    // the data of ThresholdChanged cut short
    expect(
      describeLog(GOVERNED, {
        topics: encodeEventTopics({ abi: GOVERNED, eventName: 'ThresholdChanged' }) as string[],
        data: '0x00',
      })
    ).toBeNull();
  });
});

describe('failureText', () => {
  const ERRORS = parseAbi(['error Error(string)', 'error Panic(uint256)']);
  const CUSTOM = parseAbi(['error NotOwner(address caller)', 'function pause()']);
  const reason = encodeErrorResult({
    abi: ERRORS,
    errorName: 'Error',
    args: ['already confirmed'],
  });
  const custom = encodeErrorResult({ abi: CUSTOM, errorName: 'NotOwner', args: [A] });
  // the chain of errors viem throws: its own message outside, the node's answer inside
  const fromNode = (answer: object, shortMessage = 'RPC Request failed.') => ({
    shortMessage,
    cause: { shortMessage, cause: answer },
  });

  it('reads the revert data of an OpenEthereum-family node, which viem leaves as a failed request', () => {
    const answer = (data: string) => ({ code: -32015, message: 'VM execution error.', data });
    expect(failureText(fromNode(answer(`Reverted ${reason}`)))).toBe(
      'The call reverted: already confirmed'
    );
    expect(failureText(fromNode(answer(`Reverted ${custom}`)), CUSTOM)).toBe(
      `The call reverted: NotOwner(${A})`
    );
    expect(failureText(fromNode(answer(`Reverted ${custom}`)))).toBe('The call reverted');
    expect(failureText(fromNode(answer('Reverted 0x')))).toBe('The call reverted');
    expect(failureText(fromNode(answer('Out of gas')))).toBe('The call failed: Out of gas');
  });

  it('reads the revert data of a Geth-family node as well', () => {
    const answer = (data: string) => ({ code: 3, message: 'execution reverted', data });
    expect(failureText(fromNode(answer(reason), 'Execution reverted for an unknown reason.'))).toBe(
      'The call reverted: already confirmed'
    );
    expect(failureText(fromNode(answer(custom), 'unknown reason'), CUSTOM)).toBe(
      `The call reverted: NotOwner(${A})`
    );
    const panic = encodeErrorResult({ abi: ERRORS, errorName: 'Panic', args: [17n] });
    expect(failureText(fromNode(answer(panic)))).toBe('The call reverted: Panic(17)');
    // data of an error the ABI does not have: what viem said
    expect(failureText(fromNode(answer(custom), 'Execution reverted for an unknown reason.'))).toBe(
      'Execution reverted for an unknown reason.'
    );
  });

  it('is the message of an error without revert data', () => {
    expect(failureText(new Error('uint256: a whole number'))).toBe('uint256: a whole number');
    expect(failureText({ shortMessage: 'User rejected the request.', message: 'long' })).toBe(
      'User rejected the request.'
    );
    expect(failureText(fromNode({ code: -32000, message: 'insufficient funds' }, 'short'))).toBe(
      'short'
    );
    expect(failureText('text')).toBe('text');
  });

  it('adds what the wallet said to a message of viem that leaves it out', () => {
    expect(failureText(new UnknownRpcError(new Error('the wallet is locked')))).toBe(
      'An unknown RPC error occurred. (the wallet is locked)'
    );
    expect(
      failureText(new UserRejectedRequestError(new Error('User denied transaction signature.')))
    ).toBe('User rejected the request. (User denied transaction signature.)');
    // nothing is repeated
    expect(
      failureText({ shortMessage: 'the wallet is locked', details: 'the wallet is locked' })
    ).toBe('the wallet is locked');
  });
});

describe('formatAbiValue', () => {
  it('writes integers in decimal and nested values as JSON', () => {
    expect(formatAbiValue(2n ** 200n)).toBe((2n ** 200n).toString());
    expect(formatAbiValue(true)).toBe('true');
    expect(formatAbiValue(A)).toBe(A);
    expect(formatAbiValue([A, 5n, [1n]])).toBe(`["${A}","5",["1"]]`);
    expect(formatAbiValue({ token: A, amount: 7n })).toBe(`{"token":"${A}","amount":"7"}`);
  });
});
