/**
 * The explorer's HTTP API as an OpenAPI 3.1 document, served as JSON by GET /api/openapi (the API
 * documentation page links it).
 *
 * Nothing here names a chain: the title, the descriptions, the chain id and the coin's name and
 * symbol come from config.json, or from the `config` a caller passes. The routes of the optional
 * parts (DEX, Token Launchpad, richlist) are described only while their part is on, by the rule
 * proxy.ts answers 404 by (featureOfPath() in lib/features.ts).
 *
 * Every route under app/api is described with the methods it exports. tests/lib/openapi.test.ts
 * compares the paths and methods with the route files, so a new route fails it until it is
 * described here; tests/api/openapi-route.test.ts checks ETHERSCAN_ACTIONS against the action
 * tables of app/api/route.ts and lib/api/blockscout/proxy.ts.
 */

import packageJson from '../package.json';
import { readConfig, type CurrencyConfig, type ExplorerConfig, type NetworkConfig } from './config';
import {
  featureOfPath,
  resolveFeatures,
  type Feature,
  type FeatureConfig,
  type Features,
} from './features';

// ============================================
// Document types (the parts of OpenAPI 3.1 this document uses)
// ============================================

type SchemaType = 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'null';

/** A JSON Schema (draft 2020-12, the dialect of OpenAPI 3.1): the keywords used here. */
export interface SchemaObject {
  $ref?: string;
  type?: SchemaType | SchemaType[];
  description?: string;
  format?: string;
  pattern?: string;
  enum?: Array<string | number | null>;
  const?: string | number;
  default?: string | number | boolean;
  examples?: Array<string | number>;
  minimum?: number;
  maximum?: number;
  items?: SchemaObject;
  properties?: Record<string, SchemaObject>;
  required?: string[];
  additionalProperties?: boolean | SchemaObject;
  oneOf?: SchemaObject[];
}

export interface ParameterObject {
  name: string;
  in: 'query' | 'path';
  description: string;
  required: boolean;
  schema: SchemaObject;
}

export interface MediaTypeObject {
  schema: SchemaObject;
}

export interface RequestBodyObject {
  description?: string;
  required: boolean;
  content: Record<string, MediaTypeObject>;
}

export interface HeaderObject {
  description: string;
  schema: SchemaObject;
}

export interface ResponseObject {
  description: string;
  headers?: Record<string, HeaderObject>;
  content?: Record<string, MediaTypeObject>;
}

/** Module → action → the parameters the action reads. */
export type EtherscanActionTable = Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
>;

export interface OperationObject {
  tags: string[];
  summary: string;
  description?: string;
  operationId: string;
  parameters?: ParameterObject[];
  requestBody?: RequestBodyObject;
  responses: Record<string, ResponseObject>;
  /** The Etherscan-style actions of the operation, by module, with the parameters each reads. */
  'x-etherscan-actions'?: EtherscanActionTable;
}

export type HttpMethod = 'get' | 'post';

export type PathItemObject = Partial<Record<HttpMethod, OperationObject>>;

export interface TagObject {
  name: string;
  description: string;
}

export interface ServerObject {
  url: string;
  description: string;
}

export interface OpenApiDocument {
  openapi: '3.1.0';
  info: { title: string; version: string; description: string };
  servers: ServerObject[];
  tags: TagObject[];
  paths: Record<string, PathItemObject>;
  components: { schemas: Record<string, SchemaObject> };
  /** The chain the explorer indexes, from config.json. */
  'x-chain': {
    name: string;
    chainId: number;
    currency: { name: string; symbol: string; decimals: number };
  };
}

/** The config.json sections the document reads. */
export interface OpenApiConfig extends FeatureConfig {
  explorer?: Partial<ExplorerConfig>;
  network?: Partial<NetworkConfig>;
  currency?: Partial<CurrencyConfig>;
  dex?: { enabled?: unknown; wrappedNative?: { symbol?: string } };
}

export interface OpenApiOptions {
  /**
   * The explorer's URL for `servers`: an http(s) URL (its origin is used) or a path. Default: the
   * origin of config.json `explorer.url`, else of `network.explorer`, else "/" (the host the
   * document was fetched from).
   */
  serverUrl?: string;
  /** The configuration to describe; config.json by default. */
  config?: OpenApiConfig;
  /** The optional parts that are on; by default the ones `config` switches on. */
  features?: Features;
}

// ============================================
// Etherscan-style actions (/api?module=...&action=...)
// ============================================

