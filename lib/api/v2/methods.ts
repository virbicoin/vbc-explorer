/**
 * The function a transaction calls, for the `method` and `decoded_input` of Blockscout v2 objects:
 * decoded with the ABI of the called contract when it is verified here, else named from a short
 * list of standard functions (as Blockscout names a call from its signature database), else the
 * four-byte selector.
 */
import {
  decodeFunctionData,
  toFunctionSelector,
  type Abi,
  type AbiFunction,
  type AbiParameter,
  type Hex,
} from 'viem';
import { Contract } from '@/models/index';

/** Functions of the token standards, wrapped coins and Uniswap V2 routers. */
const STANDARD_FUNCTIONS = [
  'transfer(address,uint256)',
  'transferFrom(address,address,uint256)',
  'approve(address,uint256)',
  'increaseAllowance(address,uint256)',
  'decreaseAllowance(address,uint256)',
  'safeTransferFrom(address,address,uint256)',
  'safeTransferFrom(address,address,uint256,bytes)',
  'setApprovalForAll(address,bool)',
  'safeTransferFrom(address,address,uint256,uint256,bytes)',
  'safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)',
  'deposit()',
  'withdraw(uint256)',
  'mint(address,uint256)',
  'burn(uint256)',
  'multicall(bytes[])',
  'swapExactETHForTokens(uint256,address[],address,uint256)',
  'swapExactTokensForETH(uint256,uint256,address[],address,uint256)',
  'swapExactTokensForTokens(uint256,uint256,address[],address,uint256)',
  'swapETHForExactTokens(uint256,address[],address,uint256)',
  'swapTokensForExactETH(uint256,uint256,address[],address,uint256)',
  'swapTokensForExactTokens(uint256,uint256,address[],address,uint256)',
  'addLiquidity(address,address,uint256,uint256,uint256,uint256,address,uint256)',
  'addLiquidityETH(address,uint256,uint256,uint256,address,uint256)',
  'removeLiquidity(address,address,uint256,uint256,uint256,address,uint256)',
  'removeLiquidityETH(address,uint256,uint256,uint256,address,uint256)',
];

const STANDARD_NAMES = new Map<string, string>(
  STANDARD_FUNCTIONS.map((signature) => [
    toFunctionSelector(signature),
    signature.slice(0, signature.indexOf('(')),
  ])
);

export interface DecodedInput {
  method_call: string;
  method_id: string;
  parameters: Array<{ name: string; type: string; value: unknown }>;
}

export interface DecodedCall {
  /** The function name, or the selector when the function is not known. */
  method: string | null;
  decoded_input: DecodedInput | null;
}

const CACHE_MS = 10 * 60 * 1000;
const CACHE_ENTRIES = 2000;
/** Functions of verified contracts by selector (null: not verified), per address. */
const abiCache = new Map<string, { at: number; functions: Map<string, AbiFunction> | null }>();

/** Forgets the cached ABIs (tests that verify a contract between two requests). */
export function clearMethodCache(): void {
  abiCache.clear();
}

async function verifiedFunctions(
  addresses: string[]
): Promise<Map<string, Map<string, AbiFunction> | null>> {
  const now = Date.now();
  const result = new Map<string, Map<string, AbiFunction> | null>();
  const missing: string[] = [];
  for (const address of addresses) {
    const cached = abiCache.get(address);
    if (cached && now - cached.at < CACHE_MS) result.set(address, cached.functions);
    else missing.push(address);
  }
  if (missing.length > 0) {
    const records = (await Contract.find({
      address: { $in: missing },
      abi: { $type: 'string', $ne: '' },
    })
      .select('address abi')
      .lean()) as Array<{ address: string; abi: string }>;
    const abiOf = new Map(records.map((record) => [record.address, record.abi]));
    for (const address of missing) {
      let functions: Map<string, AbiFunction> | null = null;
      try {
        const abi = abiOf.has(address) ? (JSON.parse(abiOf.get(address)!) as Abi) : null;
        if (Array.isArray(abi)) {
          functions = new Map(
            abi
              .filter((item): item is AbiFunction => item?.type === 'function')
              .map((fn) => [toFunctionSelector(fn), fn])
          );
        }
      } catch {
        functions = null; // an ABI that does not parse decodes nothing
      }
      if (abiCache.size >= CACHE_ENTRIES) abiCache.delete(abiCache.keys().next().value as string);
      abiCache.set(address, { at: now, functions });
      result.set(address, functions);
    }
  }
  return result;
}

/** A decoded value as JSON shows it: integers as decimal strings, tuples as arrays. */
function jsonValue(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(jsonValue);
  if (value && typeof value === 'object') return Object.values(value).map(jsonValue);
  return value;
}

const parameterType = (parameter: AbiParameter): string =>
  parameter.type.startsWith('tuple')
    ? `(${((parameter as { components?: AbiParameter[] }).components ?? []).map(parameterType).join(',')})${parameter.type.slice(5)}`
    : parameter.type;

function decodeWith(fn: AbiFunction, input: string): DecodedInput | null {
  try {
    const { args = [] } = decodeFunctionData({ abi: [fn], data: input as Hex });
    return {
      method_call: `${fn.name}(${fn.inputs
        .map((parameter) => [parameterType(parameter), parameter.name].filter(Boolean).join(' '))
        .join(', ')})`,
      method_id: input.slice(2, 10).toLowerCase(),
      parameters: fn.inputs.map((parameter, index) => ({
        name: parameter.name ?? '',
        type: parameterType(parameter),
        value: jsonValue(args[index]),
      })),
    };
  } catch {
    return null; // call data that does not fit the function
  }
}

/**
 * The function each call invokes: `method` (name, else selector, null for no call data) and
 * `decoded_input` (with the arguments, for a verified target whose ABI has the function).
 */
export async function decodeCalls(
  calls: Array<{ to?: unknown; input?: unknown }>
): Promise<DecodedCall[]> {
  const targets = [
    ...new Set(
      calls
        .filter((call) => typeof call.input === 'string' && call.input.length >= 10)
        .map((call) => (typeof call.to === 'string' ? call.to.toLowerCase() : ''))
        .filter(Boolean)
    ),
  ];
  const functionsOf = await verifiedFunctions(targets);
  return calls.map((call) => {
    const input = typeof call.input === 'string' ? call.input : '';
    if (input.length < 10) return { method: null, decoded_input: null };
    const selector = input.slice(0, 10).toLowerCase();
    const to = typeof call.to === 'string' ? call.to.toLowerCase() : '';
    const fn = functionsOf.get(to)?.get(selector);
    const decoded = fn ? decodeWith(fn, input) : null;
    return {
      method: decoded && fn ? fn.name : (STANDARD_NAMES.get(selector) ?? selector),
      decoded_input: decoded,
    };
  });
}
