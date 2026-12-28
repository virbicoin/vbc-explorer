import { defineChain, parseAbi, parseUnits, type Chain } from 'viem';
import { ERC20ABI } from '@/abi/TokenFactoryABI';

// Contract ABIs are interfaces (not coin/token-specific), so they live in code.
// All chain / coin / token / address values are config-driven
// (config.json -> /api/config/client).
export const VAULT_ABI = parseAbi([
  // Native coin lock (payable). Recipient is the address on the remote chain.
  'function lock(address recipient) payable',
  // ERC-20 lock (for token routes). Requires prior approve() on the token.
  'function lockToken(address token, uint256 amount, address recipient)',
  'function lockNonce() view returns (uint256)',
]);

export const BRIDGE_ABI = parseAbi([
  'function burnForBridge(uint256 amount, address recipient)',
  'function burnNonce() view returns (uint256)',
]);

// Lock-and-swap entry on the source chain: one tx locks the native coin and
// declares the auto-conversion (output token + min amount) executed remotely.
export const LOCKSWAP_ABI = parseAbi([
  'function lockAndSwap(address finalRecipient, address outputToken, uint256 minOut) payable',
]);

// Generic ERC-20 ABI, used both for the wrapped token on the remote chain and
// for ERC-20 source assets on token routes.
export const ERC20_ABI = ERC20ABI;

// Backwards-compatible alias (the wrapped token is just an ERC-20).
export const WRAPPED_ABI = ERC20_ABI;

// Uniswap V2-style router (PancakeSwap etc.), used by the in-page swap that
// converts the wrapped token into other remote-chain assets.
export const ROUTER_ABI = parseAbi([
  'function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)',
  'function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)',
  'function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)',
]);

// ---- Resolved, config-driven types ---------------------------------------

/** The native chain this explorer serves (holds the lock vaults). Shared by all routes. */
export interface BridgeSource {
  chainId: number;
  name: string;
  nativeSymbol: string;
  rpcUrl: string;
  explorer: string;
  /**
   * Seconds per block (config.json `network.blockTime`, else measured on the stored chain), for the
   * "in about …" texts and the hour the form looks ahead. null when the explorer has none (no
   * stored blocks yet): every announced rule then counts for the form and no time is given.
   */
  blockTime: number | null;
}

/** What leaves the source chain on a given route. */
export interface BridgeAsset {
  kind: 'native' | 'erc20';
  symbol: string;
  /** ERC-20 token address on the source chain (only for kind === 'erc20'). */
  token?: `0x${string}`;
  decimals: number;
}

/** An asset the wrapped token can be converted into via the in-page swap. */
export interface SwapOutput {
  symbol: string;
  kind: 'native' | 'erc20';
  /** Token address on the remote chain (only for kind === 'erc20'). */
  address?: `0x${string}`;
  decimals: number;
}

/** V2-router swap settings for converting the wrapped token on the remote chain. */
export interface RemoteSwap {
  /** Uniswap V2-style router (e.g. PancakeSwap Router). */
  router: `0x${string}`;
  /** Wrapped native token of the remote chain (e.g. WBNB) — used as the routing hop. */
  wrappedNative: `0x${string}`;
  outputs: SwapOutput[];
}

/** The remote chain + wrapped token a route bridges to. */
export interface BridgeRemote {
  chainId: number;
  name: string;
  nativeSymbol: string;
  rpcUrl: string;
  explorer: string;
  bridge: `0x${string}`;
  wrappedToken: `0x${string}`;
  wrappedSymbol: string;
  /** Optional external DEX where the wrapped token can be traded (e.g. PancakeSwap). */
  dexName?: string;
  swapUrl?: string;
  /** Optional in-page swap via a V2 router on the remote chain. */
  swap?: RemoteSwap;
}

/**
 * The terms the bridge's relayer applies to a deposit mined at `fromBlock` or later (source-chain
 * block): it relays no deposit below `min` and delivers the amount minus `fee`. Amounts are in
 * the asset's smallest unit.
 */
export interface DepositTerms {
  fromBlock: number;
  min: bigint;
  fee: bigint;
}

