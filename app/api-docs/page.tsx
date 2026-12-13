'use client';

import { useState, useEffect } from 'react';
import Link from '@/components/Link';
import {
  DocumentTextIcon,
  CubeIcon,
  ArrowsRightLeftIcon,
  WalletIcon,
  CircleStackIcon,
  CurrencyDollarIcon,
  ChartBarIcon,
  CodeBracketIcon,
  MagnifyingGlassIcon,
  ClipboardDocumentIcon,
  CheckIcon,
  ShieldCheckIcon,
  ArrowTopRightOnSquareIcon,
  ArrowDownTrayIcon,
  RocketLaunchIcon,
  ServerIcon,
  GlobeAltIcon,
} from '@heroicons/react/24/outline';

interface ApiEndpoint {
  method: 'GET' | 'POST';
  path: string;
  description: string;
  params?: string[];
  response?: string;
  example?: string;
  sampleUrl?: string;
}

interface ApiCategory {
  name: string;
  icon: React.ReactNode;
  description: string;
  badge?: string;
  endpoints: ApiEndpoint[];
}

const apiCategories: ApiCategory[] = [
  {
    name: 'Contract Verification (Hardhat/Foundry)',
    icon: <ShieldCheckIcon className="w-6 h-6" />,
    description:
      'Etherscan-compatible API for contract verification. Works with Hardhat, Foundry, and other tools.',
    badge: 'Recommended',
    endpoints: [
      {
        method: 'POST',
        path: '/api?module=contract&action=verifysourcecode',
        description: 'Submit contract for verification',
        params: [
          'contractaddress (required) - Contract address',
          'sourceCode (required) - Source code or Standard JSON Input',
          'codeformat (optional) - "solidity-single-file" or "solidity-standard-json-input"',
          'contractname (required) - Contract name (e.g., "MyContract" or "contracts/MyContract.sol:MyContract")',
          'compilerversion (required) - Compiler version (e.g., "v0.8.20+commit.a1b79de6")',
          'optimizationUsed (optional) - "0" or "1"',
          'runs (optional) - Optimization runs (default: 200)',
          'constructorArguements (optional) - ABI-encoded constructor arguments',
        ],
        response: '{"status":"1","message":"OK","result":"guid-for-tracking"}',
        example: 'npx hardhat verify --network <network> 0xYourContract "arg1" "arg2"',
      },
      {
        method: 'GET',
        path: '/api?module=contract&action=checkverifystatus&guid=...',
        description: 'Check verification status',
        params: ['guid (required) - GUID from verifysourcecode'],
        response: '{"status":"1","message":"OK","result":"Pass - Verified"}',
        sampleUrl: '/api?module=contract&action=checkverifystatus&guid=example',
      },
      {
        method: 'GET',
        path: '/api?module=contract&action=getabi&address=...',
        description: 'Get contract ABI',
        params: ['address (required) - Contract address'],
        response: '{"status":"1","message":"OK","result":"[{...ABI...}]"}',
        sampleUrl:
          '/api?module=contract&action=getabi&address=0x0000000000000000000000000000000000000000',
      },
      {
        method: 'GET',
        path: '/api?module=contract&action=getsourcecode&address=...',
        description: 'Get verified source code',
        params: ['address (required) - Contract address'],
        response:
          '{"status":"1","message":"OK","result":[{"SourceCode":"...","ABI":"...","ContractName":"...","CompilerVersion":"v0.8.20","OptimizationUsed":"1","Runs":"200",...}]}',
        sampleUrl:
          '/api?module=contract&action=getsourcecode&address=0x0000000000000000000000000000000000000000',
      },
    ],
  },
  {
    name: 'Etherscan-compatible API - Accounts, Tokens & Logs',
    icon: <WalletIcon className="w-6 h-6" />,
    description:
      'Etherscan / Blockscout RPC-style actions (module & action). Lists follow Etherscan paging: up to 10000 rows per page, "No transactions found" when empty.',
    endpoints: [
      {
        method: 'GET',
        path: '/api?module=account&action=txlist&address=...',
        description: 'Transactions of an address',
        params: [
          'address (required)',
          'startblock / endblock (optional)',
          'page / offset (optional) - offset up to 10000',
          'sort (optional) - "asc" or "desc" (default)',
        ],
        response:
          '{"status":"1","message":"OK","result":[{"blockNumber":"...","timeStamp":"...","hash":"0x...","from":"0x...","to":"0x...","value":"...","isError":"0","txreceipt_status":"1","confirmations":"..."}]}',
        sampleUrl:
          '/api?module=account&action=txlist&address=0x0000000000000000000000000000000000000000&page=1&offset=5',
      },
      {
        method: 'GET',
        path: '/api?module=account&action=tokentx&address=...',
        description:
          'Token transfer events of fungible tokens (action=tokennfttx for ERC-721, action=token1155tx for ERC-1155 with tokenID and tokenValue)',
        params: [
          'address and/or contractaddress (one is required)',
          'startblock / endblock (optional)',
          'page / offset (optional)',
          'sort (optional)',
        ],
        response:
          '{"status":"1","message":"OK","result":[{"hash":"0x...","from":"0x...","to":"0x...","contractAddress":"0x...","value":"...","tokenName":"...","tokenSymbol":"...","tokenDecimal":"18"}]}',
        sampleUrl:
          '/api?module=account&action=tokentx&address=0x0000000000000000000000000000000000000000&page=1&offset=5',
      },
      {
        method: 'GET',
        path: '/api?module=account&action=txlistinternal&address=...',
        description:
          'Internal transactions (from call traces): calls that moved value, contract creations and selfdestructs. isError is 1 also below a failed call.',
        params: [
          'address, txhash or startblock / endblock (one is required)',
          'page / offset (optional) - offset up to 10000',
          'sort (optional) - "asc" or "desc" (default)',
        ],
        response:
          '{"status":"1","message":"OK","result":[{"blockNumber":"...","timeStamp":"...","hash":"0x...","transactionHash":"0x...","from":"0x...","to":"0x...","value":"...","contractAddress":"","type":"call","callType":"call","gas":"...","gasUsed":"...","traceId":"0_1","index":"2","isError":"0","errCode":""}]}',
        sampleUrl:
          '/api?module=account&action=txlistinternal&address=0x0000000000000000000000000000000000000000&page=1&offset=5',
      },
      {
        method: 'GET',
        path: '/api?module=account&action=tokenlist&address=...',
        description: 'Tokens an address holds',
        params: ['address (required)'],
        response:
          '{"status":"1","message":"OK","result":[{"balance":"...","contractAddress":"0x...","decimals":"18","name":"...","symbol":"...","type":"ERC-20"}]}',
        sampleUrl:
          '/api?module=account&action=tokenlist&address=0x0000000000000000000000000000000000000000',
      },
      {
        method: 'GET',
        path: '/api?module=token&action=getTokenHolders&contractaddress=...',
        description: 'Holders of a token by rank (action=tokenholderlist for the Etherscan layout)',
        params: ['contractaddress (required)', 'page / offset (optional)'],
        response: '{"status":"1","message":"OK","result":[{"address":"0x...","value":"..."}]}',
      },
      {
        method: 'GET',
        path: '/api?module=logs&action=getLogs&address=...&topic0=...',
        description:
          'Event logs, oldest first (at most 1000 records per call), from the log index and the node for the newest blocks. A range the index cannot answer in full is refused with the reason, never answered as empty',
        params: [
          'address and/or topic0..topic3 (one is required)',
          'fromBlock / toBlock (optional) - number or "latest"',
          'page / offset (optional)',
        ],
        response:
          '{"status":"1","message":"OK","result":[{"address":"0x...","topics":["0x..."],"data":"0x...","blockNumber":"0x...","timeStamp":"0x...","transactionHash":"0x..."}]}',
      },
      {
        method: 'GET',
        path: '/api?module=gastracker&action=gasoracle',
        description: 'Gas price tiers in gwei',
        response:
          '{"status":"1","message":"OK","result":{"LastBlock":"...","SafeGasPrice":"1","ProposeGasPrice":"1","FastGasPrice":"1","suggestBaseFee":"0","gasUsedRatio":"..."}}',
        sampleUrl: '/api?module=gastracker&action=gasoracle',
      },
      {
        method: 'GET',
        path: '/api?module=proxy&action=eth_getTransactionCount&address=...&tag=latest',
        description:
          'JSON-RPC proxy (eth_blockNumber, eth_getBlockByNumber, eth_call, eth_getCode, eth_getStorageAt, ...); the node result is returned unchanged',
        params: ['parameters of the action, as in the Etherscan proxy module'],
        response: '{"jsonrpc":"2.0","id":1,"result":"0x1"}',
        sampleUrl: '/api?module=proxy&action=eth_blockNumber',
      },
    ],
  },
  {
    name: 'Blockscout API v2 - Smart Contracts',
    icon: <CodeBracketIcon className="w-6 h-6" />,
    description: 'Blockscout v2 format for contract verification and information.',
    endpoints: [
      {
        method: 'GET',
        path: '/api/v2/smart-contracts/[address]',
        description: 'Get contract information',
        params: ['address (required) - Contract address'],
        response:
          '{"hash":"0x...","is_contract":true,"is_verified":true,"name":"MyContract","compiler_version":"0.8.20","abi":[...],...}',
        sampleUrl: '/api/v2/smart-contracts/0x0000000000000000000000000000000000000000',
      },
      {
        method: 'POST',
        path: '/api/v2/smart-contracts/[address]/verification/via/flattened-code',
        description: 'Verify with flattened source code',
        params: [
          'compiler_version (required)',
          'source_code (required)',
          'is_optimization_enabled (optional)',
          'optimization_runs (optional)',
          'contract_name (optional)',
        ],
        response: '{"message":"Smart-contract verification started"}',
      },
      {
        method: 'POST',
        path: '/api/v2/smart-contracts/[address]/verification/via/standard-input',
        description: 'Verify with Standard JSON Input',
        params: [
          'compiler_version (required)',
          'contract_name (required) - Format: FileName.sol:ContractName',
          'files (required) - Standard JSON Input',
        ],
        response: '{"message":"Smart-contract verification started"}',
      },
    ],
  },
  {
    name: 'Blockscout API v2 - Addresses',
    icon: <WalletIcon className="w-6 h-6" />,
    description: 'Address information, transactions and token balances.',
    endpoints: [
      {
        method: 'GET',
        path: '/api/v2/addresses/[address]',
        description: 'Get address information',
        params: ['address (required)'],
        response:
          '{"hash":"0x...","is_contract":false,"coin_balance":"1000000000000000000","transactions_count":10,...}',
        sampleUrl: '/api/v2/addresses/0x0000000000000000000000000000000000000000',
      },
      {
        method: 'GET',
        path: '/api/v2/addresses/[address]/transactions',
        description: 'Get address transactions',
        params: [
          'address (required)',
          'filter (optional) - "to", "from"',
          'page (optional)',
          'limit (optional)',
        ],
        response: '{"items":[...],"next_page_params":{...}}',
        sampleUrl:
          '/api/v2/addresses/0x0000000000000000000000000000000000000000/transactions?limit=5',
      },
      {
        method: 'GET',
        path: '/api/v2/addresses/[address]/internal-transactions',
        description:
          'Internal transactions of an address (sender, receiver or created contract), newest first; every call, also without value',
        params: ['address (required)', 'filter (optional) - "to", "from"', 'page / limit'],
        response:
          '{"items":[{"transaction_hash":"0x...","index":1,"block_number":1,"type":"call","from":{...},"to":{...},"created_contract":null,"value":"...","gas_limit":"...","success":true,"error":null,"timestamp":"..."}],"next_page_params":{...}}',
        sampleUrl:
          '/api/v2/addresses/0x0000000000000000000000000000000000000000/internal-transactions',
      },
      {
        method: 'GET',
        path: '/api/v2/addresses/[address]/token-balances',
        description:
          'Get the tokens held by an address (plain array, one row per token; one row per token id for ERC-1155)',
        params: ['address (required)'],
        response:
          '[{"token":{"address_hash":"0x...","name":"...","symbol":"...","decimals":"18","type":"ERC-20",...},"token_id":null,"value":"1000000000000000000"}]',
        sampleUrl: '/api/v2/addresses/0x0000000000000000000000000000000000000000/token-balances',
      },
      {
        method: 'GET',
        path: '/api/v2/addresses/[address]/tokens',
        description: 'Tokens held by an address, largest balance first, in pages',
        params: [
          'address (required)',
          'type (optional) - ERC-20, ERC-721, ERC-1155',
          'page / limit',
        ],
        response:
          '{"items":[{"token":{...},"token_id":null,"token_instance":null,"value":"..."}],"next_page_params":null}',
        sampleUrl: '/api/v2/addresses/0x0000000000000000000000000000000000000000/tokens',
      },
      {
        method: 'GET',
        path: '/api/v2/addresses/[address]/token-transfers',
        description: 'Token transfers of an address, newest first',
        params: [
          'address (required)',
          'filter (optional) - "to", "from"',
          'type (optional) - ERC-20, ERC-721, ERC-1155 (comma separated)',
          'token (optional) - one token contract',
          'page / limit',
        ],
        response:
          '{"items":[{"transaction_hash":"0x...","from":{...},"to":{...},"token":{...},"total":{"decimals":"18","value":"..."},"type":"token_transfer"}],"next_page_params":{...}}',
        sampleUrl: '/api/v2/addresses/0x0000000000000000000000000000000000000000/token-transfers',
      },
      {
        method: 'GET',
        path: '/api/v2/addresses/[address]/counters',
        description: 'Transaction, token transfer, gas and mined block counts of an address',
        params: ['address (required)'],
        response:
          '{"transactions_count":"10","token_transfers_count":"3","gas_usage_count":"210000","validations_count":"0"}',
        sampleUrl: '/api/v2/addresses/0x0000000000000000000000000000000000000000/counters',
      },
    ],
  },
  {
    name: 'Blockscout API v2 - Tokens & Search',
    icon: <CurrencyDollarIcon className="w-6 h-6" />,
    description:
      'Tokens, holders, token transfers and search in the Blockscout v2 format. Send next_page_params back as the query to get the next page.',
    endpoints: [
      {
        method: 'GET',
        path: '/api/v2/tokens',
        description: 'Tokens by number of holders',
        params: [
          'q (optional) - address, or start of the name / symbol',
          'type (optional) - ERC-20, ERC-721, ERC-1155',
          'page / limit',
        ],
        response:
          '{"items":[{"address_hash":"0x...","name":"...","symbol":"...","decimals":"18","holders_count":"12","total_supply":"...","type":"ERC-20"}],"next_page_params":{...}}',
        sampleUrl: '/api/v2/tokens?limit=5',
      },
      {
        method: 'GET',
        path: '/api/v2/tokens/[address]',
        description: 'One token',
        params: ['address (required)'],
        response:
          '{"address_hash":"0x...","name":"...","symbol":"...","decimals":"18","holders_count":"12","total_supply":"...","type":"ERC-20"}',
      },
      {
        method: 'GET',
        path: '/api/v2/tokens/[address]/holders',
        description: 'Holders of a token by rank (also /transfers and /counters)',
        params: ['address (required)', 'page / limit'],
        response:
          '{"items":[{"address":{"hash":"0x...","is_contract":false,...},"token":{...},"token_id":null,"value":"..."}],"next_page_params":{...}}',
      },
      {
        method: 'GET',
        path: '/api/v2/transactions/[hash]/token-transfers',
        description: 'Token transfers of one transaction (also /logs for its event logs)',
        params: ['hash (required)'],
        response: '{"items":[{...}],"next_page_params":null}',
      },
      {
        method: 'GET',
        path: '/api/v2/transactions/[hash]/internal-transactions',
        description:
          'Internal transactions of one transaction in trace order (also /api/v2/blocks/[numberOrHash]/internal-transactions and /api/v2/internal-transactions)',
        params: ['hash (required)', 'page / limit'],
        response: '{"items":[{...}],"next_page_params":null}',
      },
      {
        method: 'GET',
        path: '/api/v2/blocks/[numberOrHash]/transactions',
        description: 'Transactions of one block',
        params: ['numberOrHash (required)', 'page / limit'],
        response: '{"items":[{...}],"next_page_params":null}',
        sampleUrl: '/api/v2/blocks/1/transactions',
      },
      {
        method: 'GET',
        path: '/api/v2/search?q=...',
        description:
          'Search by address, transaction hash, block height or hash, or the start of a token name / symbol',
        params: ['q (required)'],
        response:
          '{"items":[{"type":"token","name":"...","symbol":"...","address_hash":"0x...","token_type":"ERC-20"}],"next_page_params":null}',
        sampleUrl: '/api/v2/search?q=1',
      },
    ],
  },
  {
    name: 'Blockscout API v2 - Blocks & Transactions',
    icon: <CubeIcon className="w-6 h-6" />,
    description: 'Block and transaction data.',
    endpoints: [
      {
        method: 'GET',
        path: '/api/v2/blocks',
        description: 'Get blocks list',
        params: ['page (optional)', 'limit (optional)'],
        response: '{"items":[...],"next_page_params":{...}}',
        sampleUrl: '/api/v2/blocks?limit=5',
      },
      {
        method: 'GET',
        path: '/api/v2/blocks/[numberOrHash]',
        description: 'Get block by number or hash',
        params: ['numberOrHash (required)'],
        response: '{"height":12345,"hash":"0x...","timestamp":"...","miner":{...},...}',
        sampleUrl: '/api/v2/blocks/1',
      },
      {
        method: 'GET',
        path: '/api/v2/transactions',
        description: 'Get transactions list',
        params: ['type (optional)', 'page (optional)', 'limit (optional)'],
        response: '{"items":[...],"next_page_params":{...}}',
        sampleUrl: '/api/v2/transactions?limit=5',
      },
      {
        method: 'GET',
        path: '/api/v2/transactions/[hash]',
        description: 'Get transaction by hash',
        params: ['hash (required)'],
        response: '{"hash":"0x...","block":12345,"from":{...},"to":{...},"value":"...",...}',
      },
      {
        method: 'GET',
        path: '/api/v2/stats',
        description: 'Get network statistics',
        response:
          '{"total_blocks":"12345","total_transactions":"67890","average_block_time":13430.5,...}',
        sampleUrl: '/api/v2/stats',
      },
    ],
  },
  {
    name: 'Supply APIs',
    icon: <CurrencyDollarIcon className="w-6 h-6" />,
    description: 'CoinGecko/CoinMarketCap compatible supply endpoints.',
    endpoints: [
      {
        method: 'GET',
        path: '/api/total_supply',
        description: 'Total supply (plain text)',
        response: '10193657',
        example: 'curl {BASE_URL}/api/total_supply',
        sampleUrl: '/api/total_supply',
      },
      {
        method: 'GET',
        path: '/api/circulating_supply',
        description: 'Circulating supply (plain text)',
        response: '10193657',
        sampleUrl: '/api/circulating_supply',
      },
    ],
  },
  {
    name: 'Explorer APIs - Network & Stats',
    icon: <ChartBarIcon className="w-6 h-6" />,
    description: 'Network statistics, gas prices, and daily data.',
    endpoints: [
      {
        method: 'GET',
        path: '/api/stats',
        description: 'Network statistics overview',
        response:
          '{"latestBlock":1274207,"avgBlockTime":"13.43","difficulty":"...","hashrate":"...","totalTxs":...}',
        sampleUrl: '/api/stats',
      },
      {
        method: 'GET',
        path: '/api/stats/gas',
        description: 'Gas price tracker (slow/standard/fast/instant)',
        response: '{"slow":"1 Gwei","standard":"2 Gwei","fast":"3 Gwei","instant":"5 Gwei"}',
        sampleUrl: '/api/stats/gas',
      },
      {
        method: 'GET',
        path: '/api/stats/daily',
        description: 'Daily statistics (transactions, blocks, gas)',
        params: ['period (optional) - "7d", "30d", "90d" (default: 30d)'],
        response:
          '{"stats":[{"date":"2024-01-01","transactions":100,"blocks":50,"avgGasPrice":"..."}]}',
        sampleUrl: '/api/stats/daily?period=7d',
      },
      {
        method: 'GET',
        path: '/api/network/node',
        description: 'Connected node information',
        response: '{"clientVersion":"...","networkId":...,"chainId":...}',
        sampleUrl: '/api/network/node',
      },
      {
        method: 'GET',
        path: '/api/blockheight',
        description:
          'Current block height of the node, cached for 5 seconds (blockHeight is a decimal string, timestamp the server time in milliseconds)',
        response: '{"blockHeight":"1274207","timestamp":1765368000000}',
        sampleUrl: '/api/blockheight',
      },
    ],
  },
  {
    name: 'Explorer APIs - Blocks & Transactions',
    icon: <CubeIcon className="w-6 h-6" />,
    description: 'Block and transaction endpoints.',
    endpoints: [
      {
        method: 'GET',
        path: '/api/blocks',
        description: 'Get latest blocks',
        params: ['page (optional)', 'limit (optional, default: 25)'],
        response: '{"blocks":[...],"total":...,"page":...}',
        sampleUrl: '/api/blocks?limit=5',
      },
      {
        method: 'GET',
        path: '/api/block/[number]',
        description: 'Get block details by number or hash',
        params: ['number (required) - Block number, block hash, or a tag such as latest'],
        response:
          '{"block":{"number":...,"hash":"0x...","timestamp":...,"miner":"0x..."},"transactions":[...]}',
        sampleUrl: '/api/block/1',
      },
      {
        method: 'GET',
        path: '/api/transactions',
        description: 'Get latest transactions',
        params: ['page (optional)', 'limit (optional, default: 25)'],
        response: '{"transactions":[...],"total":...,"page":...}',
        sampleUrl: '/api/transactions?limit=5',
      },
      {
        method: 'GET',
        path: '/api/transactions/pending',
        description: 'Get pending transactions',
        response: '{"transactions":[...],"count":...}',
        sampleUrl: '/api/transactions/pending',
      },
      {
        method: 'GET',
        path: '/api/tx/[hash]',
        description: 'Get transaction details by hash',
        params: ['hash (required) - Transaction hash'],
        response:
          '{"hash":"0x...","blockNumber":...,"from":"0x...","to":"0x...","value":"...","status":...}',
      },
    ],
  },
  {
    name: 'Explorer APIs - Addresses',
    icon: <WalletIcon className="w-6 h-6" />,
    description: 'Address information, balances, and transactions.',
    endpoints: [
      {
        method: 'GET',
        path: '/api/address/[address]',
        description: 'Get address details and balance',
        params: ['address (required) - Wallet or contract address'],
        response: '{"address":"0x...","balance":"...","txCount":...,"isContract":...}',
        sampleUrl: '/api/address/0x0000000000000000000000000000000000000000',
      },
      {
        method: 'GET',
        path: '/api/address/[address]/transactions',
        description: 'Get address transaction history',
        params: ['address (required)', 'page (optional)', 'limit (optional)'],
        response: '{"transactions":[...],"total":...}',
        sampleUrl: '/api/address/0x0000000000000000000000000000000000000000/transactions?limit=10',
      },
      {
        method: 'GET',
        path: '/api/address/[address]/tokens',
        description: 'Get tokens held by address',
        params: ['address (required)'],
        response:
          '{"tokens":[{"address":"0x...","name":"...","symbol":"...","balance":"..."},...]}',
        sampleUrl: '/api/address/0x0000000000000000000000000000000000000000/tokens',
      },
      {
        method: 'GET',
        path: '/api/address/[address]/mining',
        description: 'Get mining statistics for address',
        params: ['address (required)'],
        response: '{"blocksFound":...,"totalRewards":"..."}',
      },
      {
        method: 'GET',
        path: '/api/address/[address]/type',
        description: 'Check if address is contract or wallet',
        params: ['address (required)'],
        response: '{"type":"contract"|"wallet"}',
      },
      {
        method: 'GET',
        path: '/api/address/[address]/export',
        description:
          'Download transaction history as Etherscan/BscScan-compatible CSV (max 5000 rows, oldest first, UTF-8 BOM). 10 requests per minute',
        params: [
          'address (required)',
          'type (optional) - txs (default) or tokentxs',
          'startblock (optional) - Start block number',
          'endblock (optional) - End block number',
        ],
        response: 'text/csv attachment ("Txhash","Blockno","UnixTimestamp",...)',
        sampleUrl: '/api/address/0x0000000000000000000000000000000000000000/export?type=txs',
      },
      {
        method: 'GET',
        path: '/api/address/[address]/approvals',
        description:
          'Active ERC-20 token approvals granted by the address (scanned from Approval events; cached 10 min). 10 requests per minute',
        params: ['address (required)', 'refresh (optional) - 1 to bypass the cache'],
        response:
          '{"approvals":[{"token":"0x...","tokenSymbol":"...","spender":"0x...","spenderTag":"DEX: Router","allowance":"...","isUnlimited":false}],"scannedEvents":...}',
      },
      {
        method: 'GET',
        path: '/api/richlist',
        description: 'Top addresses by balance',
        params: ['page (optional)', 'limit (optional, default: 100)'],
        response: '{"accounts":[{"address":"0x...","balance":"...","percentage":...},...]}',
        sampleUrl: '/api/richlist?limit=10',
      },
    ],
  },
  {
    name: 'Explorer APIs - Contracts',
    icon: <CodeBracketIcon className="w-6 h-6" />,
    description: 'Contract listing and interaction.',
    endpoints: [
      {
        method: 'GET',
        path: '/api/contracts',
        description: 'List all deployed contracts',
        params: [
          'page (optional)',
          'limit (optional)',
          'verified (optional) - true/false',
          'type (optional) - token, nft, other',
        ],
        response: '{"contracts":[...],"total":...}',
        sampleUrl: '/api/contracts?limit=10&verified=true',
      },
      {
        method: 'GET',
        path: '/api/contract/[address]',
        description: 'Get contract details',
        params: ['address (required)'],
        response: '{"address":"0x...","verified":...,"name":"...","abi":[...]}',
      },
      {
        method: 'GET',
        path: '/api/contract/status/[address]',
        description: 'Check contract verification status',
        params: ['address (required)'],
        response: '{"verified":true,"name":"MyContract","compiler":"0.8.20"}',
      },
      {
        method: 'GET',
        path: '/api/contract/compiler-versions',
        description: 'Solidity releases available for verification (newest first)',
        response: '{"versions":["0.8.38","0.8.37","..."]}',
        sampleUrl: '/api/contract/compiler-versions',
      },
      {
        method: 'POST',
        path: '/api/contract/verify',
        description:
          'Verify a contract from one source file or a standard JSON input (JSON body, Content-Type: application/json). "verified" is false on a bytecode mismatch; an already verified contract answers 409.',
        params: [
          'address (required) - Contract address',
          'sourceCode (required unless standardJsonInput is given) - One Solidity source file, compiled as submitted (up to 500 KB)',
          'standardJsonInput (required unless sourceCode is given) - The Standard JSON Input as a string, compiled with its own settings (up to 500 KB)',
          'compilerVersion (required) - Solidity release, e.g. "v0.8.30+commit.73712a01" or "0.8.30"',
          'contractName (optional) - e.g. "MyContract" or "contracts/MyContract.sol:MyContract"; without it, the contract whose code matches is found',
          'optimization (optional) - JSON boolean, optimizer on or off (source file only; default false)',
          'optimizationRuns (optional) - Optimizer runs (source file only; default 200)',
          "evmVersion (optional) - EVM version (source file only; default: the explorer's configured version, else the compiler's)",
        ],
        response:
          '{"verified":true,"contract":{"address":"0x...","contractName":"...","compilerVersion":"0.8.30+commit.73712a01","abi":"[...]",...},"message":"Contract successfully verified"}',
      },
      {
        method: 'POST',
        path: '/api/contract/interact',
        description:
          'Call allowlisted read-only contract methods (e.g. balanceOf, totalSupply, getReserves)',
        params: [
          'contractAddress (required) - Contract address',
          'abi (required) - JSON ABI array',
          'method (required) - Allowlisted read-only method',
          'params (optional) - Method arguments array',
          'from (optional) - Caller address',
        ],
        response: '{"result":...}',
      },
    ],
  },
  {
    name: 'Token APIs',
    icon: <CircleStackIcon className="w-6 h-6" />,
    description: 'ERC-20/721/1155 token information.',
    endpoints: [
      {
        method: 'GET',
        path: '/api/tokens',
        description: 'List all tokens',
        params: ['type (optional) - erc20, erc721, erc1155', 'page (optional)', 'limit (optional)'],
        response:
          '{"tokens":[{"address":"0x...","name":"...","symbol":"...","decimals":...,"totalSupply":"..."},...]}',
        sampleUrl: '/api/tokens?limit=10',
      },
      {
        method: 'GET',
        path: '/api/tokens/[address]',
        description:
          'Token details with one page of holders and transfers (and items of an NFT collection); 404 when the address is no token',
        params: [
          'address (required) - Token contract address',
          'holdersPage, holdersLimit (optional)',
          'transfersPage, transfersLimit (optional)',
          'nftsPage, nftsLimit (optional) - NFT collections, at most 12 items',
          'tokenId (optional) - one NFT instead: metadata, owner (null when burned), creator, createdAt, transfers',
        ],
        response:
          '{"token":{"address":"0x...","name":"...","symbol":"...","type":"VRC-20","isNFT":false,"decimals":18,"totalSupply":"1,000","totalSupplyRaw":"1000000000000000000000","verified":true,"logoUrl":null,"creator":"0x...","contractCreateTxHash":"0x...","createdAt":"..."},"contract":{"verified":true,"name":"...","compiler":"..."},"statistics":{"holders":...,"transfers":...,"transfers24h":...,"age":...},"holders":[{"rank":1,"address":"0x...","balance":"...","balanceRaw":"...","percentage":"12.34","tokenIds":[]}],"transfers":[{"hash":"0x...","from":"0x...","to":"0x...","value":"...","valueRaw":"...","blockNumber":...,"timestamp":"..."}],"pagination":{"holders":{"page":1,"limit":20,"total":...,"totalPages":...},"transfers":{...}}}',
      },
      {
        method: 'GET',
        path: '/api/tokens/[address]/balance',
        description: 'Get the token balance of a holder (zero when it holds none)',
        params: ['address (required) - Token address', 'wallet (required) - Holder address'],
        response:
          '{"address":"0x...","balance":"1,234.5","balanceRaw":"1234500000000000000000","percentage":"12.34","rank":3}',
      },
    ],
  },
  {
    name: 'Search APIs',
    icon: <MagnifyingGlassIcon className="w-6 h-6" />,
    description: 'Search endpoints for blocks, transactions, and addresses.',
    endpoints: [
      {
        method: 'GET',
        path: '/api/search/blocks-by-miner',
        description: 'List up to 50 most recent blocks mined by a specific address',
        params: ['miner (required) - Miner address'],
        response:
          '[{"number":...,"hash":"0x...","miner":"0x...","timestamp":...,"transactionCount":...,"gasUsed":...,"gasLimit":...}]',
      },
    ],
  },
  {
    name: 'DEX APIs - Core',
    icon: <ArrowsRightLeftIcon className="w-6 h-6" />,
    description: 'DEX trading data, pairs, and pools.',
    endpoints: [
      {
        method: 'GET',
        path: '/api/dex/config',
        description: 'DEX configuration (router, factory addresses)',
        response: '{"router":"0x...","factory":"0x...","weth":"0x...","chainId":...}',
        sampleUrl: '/api/dex/config',
      },
      {
        method: 'GET',
        path: '/api/dex/pairs',
        description: 'All trading pairs with liquidity info',
        response:
          '[{"pairAddress":"0x...","token0":{...},"token1":{...},"reserve0":"...","reserve1":"..."}]',
        sampleUrl: '/api/dex/pairs',
      },
      {
        method: 'GET',
        path: '/api/dex/tokens',
        description: 'All DEX-tradable tokens',
        response:
          '[{"address":"0x...","name":"...","symbol":"...","decimals":...,"logoUrl":"..."}]',
        sampleUrl: '/api/dex/tokens',
      },
      {
        method: 'GET',
        path: '/api/dex/pools/[address]',
        description: 'Get pool details by address',
        params: ['address (required) - Pool/pair address'],
        response: '{"address":"0x...","token0":{...},"token1":{...},"reserves":{...},"tvl":"..."}',
      },
      {
        method: 'GET',
        path: '/api/dex/chart/[pair]',
        description:
          "Price candles of a pair, its price and the 24-hour change (%), high, low and number of trades. Prices are those of the token other than the wrapped native coin, in the other token; a candle's time is the start of its period (Unix seconds) and its volume the amount of that token traded.",
        params: [
          'pair (required) - Pair address',
          'timeframe (optional) - Candle length: 15m, 1h, 4h, 1d or 1w (default 1h; any other value gives 1h)',
          'count (optional) - Number of candles, 1-500 (default 100)',
        ],
        response:
          '{"success":true,"data":{"pair":"0x...","timeframe":"1h","candles":[{"time":...,"open":...,"high":...,"low":...,"close":...,"volume":...}],"price":...,"last24h":{"change":...,"high":...,"low":...,"trades":...}}}',
      },
      {
        method: 'GET',
        path: '/api/dex/external-price',
        description: 'External price data (native token USD price)',
        response: '{"nativePriceUsd":0.000217,"totalTvlUsd":98.41,"source":"..."}',
        sampleUrl: '/api/dex/external-price',
      },
      {
        method: 'GET',
        path: '/api/dex/stats',
        description: 'DEX statistics (volume, TVL, trades)',
        response: '{"totalPairs":...,"totalTvl":"...","volume24h":"...","trades24h":...}',
        sampleUrl: '/api/dex/stats',
      },
    ],
  },
  {
    name: 'DEX APIs - CoinMarketCap',
    icon: <ChartBarIcon className="w-6 h-6" />,
    description: 'CoinMarketCap DEX API standard endpoints.',
    badge: 'CMC',
    endpoints: [
      {
        method: 'GET',
        path: '/api/dex/cmc/summary',
        description: 'CMC DEX summary (all trading pairs overview)',
        response:
          '{"trading_pairs":[{"trading_pair":"...","base_currency":"...","quote_currency":"...","last_price":"...","base_volume":"...","quote_volume":"..."}]}',
        sampleUrl: '/api/dex/cmc/summary',
      },
      {
        method: 'GET',
        path: '/api/dex/cmc/ticker',
        description: 'CMC ticker (24h trading data per pair)',
        response:
          '{"WETH_USDT":{"base_id":"0x...","quote_id":"0x...","last_price":"...","base_volume":"...","quote_volume":"..."}}',
        sampleUrl: '/api/dex/cmc/ticker',
      },
      {
        method: 'GET',
        path: '/api/dex/cmc/assets',
        description: 'CMC assets (all tradable tokens)',
        response:
          '{"0x...":{"name":"...","symbol":"...","unified_cryptoasset_id":...,"circulating_supply":"..."}}',
        sampleUrl: '/api/dex/cmc/assets',
      },
      {
        method: 'GET',
        path: '/api/dex/cmc/orderbook/[pair]',
        description: 'CMC orderbook (AMM simulated at fixed liquidity depths: 0.1%–10%)',
        params: ['pair (required) - Pair identifier (BASE_QUOTE)'],
        response:
          '{"timestamp":...,"bids":[["price","quantity"],...],"asks":[["price","quantity"],...]}',
      },
      {
        method: 'GET',
        path: '/api/dex/cmc/trades/[pair]',
        description: 'CMC recent trades for a pair',
        params: ['pair (required) - Pair identifier'],
        response:
          '[{"trade_id":"...","price":"...","base_volume":"...","quote_volume":"...","timestamp":...,"type":"buy"|"sell"}]',
      },
    ],
  },
  {
    name: 'DEX APIs - DefiLlama',
    icon: <GlobeAltIcon className="w-6 h-6" />,
    description: 'DefiLlama protocol and TVL endpoints.',
    badge: 'DefiLlama',
    endpoints: [
      {
        method: 'GET',
        path: '/api/dex/defillama',
        description: 'DefiLlama protocol info',
        response: '{"name":"...","slug":"...","chain":"...","tvl":...}',
        sampleUrl: '/api/dex/defillama',
      },
      {
        method: 'GET',
        path: '/api/dex/defillama/tvl',
        description: 'Total Value Locked (plain number)',
        response: '98.41394513608628',
        sampleUrl: '/api/dex/defillama/tvl',
      },
      {
        method: 'GET',
        path: '/api/dex/defillama/pools',
        description: 'All pools with TVL',
        response:
          '[{"pool":"0x...","chain":"...","project":"...","symbol":"...","tvlUsd":...,"apy":...}]',
        sampleUrl: '/api/dex/defillama/pools',
      },
      {
        method: 'GET',
        path: '/api/dex/defillama/prices',
        description: 'Token prices in USD',
        response: '{"coins":{"<chain>:0x...":{"price":...,"symbol":"...","timestamp":...}}}',
        sampleUrl: '/api/dex/defillama/prices',
      },
      {
        method: 'GET',
        path: '/api/dex/defillama/protocol',
        description: 'Full protocol data',
        response:
          '{"name":"...","description":"...","tvl":[...],"tokensInUsd":[...],"chainTvls":{...}}',
        sampleUrl: '/api/dex/defillama/protocol',
      },
      {
        method: 'GET',
        path: '/api/dex/defillama/historical',
        description: 'Historical 30-day TVL data in DefiLlama protocol format',
        response:
          '{"id":"...","name":"...","symbol":"...","category":"Dexes","chains":[...],"currentChainTvls":{...},"chainTvls":{"<chain>":{"tvl":[{"date":...,"totalLiquidityUSD":...}],"tokens":[]}},"tvl":...}',
        sampleUrl: '/api/dex/defillama/historical',
      },
    ],
  },
  {
    name: 'DEX APIs - GeckoTerminal',
    icon: <ServerIcon className="w-6 h-6" />,
    description: 'GeckoTerminal/CoinGecko DEX API standard endpoints.',
    badge: 'GeckoTerminal',
    endpoints: [
      {
        method: 'GET',
        path: '/api/dex/geckoterminal/info',
        description: 'API info and version',
        response: '{"name":"...","version":"...","network":"..."}',
        sampleUrl: '/api/dex/geckoterminal/info',
      },
      {
        method: 'GET',
        path: '/api/dex/geckoterminal/networks',
        description: 'Supported networks',
        response: '{"data":[{"id":"...","type":"network","attributes":{...}}]}',
        sampleUrl: '/api/dex/geckoterminal/networks',
      },
      {
        method: 'GET',
        path: '/api/dex/geckoterminal/dexes',
        description: 'Supported DEXes on the network',
        response: '{"data":[{"id":"...","type":"dex","attributes":{"name":"..."}}]}',
        sampleUrl: '/api/dex/geckoterminal/dexes',
      },
      {
        method: 'GET',
        path: '/api/dex/geckoterminal/pools',
        description: 'All pools',
        response: '{"data":[{"id":"...","type":"pool","attributes":{...},"relationships":{...}}]}',
        sampleUrl: '/api/dex/geckoterminal/pools',
      },
      {
        method: 'GET',
        path: '/api/dex/geckoterminal/pool/[address]',
        description: 'Single pool details',
        params: ['address (required) - Pool address'],
        response: '{"data":{"id":"...","type":"pool","attributes":{...}}}',
      },
      {
        method: 'GET',
        path: '/api/dex/geckoterminal/new_pools',
        description: 'Recently created pools',
        response: '{"data":[...],"meta":{"total_pages":...}}',
        sampleUrl: '/api/dex/geckoterminal/new_pools',
      },
      {
        method: 'GET',
        path: '/api/dex/geckoterminal/trending_pools',
        description: 'Trending pools by volume',
        response: '{"data":[...],"meta":{...}}',
        sampleUrl: '/api/dex/geckoterminal/trending_pools',
      },
      {
        method: 'GET',
        path: '/api/dex/geckoterminal/search/pools',
        description: 'Search pools',
        params: ['query (required) - Search term'],
        response: '{"data":[...]}',
      },
      {
        method: 'GET',
        path: '/api/dex/geckoterminal/token/[address]',
        description: 'Token info by address',
        params: ['address (required) - Token address'],
        response: '{"data":{"id":"...","type":"token","attributes":{...}}}',
      },
      {
        method: 'GET',
        path: '/api/dex/geckoterminal/ohlcv/[pool]',
        description: 'OHLCV candlestick data',
        params: [
          'pool (required) - Pool address',
          'timeframe (optional) - minute, hour, day',
          'aggregate (optional) - Aggregation period',
          'limit (optional) - Number of candles',
        ],
        response: '{"data":{"id":"...","type":"ohlcv","attributes":{"ohlcv_list":[...]}}}',
      },
      {
        method: 'GET',
        path: '/api/dex/geckoterminal/trades/[pool]',
        description: 'Recent trades for a pool',
        params: ['pool (required) - Pool address'],
        response: '{"data":[{"id":"...","type":"trade","attributes":{...}}]}',
      },
      {
        method: 'GET',
        path: '/api/dex/geckoterminal/simple/price',
        description: 'Simple token price lookup in USD (GeckoTerminal JSON:API format)',
        params: ['addresses (required) - Token addresses (comma-separated, max 30)'],
        response:
          '{"data":{"id":"...","type":"simple_token_price","attributes":{"token_prices":{"0x...":"..."}}}}',
      },
    ],
  },
  {
    name: 'Launchpad APIs',
    icon: <RocketLaunchIcon className="w-6 h-6" />,
    description: 'Token launchpad registration and sync.',
    endpoints: [
      {
        method: 'POST',
        path: '/api/launchpad/register',
        description:
          'Register a factory-created Launchpad token (metadata verified and read on-chain)',
        params: ['tokenAddress (required) - Deployed token contract address'],
        response: '{"success":true,"message":"...","token":{...}}',
      },
      {
        method: 'POST',
        path: '/api/launchpad/sync',
        description: 'Sync token factory events',
        response: '{"synced":...,"tokens":[...]}',
      },
    ],
  },
  {
    name: 'Utility APIs',
    icon: <CodeBracketIcon className="w-6 h-6" />,
    description: 'Utility, configuration, and realtime endpoints.',
    endpoints: [
      {
        method: 'GET',
        path: '/api/openapi',
        description:
          'OpenAPI 3.1 description of this API (every endpoint, with its parameters and responses), for API clients and code generators',
        response: '{"openapi":"3.1.0","info":{"title":"..."},"servers":[...],"paths":{...}}',
        sampleUrl: '/api/openapi',
      },
      {
        method: 'GET',
        path: '/api/config/client',
        description: 'Client-side configuration (currency, network, explorer)',
        response:
          '{"currency":{"symbol":"...","name":"..."},"network":{"name":"...","chainId":...},"rewards":{"blockReward":{...}},"explorer":{"name":"..."}}',
        sampleUrl: '/api/config/client',
      },
      {
        method: 'POST',
        path: '/api/web3relay',
        description:
          'Legacy explorer lookup relay for a transaction, address, or block (not JSON-RPC 2.0). Coin amounts are in whole coins; a malformed request is a 400. A figure the stored transaction does not hold as a number is null, and so are the confirmations while the node does not give its head',
        params: [
          'tx (optional) - Transaction hash',
          'addr (optional) - Address (requires options)',
          'options (optional) - Array of balance, count, bytecode (with addr)',
          'block (optional) - Block number',
        ],
        response: '{"balance":"1.5","count":...,"bytecode":"0x..."}',
      },
      {
        method: 'POST',
        path: '/api/compile',
        description:
          'Look up the stored verification data and compiler version of a contract (does not compile; use /api/contract/verify)',
        params: ['addr (required) - contract address', "action (required) - 'find'"],
        response: '{"success":true,"contracts":{...},"errors":[...]}',
      },
      {
        method: 'GET',
        path: '/api/realtime',
        description: 'Realtime data (latest block, pending tx count)',
        response: '{"latestBlock":...,"pendingTxs":...,"gasPrice":"..."}',
        sampleUrl: '/api/realtime',
      },
    ],
  },
];

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      onClick={handleCopy}
      className="p-1 hover:bg-gray-700 rounded transition-colors flex-shrink-0"
      title="Copy to clipboard"
    >
      {copied ? (
        <CheckIcon className="w-4 h-4 text-green-400" />
      ) : (
        <ClipboardDocumentIcon className="w-4 h-4 text-gray-400" />
      )}
    </button>
  );
}