const ADDRESS: SchemaObject = { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' };
const HASH: SchemaObject = { type: 'string', pattern: '^0x[0-9a-fA-F]{64}$' };
const STRING: SchemaObject = { type: 'string' };
const DECIMAL: SchemaObject = { type: 'string', pattern: '^\\d+$' };
const BLOCK_PARAMETER: SchemaObject = {
  type: 'string',
  description:
    'A block number (decimal or 0x hex) or a tag: latest, earliest, pending, safe, finalized',
  default: 'latest',
};

/** The operator between two topics of getLogs. */
const AND_ONLY: { description: string; schema: SchemaObject } = {
  description: 'Operator between the two topics; only "and" is supported',
  schema: { type: 'string', enum: ['and'] },
};

/** The query parameters the actions read, with what they mean. */
const ETHERSCAN_PARAMETERS = {
  address: {
    description: 'Address (`balancemulti`: up to 20, separated by commas)',
    schema: STRING,
  },
  contractaddress: { description: 'Token or contract address', schema: ADDRESS },
  contractaddresses: {
    description: 'Up to 5 contract addresses, separated by commas',
    schema: STRING,
  },
  txhash: { description: 'Transaction hash', schema: HASH },
  blockno: { description: 'Block number', schema: DECIMAL },
  block: { description: 'Block of the balance', schema: BLOCK_PARAMETER },
  tag: { description: 'Block of the call', schema: BLOCK_PARAMETER },
  timestamp: { description: 'Unix time in seconds', schema: DECIMAL },
  closest: {
    description: 'The block before or after the time',
    schema: { type: 'string', enum: ['before', 'after'], default: 'before' },
  },
  boolean: {
    description: '`true` for full transaction objects',
    schema: { type: 'string', enum: ['true', 'false'], default: 'false' },
  },
  index: { description: 'Position in the block (decimal or 0x hex)', schema: STRING },
  position: { description: 'Storage slot (decimal or 0x hex)', schema: STRING },
  to: { description: 'Address called', schema: ADDRESS },
  from: { description: 'Sender of the call', schema: ADDRESS },
  data: { description: 'Call data (0x hex)', schema: STRING },
  value: { description: 'Value sent with the call, in the smallest unit', schema: STRING },
  gas: { description: 'Gas limit of the call', schema: STRING },
  gasPrice: { description: 'Gas price of the call', schema: STRING },
  startblock: { description: 'First block of the list', schema: DECIMAL },
  endblock: { description: 'Last block of the list', schema: DECIMAL },
  page: { description: 'Page number, from 1', schema: { type: 'integer', minimum: 1 } },
  offset: {
    description:
      'Rows per page: at most 10000 (the default), getLogs and listcontracts at most 1000. Pages of more than 1000 rows (listcontracts: more than 100) also count against a stricter rate limit.',
    schema: { type: 'integer', minimum: 1, maximum: 10000 },
  },
  sort: { description: 'Order of the list', schema: { type: 'string', enum: ['asc', 'desc'] } },
  fromBlock: {
    description:
      'First block of the search: a number, `earliest` (the default: the first block this explorer indexes) or `latest`',
    schema: STRING,
  },
  toBlock: {
    description: 'Last block of the search: a number, `earliest` or `latest` (the default)',
    schema: STRING,
  },
  topic0: { description: 'Topic 0 of the log', schema: HASH },
  topic1: { description: 'Topic 1 of the log', schema: HASH },
  topic2: { description: 'Topic 2 of the log', schema: HASH },
  topic3: { description: 'Topic 3 of the log', schema: HASH },
  topic0_1_opr: AND_ONLY,
  topic0_2_opr: AND_ONLY,
  topic0_3_opr: AND_ONLY,
  topic1_2_opr: AND_ONLY,
  topic1_3_opr: AND_ONLY,
  topic2_3_opr: AND_ONLY,
  startdate: { description: 'First day (yyyy-MM-dd)', schema: { type: 'string', format: 'date' } },
  enddate: { description: 'Last day (yyyy-MM-dd)', schema: { type: 'string', format: 'date' } },
  date: { description: 'Day (yyyy-MM-dd)', schema: { type: 'string', format: 'date' } },
  gasprice: { description: 'Gas price in the smallest unit', schema: DECIMAL },
  filter: {
    description: 'Which contracts',
    schema: { type: 'string', enum: ['verified', 'unverified', 'decompiled', 'not_decompiled'] },
  },
  guid: { description: 'GUID returned by the verification request', schema: STRING },
} satisfies Record<string, { description: string; schema: SchemaObject }>;

type EtherscanParameter = keyof typeof ETHERSCAN_PARAMETERS;

const LIST: EtherscanParameter[] = ['startblock', 'endblock', 'page', 'offset', 'sort'];
const PAGES: EtherscanParameter[] = ['page', 'offset'];
const TOPIC_OPERATORS: EtherscanParameter[] = [
  'topic0_1_opr',
  'topic0_2_opr',
  'topic0_3_opr',
  'topic1_2_opr',
  'topic1_3_opr',
  'topic2_3_opr',
];
const CALL: EtherscanParameter[] = ['to', 'data', 'from'];

/**
 * The GET actions: the ACTIONS table of app/api/route.ts, and the `proxy` module's PROXY_ACTIONS
 * (lib/api/blockscout/proxy.ts). Spelled as Etherscan documents them; the API compares module
 * and action names in lower case.
 */
export const ETHERSCAN_ACTIONS = {
  account: {
    balance: ['address'],
    balancemulti: ['address'],
    balancehistory: ['address', 'blockno'],
    eth_get_balance: ['address', 'block'],
    txlist: ['address', ...LIST],
    txlistinternal: ['address', 'txhash', ...LIST],
    pendingtxlist: ['address', ...LIST],
    txsBeaconWithdrawal: ['address'],
    tokentx: ['address', 'contractaddress', ...LIST],
    tokennfttx: ['address', 'contractaddress', ...LIST],
    token1155tx: ['address', 'contractaddress', ...LIST],
    tokenbalance: ['address', 'contractaddress'],
    tokenbalancehistory: ['address', 'contractaddress', 'blockno'],
    tokenlist: ['address'],
    addresstokenbalance: ['address', ...LIST],
    addresstokennftbalance: ['address', ...LIST],
    addresstokennftinventory: ['address', 'contractaddress', ...LIST],
    fundedby: ['address'],
    listaccounts: LIST,
    getminedblocks: ['address', ...PAGES],
  },
  block: {
    getblockreward: ['blockno'],
    getblockcountdown: ['blockno'],
    getblocknobytime: ['timestamp', 'closest'],
    eth_block_number: [],
  },
  transaction: {
    gettxinfo: ['txhash'],
    getstatus: ['txhash'],
    gettxreceiptstatus: ['txhash'],
  },
  token: {
    getToken: ['contractaddress'],
    tokeninfo: ['contractaddress'],
    getTokenHolders: ['contractaddress', ...PAGES],
    tokenholderlist: ['contractaddress', ...PAGES],
    tokenholdercount: ['contractaddress'],
    tokenlist: PAGES,
  },
  stats: {
    ethsupply: [],
    coinsupply: [],
    ethsupply2: [],
    tokensupply: ['contractaddress'],
    tokensupplyhistory: ['contractaddress', 'blockno'],
    ethprice: [],
    coinprice: [],
    dailytx: ['startdate', 'enddate', 'sort'],
    dailytxncount: ['startdate', 'enddate', 'sort'],
    totalfees: ['date'],
  },
  gastracker: {
    gasoracle: [],
    gasestimate: ['gasprice'],
  },
  contract: {
    getabi: ['address'],
    getsourcecode: ['address'],
    getcontractcreation: ['contractaddresses'],
    listcontracts: ['filter', ...PAGES],
    checkverifystatus: ['guid'],
    checkproxyverification: ['guid'],
  },
  logs: {
    getLogs: [
      'address',
      'fromBlock',
      'toBlock',
      'topic0',
      'topic1',
      'topic2',
      'topic3',
      ...TOPIC_OPERATORS,
      ...PAGES,
    ],
  },
  proxy: {
    eth_blockNumber: [],
    eth_getBlockByNumber: ['tag', 'boolean'],
    eth_getUncleByBlockNumberAndIndex: ['tag', 'index'],
    eth_getBlockTransactionCountByNumber: ['tag'],
    eth_getTransactionByHash: ['txhash'],
    eth_getTransactionByBlockNumberAndIndex: ['tag', 'index'],
    eth_getTransactionCount: ['address', 'tag'],
    eth_getTransactionReceipt: ['txhash'],
    eth_call: [...CALL, 'tag'],
    eth_getCode: ['address', 'tag'],
    eth_getStorageAt: ['address', 'position', 'tag'],
    eth_gasPrice: [],
    eth_estimateGas: [...CALL, 'value', 'gas', 'gasPrice'],
  },
} as const satisfies Record<string, Record<string, readonly EtherscanParameter[]>>;

/** Form fields of the POST actions (POST_ACTIONS in app/api/route.ts). */
const VERIFY_FIELDS: Record<string, SchemaObject> = {
  contractaddress: { ...ADDRESS, description: 'verifysourcecode: the contract (or `address`)' },
  sourceCode: {
    type: 'string',
    description: 'verifysourcecode: the source, or the standard JSON input as text',
  },
  codeformat: {
    type: 'string',
    enum: ['solidity-single-file', 'solidity-standard-json-input'],
    default: 'solidity-single-file',
  },
  contractname: {
    type: 'string',
    description: 'Contract name; "path/File.sol:Name" for a standard JSON input',
  },
  compilerversion: { type: 'string', examples: ['v0.8.30+commit.73712a01'] },
  optimizationUsed: { type: 'string', enum: ['0', '1'], default: '0' },
  runs: { type: 'string', default: '200' },
  constructorArguements: {
    type: 'string',
    description: "ABI-encoded constructor arguments (Etherscan's spelling)",
  },
  evmversion: {
    type: 'string',
    description:
      "EVM version; empty: a standard JSON input keeps its own, a single file gets config.json compiler.defaultEvmVersion or the compiler's default",
  },
  licenseType: { type: 'string', description: "License: Etherscan's number or an SPDX id" },
  libraryname1: { type: 'string' },
  libraryaddress1: ADDRESS,
  address: { ...ADDRESS, description: 'verifyproxycontract: the proxy' },
  expectedimplementation: {
    ...ADDRESS,
    description: 'verifyproxycontract: the implementation the proxy must point to',
  },
};

/** The POST actions and the form fields each reads. */
export const ETHERSCAN_POST_ACTIONS = {
  contract: {
    verifysourcecode: [
      'contractaddress',
      'sourceCode',
      'codeformat',
      'contractname',
      'compilerversion',
      'optimizationUsed',
      'runs',
      'constructorArguements',
      'evmversion',
      'licenseType',
      'libraryname1',
      'libraryaddress1',
    ],
    verifyproxycontract: ['address', 'expectedimplementation'],
  },
} as const satisfies EtherscanActionTable;

// ============================================
// Reusable schemas
// ============================================

const ref = (name: string): SchemaObject => ({ $ref: `#/components/schemas/${name}` });
const nullable = (schema: SchemaObject): SchemaObject => ({ oneOf: [schema, { type: 'null' }] });
const arrayOf = (items: SchemaObject, description?: string): SchemaObject => ({
  type: 'array',
  items,
  ...(description && { description }),
});
const NULLABLE_STRING: SchemaObject = { type: ['string', 'null'] };
const NULLABLE_INTEGER: SchemaObject = { type: ['integer', 'null'] };
const TIME: SchemaObject = { type: 'string', format: 'date-time' };
/** Any JSON value; the description says what it holds. */
const json = (description: string): SchemaObject => ({ description });
const object = (description: string): SchemaObject => ({ type: 'object', description });

/** A Blockscout v2 page: `items`, and the query of the next page. */
const v2List = (item: SchemaObject): SchemaObject => ({
  type: 'object',
  properties: { items: arrayOf(item), next_page_params: ref('V2NextPageParams') },
  required: ['items', 'next_page_params'],
});

const SCHEMAS: Record<string, SchemaObject> = {
  ErrorResponse: {
    type: 'object',
    description: "Error of the explorer's own API: a message, or a code with a message",
    properties: {
      error: {
        oneOf: [
          { type: 'string' },
          {
            type: 'object',
            properties: { code: STRING, message: STRING, details: { type: 'object' } },
            required: ['code', 'message'],
          },
        ],
      },
      retryAfter: { type: 'integer', description: 'With 429: seconds to wait' },
    },
    required: ['error'],
  },
  V2Error: {
    type: 'object',
    description: 'Error of the Blockscout v2 API',
    properties: { message: STRING },
    required: ['message'],
  },
  JsonApiError: {
    type: 'object',
    description: 'Error of the GeckoTerminal-format API (JSON:API)',
    properties: {
      errors: arrayOf({
        type: 'object',
        properties: { status: STRING, title: STRING },
        required: ['status', 'title'],
      }),
    },
    required: ['errors'],
  },
  EtherscanResponse: {
    type: 'object',
    description:
      'Etherscan envelope: status "1" with the result, or status "0" with the reason in message and Etherscan\'s error text (or an empty list) in result',
    properties: {
      status: { type: 'string', enum: ['0', '1'] },
      message: STRING,
      result: json('The answer of the action'),
    },
    required: ['status', 'message', 'result'],
  },
  JsonRpcResponse: {
    type: 'object',
    description:
      "JSON-RPC envelope of the proxy module and the eth_* actions: the node's result, unchanged, or its error",
    properties: {
      jsonrpc: { type: 'string', const: '2.0' },
      id: { type: 'integer' },
      result: json("The node's result"),
      error: {
        type: 'object',
        properties: { code: { type: 'integer' }, message: STRING },
        required: ['code', 'message'],
      },
      status: { type: 'string', enum: ['0', '1'] },
      message: STRING,
    },
    required: ['jsonrpc', 'id'],
  },
  V2NextPageParams: {
    type: ['object', 'null'],
    description:
      'The query of the next page: send these parameters back as they are. null on the last page.',
    properties: { page: { type: 'integer' }, limit: { type: 'integer' } },
    additionalProperties: true,
  },
  AddressSummary: {
    type: 'object',
    description: 'An address as the Blockscout v2 API embeds it',
    properties: {
      hash: STRING,
      is_contract: { type: 'boolean' },
      is_verified: { type: 'boolean' },
      name: NULLABLE_STRING,
      ens_domain_name: NULLABLE_STRING,
      implementations: arrayOf({ type: 'object' }),
      is_scam: { type: 'boolean' },
      metadata: { type: ['object', 'null'] },
      private_tags: arrayOf({ type: 'object' }),
      public_tags: arrayOf({ type: 'object' }),
      proxy_type: NULLABLE_STRING,
      reputation: STRING,
      watchlist_names: arrayOf({ type: 'object' }),
    },
    required: ['hash', 'is_contract', 'is_verified', 'name'],
  },
  TokenSummary: {
    type: 'object',
    description:
      'A token (Blockscout v2). Amounts are integers in its smallest unit; `address` and `holders` repeat `address_hash` and `holders_count` for older clients.',
    properties: {
      address_hash: STRING,
      address: STRING,
      name: NULLABLE_STRING,
      symbol: NULLABLE_STRING,
      decimals: NULLABLE_STRING,
      type: { type: 'string', examples: ['ERC-20', 'ERC-721', 'ERC-1155'] },
      holders_count: NULLABLE_STRING,
      holders: NULLABLE_STRING,
      total_supply: NULLABLE_STRING,
      icon_url: NULLABLE_STRING,
      exchange_rate: NULLABLE_STRING,
      circulating_market_cap: NULLABLE_STRING,
      volume_24h: NULLABLE_STRING,
    },
    required: ['address_hash', 'type'],
  },
  BlockSummary: {
    type: 'object',
    description: 'A block (Blockscout v2). Fees and rewards are integers in the smallest unit.',
    properties: {
      height: { type: 'integer' },
      hash: STRING,
      parent_hash: STRING,
      timestamp: TIME,
      miner: nullable(ref('AddressSummary')),
      size: NULLABLE_INTEGER,
      nonce: STRING,
      difficulty: STRING,
      total_difficulty: NULLABLE_STRING,
      gas_limit: STRING,
      gas_used: STRING,
      gas_used_percentage: { type: 'number' },
      base_fee_per_gas: NULLABLE_STRING,
      burnt_fees: STRING,
      priority_fee: STRING,
      transaction_fees: STRING,
      transactions_count: { type: 'integer' },
      uncles_hashes: arrayOf(STRING),
      rewards: arrayOf({
        type: 'object',
        properties: { reward: STRING, type: STRING },
        required: ['reward', 'type'],
      }),
      type: STRING,
    },
    required: ['height', 'hash', 'timestamp', 'miner', 'transactions_count'],
  },
  TransactionSummary: {
    type: 'object',
    description:
      'A transaction (Blockscout v2). `status` is null when the receipt was not stored; value, fee and gas price are integers in the smallest unit.',
    properties: {
      hash: STRING,
      block_number: { type: 'integer' },
      timestamp: TIME,
      confirmations: { type: 'integer' },
      from: nullable(ref('AddressSummary')),
      to: nullable(ref('AddressSummary')),
      created_contract: nullable(ref('AddressSummary')),
      value: STRING,
      fee: { type: 'object', properties: { type: STRING, value: STRING } },
      gas_price: STRING,
      gas_limit: STRING,
      gas_used: NULLABLE_STRING,
      status: { type: ['string', 'null'], enum: ['ok', 'error', null] },
      result: STRING,
      method: NULLABLE_STRING,
      transaction_types: arrayOf(STRING),
      has_error_in_internal_transactions: { type: ['boolean', 'null'] },
      decoded_input: { type: ['object', 'null'] },
      raw_input: STRING,
      nonce: NULLABLE_INTEGER,
      position: NULLABLE_INTEGER,
    },
    required: ['hash', 'block_number', 'timestamp', 'from', 'to', 'value', 'status'],
  },
  TokenTransferSummary: {
    type: 'object',
    description: 'A token transfer (Blockscout v2)',
    properties: {
      transaction_hash: STRING,
      block_hash: STRING,
      block_number: { type: 'integer' },
      log_index: NULLABLE_INTEGER,
      timestamp: TIME,
      from: nullable(ref('AddressSummary')),
      to: nullable(ref('AddressSummary')),
      token: ref('TokenSummary'),
      token_type: STRING,
      total: object('Amount: `value` (and `decimals`), or `token_id` and `value` for an NFT'),
      type: STRING,
      method: NULLABLE_STRING,
    },
    required: ['transaction_hash', 'from', 'to', 'token', 'total'],
  },
  InternalTransactionSummary: {
    type: 'object',
    description:
      'An internal transaction: a frame of the call trace below the top-level call (Blockscout v2)',
    properties: {
      transaction_hash: STRING,
      transaction_index: NULLABLE_INTEGER,
      index: { type: 'integer' },
      block_number: { type: 'integer' },
      type: { type: 'string', examples: ['call', 'create', 'create2', 'selfdestruct'] },
      from: nullable(ref('AddressSummary')),
      to: nullable(ref('AddressSummary')),
      created_contract: nullable(ref('AddressSummary')),
      value: STRING,
      gas_limit: NULLABLE_STRING,
      success: { type: 'boolean' },
      error: NULLABLE_STRING,
      timestamp: TIME,
    },
    required: ['transaction_hash', 'index', 'type', 'from', 'value', 'success'],
  },
  LogSummary: {
    type: 'object',
    description: 'An event log (Blockscout v2)',
    properties: {
      address: ref('AddressSummary'),
      topics: arrayOf(NULLABLE_STRING),
      data: STRING,
      decoded: { type: ['object', 'null'] },
      index: { type: 'integer' },
      transaction_hash: STRING,
      block_number: { type: 'integer' },
      block_hash: STRING,
      smart_contract: nullable(ref('AddressSummary')),
    },
    required: ['address', 'topics', 'data', 'index', 'transaction_hash'],
  },
  HealthStatus: {
    type: 'object',
    description: "Blockscout's health check",
    properties: {
      healthy: { type: 'boolean' },
      error: nullable({
        type: 'object',
        properties: { code: { type: 'integer' }, message: STRING },
      }),
      metadata: object('The newest block on the node and in the database'),
    },
    required: ['healthy', 'error', 'metadata'],
  },
  JsonApiDocument: {
    type: 'object',
    description: 'GeckoTerminal-format (JSON:API) answer',
    properties: {
      data: json('A resource object, or a list of them'),
      included: arrayOf({ type: 'object' }),
      meta: { type: 'object' },
    },
    required: ['data'],
  },
};

// ============================================
// Parameters
// ============================================

const query = (
  name: string,
  description: string,
  schema: SchemaObject = STRING,
  required = false
): ParameterObject => ({ name, in: 'query', description, required, schema });

const V2_PAGING = [
  query('page', 'Page number, from 1', { type: 'integer', minimum: 1, default: 1 }),
  query('limit', 'Items per page', { type: 'integer', minimum: 1, maximum: 50, default: 50 }),
];
const PAGING = [
  query('page', 'Page number, from 1', { type: 'integer', minimum: 1, default: 1 }),
  query('limit', 'Items per page', { type: 'integer', minimum: 1 }),
];
const DIRECTION = query('filter', 'Only what the address sent (`from`) or received (`to`)', {
  type: 'string',
  enum: ['from', 'to'],
});
const TOKEN_TYPES = query(
  'type',
  'Token standards, separated by commas',
  { type: 'string', examples: ['ERC-20', 'ERC-721,ERC-1155'] },
  false
);
const SEARCH = query(
  'q',
  'Address, transaction hash, block number or hash, or the start of a name',
  STRING,
  true
);

/** Path template variables: what they hold. */
const PATH_PARAMETERS: Record<string, { description: string; schema: SchemaObject }> = {
  address: { description: 'Address (0x and 40 hex digits)', schema: ADDRESS },
  hash: { description: 'Transaction hash (0x and 64 hex digits)', schema: HASH },
  numberOrHash: { description: 'Block number or block hash', schema: STRING },
  number: {
    description: 'Block number, block hash, or a tag (latest, earliest)',
    schema: STRING,
  },
  id: { description: 'Token id (decimal)', schema: DECIMAL },
  pair: { description: 'Pair (pool) contract address', schema: ADDRESS },
  pool: { description: 'Pool (pair) contract address', schema: ADDRESS },
};

// ============================================
// Endpoints
// ============================================

type Family = 'etherscan' | 'v2' | 'rest' | 'jsonapi';

interface Endpoint {
  method: HttpMethod;
  path: string;
  tag: string;
  summary: string;
  description?: string;
  query?: ParameterObject[];
  body?: RequestBodyObject;
  /** JSON schema of the 200 answer (any JSON when absent). */
  ok?: SchemaObject;
  /** The 200 answer, for one that is not JSON. */
  okResponse?: ResponseObject;
  /** Error statuses besides the ones every route of the family can give. */
  errors?: number[];
  /** The route answers bad input with 200 (its own error field), never with 400. */
  noBadRequest?: true;
  /** The optional part the route belongs to, when its path alone does not say it. */
  feature?: Feature;
  extensions?: Pick<OperationObject, 'x-etherscan-actions'>;
}

type EndpointOptions = Omit<Endpoint, 'method' | 'path' | 'tag' | 'summary'>;

const get = (path: string, tag: string, summary: string, options: EndpointOptions = {}) =>
  ({ method: 'get', path, tag, summary, ...options }) satisfies Endpoint;
const post = (path: string, tag: string, summary: string, options: EndpointOptions = {}) =>
  ({ method: 'post', path, tag, summary, ...options }) satisfies Endpoint;

const jsonBody = (
  properties: Record<string, SchemaObject>,
  required: string[] = [],
  description?: string,
  types: string[] = ['application/json']
): RequestBodyObject => ({
  ...(description && { description }),
  required: true,
  content: Object.fromEntries(
    types.map((type) => [type, { schema: { type: 'object', properties, required } }])
  ),
});

const TAG = {
  etherscan: 'Etherscan-compatible',
  v2Chain: 'Blockscout v2: blocks & transactions',
  v2Addresses: 'Blockscout v2: addresses',
  v2Tokens: 'Blockscout v2: tokens',
  v2Contracts: 'Blockscout v2: smart contracts',
  v2Search: 'Blockscout v2: search, stats & config',
  chain: 'Blocks & transactions',
  addresses: 'Addresses',
  tokens: 'Tokens',
  contracts: 'Contracts',
  stats: 'Network & stats',
  utilities: 'Utilities',
  dex: 'DEX',
  gecko: 'DEX: GeckoTerminal format',
  cmc: 'DEX: CoinMarketCap format',
  llama: 'DEX: DefiLlama format',
  launchpad: 'Token Launchpad',
} as const;

/** The facts of the chain the descriptions use, from the configuration. */
interface ChainFacts {
  explorerName: string;
  explorerDescription: string;
  networkName: string;
  chainId: number;
  currencyName: string;
  symbol: string;
  decimals: number;
  wrappedSymbol: string;
}

function chainFacts(config: OpenApiConfig): ChainFacts {
  const text = (value: unknown, fallback: string) =>
    typeof value === 'string' && value.trim() ? value.trim() : fallback;
  const symbol = text(config.currency?.symbol, 'ETH');
  const chainId = Number(config.network?.chainId);
  const decimals = Number(config.currency?.decimals);
  return {
    explorerName: text(config.explorer?.name, 'Blockchain Explorer'),
    explorerDescription: text(config.explorer?.description, 'Real-time blockchain explorer'),
    networkName: text(config.network?.name, 'Ethereum'),
    chainId: Number.isSafeInteger(chainId) && chainId > 0 ? chainId : 1,
    currencyName: text(config.currency?.name, 'Ethereum'),
    symbol,
    decimals: Number.isInteger(decimals) && decimals >= 0 ? decimals : 18,
    wrappedSymbol: text(config.dex?.wrappedNative?.symbol, `W${symbol}`),
  };
}

function etherscanDescription(): string {
  const modules = Object.entries(ETHERSCAN_ACTIONS).map(
    ([name, actions]) =>
      `- **${name}**: ${Object.entries(actions)
        .map(([action, params]) => (params.length ? `${action} (${params.join(', ')})` : action))
        .join('; ')}`
  );
  return [
    'Selects the action with `module` and `action`; names are compared without regard to case.',
    'Lists page as Etherscan\'s do (`page`, `offset`). Errors come in the envelope: status "0", the reason in `message` and Etherscan\'s error text in `result`. The `proxy` module and the eth_* actions answer in JSON-RPC.',
    '',
    'Actions, with the parameters each reads:',
    ...modules,
  ].join('\n');
}

function etherscanQuery(chain: ChainFacts): ParameterObject[] {
  const names = [
    ...new Set(
      Object.values(ETHERSCAN_ACTIONS).flatMap((actions) =>
        Object.values(actions).flatMap((params): readonly EtherscanParameter[] => params)
      )
    ),
  ];
  return [
    query('module', 'API module', { type: 'string', enum: Object.keys(ETHERSCAN_ACTIONS) }, true),
    query(
      'action',
      'Action of the module (see the list above)',
      { type: 'string', examples: ['txlist', 'getsourcecode', 'eth_blockNumber'] },
      true
    ),
    query(
      'chainid',
      `Chain id; when given it must be this chain's (${chain.chainId}), as in Etherscan's API v2`,
      { type: 'string', examples: [String(chain.chainId)] }
    ),
    ...names.map((name) =>
      query(name, ETHERSCAN_PARAMETERS[name].description, ETHERSCAN_PARAMETERS[name].schema)
    ),
  ];
}

/** Every route under app/api, with the methods it exports. */
function endpoints(chain: ChainFacts): Endpoint[] {
  const coin = `${chain.currencyName} (${chain.symbol})`;
  const verifyBody = {
    module: { type: 'string', enum: ['contract'] },
    action: { type: 'string', enum: Object.keys(ETHERSCAN_POST_ACTIONS.contract) },
    chainid: STRING,
    ...VERIFY_FIELDS,
  } satisfies Record<string, SchemaObject>;

  return [
    // ---- Etherscan / Blockscout RPC-style API
    get('/api', TAG.etherscan, 'Etherscan / Blockscout RPC-style API', {
      description: etherscanDescription(),
      query: etherscanQuery(chain),
      ok: { oneOf: [ref('EtherscanResponse'), ref('JsonRpcResponse')] },
      extensions: { 'x-etherscan-actions': ETHERSCAN_ACTIONS },
    }),
    post('/api', TAG.etherscan, 'Contract verification (Hardhat, Foundry)', {
      description:
        'verifysourcecode submits a contract for verification and answers a GUID (check it with GET `action=checkverifystatus`); verifyproxycontract checks a proxy and its implementation. `module` and `action` may also be given in the query.',
      query: [
        query('module', 'contract', { type: 'string', enum: ['contract'] }),
        query('action', 'The POST action', {
          type: 'string',
          enum: Object.keys(ETHERSCAN_POST_ACTIONS.contract),
        }),
      ],
      body: jsonBody(verifyBody, [], 'The fields of the action', [
        'application/x-www-form-urlencoded',
        'multipart/form-data',
        'application/json',
      ]),
      ok: ref('EtherscanResponse'),
      extensions: { 'x-etherscan-actions': ETHERSCAN_POST_ACTIONS },
    }),

    // ---- Blockscout v2: blocks, transactions, internal transactions, token transfers
    get('/api/v2/main-page/blocks', TAG.v2Chain, 'The newest blocks (home page)', {
      ok: arrayOf(ref('BlockSummary')),
    }),
    get('/api/v2/main-page/transactions', TAG.v2Chain, 'The newest transactions (home page)', {
      ok: arrayOf(ref('TransactionSummary')),
    }),
    get(
      '/api/v2/main-page/indexing-status',
      TAG.v2Chain,
      'How far blocks and internal transactions are indexed',
      {
        ok: object('Indexing progress of blocks and internal transactions'),
      }
    ),
    get('/api/v2/blocks', TAG.v2Chain, 'Blocks, newest first', {
      query: [
        ...V2_PAGING,
        query('type', '`uncle` and `reorg` answer an empty list', {
          type: 'string',
          enum: ['block', 'uncle', 'reorg'],
        }),
      ],
      ok: v2List(ref('BlockSummary')),
    }),
    get('/api/v2/blocks/{numberOrHash}', TAG.v2Chain, 'A block', { ok: ref('BlockSummary') }),
    get('/api/v2/blocks/{numberOrHash}/transactions', TAG.v2Chain, 'Transactions of a block', {
      query: V2_PAGING,
      ok: v2List(ref('TransactionSummary')),
    }),
    get(
      '/api/v2/blocks/{numberOrHash}/internal-transactions',
      TAG.v2Chain,
      'Internal transactions of a block',
      {
        query: V2_PAGING,
        ok: v2List(ref('InternalTransactionSummary')),
      }
    ),
    get(
      '/api/v2/blocks/{numberOrHash}/withdrawals',
      TAG.v2Chain,
      'Beacon withdrawals of a block (read from the node)',
      {
        ok: v2List({ type: 'object' }),
      }
    ),
    get('/api/v2/transactions', TAG.v2Chain, 'Transactions, newest first', {
      query: [
        ...V2_PAGING,
        query('type', '`contract_creation`: only transactions that created a contract', STRING),
      ],
      ok: v2List(ref('TransactionSummary')),
    }),
    get(
      '/api/v2/transactions/stats',
      TAG.v2Chain,
      'Transactions and fees of the last 24 hours, and pending transactions',
      {
        ok: object('Counts and fees'),
      }
    ),
    get(
      '/api/v2/transactions/{hash}',
      TAG.v2Chain,
      'A transaction, with up to 50 of its token transfers',
      {
        ok: ref('TransactionSummary'),
      }
    ),
    get(
      '/api/v2/transactions/{hash}/token-transfers',
      TAG.v2Chain,
      'Token transfers of a transaction',
      {
        ok: v2List(ref('TokenTransferSummary')),
      }
    ),
    get(
      '/api/v2/transactions/{hash}/internal-transactions',
      TAG.v2Chain,
      'Internal transactions of a transaction, in trace order',
      {
        query: V2_PAGING,
        ok: v2List(ref('InternalTransactionSummary')),
      }
    ),
    get(
      '/api/v2/transactions/{hash}/logs',
      TAG.v2Chain,
      "Event logs of a transaction (from the node's receipt)",
      {
        ok: v2List(ref('LogSummary')),
      }
    ),
    get(
      '/api/v2/transactions/{hash}/raw-trace',
      TAG.v2Chain,
      'Call trace of a transaction, asked from the trace source',
      {
        description: 'Parity-style trace frames. 501 when no trace source is configured.',
        ok: arrayOf({ type: 'object' }),
        errors: [501],
      }
    ),
    get('/api/v2/internal-transactions', TAG.v2Chain, 'Internal transactions, newest first', {
      query: V2_PAGING,
      ok: v2List(ref('InternalTransactionSummary')),
    }),
    get('/api/v2/token-transfers', TAG.v2Chain, 'Token transfers, newest first', {
      query: [...V2_PAGING, TOKEN_TYPES],
      ok: v2List(ref('TokenTransferSummary')),
    }),
    get('/api/v2/withdrawals', TAG.v2Chain, 'Beacon withdrawals', {
      description:
        'An empty list on a chain without withdrawals; 501 on a chain with them (they are not indexed).',
      ok: v2List({ type: 'object' }),
      errors: [501],
    }),
    get('/api/v2/withdrawals/counters', TAG.v2Chain, 'Number and sum of beacon withdrawals', {
      ok: object('Counters (null when not indexed)'),
    }),

    // ---- Blockscout v2: addresses
    get('/api/v2/addresses', TAG.v2Addresses, `Addresses holding the most ${chain.symbol}`, {
      description: 'From the balances the richlist job keeps.',
      query: V2_PAGING,
      ok: v2List({ type: 'object' }),
      feature: 'richlist',
    }),
    get('/api/v2/addresses/{address}', TAG.v2Addresses, 'An address: balance, kind and names', {
      ok: object('The address'),
    }),
    get('/api/v2/addresses/{address}/transactions', TAG.v2Addresses, 'Transactions of an address', {
      query: [...V2_PAGING, DIRECTION],
      ok: v2List(ref('TransactionSummary')),
    }),
    get(
      '/api/v2/addresses/{address}/internal-transactions',
      TAG.v2Addresses,
      'Internal transactions of an address',
      {
        query: [...V2_PAGING, DIRECTION],
        ok: v2List(ref('InternalTransactionSummary')),
      }
    ),
    get(
      '/api/v2/addresses/{address}/token-transfers',
      TAG.v2Addresses,
      'Token transfers of an address',
      {
        query: [...V2_PAGING, DIRECTION, TOKEN_TYPES, query('token', 'Only this token', ADDRESS)],
        ok: v2List(ref('TokenTransferSummary')),
      }
    ),
    get(
      '/api/v2/addresses/{address}/tokens',
      TAG.v2Addresses,
      'Tokens an address holds, largest balance first',
      {
        query: [...V2_PAGING, TOKEN_TYPES],
        ok: v2List({ type: 'object' }),
      }
    ),
    get(
      '/api/v2/addresses/{address}/token-balances',
      TAG.v2Addresses,
      'Token balances of an address (one row per token, per token id for ERC-1155)',
      {
        ok: arrayOf({
          type: 'object',
          properties: { token: ref('TokenSummary'), token_id: NULLABLE_STRING, value: STRING },
        }),
      }
    ),
    get('/api/v2/addresses/{address}/nft', TAG.v2Addresses, 'NFTs an address holds', {
      query: [...V2_PAGING, TOKEN_TYPES],
      ok: v2List({ type: 'object' }),
    }),
    get(
      '/api/v2/addresses/{address}/nft/collections',
      TAG.v2Addresses,
      'NFTs an address holds, by collection',
      {
        query: [...V2_PAGING, TOKEN_TYPES],
        ok: v2List({ type: 'object' }),
      }
    ),
    get('/api/v2/addresses/{address}/logs', TAG.v2Addresses, 'Event logs an address emitted', {
      query: [...V2_PAGING, query('topic', 'Only logs with this topic', HASH)],
      ok: v2List(ref('LogSummary')),
    }),
    get(
      '/api/v2/addresses/{address}/counters',
      TAG.v2Addresses,
      'Transaction, token transfer, gas and mined block counts',
      {
        ok: object('Counters'),
      }
    ),
    get(
      '/api/v2/addresses/{address}/tabs-counters',
      TAG.v2Addresses,
      'Item counts of the address tabs (capped at 51)',
      {
        ok: object('Counters; null for what is not indexed'),
      }
    ),
    get(
      '/api/v2/addresses/{address}/blocks-validated',
      TAG.v2Addresses,
      'Blocks the address mined',
      {
        query: V2_PAGING,
        ok: v2List(ref('BlockSummary')),
      }
    ),
    get(
      '/api/v2/addresses/{address}/coin-balance-history',
      TAG.v2Addresses,
      `${chain.symbol} balance after each change (asked from the node)`,
      {
        query: V2_PAGING,
        ok: v2List({ type: 'object' }),
      }
    ),
    get(
      '/api/v2/addresses/{address}/coin-balance-history-by-day',
      TAG.v2Addresses,
      `${chain.symbol} balance at the end of each UTC day`,
      {
        query: [
          query('days', 'Number of days', {
            type: 'integer',
            minimum: 1,
            maximum: 90,
            default: 10,
          }),
        ],
        ok: {
          type: 'object',
          properties: { days: { type: 'integer' }, items: arrayOf({ type: 'object' }) },
        },
      }
    ),
    get(
      '/api/v2/addresses/{address}/withdrawals',
      TAG.v2Addresses,
      'Beacon withdrawals to an address',
      {
        ok: v2List({ type: 'object' }),
        errors: [501],
      }
    ),

    // ---- Blockscout v2: tokens
    get('/api/v2/tokens', TAG.v2Tokens, 'Tokens by number of holders', {
      query: [...V2_PAGING, query('q', 'Address, or the start of the name or symbol'), TOKEN_TYPES],
      ok: v2List(ref('TokenSummary')),
    }),
    get('/api/v2/tokens/{address}', TAG.v2Tokens, 'A token', { ok: ref('TokenSummary') }),
    get('/api/v2/tokens/{address}/holders', TAG.v2Tokens, 'Holders of a token by balance', {
      query: V2_PAGING,
      ok: v2List({ type: 'object' }),
    }),
    get('/api/v2/tokens/{address}/transfers', TAG.v2Tokens, 'Transfers of a token, newest first', {
      query: V2_PAGING,
      ok: v2List(ref('TokenTransferSummary')),
    }),
    get(
      '/api/v2/tokens/{address}/counters',
      TAG.v2Tokens,
      'Holder and transfer counts of a token',
      {
        ok: object('Counters'),
      }
    ),
    get(
      '/api/v2/tokens/{address}/instances',
      TAG.v2Tokens,
      'NFTs of a collection with their owners',
      {
        query: V2_PAGING,
        ok: v2List({ type: 'object' }),
      }
    ),
    get('/api/v2/tokens/{address}/instances/{id}', TAG.v2Tokens, 'One NFT, with its metadata', {
      ok: object('The NFT'),
    }),
    get('/api/v2/tokens/{address}/instances/{id}/transfers', TAG.v2Tokens, 'Transfers of one NFT', {
      query: V2_PAGING,
      ok: v2List(ref('TokenTransferSummary')),
    }),
    get(
      '/api/v2/tokens/{address}/instances/{id}/transfers-count',
      TAG.v2Tokens,
      'Number of transfers of one NFT',
      {
        ok: object('Count'),
      }
    ),
    get('/api/v2/tokens/{address}/instances/{id}/holders', TAG.v2Tokens, 'Holders of one NFT', {
      query: V2_PAGING,
      ok: v2List({ type: 'object' }),
    }),

    // ---- Blockscout v2: smart contracts
    get('/api/v2/smart-contracts', TAG.v2Contracts, 'Verified contracts, newest first', {
      query: [...V2_PAGING, query('q', 'Start of the contract name')],
      ok: v2List({ type: 'object' }),
    }),
    get(
      '/api/v2/smart-contracts/counters',
      TAG.v2Contracts,
      'Numbers of contracts and verified contracts',
      {
        ok: object('Counters'),
      }
    ),
    get(
      '/api/v2/smart-contracts/verification/config',
      TAG.v2Contracts,
      'Compilers, EVM versions and licenses for verification',
      {
        ok: object('Verification options'),
      }
    ),
    get(
      '/api/v2/smart-contracts/{address}',
      TAG.v2Contracts,
      'A contract: code, and its source and ABI when verified',
      {
        description:
          'With a Sourcify server in config.json (`sourcify.url`), a contract this explorer has not verified is also looked up there (`is_verified_via_sourcify`).',
        ok: object('The contract'),
      }
    ),
    post(
      '/api/v2/smart-contracts/{address}/verification/via/flattened-code',
      TAG.v2Contracts,
      'Verify a contract from one source file',
      {
        body: jsonBody(
          {
            compiler_version: STRING,
            source_code: STRING,
            contract_name: STRING,
            is_optimization_enabled: { type: ['boolean', 'string'] },
            optimization_runs: { type: ['integer', 'string'] },
            evm_version: STRING,
            license_type: STRING,
          },
          ['source_code'],
          undefined,
          ['application/json', 'multipart/form-data']
        ),
        ok: {
          type: 'object',
          description: '"Smart-contract verification started" when the code matched',
          properties: { message: STRING },
          required: ['message'],
        },
        errors: [502, 503],
      }
    ),
    post(
      '/api/v2/smart-contracts/{address}/verification/via/standard-input',
      TAG.v2Contracts,
      'Verify a contract from a standard JSON input',
      {
        body: jsonBody(
          {
            standard_input: { type: 'string', description: 'The standard JSON input as text' },
            files: {
              type: 'string',
              description: 'The standard JSON input as text, or as an uploaded file (files[0])',
            },
            contract_name: { type: 'string', description: '"path/File.sol:Name"' },
            compiler_version: STRING,
            license_type: STRING,
          },
          ['contract_name'],
          undefined,
          ['application/json', 'multipart/form-data']
        ),
        ok: {
          type: 'object',
          description: '"Smart-contract verification started" when the code matched',
          properties: { message: STRING },
          required: ['message'],
        },
        errors: [502, 503],
      }
    ),

    // ---- Blockscout v2: search, stats, config, health
    get('/api/v2/search', TAG.v2Search, 'Search', {
      query: [SEARCH],
      ok: v2List({ type: 'object' }),
    }),
    get('/api/v2/search/quick', TAG.v2Search, 'Search (the results as a plain list)', {
      query: [SEARCH],
      ok: arrayOf({ type: 'object' }),
    }),
    get(
      '/api/v2/search/check-redirect',
      TAG.v2Search,
      'Whether a query names one address, transaction or block',
      {
        query: [SEARCH],
        ok: object('`redirect`, `type` and `parameter`'),
      }
    ),
    get('/api/v2/stats', TAG.v2Search, 'Chain statistics', { ok: object('Statistics') }),
    get('/api/v2/stats/charts/transactions', TAG.v2Search, 'Transactions per day', {
      ok: object('Chart data'),
    }),
    get('/api/v2/stats/charts/market', TAG.v2Search, `${chain.symbol} price history`, {
      ok: object('Chart data'),
    }),
    get('/api/v2/config/backend-version', TAG.v2Search, 'Version of the explorer', {
      ok: { type: 'object', properties: { backend_version: STRING } },
    }),
    get('/api/v2/config/json-rpc-url', TAG.v2Search, 'Public JSON-RPC URL of the chain', {
      ok: { type: 'object', properties: { json_rpc_url: NULLABLE_STRING } },
    }),
    get(
      '/api/health',
      TAG.v2Search,
      'Health: the node answers and the newest stored block is recent',
      {
        description: "200 when healthy, 503 when not (the reason in `error`). Blockscout's format.",
        ok: ref('HealthStatus'),
        errors: [503],
      }
    ),

    // ---- The explorer's own API: blocks and transactions
    get('/api/blocks', TAG.chain, 'Blocks, newest first', { query: PAGING, ok: object('Blocks') }),
    get('/api/block/{number}', TAG.chain, 'A block and its transactions', {
      ok: object('The block'),
    }),
    get('/api/transactions', TAG.chain, 'Transactions, newest first', {
      query: PAGING,
      ok: object('Transactions'),
    }),
    get('/api/transactions/pending', TAG.chain, "Pending transactions in the node's pool", {
      ok: object('Pending transactions'),
    }),
    get(
      '/api/tx/{hash}',
      TAG.chain,
      'A transaction, with its decoded input, logs and token transfers',
      {
        ok: object('The transaction'),
      }
    ),
    get('/api/realtime', TAG.chain, 'The newest blocks and transactions (live home page)', {
      ok: object('Newest blocks and transactions'),
    }),
    get('/api/blockheight', TAG.chain, 'Current block height of the node', {
      ok: {
        type: 'object',
        properties: { blockHeight: DECIMAL, timestamp: { type: 'integer' } },
        required: ['blockHeight', 'timestamp'],
      },
    }),
    get('/api/search/blocks-by-miner', TAG.chain, 'Blocks mined by an address', {
      query: [query('miner', 'Miner address', ADDRESS, true)],
      ok: object('Blocks'),
    }),

    // ---- addresses
    get(
      '/api/address/{address}',
      TAG.addresses,
      `An address: ${chain.symbol} balance, counts and kind`,
      {
        ok: object('The address'),
      }
    ),
    get('/api/address/{address}/transactions', TAG.addresses, 'Transactions of an address', {
      query: PAGING,
      ok: object('Transactions'),
    }),
    get('/api/address/{address}/tokens', TAG.addresses, 'Tokens an address holds', {
      ok: object('Tokens'),
    }),
    get('/api/address/{address}/mining', TAG.addresses, 'Blocks an address mined and its rewards', {
      query: PAGING,
      ok: object('Mining statistics'),
    }),
    get(
      '/api/address/{address}/type',
      TAG.addresses,
      'Whether an address is a token, a contract or a wallet',
      {
        ok: {
          type: 'object',
          properties: { type: { type: 'string', enum: ['token', 'contract', 'wallet'] } },
        },
      }
    ),
    get(
      '/api/address/{address}/export',
      TAG.addresses,
      'Transactions or token transfers as CSV (Etherscan layout, at most 5000 rows)',
      {
        query: [
          query('type', 'What to export', {
            type: 'string',
            enum: ['txs', 'tokentxs'],
            default: 'txs',
          }),
          query('startblock', 'First block', DECIMAL),
          query('endblock', 'Last block', DECIMAL),
        ],
        okResponse: {
          description: 'CSV file (UTF-8 with BOM)',
          content: { 'text/csv': { schema: STRING } },
        },
        errors: [503],
      }
    ),
    get(
      '/api/address/{address}/approvals',
      TAG.addresses,
      'ERC-20 allowances the address has granted and not revoked',
      {
        query: [
          query('refresh', '`1`: read again instead of the 10-minute cache', {
            type: 'string',
            enum: ['1'],
          }),
        ],
        ok: object('Approvals'),
      }
    ),
    get('/api/richlist', TAG.addresses, `Addresses holding the most ${chain.symbol}`, {
      query: PAGING,
      ok: object('Accounts'),
    }),
    post('/api/richlist', TAG.addresses, 'Addresses holding the most coins (DataTables request)', {
      body: jsonBody({
        draw: { type: ['integer', 'string'] },
        start: { type: ['integer', 'string'] },
        length: { type: ['integer', 'string'] },
        order: arrayOf({
          type: 'object',
          properties: {
            column: { type: ['integer', 'string'] },
            dir: { type: 'string', enum: ['asc', 'desc'] },
          },
        }),
        recordsTotal: { type: 'integer' },
      }),
      ok: object('DataTables answer'),
    }),

    // ---- tokens
    get('/api/tokens', TAG.tokens, `Tokens by number of holders, with ${chain.symbol} first`, {
      query: [
        ...PAGING,
        query('type', '`vrc20`: the coin and fungible tokens; `nft`: NFT collections', {
          type: 'string',
          enum: ['vrc20', 'nft'],
        }),
      ],
      ok: object('Tokens'),
    }),
    get('/api/tokens/{address}', TAG.tokens, 'A token with a page of its holders and transfers', {
      description:
        'For an NFT collection also a page of its items. With `tokenId`: one NFT (metadata, owner, transfers).',
      query: [
        query('tokenId', 'One NFT of the collection (decimal)', DECIMAL),
        ...['holders', 'transfers', 'nfts'].flatMap((list) => [
          query(`${list}Page`, `Page of the ${list}`, { type: 'integer', minimum: 1 }),
          query(`${list}Limit`, `Items per page of the ${list}`, { type: 'integer', minimum: 1 }),
        ]),
      ],
      ok: object('The token'),
    }),
    get('/api/tokens/{address}/balance', TAG.tokens, "A holder's balance, share and rank", {
      query: [query('wallet', 'Holder address', ADDRESS, true)],
      ok: object('The balance'),
    }),

    // ---- contracts
    get('/api/contracts', TAG.contracts, 'Contracts', {
      query: [
        ...PAGING,
        query('verified', 'Only verified (`true`) or unverified (`false`) contracts', {
          type: 'string',
          enum: ['true', 'false'],
        }),
        query('type', 'Kind of contract', {
          type: 'string',
          enum: ['all', 'Contract', 'VRC-20', 'VRC-721', 'VRC-1155'],
        }),
        query('search', 'Name, symbol or address'),
      ],
      ok: object('Contracts'),
    }),
    get('/api/contract/{address}', TAG.contracts, 'A contract and its verification', {
      ok: object('The contract'),
    }),
    get('/api/contract/status/{address}', TAG.contracts, 'Whether a contract is verified', {
      ok: object('Verification status'),
    }),
    get(
      '/api/contract/compiler-versions',
      TAG.contracts,
      'Solidity releases verification accepts, newest first',
      {
        ok: object('Compiler versions'),
      }
    ),
    post(
      '/api/contract/verify',
      TAG.contracts,
      'Verify a contract (source file or standard JSON input)',
      {
        body: jsonBody(
          {
            address: ADDRESS,
            sourceCode: { type: 'string', description: 'One source file' },
            standardJsonInput: { type: 'string', description: 'The standard JSON input as text' },
            compilerVersion: STRING,
            contractName: STRING,
            optimization: { type: 'boolean' },
            optimizationRuns: { type: 'integer', default: 200 },
            evmVersion: STRING,
          },
          ['address', 'compilerVersion'],
          '`sourceCode` or `standardJsonInput` is required'
        ),
        ok: object('The outcome of the verification'),
        errors: [404, 409, 502, 503],
      }
    ),
    get(
      '/api/contract/interact',
      TAG.contracts,
      'Basic information about a contract; with `abi`, its functions',
      {
        query: [
          query('address', 'Contract address', ADDRESS, true),
          query('abi', 'ABI of the contract (JSON)'),
        ],
        ok: object('The contract'),
        errors: [404],
      }
    ),
    post('/api/contract/interact', TAG.contracts, 'Call a read-only function from a fixed list', {
      description:
        'Allowed: name, symbol, decimals, totalSupply, balanceOf, allowance, owner, tokenURI, ownerOf and other common getters. Integers come back as decimal strings.',
      body: jsonBody(
        {
          contractAddress: ADDRESS,
          abi: arrayOf({ type: 'object' }),
          method: STRING,
          params: arrayOf({}),
          from: ADDRESS,
        },
        ['contractAddress', 'method']
      ),
      ok: object('The result'),
      errors: [403],
    }),
    post('/api/compile', TAG.contracts, 'Stored verification data of a contract', {
      description:
        '`action: "find"` reads the stored record; `compile` is a stub that answers `valid: false`. Nothing is compiled. An unknown action is answered with 200 and `error`.',
      body: jsonBody({ addr: ADDRESS, action: { type: 'string', enum: ['find', 'compile'] } }, [
        'addr',
        'action',
      ]),
      ok: object('The stored record'),
      noBadRequest: true,
    }),

    // ---- network and stats
    get('/api/stats', TAG.stats, 'Network statistics (block time, hashrate, difficulty, counts)', {
      query: [
        query('enhanced', '`true` adds the gas price with its unit', {
          type: 'string',
          enum: ['true'],
        }),
      ],
      ok: object('Statistics; null for figures that are not known'),
    }),
    get('/api/stats/gas', TAG.stats, 'Gas prices: percentiles of recent transactions', {
      ok: object('Gas price tiers'),
    }),
    get('/api/stats/daily', TAG.stats, 'Transactions, blocks and gas per UTC day', {
      query: [
        query('period', 'Days covered', {
          type: 'string',
          enum: ['7d', '30d', '90d'],
          default: '7d',
        }),
      ],
      ok: object('Daily statistics'),
    }),
    get('/api/network/node', TAG.stats, 'The node: client, chain id, peers, sync state', {
      ok: object('Node information; null for what the node did not answer'),
    }),
    get('/api/total_supply', TAG.stats, `Total supply of ${coin}`, {
      description:
        'Plain text in whole coins (CoinGecko / CoinMarketCap format); `debug=true` answers JSON with the parts.',
      query: [query('debug', '`true`: JSON with the parts', { type: 'string', enum: ['true'] })],
      okResponse: supplyResponse('Total supply'),
    }),
    get('/api/circulating_supply', TAG.stats, `Circulating supply of ${coin}`, {
      description:
        'Plain text in whole coins (CoinGecko / CoinMarketCap format); `debug=true` answers JSON with the parts.',
      query: [query('debug', '`true`: JSON with the parts', { type: 'string', enum: ['true'] })],
      okResponse: supplyResponse('Circulating supply'),
    }),

    // ---- utilities
    get('/api/openapi', TAG.utilities, 'This document (OpenAPI 3.1)', {
      ok: {
        type: 'object',
        properties: { openapi: { type: 'string', const: '3.1.0' } },
        required: ['openapi', 'info', 'paths'],
      },
    }),
    get(
      '/api/config/client',
      TAG.utilities,
      'Public settings the pages use: chain, coin, features',
      {
        ok: object('Settings'),
      }
    ),
    get('/api/config', TAG.utilities, 'Explorer name and known miners', { ok: object('Settings') }),
    post(
      '/api/web3relay',
      TAG.utilities,
      'Node reads for the pages: a transaction, an address, or a block',
      {
        description:
          'A malformed request is a 400 with `error: true` and a `message`. What the node does not know is answered with 200 and `error: true`. Amounts of the coin (`value`, `balance`, `gasPriceEther`, `txFee`) are in whole coins, `gasPriceGwei` in gwei; other quantities are decimal strings. A figure the stored transaction does not hold as a number is null, and so are the `confirmations` of a transaction while the node does not give its head.',
        body: {
          required: true,
          content: {
            'application/json': {
              schema: {
                oneOf: [
                  { type: 'object', properties: { tx: HASH }, required: ['tx'] },
                  {
                    type: 'object',
                    properties: {
                      addr: ADDRESS,
                      options: arrayOf({ type: 'string', enum: ['balance', 'count', 'bytecode'] }),
                    },
                    required: ['addr', 'options'],
                  },
                  {
                    type: 'object',
                    properties: { block: { type: ['integer', 'string'] } },
                    required: ['block'],
                  },
                ],
              },
            },
          },
        },
        ok: object('What the node answered'),
      }
    ),

    // ---- DEX (on with `dex.enabled`)
    get('/api/dex/config', TAG.dex, 'DEX contracts and tokens', {
      query: [
        query('refresh', '`true`: read the contracts again', { type: 'string', enum: ['true'] }),
      ],
      ok: object('DEX configuration'),
    }),
    get('/api/dex/pairs', TAG.dex, 'Trading pairs with their reserves and prices', {
      ok: json('Pairs'),
    }),
    get('/api/dex/tokens', TAG.dex, 'Tokens traded on the DEX', { ok: json('Tokens') }),
    get('/api/dex/pools/{address}', TAG.dex, 'A pool: reserves, price, liquidity and volume', {
      ok: object('The pool'),
    }),
    get('/api/dex/chart/{pair}', TAG.dex, 'Price candles of a pair', {
      query: [
        query('timeframe', 'Candle length', {
          type: 'string',
          enum: ['15m', '1h', '4h', '1d', '1w'],
          default: '1h',
        }),
        query('count', 'Number of candles', {
          type: 'integer',
          minimum: 1,
          maximum: 500,
          default: 100,
        }),
      ],
      ok: object('Candles and the 24-hour change'),
    }),
    get(
      '/api/dex/external-price',
      TAG.dex,
      `${chain.symbol} price with its source, and the DEX's TVL`,
      {
        ok: object('Price'),
      }
    ),
    get('/api/dex/stats', TAG.dex, 'DEX totals: liquidity, volume, pairs', {
      ok: object('Totals'),
    }),
    get('/api/dex/farms', TAG.dex, 'Farms and their reward APR', { ok: object('Farms') }),

    get(
      '/api/dex/geckoterminal/info',
      TAG.gecko,
      'The DEX and the chain (GeckoTerminal integration)',
      {
        ok: json('DEX information'),
      }
    ),
    get('/api/dex/geckoterminal/networks', TAG.gecko, 'The network', {
      ok: ref('JsonApiDocument'),
    }),
    get('/api/dex/geckoterminal/dexes', TAG.gecko, 'The DEX', { ok: ref('JsonApiDocument') }),
    get('/api/dex/geckoterminal/pools', TAG.gecko, 'Pools', { ok: ref('JsonApiDocument') }),
    get('/api/dex/geckoterminal/pool/{address}', TAG.gecko, 'A pool', {
      ok: ref('JsonApiDocument'),
    }),
    get('/api/dex/geckoterminal/token/{address}', TAG.gecko, 'A token and its price', {
      ok: ref('JsonApiDocument'),
    }),
    get('/api/dex/geckoterminal/ohlcv/{pool}', TAG.gecko, 'Price candles of a pool', {
      query: [
        query('timeframe', 'Candle unit', {
          type: 'string',
          enum: ['minute', 'hour', 'day'],
          default: 'hour',
        }),
        query('aggregate', 'Units per candle', {
          type: 'integer',
          minimum: 1,
          maximum: 60,
          default: 1,
        }),
        query('limit', 'Number of candles', {
          type: 'integer',
          minimum: 1,
          maximum: 1000,
          default: 100,
        }),
        query('currency', 'Price in USD or in the other token', {
          type: 'string',
          enum: ['usd', 'token'],
          default: 'usd',
        }),
        query('token', 'Candles of the base or the quote token', {
          type: 'string',
          enum: ['base', 'quote'],
          default: 'base',
        }),
      ],
      ok: ref('JsonApiDocument'),
    }),
    get('/api/dex/geckoterminal/trades/{pool}', TAG.gecko, 'Trades of a pool, newest first', {
      query: [
        query('limit', 'Number of trades', {
          type: 'integer',
          minimum: 1,
          maximum: 300,
          default: 50,
        }),
        query('trade_volume_in_usd_greater_than', 'Only trades above this USD value', {
          type: 'number',
          minimum: 0,
        }),
      ],
      ok: ref('JsonApiDocument'),
    }),
    get('/api/dex/geckoterminal/simple/price', TAG.gecko, 'USD prices of tokens', {
      query: [query('addresses', 'Up to 30 token addresses, separated by commas', STRING, true)],
      ok: object('Prices by address'),
    }),
    get('/api/dex/geckoterminal/trending_pools', TAG.gecko, 'Pools with the most trades', {
      query: [query('page', 'Page', { type: 'integer', minimum: 1, maximum: 100, default: 1 })],
      ok: ref('JsonApiDocument'),
    }),
    get('/api/dex/geckoterminal/new_pools', TAG.gecko, 'Newest pools', {
      query: [query('page', 'Page', { type: 'integer', minimum: 1, maximum: 100, default: 1 })],
      ok: ref('JsonApiDocument'),
    }),
    get(
      '/api/dex/geckoterminal/search/pools',
      TAG.gecko,
      'Pools by token name, symbol or address',
      {
        query: [
          query('query', 'Search text (2 to 100 characters)', STRING, true),
          query('page', 'Page', { type: 'integer', minimum: 1, maximum: 100, default: 1 }),
        ],
        ok: ref('JsonApiDocument'),
      }
    ),

    get('/api/dex/cmc/summary', TAG.cmc, 'Summary of every pair', { ok: json('Pairs') }),
    get('/api/dex/cmc/ticker', TAG.cmc, 'Price and 24-hour volume of every pair', {
      ok: json('Tickers'),
    }),
    get('/api/dex/cmc/assets', TAG.cmc, 'Listed assets', { ok: json('Assets') }),
    get('/api/dex/cmc/orderbook/{pair}', TAG.cmc, 'Order book derived from the pool', {
      ok: object('Bids and asks'),
    }),
    get('/api/dex/cmc/trades/{pair}', TAG.cmc, 'Recent trades of a pair', { ok: json('Trades') }),

    get('/api/dex/defillama', TAG.llama, 'The protocol with its TVL', { ok: object('Protocol') }),
    get('/api/dex/defillama/tvl', TAG.llama, 'TVL in USD (a plain number)', {
      ok: { type: 'number' },
    }),
    get('/api/dex/defillama/pools', TAG.llama, 'Pools in the yields format', {
      ok: object('Pools'),
    }),
    get('/api/dex/defillama/prices', TAG.llama, 'Token prices with their confidence', {
      ok: object('Prices'),
    }),
    get('/api/dex/defillama/protocol', TAG.llama, 'Protocol description', {
      ok: object('Protocol'),
    }),
    get('/api/dex/defillama/historical', TAG.llama, 'TVL of the last 30 days', {
      ok: json('TVL history'),
    }),

    // ---- Token Launchpad (on with `launchpad.enabled`)
    post(
      '/api/launchpad/register',
      TAG.launchpad,
      'Register a token the Launchpad factory created',
      {
        description:
          'Only the address is read: everything stored comes from the chain. 404 when no Launchpad factory created the token.',
        body: jsonBody({ tokenAddress: ADDRESS }, ['tokenAddress']),
        ok: object('The registered token'),
        errors: [404, 503],
      }
    ),
    get(
      '/api/launchpad/sync',
      TAG.launchpad,
      'When the factory tokens were last synced, and the result',
      {
        ok: object('Sync status'),
      }
    ),
    post(
      '/api/launchpad/sync',
      TAG.launchpad,
      'Sync the factory tokens now (at most once a minute)',
      {
        ok: object('Sync result'),
        errors: [503],
      }
    ),
  ];
}

/** The answer of the supply endpoints: plain text, or JSON with `debug=true`. */
function supplyResponse(what: string): ResponseObject {
  return {
    description: `${what} in whole coins`,
    content: {
      'text/plain': { schema: { type: 'string', examples: ['1000000'] } },
      'application/json': { schema: object('With `debug=true`: the supply and its parts') },
    },
  };
}

// ============================================
// The document
// ============================================

const ERROR_SCHEMA: Record<Exclude<Family, 'etherscan'>, string> = {
  v2: 'V2Error',
  rest: 'ErrorResponse',
  jsonapi: 'JsonApiError',
};

const ERROR_TEXT: Record<number, string> = {
  400: 'Invalid parameter or request body',
  403: 'Not allowed',
  404: 'Not found',
  409: 'Already verified',
  429: 'Rate limit exceeded: try again after Retry-After seconds',
  500: 'Internal error',
  501: 'Not available on this chain or with this configuration',
  502: 'The node did not answer',
  503: 'Unavailable: the node or the compiler queue cannot take the request now',
};

function familyOf(path: string): Family {
  if (path === '/api') return 'etherscan';
  if (path.startsWith('/api/v2/') || path === '/api/health') return 'v2';
  if (path.startsWith('/api/dex/geckoterminal/')) return 'jsonapi';
  return 'rest';
}

function errorResponse(status: number, family: Family): ResponseObject {
  const schema = family === 'etherscan' ? ref('EtherscanResponse') : ref(ERROR_SCHEMA[family]);
  return {
    description: ERROR_TEXT[status] ?? 'Error',
    ...(status === 429 && {
      headers: {
        'Retry-After': { description: 'Seconds to wait', schema: { type: 'integer' } },
      },
    }),
    content: { 'application/json': { schema } },
  };
}

function operationId(method: HttpMethod, path: string): string {
  const words = path.split(/[^A-Za-z0-9]+/).filter(Boolean);
  return method + words.map((word) => word[0].toUpperCase() + word.slice(1)).join('');
}

function operation(endpoint: Endpoint): OperationObject {
  const family = familyOf(endpoint.path);
  const pathParameters = [...endpoint.path.matchAll(/\{([^}]+)\}/g)].map(([, name]) => {
    const known = PATH_PARAMETERS[name];
    if (!known) throw new Error(`No description of the path parameter {${name}}`);
    return { name, in: 'path', required: true, ...known } satisfies ParameterObject;
  });
  const parameters = [...pathParameters, ...(endpoint.query ?? [])];

  const responses: Record<string, ResponseObject> = {
    '200': endpoint.okResponse ?? {
      description: 'OK',
      content: { 'application/json': { schema: endpoint.ok ?? json('The answer') } },
    },
  };
  // the Etherscan format answers its errors with 200 and status "0"
  const statuses =
    family === 'etherscan'
      ? [429]
      : [
          ...((parameters.length > 0 || endpoint.body) && !endpoint.noBadRequest ? [400] : []),
          ...(pathParameters.length > 0 ? [404] : []),
          429,
          500,
          ...(endpoint.errors ?? []),
        ];
  for (const status of [...new Set(statuses)].sort((a, b) => a - b)) {
    responses[String(status)] = errorResponse(status, family);
  }

  return {
    tags: [endpoint.tag],
    summary: endpoint.summary,
    ...(endpoint.description && { description: endpoint.description }),
    operationId: operationId(endpoint.method, endpoint.path),
    ...(parameters.length > 0 && { parameters }),
    ...(endpoint.body && { requestBody: endpoint.body }),
    responses,
    ...endpoint.extensions,
  };
}