/**
 * The transfers that the bridge's signers hold back. One above `above`, in either direction, waits
 * about `hours` hours and then for the operator's approval. One that takes the smaller transfers of
 * the last `hours` hours above `total` waits about `hours` hours too: a deposit then for the
 * approval, a withdrawal only until there is room again. It applies from `fromBlock` of the source
 * chain on. Amounts are in the asset's smallest unit.
 */
export interface TransferReview {
  fromBlock: number;
  above: bigint;
  total: bigint;
  hours: number;
}

/** One bridgeable asset -> remote-chain pairing. */
export interface BridgeRoute {
  id: string;
  label: string;
  asset: BridgeAsset;
  vault: `0x${string}`;
  remote: BridgeRemote;
  /** Optional single-tx auto-conversion (lock here, receive swap.outputs remotely). */
  autoSwap?: { lockAndSwap: `0x${string}` };
  /** The relayer's minimum and fee for deposits, oldest rule first (empty: none). */
  depositTerms: DepositTerms[];
  /** Which transfers wait for the operator (null: none that the page knows of). */
  review: TransferReview | null;
  /**
   * What the bridge's operator states about this route, one paragraph each (config.json `notice`):
   * who holds the validator and admin keys, audits, limits, what cannot be refunded. The page
   * shows it above the form and says nothing of its own about who runs a bridge.
   */
  notice: string[];
}

export interface BridgeConfig {
  relayEtaSeconds: number;
  source: BridgeSource;
  routes: BridgeRoute[];
}

// ---- Normalization (supports both the routes[] and the legacy shape) -------

interface RawSwapOutput {
  symbol?: string;
  kind?: string;
  address?: string;
  decimals?: number;
}
interface RawSwap {
  router?: string;
  wrappedNative?: string;
  outputs?: RawSwapOutput[];
}
interface RawRemote {
  chainId: number;
  name: string;
  nativeSymbol: string;
  rpcUrl: string;
  explorer: string;
  bridge: string;
  wrappedToken: string;
  wrappedSymbol: string;
  dexName?: string;
  swapUrl?: string;
  swap?: RawSwap;
}
interface RawRoute {
  id?: string;
  label?: string;
  asset?: { kind?: string; symbol?: string; token?: string; decimals?: number };
  vault?: string;
  remote?: RawRemote;
  autoSwap?: { lockAndSwap?: string };
  depositTerms?: Array<{ fromBlock?: number; min?: string; fee?: string }>;
  review?: { fromBlock?: number; above?: string; total?: string; hours?: number } | null;
  notice?: unknown;
}

/** `route.notice` of config.json as paragraphs: one text or a list of texts (anything else is left out). */
export function normalizeNotice(raw: unknown): string[] {
  return (Array.isArray(raw) ? raw : [raw])
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}

/**
 * The locked amount as a percentage of the wrapped supply (both in the same smallest unit), cut to
 * two decimals: a vault that holds less than the supply never reads as 100%. null while a side is
 * not read, and while nothing is minted (there is nothing to back).
 */
