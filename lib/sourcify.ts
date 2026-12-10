/**
 * Read-only lookup on a Sourcify server (https://sourcify.dev): whether that verifier holds
 * sources matching the code at an address on this chain.
 *
 * Off unless config.json names a server (`sourcify.url`, see getSourcifyConfig() in lib/config.ts):
 * without one no request leaves the explorer. A lookup never throws and never takes longer than
 * LOOKUP_TIMEOUT_MS: a server that is down, slow, redirecting or answering anything unexpected
 * reads as "not verified there", so the explorer's own API answers as it does without Sourcify.
 *
 * The lookup is Sourcify's API v2 `GET <server>/v2/contract/<chainId>/<address>`: 200 with
 * `match: "exact_match"` (bytecode and metadata hash match; a "perfect" or "full" match in the
 * older vocabulary) or `match: "match"` (the bytecode matches; "partial"), 404 with `match: null`
 * for a contract it has not verified.
 */

import { getAddress, isAddress } from 'viem';
import { logger } from './logger';

/** `perfect`: bytecode and metadata hash match the sources; `partial`: the bytecode matches. */
export type SourcifyMatch = 'perfect' | 'partial';

export interface SourcifyLookup {
  verified: boolean;
  match: SourcifyMatch | null;
  /** The contract's page in the configured repository; null without a match or a repository URL. */
  repoUrl: string | null;
}

export interface SourcifyLookupOptions {
  /** Base URL of the Sourcify server (config.json `sourcify.url`). Empty: no lookup is made. */
  sourcifyUrl?: string | null;
  /** Base URL of the repository pages (config.json `sourcify.repoUrl`). Empty: no link. */
  repoUrl?: string | null;
  /** The chain the address is on. Empty: no lookup is made. */
  chainId?: number | string | null;
  /** `0x` address, in lower case or with its EIP-55 checksum. */
  address: string;
  /** Aborts the lookup together with the caller's own work. */
  signal?: AbortSignal;
}

/** How long a lookup may take before it counts as "not verified there". */
export const LOOKUP_TIMEOUT_MS = 3000;

/** The answer is a few hundred bytes; anything much larger is not a Sourcify lookup. */
const MAX_BODY_CHARS = 65_536;

const MATCHES: Record<string, SourcifyMatch> = { exact_match: 'perfect', match: 'partial' };

const notVerified = (): SourcifyLookup => ({ verified: false, match: null, repoUrl: null });

/**
 * An http(s) URL without credentials as a base to append a path to (query and trailing slashes
 * dropped); null for anything else.
 */
function baseUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** A chain id as its decimal digits; null for anything that is not a positive integer. */
function chainIdText(chainId: number | string | null | undefined): string | null {
  const text =
    typeof chainId === 'number'
      ? Number.isSafeInteger(chainId)
        ? String(chainId)
        : ''
      : typeof chainId === 'string'
        ? chainId.trim()
        : '';
  return /^[1-9]\d{0,19}$/.test(text) ? text : null;
}

/**
 * The match a lookup's body reports for the contract that was asked about; null when it reports
 * none, or names another chain or address.
 */
function reportedMatch(body: unknown, chainId: string, address: string): SourcifyMatch | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const answer = body as Record<string, unknown>;
  if (answer.chainId !== undefined && String(answer.chainId) !== chainId) return null;
  if (
    answer.address !== undefined &&
    String(answer.address).toLowerCase() !== address.toLowerCase()
  ) {
    return null;
  }
  return typeof answer.match === 'string' ? (MATCHES[answer.match] ?? null) : null;
}

/**
 * Looks the contract up on the configured Sourcify server. Without a server URL or a chain id,
 * or for a malformed address, the answer is "not verified" and no request is made.
 */
export async function fetchSourcifyContract(
  options: SourcifyLookupOptions
): Promise<SourcifyLookup> {
  try {
    const server = baseUrl(options.sourcifyUrl);
    const chainId = chainIdText(options.chainId);
    if (!server || !chainId) return notVerified();
    if (typeof options.address !== 'string' || !isAddress(options.address)) return notVerified();
    const address = getAddress(options.address);

    const timeout = AbortSignal.timeout(LOOKUP_TIMEOUT_MS);
    const response = await fetch(`${server}/v2/contract/${chainId}/${address}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      // a redirect could lead anywhere, also into the explorer's own network
      redirect: 'error',
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
    // 404 is Sourcify's answer for a contract it has not verified
    if (response.status === 404) return notVerified();
    if (response.status !== 200) {
      logger.warn('Sourcify lookup failed', { status: response.status, chainId, address });
      return notVerified();
    }
    const text = await response.text();
    if (text.length > MAX_BODY_CHARS) {
      logger.warn('Sourcify lookup failed', { reason: 'answer too large', chainId, address });
      return notVerified();
    }
    const match = reportedMatch(JSON.parse(text), chainId, address);
    if (!match) return notVerified();

    const repository = baseUrl(options.repoUrl);
    return {
      verified: true,
      match,
      repoUrl: repository ? `${repository}/${chainId}/${address}` : null,
    };
  } catch (error) {
    // the server is down or slow, redirects, or its answer is not JSON
    logger.warn('Sourcify lookup failed', {
      reason: error instanceof Error ? error.message : String(error),
    });
    return notVerified();
  }
}
