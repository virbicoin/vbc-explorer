/**
 * What the contract interaction page needs from an ABI: its functions, the arguments typed into
 * form fields as viem wants them, values as text, and call data in readable form. Pure functions
 * (no node, no wallet), used in the browser.
 */
import {
  decodeErrorResult,
  decodeEventLog,
  decodeFunctionData,
  encodeFunctionData,
  isAddress,
  parseAbi,
  toFunctionSelector,
  type Abi,
  type AbiFunction,
  type AbiParameter,
} from 'viem';

/** Larger ABIs are refused (a pasted file that is not an ABI). */
const MAX_ABI_ENTRIES = 2000;

/** The ABI in `text` (a JSON array, or an artifact with an `abi` array); throws when it is none. */
export function parseAbiJson(text: string): Abi {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('The ABI is not valid JSON');
  }
  const abi = Array.isArray(parsed) ? parsed : (parsed as { abi?: unknown } | null)?.abi;
  if (!Array.isArray(abi)) throw new Error('The ABI must be a JSON array');
  if (abi.length > MAX_ABI_ENTRIES) throw new Error('The ABI is too large');
  if (!abi.every((entry) => entry && typeof entry === 'object' && typeof entry.type === 'string')) {
    throw new Error('Every ABI entry needs a type');
  }
  return abi as Abi;
}

/** The functions of an ABI: the ones that only read, and the ones that send a transaction. */
export function abiFunctions(abi: Abi): { read: AbiFunction[]; write: AbiFunction[] } {
  const functions = abi.filter(
    (entry): entry is AbiFunction => entry.type === 'function' && typeof entry.name === 'string'
  );
  const reads = (fn: AbiFunction) =>
    fn.stateMutability === 'view' ||
    fn.stateMutability === 'pure' ||
    // ABIs of old compilers have `constant` instead of stateMutability
    (fn as { constant?: boolean }).constant === true;
  return { read: functions.filter(reads), write: functions.filter((fn) => !reads(fn)) };
}

const typeOf = (parameter: AbiParameter): string =>
  parameter.type.startsWith('tuple')
    ? `(${((parameter as { components?: AbiParameter[] }).components ?? []).map(typeOf).join(',')})${parameter.type.slice(5)}`
    : parameter.type;

/** `name(type,type)`: what tells overloaded functions apart. */
export function functionSignature(fn: AbiFunction): string {
  return `${fn.name}(${fn.inputs.map(typeOf).join(',')})`;
}

/** The function `wanted` names: its signature, its selector, or its name when no other has it. */
export function findFunction(functions: AbiFunction[], wanted: string): AbiFunction | undefined {
  const bySignature = functions.find((fn) => functionSignature(fn) === wanted);
  if (bySignature) return bySignature;
  if (/^0x[0-9a-fA-F]{8}$/.test(wanted)) {
    return functions.find((fn) => toFunctionSelector(fn) === wanted.toLowerCase());
  }
  const byName = functions.filter((fn) => fn.name === wanted);
  return byName.length === 1 ? byName[0] : undefined;
}

class ArgumentError extends Error {}
const fail = (message: string): never => {
  throw new ArgumentError(message);
};

function integer(type: string, value: unknown): bigint {
  const text =
    typeof value === 'number' ? (Number.isSafeInteger(value) ? String(value) : '') : value;
  if (typeof text !== 'string' || !/^(-?\d+|0x[0-9a-fA-F]+)$/.test(text.trim())) {
    return fail(`${type}: a whole number (decimal, or hex with 0x)`);
  }
  const parsed = BigInt(text.trim());
  const signed = type.startsWith('int');
  const bits = BigInt(type.replace(/^u?int/, '') || '256');
  const [min, max] = signed
    ? [-(2n ** (bits - 1n)), 2n ** (bits - 1n) - 1n]
    : [0n, 2n ** bits - 1n];
  if (parsed < min || parsed > max) return fail(`${type}: out of range`);
  return parsed;
}

function scalar(type: string, value: unknown): unknown {
  if (type === 'address') {
    const text = typeof value === 'string' ? value.trim() : '';
    return isAddress(text, { strict: false }) ? text : fail('address: 0x and 40 hex digits');
  }
  if (type === 'bool') {
    if (typeof value === 'boolean') return value;
    const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
    return text === 'true' ? true : text === 'false' ? false : fail('bool: true or false');
  }
  if (/^u?int\d*$/.test(type)) return integer(type, value);
  if (/^bytes\d*$/.test(type)) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!/^0x([0-9a-fA-F]{2})*$/.test(text)) return fail(`${type}: hex with 0x, two digits a byte`);
    const size = type.slice(5);
    if (size && (text.length - 2) / 2 !== Number(size)) return fail(`${type}: ${size} bytes`);
    return text;
  }
  if (type === 'string') return typeof value === 'string' ? value : fail('string: text');
  return fail(`${type}: not a type this form can fill`);
}

/** A value read from JSON (the fields of arrays and tuples) as the parameter's type. */
function fromJson(parameter: AbiParameter, value: unknown): unknown {
  const array = /^(.*)\[(\d*)\]$/.exec(parameter.type);
  if (array) {
    if (!Array.isArray(value)) return fail(`${parameter.type}: a JSON array`);
    if (array[2] && value.length !== Number(array[2])) {
      return fail(`${parameter.type}: ${array[2]} items`);
    }
    return value.map((item) => fromJson({ ...parameter, type: array[1] }, item));
  }
  if (parameter.type === 'tuple') {
    const components = (parameter as { components?: AbiParameter[] }).components ?? [];
    if (Array.isArray(value)) {
      if (value.length !== components.length) return fail(`tuple: ${components.length} fields`);
      return components.map((component, index) => fromJson(component, value[index]));
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        components.map((component) => [
          component.name,
          fromJson(component, (value as Record<string, unknown>)[component.name ?? '']),
        ])
      );
    }
    return fail('tuple: a JSON array or object');
  }
  return scalar(parameter.type, value);
}