export function backingPercent(
  locked: bigint | undefined,
  supply: bigint | undefined
): string | null {
  if (locked === undefined || supply === undefined || supply <= 0n) return null;
  const hundredths = (locked * 10000n) / supply;
  return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}%`;
}

/** `route.depositTerms` of config.json (decimal amounts) as wei, oldest rule first. Entries that cannot be read are left out. */
export function normalizeDepositTerms(
  raw: RawRoute['depositTerms'],
  decimals: number
): DepositTerms[] {
  if (!Array.isArray(raw)) return [];
  const terms: DepositTerms[] = [];
  for (const entry of raw) {
    if (!Number.isSafeInteger(entry?.fromBlock) || (entry.fromBlock as number) < 0) continue;
    try {
      terms.push({
        fromBlock: entry.fromBlock as number,
        min: parseUnits(String(entry.min ?? '0'), decimals),
        fee: parseUnits(String(entry.fee ?? '0'), decimals),
      });
    } catch {
      // not a decimal amount
    }
  }
  return terms.sort((a, b) => a.fromBlock - b.fromBlock);
}

/** The next rule that has not started at `blockNumber` (terms the page announces in advance); null when none. */
export function upcomingDepositTerms(
  terms: DepositTerms[],
  blockNumber: number
): DepositTerms | null {
  return terms.find((rule) => rule.fromBlock > blockNumber) ?? null;
}

/** Whether deposits on this route pay a bridge fee under its newest rule (decides the wording of the page). */
export const hasDepositFee = (route: BridgeRoute): boolean =>
  (route.depositTerms.at(-1)?.fee ?? 0n) > 0n;

/** The minimum and fee of a deposit mined in `blockNumber`: the last rule that has started (none: zero). */
export function depositTermsAt(
  terms: DepositTerms[],
  blockNumber: number
): { min: bigint; fee: bigint } {
  let current = { min: 0n, fee: 0n };
  for (const rule of terms) {
    if (rule.fromBlock > blockNumber) break;
    current = { min: rule.min, fee: rule.fee };
  }
  return current;
}

/**
 * How long before a rule starts the form already holds deposits to it. A deposit is mined some
 * time after the form checked it (the wallet prompt stays open, the transaction waits), and the
 * relayer goes by the block the deposit was mined in, not by what the form showed.
 */
export const DEPOSIT_TERMS_MARGIN_SECONDS = 3600;

/**
 * The minimum and fee the form holds a deposit to at `blockNumber` (the height it last read):
 * the largest minimum and the largest fee among the rule of the next block and every rule that
 * starts within `marginBlocks` after it. A deposit the form lets through is then relayed whichever
 * of those blocks it is mined in, for at least the amount the form showed. `blockNumber`
 * undefined (height not read yet): the largest of all rules.
 *
 * The form used to go by the rule of the next block alone. Just before a higher minimum started
 * it let a smaller deposit through, the deposit was mined after the change, and the relayer did
 * not relay it: the vault had taken the coins and nothing arrived on the other chain.
 */
export function depositTermsForForm(
  terms: DepositTerms[],
  blockNumber: number | undefined,
  marginBlocks: number
): { min: bigint; fee: bigint } {
  const next = blockNumber === undefined ? 0 : blockNumber + 1;
  const last = blockNumber === undefined ? Number.MAX_SAFE_INTEGER : next + marginBlocks;
  let { min, fee } = depositTermsAt(terms, next);
  for (const rule of terms) {
    if (rule.fromBlock <= next || rule.fromBlock > last) continue;
    if (rule.min > min) min = rule.min;
    if (rule.fee > fee) fee = rule.fee;
  }
  return { min, fee };
}

/** `route.review` of config.json (decimal amounts); null without it, and when a part of it cannot be read. */
export function normalizeReview(raw: RawRoute['review'], decimals: number): TransferReview | null {
  if (!raw) return null;
  const { fromBlock = -1, hours = 0 } = raw;
  if (!Number.isSafeInteger(fromBlock) || fromBlock < 0) return null;
  if (!Number.isFinite(hours) || hours <= 0) return null;
  try {
    const above = parseUnits(String(raw.above), decimals);
    const total = parseUnits(String(raw.total), decimals);
    return above > 0n && total > 0n ? { fromBlock, above, total, hours } : null;
  } catch {
    return null; // not a decimal amount
  }
}

/**
 * The review a transfer sent at `blockNumber` may fall under: like the deposit terms, it counts from
 * `marginBlocks` before its first block on, and while the height is not known.
 */
export function reviewForForm(
  review: TransferReview | null,
  blockNumber: number | undefined,
  marginBlocks: number
): TransferReview | null {
  if (!review) return null;
  return blockNumber === undefined || blockNumber + 1 + marginBlocks >= review.fromBlock
    ? review
    : null;
}

/** A relay time for the page: "90s", and in minutes from two minutes on ("7 min"). */
export const formatEta = (seconds: number): string =>
  seconds < 120 ? `${seconds}s` : `${Math.round(seconds / 60)} min`;

function normalizeSwap(r?: RawSwap): RemoteSwap | undefined {
  if (!r?.router || !r.wrappedNative || !Array.isArray(r.outputs)) return undefined;
  const outputs: SwapOutput[] = r.outputs
    .filter((o): o is RawSwapOutput & { symbol: string } => !!o?.symbol)
    .map((o) => ({
      symbol: o.symbol,
      kind: o.address && o.kind !== 'native' ? ('erc20' as const) : ('native' as const),
      address: o.address as `0x${string}` | undefined,
      decimals: typeof o.decimals === 'number' ? o.decimals : 18,
    }))
    .filter((o) => o.kind === 'native' || !!o.address);
  if (outputs.length === 0) return undefined;
  return {
    router: r.router as `0x${string}`,
    wrappedNative: r.wrappedNative as `0x${string}`,
    outputs,
  };
}

function normalizeRemote(r: RawRemote): BridgeRemote {
  return {
    chainId: r.chainId,
    name: r.name,
    nativeSymbol: r.nativeSymbol,
    rpcUrl: r.rpcUrl,
    explorer: r.explorer,
    bridge: r.bridge as `0x${string}`,
    wrappedToken: r.wrappedToken as `0x${string}`,
    wrappedSymbol: r.wrappedSymbol,
    dexName: r.dexName,
    swapUrl: r.swapUrl,
    swap: normalizeSwap(r.swap),
  };
}

function normalizeRoute(r: RawRoute, source: BridgeSource, index: number): BridgeRoute | null {
  if (!r.vault || !r.remote) return null;
  const kind = r.asset?.kind === 'erc20' ? 'erc20' : 'native';
  const symbol = r.asset?.symbol || (kind === 'native' ? source.nativeSymbol : 'TOKEN');
  const remote = normalizeRemote(r.remote);
  const decimals = typeof r.asset?.decimals === 'number' ? r.asset.decimals : 18;
  return {
    id: r.id || `${symbol}-${remote.chainId}`.toLowerCase() || `route-${index}`,
    label: r.label || `${symbol} → ${remote.wrappedSymbol} (${remote.name})`,
    asset: {
      kind,
      symbol,
      token: r.asset?.token as `0x${string}` | undefined,
      decimals,
    },
    vault: r.vault as `0x${string}`,
    remote,
    autoSwap: r.autoSwap?.lockAndSwap
      ? { lockAndSwap: r.autoSwap.lockAndSwap as `0x${string}` }
      : undefined,
    depositTerms: normalizeDepositTerms(r.depositTerms, decimals),
    review: normalizeReview(r.review, decimals),
    notice: normalizeNotice(r.notice),
  };
}

// Fetch the client config and map it to a BridgeConfig. Returns null when the
// bridge is disabled or has no usable route.
export async function fetchBridgeConfig(): Promise<BridgeConfig | null> {
  const res = await fetch('/api/config/client');
  if (!res.ok) return null;
  const cfg = await res.json();
  const b = cfg?.bridge;
  const net = cfg?.network;
  if (!b?.enabled || !net) return null;

  const source: BridgeSource = {
    chainId: net.chainId,
    name: net.name,
    nativeSymbol: cfg.currency?.symbol ?? net.name,
    rpcUrl: net.rpcUrl,
    explorer: net.explorer,
    blockTime: Number(net.blockTime) > 0 ? Number(net.blockTime) : null,
  };

  // Prefer the multi-route shape; fall back to the legacy single vault/remote.
  const rawRoutes: RawRoute[] = Array.isArray(b.routes)
    ? b.routes
    : b.vault && b.remote
      ? [{ vault: b.vault, remote: b.remote }]
      : [];

  const routes = rawRoutes
    .map((r, i) => normalizeRoute(r, source, i))
    .filter((r): r is BridgeRoute => r !== null);

  if (routes.length === 0) return null;

  return {
    relayEtaSeconds: b.relayEtaSeconds ?? 90,
    source,
    routes,
  };
}

export function toViemChain(c: {
  chainId: number;
  name: string;
  nativeSymbol: string;
  rpcUrl: string;
  explorer: string;
}): Chain {
  return defineChain({
    id: c.chainId,
    name: c.name,
    nativeCurrency: { name: c.nativeSymbol, symbol: c.nativeSymbol, decimals: 18 },
    rpcUrls: { default: { http: [c.rpcUrl] } },
    blockExplorers: { default: { name: c.name, url: c.explorer } },
  });
}