/** An http(s) URL's origin, or a path, from a given or configured value; null for others. */
function serverUrlFrom(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.startsWith('/') && !text.startsWith('//')) return text.replace(/\/+$/, '') || '/';
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

const TAG_DESCRIPTIONS: Record<string, (chain: ChainFacts) => string> = {
  [TAG.etherscan]: () =>
    'The Etherscan / Blockscout RPC-style API (`/api?module=…&action=…`), with contract verification for Hardhat and Foundry.',
  [TAG.v2Chain]: () =>
    'Blockscout API v2: blocks, transactions, internal transactions and token transfers.',
  [TAG.v2Addresses]: () => 'Blockscout API v2: addresses.',
  [TAG.v2Tokens]: () => 'Blockscout API v2: tokens and NFTs.',
  [TAG.v2Contracts]: () => 'Blockscout API v2: smart contracts and their verification.',
  [TAG.v2Search]: () => 'Blockscout API v2: search, statistics, configuration and health.',
  [TAG.chain]: () => "The explorer's own API: blocks and transactions.",
  [TAG.addresses]: (chain) => `The explorer's own API: addresses and their ${chain.symbol}.`,
  [TAG.tokens]: () => "The explorer's own API: tokens.",
  [TAG.contracts]: () => "The explorer's own API: contracts and their verification.",
  [TAG.stats]: (chain) => `Network statistics, the node, and the supply of ${chain.symbol}.`,
  [TAG.utilities]: () => 'Settings, this document, and node reads for the pages.',
  [TAG.dex]: (chain) =>
    `The DEX: pairs, pools, prices and farms. Prices come from the DEX's own pools (${chain.symbol} through ${chain.wrappedSymbol}).`,
  [TAG.gecko]: () => 'DEX data in the GeckoTerminal API format.',
  [TAG.cmc]: () => 'DEX data in the CoinMarketCap DEX API format.',
  [TAG.llama]: () => 'DEX data in the DefiLlama formats.',
  [TAG.launchpad]: () => 'Tokens created by the Token Launchpad factory.',
};

