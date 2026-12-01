/**
 * The Blockscout v2 search (`/api/v2/search` and `/api/v2/search/quick`): an address, a
 * transaction or block hash, a block height, or the start of a token name or symbol or of the name
 * of a verified contract. Tokens and contracts hidden as spam are not listed.
 */
import { Block, Contract, Token, Transaction } from '@/models/index';
import { escapeRegex, sanitizeAddress, sanitizeHash } from '@/lib/security';
import { tokenLogoUrl } from '@/lib/config';
import { ercTokenType } from '@/lib/api/token-standard';
import { loadAddressFacts } from './common';

type Doc = Record<string, unknown>;

const isoTime = (seconds: unknown) =>
  typeof seconds === 'number' && seconds > 0 ? new Date(seconds * 1000).toISOString() : null;

/** Results of a name search, as on Blockscout's quick search. */
const NAME_RESULTS = 50;

function tokenResult(token: Doc, verified: boolean) {
  return {
    type: 'token',
    name: token.name || null,
    symbol: token.symbol || null,
    address_hash: token.address,
    address_url: `/address/${token.address}`,
    token_url: `/token/${token.address}`,
    token_type: ercTokenType(token.type as string | undefined),
    total_supply: token.totalSupply ?? null,
    exchange_rate: null,
    circulating_market_cap: null,
    icon_url: tokenLogoUrl(String(token.address), (token.logoUrl as string | null) ?? null),
    is_smart_contract_address: true,
    is_smart_contract_verified: verified,
    is_verified_via_admin_panel: false,
    certified: false,
    priority: 2,
    reputation: 'ok',
    // name used before Blockscout 7
    address: token.address,
  };
}

function blockResult(block: Doc) {
  return {
    type: 'block',
    block_number: block.number,
    block_hash: block.hash,
    block_type: 'block',
    timestamp: isoTime(block.timestamp),
    url: `/block/${block.number}`,
    priority: 0,
  };
}

function contractResult(contract: Doc) {
  return {
    type: 'contract',
    name: contract.contractName || null,
    address_hash: contract.address,
    url: `/address/${contract.address}`,
    is_smart_contract_address: true,
    is_smart_contract_verified: true,
    ens_info: null,
    certified: false,
    priority: 1,
    reputation: 'ok',
    address: contract.address,
  };
}

/** The results for a search term (already cleaned with sanitizeSearchQuery()). */
export async function searchItems(q: string): Promise<Doc[]> {
  const items: Doc[] = [];

  const address = sanitizeAddress(q);
  const hash = sanitizeHash(q);
  if (address) {
    const [token, facts] = await Promise.all([
      Token.findOne({ address, hidden: { $ne: true } }).lean() as Promise<Doc | null>,
      loadAddressFacts([address]),
    ]);
    const fact = facts.get(address);
    if (token) items.push(tokenResult(token, fact?.isVerified ?? false));
    items.push({
      type: fact?.isContract ? 'contract' : 'address',
      name: fact?.name ?? null,
      address_hash: address,
      url: `/address/${address}`,
      is_smart_contract_address: fact?.isContract ?? false,
      is_smart_contract_verified: fact?.isVerified ?? false,
      ens_info: null,
      certified: false,
      priority: 0,
      reputation: 'ok',
      address,
    });
  } else if (hash) {
    const [tx, block] = (await Promise.all([
      Transaction.findOne({ hash }).select('hash timestamp').lean(),
      Block.findOne({ hash }).select('number hash timestamp').lean(),
    ])) as [Doc | null, Doc | null];
    if (tx) {
      items.push({
        type: 'transaction',
        transaction_hash: tx.hash,
        timestamp: isoTime(tx.timestamp),
        url: `/tx/${tx.hash}`,
        priority: 0,
        tx_hash: tx.hash,
      });
    }
    if (block) items.push(blockResult(block));
  } else if (/^\d{1,15}$/.test(q)) {
    const block = (await Block.findOne({ number: Number(q) })
      .select('number hash timestamp')
      .lean()) as Doc | null;
    if (block) items.push(blockResult(block));
  } else if (q.length >= 2) {
    const starts = { $regex: `^${escapeRegex(q)}`, $options: 'i' };
    const tokens = (await Token.find({
      hidden: { $ne: true },
      $or: [{ name: starts }, { symbol: starts }],
    })
      .sort({ holders: -1, address: 1 })
      .limit(NAME_RESULTS)
      .lean()) as Doc[];
    const facts = await loadAddressFacts(tokens.map((token) => token.address));
    for (const token of tokens) {
      items.push(tokenResult(token, facts.get(String(token.address))?.isVerified ?? false));
    }
    // verified contracts by name, besides the tokens already listed
    const listed = new Set(tokens.map((token) => String(token.address)));
    const contracts = (await Contract.find({
      verified: true,
      hidden: { $ne: true },
      contractName: starts,
    })
      .select('address contractName')
      .sort({ contractName: 1, address: 1 })
      .limit(NAME_RESULTS)
      .lean()) as Doc[];
    for (const contract of contracts) {
      if (!listed.has(String(contract.address))) items.push(contractResult(contract));
    }
  }

  return items;
}