function EndpointCard({ endpoint }: { endpoint: ApiEndpoint }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="bg-gray-800/50 rounded-lg p-3 hover:bg-gray-800/70 transition-colors">
      <div className="flex items-start gap-2 cursor-pointer" onClick={() => setExpanded(!expanded)}>
        <span
          className={`px-2 py-0.5 rounded text-xs font-bold flex-shrink-0 ${
            endpoint.method === 'GET'
              ? 'bg-green-500/20 text-green-400'
              : 'bg-blue-500/20 text-blue-400'
          }`}
        >
          {endpoint.method}
        </span>
        <div className="flex-1 min-w-0">
          <code className="text-purple-400 text-sm break-all">{endpoint.path}</code>
          <p className="text-gray-500 text-xs mt-0.5 break-words">{endpoint.description}</p>
        </div>
        {endpoint.sampleUrl && (
          <a
            href={endpoint.sampleUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="p-1 hover:bg-gray-600 rounded transition-colors flex-shrink-0"
            title="Try it"
            onClick={(e) => e.stopPropagation()}
          >
            <ArrowTopRightOnSquareIcon className="w-4 h-4 text-blue-400" />
          </a>
        )}
        <svg
          className={`w-4 h-4 text-gray-500 transition-transform flex-shrink-0 ${expanded ? 'rotate-180' : ''}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </div>

      {expanded && (
        // indented under the path from 640px up; phones keep the whole card width for the details
        <div className="mt-3 sm:pl-10 space-y-2">
          {endpoint.sampleUrl && (
            <div>
              <h4 className="text-xs text-gray-500 uppercase mb-1">Try it</h4>
              <div className="bg-gray-900 rounded p-2 flex items-center justify-between gap-2">
                <a
                  href={endpoint.sampleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-w-0 text-blue-400 hover:text-blue-300 text-xs break-all"
                >
                  {endpoint.sampleUrl}
                </a>
                <CopyButton text={endpoint.sampleUrl} />
              </div>
            </div>
          )}

          {endpoint.params && endpoint.params.length > 0 && (
            <div>
              <h4 className="text-xs text-gray-500 uppercase mb-1">Parameters</h4>
              <ul className="space-y-0.5">
                {endpoint.params.map((param, i) => (
                  <li key={i} className="text-xs text-gray-300 break-words">
                    <code className="text-yellow-400">{param.split(' ')[0]}</code>
                    <span className="text-gray-500 ml-1">
                      {param.includes('(') ? param.substring(param.indexOf('(')) : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {endpoint.response && (
            <div>
              <h4 className="text-xs text-gray-500 uppercase mb-1">Response</h4>
              <div className="bg-gray-900 rounded p-2 flex items-start justify-between gap-2">
                <code className="min-w-0 text-green-400 text-xs break-all">
                  {endpoint.response}
                </code>
                <CopyButton text={endpoint.response} />
              </div>
            </div>
          )}

          {endpoint.example && (
            <div>
              <h4 className="text-xs text-gray-500 uppercase mb-1">Example</h4>
              <div className="bg-gray-900 rounded p-2 flex items-start justify-between gap-2">
                <code className="min-w-0 text-cyan-400 text-xs break-all">{endpoint.example}</code>
                <CopyButton text={endpoint.example} />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function ApiDocsPage() {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [explorerName, setExplorerName] = useState('Explorer');
  const [baseUrl, setBaseUrl] = useState('');
  const [currencySymbol, setCurrencySymbol] = useState('ETH');

  useEffect(() => {
    const fetchConfig = async () => {
      try {
        const response = await fetch('/api/config/client');
        if (response.ok) {
          const data = await response.json();
          setExplorerName(data.explorer?.name || 'Explorer');
          setBaseUrl(data.network?.explorer || window.location.origin);
          setCurrencySymbol(data.currency?.symbol || 'ETH');
        }
      } catch (error) {
        console.error('Failed to fetch config:', error);
        setBaseUrl(window.location.origin);
      }
    };
    fetchConfig();
  }, []);

  const filteredCategories = apiCategories
    .map((category) => ({
      ...category,
      endpoints: category.endpoints.filter(
        (endpoint) =>
          endpoint.path.toLowerCase().includes(searchQuery.toLowerCase()) ||
          endpoint.description.toLowerCase().includes(searchQuery.toLowerCase())
      ),
    }))
    .filter(
      (category) =>
        (selectedCategory === null || category.name === selectedCategory) &&
        (searchQuery === '' || category.endpoints.length > 0)
    );

  return (
    <div className="min-h-screen bg-gray-900">
      {/* Header */}
      <div className="bg-gradient-to-r from-purple-900/50 to-blue-900/50 border-b border-gray-800">
        <div className="max-w-7xl mx-auto px-4 py-8">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
            <div className="flex items-center gap-4 min-w-0">
              <div className="p-3 bg-purple-500/20 rounded-xl flex-shrink-0">
                <DocumentTextIcon className="w-8 h-8 text-purple-400" />
              </div>
              <div className="min-w-0">
                <h1 className="text-2xl font-bold text-white">API Documentation</h1>
                <p className="text-gray-400 text-sm break-words">{explorerName} REST API</p>
              </div>
            </div>
            {/* The machine-readable description of every endpoint (plain links: a JSON file, not a page) */}
            <div className="flex flex-wrap items-center gap-2">
              <a
                href="/api/openapi"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/40 rounded-lg text-purple-300 text-sm transition-colors"
              >
                <CodeBracketIcon className="w-4 h-4" />
                OpenAPI 3.1 JSON
              </a>
              <a
                href="/api/openapi"
                download="openapi.json"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-gray-800 hover:bg-gray-700 border border-gray-700 rounded-lg text-gray-300 text-sm transition-colors"
              >
                <ArrowDownTrayIcon className="w-4 h-4" />
                Download
              </a>
            </div>
          </div>

          {/* Search */}
          <div className="flex flex-wrap gap-4 mt-6">
            <div className="grow basis-64 min-w-0">
              <div className="relative">
                <MagnifyingGlassIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500" />
                <input
                  type="text"
                  placeholder="Search endpoints..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-10 pr-4 py-2 bg-gray-800 border border-gray-700 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-purple-500 text-sm"
                />
              </div>
            </div>
            {/* On a phone the URL goes under its label (smaller), and a long one wraps */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 max-w-full">
              <span className="text-gray-500 text-sm flex-shrink-0">Base URL:</span>
              <div className="flex items-center gap-2 min-w-0">
                <code className="min-w-0 px-2 py-1 bg-gray-800 rounded text-purple-400 text-xs sm:text-sm break-all">
                  {baseUrl || ''}
                </code>
                <CopyButton text={baseUrl || ''} />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-7xl mx-auto px-4 py-6">
        <div className="flex flex-col lg:flex-row gap-6">
          {/* Sidebar */}
          <div className="lg:w-72 flex-shrink-0">
            <div className="sticky top-4">
              <h3 className="text-xs font-semibold text-gray-500 uppercase mb-2">Categories</h3>
              <nav className="space-y-1">
                <button
                  onClick={() => setSelectedCategory(null)}
                  className={`w-full text-left px-3 py-2 rounded text-sm transition-colors ${
                    selectedCategory === null
                      ? 'bg-purple-500/20 text-purple-400'
                      : 'text-gray-400 hover:bg-gray-800 hover:text-white'
                  }`}
                >
                  All Endpoints
                </button>
                {apiCategories.map((category) => (
                  <button
                    key={category.name}
                    onClick={() => setSelectedCategory(category.name)}
                    className={`w-full text-left px-3 py-2 rounded text-sm transition-colors flex items-center gap-2 ${
                      selectedCategory === category.name
                        ? 'bg-purple-500/20 text-purple-400'
                        : 'text-gray-400 hover:bg-gray-800 hover:text-white'
                    }`}
                  >
                    <span className="flex-shrink-0">{category.icon}</span>
                    <span className="flex-1 min-w-0 text-left">
                      {category.name.split(' - ')[0]}
                    </span>
                    {category.badge && (
                      <span className="flex-shrink-0 px-1.5 py-0.5 bg-green-500/20 text-green-400 text-[10px] rounded">
                        {category.badge}
                      </span>
                    )}
                  </button>
                ))}
              </nav>

              <div className="mt-6 p-3 bg-gray-800/50 rounded-lg">
                <h4 className="text-xs font-semibold text-white mb-2">Links</h4>
                <div className="space-y-1 text-xs">
                  <Link href="/" className="block text-purple-400 hover:text-purple-300">
                    ← Explorer
                  </Link>
                  <Link href="/stats" className="block text-gray-400 hover:text-white">
                    Statistics
                  </Link>
                  <Link href="/contracts" className="block text-gray-400 hover:text-white">
                    Contracts
                  </Link>
                  <Link href="/contract/verify" className="block text-gray-400 hover:text-white">
                    Verify Contract
                  </Link>
                </div>
              </div>
            </div>
          </div>

          {/* Content */}
          <div className="flex-1 min-w-0 space-y-6">
            {filteredCategories.map((category) => (
              <div key={category.name} id={category.name.toLowerCase().replace(/\s+/g, '-')}>
                <div className="flex items-center gap-2 mb-3">
                  <div className="p-1.5 bg-gray-800 rounded text-purple-400 flex-shrink-0">
                    {category.icon}
                  </div>
                  {/* the badge goes under a long name on a narrow screen */}
                  <div className="min-w-0">
                    <h2 className="text-lg font-bold text-white flex flex-wrap items-center gap-x-2 gap-y-1">
                      {category.name}
                      {category.badge && (
                        <span className="px-2 py-0.5 bg-green-500/20 text-green-400 text-xs rounded">
                          {category.badge}
                        </span>
                      )}
                    </h2>
                    <p className="text-gray-500 text-xs break-words">{category.description}</p>
                  </div>
                </div>

                <div className="space-y-2">
                  {category.endpoints.map((endpoint, i) => (
                    <EndpointCard key={i} endpoint={endpoint} />
                  ))}
                </div>
              </div>
            ))}

            {filteredCategories.length === 0 && (
              <div className="text-center py-12">
                <MagnifyingGlassIcon className="w-12 h-12 text-gray-600 mx-auto mb-4" />
                <p className="text-gray-400">
                  No endpoints found matching &quot;{searchQuery}&quot;
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="max-w-7xl mx-auto px-4 pb-8">
        <div className="grid md:grid-cols-2 gap-4">
          <div className="bg-blue-500/10 border border-blue-500/30 rounded-lg p-4">
            <h3 className="text-blue-400 font-semibold text-sm mb-2">📝 Notes</h3>
            <ul className="text-gray-400 text-xs space-y-1">
              <li>• Rate limit: 100 requests/minute (fewer for verification, exports and scans)</li>
              <li>• CORS enabled for all endpoints</li>
              <li>• Amounts in wei (÷10^18 for {currencySymbol})</li>
            </ul>
          </div>
          <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-lg p-4">
            <h3 className="text-yellow-400 font-semibold text-sm mb-2">🔒 Security</h3>
            <ul className="text-gray-400 text-xs space-y-1">
              <li>• Input validation on all endpoints</li>
              <li>• Security headers included</li>
              <li>
                <a
                  href="https://github.com/virbicoin/vbc-explorer/security"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-yellow-400 hover:underline"
                >
                  Report vulnerabilities
                </a>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