function infoDescription(chain: ChainFacts, features: Features): string {
  const families = [
    '- `/api?module=…&action=…`: the Etherscan / Blockscout RPC-style API, with contract verification for Hardhat and Foundry',
    '- `/api/v2/…`: the Blockscout API v2',
    "- `/api/…`: the explorer's own API, which its pages use",
    ...(features.dex
      ? ['- `/api/dex/…`: the DEX, also in the GeckoTerminal, CoinMarketCap and DefiLlama formats']
      : []),
    ...(features.launchpad ? ['- `/api/launchpad/…`: the Token Launchpad'] : []),
  ];
  return [
    chain.explorerDescription,
    '',
    `The API of ${chain.explorerName}, a block explorer for ${chain.networkName} (chain id ${chain.chainId}). In the Etherscan-compatible and Blockscout v2 APIs, amounts of the coin, ${chain.currencyName} (${chain.symbol}), are integers in its smallest unit: 1 ${chain.symbol} = 10^${chain.decimals} of them.`,
    '',
    ...families,
    '',
    'Requests are rate-limited per client IP (100 a minute for most routes, fewer for verification and other heavy requests); over the limit the answer is 429 with Retry-After.',
  ].join('\n');
}

/**
 * The OpenAPI 3.1 document of this explorer's API, for the given or the configured chain and
 * optional parts.
 */