/**
 * One argument as it was typed into its field: plain text for an address, a number, a boolean,
 * bytes or a string; JSON for an array or a tuple (big numbers as strings). Throws an Error whose
 * message says what the field takes.
 */
export function parseAbiArgument(parameter: AbiParameter, text: string): unknown {
  if (/\]$/.test(parameter.type) || parameter.type === 'tuple') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return fail(
        `${parameter.type}: JSON, for example ${/\]$/.test(parameter.type) ? '["…", "…"]' : '["…", 1]'}`
      );
    }
    return fromJson(parameter, parsed);
  }
  return scalar(parameter.type, text);
}

/** A value a contract returned (or took) as text: integers in decimal, the rest as JSON shows it. */
export function formatAbiValue(value: unknown): string {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  return JSON.stringify(value, (_key, item) => (typeof item === 'bigint' ? item.toString() : item));
}

export interface DescribedCall {
  /** `name(type,type)` */
  signature: string;
  /** `name(value, value)` */
  text: string;
  args: Array<{ name: string; type: string; value: string }>;
}

/** Call data as the function of `abi` it calls, with its arguments; null when no function matches. */
export function describeCalldata(abi: Abi, data: string): DescribedCall | null {
  if (!/^0x[0-9a-fA-F]{8}/.test(data)) return null;
  try {
    const { functionName, args } = decodeFunctionData({ abi, data: data as `0x${string}` });
    const selector = data.slice(0, 10).toLowerCase();
    const fn = abiFunctions(abi)
      .read.concat(abiFunctions(abi).write)
      .find(
        (candidate) => candidate.name === functionName && toFunctionSelector(candidate) === selector
      );
    if (!fn) return null;
    const values = (args ?? []).map(formatAbiValue);
    return {
      signature: functionSignature(fn),
      text: `${fn.name}(${values.join(', ')})`,
      args: fn.inputs.map((input, index) => ({
        name: input.name ?? '',
        type: typeOf(input),
        value: values[index] ?? '',
      })),
    };
  } catch {
    return null;
  }
}

/**
 * A log as the event of `abi` it is, with its arguments (`Name(argument: value)`); null when no
 * event of the ABI matches.
 */
export function describeLog(
  abi: Abi,
  log: { topics: readonly string[]; data: string }
): string | null {
  try {
    const { eventName, args } = decodeEventLog({
      abi,
      topics: log.topics as [`0x${string}`, ...`0x${string}`[]],
      data: log.data as `0x${string}`,
    });
    const values = Array.isArray(args)
      ? args.map(formatAbiValue)
      : Object.entries(args ?? {}).map(([name, value]) => `${name}: ${formatAbiValue(value)}`);
    return `${eventName}(${values.join(', ')})`;
  } catch {
    return null;
  }
}

/** The call data of `fn` with the arguments as they were typed (parseAbiArgument for each). */
export function encodeCall(fn: AbiFunction, texts: string[]): `0x${string}` {
  const args = fn.inputs.map((input, index) => parseAbiArgument(input, texts[index] ?? ''));
  return encodeFunctionData({ abi: [fn], functionName: fn.name, args });
}

/** The errors of an ABI: passed along with a single function, they let a revert be read. */
export function abiErrors(abi: Abi): Abi {
  return abi.filter((entry) => entry.type === 'error');
}

const REVERT_ERRORS = parseAbi(['error Error(string)', 'error Panic(uint256)']);

/**
 * Why a call failed, as text for the page. The revert data in the node's answer is read here, with
 * the errors of `abi`: a Geth-family node answers it as hex, an OpenEthereum-family node answers
 * `VM execution error.` with `Reverted 0x…` (or the fault of the VM) as data, which viem reports
 * as a request that failed. Without such data it is the message of the error, with what the wallet
 * or the node said where viem's own message leaves it out ("An unknown RPC error occurred.").
 */
export function failureText(error: unknown, abi: Abi = []): string {
  type Link = { code?: unknown; data?: unknown; cause?: unknown };
  for (let link = error as Link | undefined; link; link = link.cause as Link | undefined) {
    if (typeof link.data !== 'string') continue;
    const reverted = /^(Reverted )?(0x[0-9a-fA-F]*)$/.exec(link.data);
    if (!reverted) {
      if (link.code === -32015) return `The call failed: ${link.data}`;
      continue;
    }
    try {
      const { errorName, args } = decodeErrorResult({
        abi: [...abiErrors(abi), ...REVERT_ERRORS],
        data: reverted[2] as `0x${string}`,
      });
      const values = (args ?? []).map(formatAbiValue).join(', ');
      return `The call reverted: ${errorName === 'Error' ? values : `${errorName}(${values})`}`;
    } catch {
      // data of no known error: what viem made of it, or that it reverted at least
      if (reverted[1]) return 'The call reverted';
    }
  }
  const { shortMessage, details } = (error ?? {}) as { shortMessage?: string; details?: string };
  const text = shortMessage || (error instanceof Error ? error.message : String(error));
  return details && !text.includes(details) ? `${text} (${details})` : text;
}