export function buildOpenApiSpec(options: OpenApiOptions = {}): OpenApiDocument {
  const config = options.config ?? readConfig();
  const features = options.features ?? resolveFeatures(config);
  const chain = chainFacts(config);

  const included = endpoints(chain).filter((endpoint) => {
    const feature = featureOfPath(endpoint.path) ?? endpoint.feature;
    return !feature || features[feature];
  });

  const paths: Record<string, PathItemObject> = {};
  for (const endpoint of included) {
    const item = (paths[endpoint.path] ??= {});
    item[endpoint.method] = operation(endpoint);
  }

  const usedTags = new Set(included.map((endpoint) => endpoint.tag));
  const tags = Object.values(TAG)
    .filter((name) => usedTags.has(name))
    .map((name) => ({ name, description: TAG_DESCRIPTIONS[name](chain) }));

  return {
    openapi: '3.1.0',
    info: {
      title: `${chain.explorerName} API`,
      version: packageJson.version,
      description: infoDescription(chain, features),
    },
    servers: [
      {
        url:
          serverUrlFrom(options.serverUrl) ??
          serverUrlFrom(config.explorer?.url) ??
          serverUrlFrom(config.network?.explorer) ??
          '/',
        description: chain.explorerName,
      },
    ],
    tags,
    paths,
    components: { schemas: SCHEMAS },
    'x-chain': {
      name: chain.networkName,
      chainId: chain.chainId,
      currency: { name: chain.currencyName, symbol: chain.symbol, decimals: chain.decimals },
    },
  };
}
