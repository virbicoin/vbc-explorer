<p align="center">
  <img src="public/img/explorer-logo.png" alt="VBC Explorer Logo" height="150">
</p>

<h1 align="center">VirBiCoin Explorer</h1>

<p align="center">
  <strong>Modern Real-time Blockchain Explorer for EVM-Compatible Networks</strong>
</p>

<p align="center">
  <a href="https://explorer.virbicoin.com">
    <img src="https://img.shields.io/badge/Explorer-explorer.virbicoin.com-cyan?style=for-the-badge&logo=google-chrome&logoColor=white" alt="Explorer">
  </a>
  <a href="https://www.virbicoin.com">
    <img src="https://img.shields.io/badge/Website-virbicoin.com-green?style=for-the-badge&logo=ethereum&logoColor=white" alt="Website">
  </a>
  <a href="https://discord.virbicoin.com">
    <img src="https://img.shields.io/badge/Discord-Join-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Discord">
  </a>
</p>

<p align="center">
  <a href="https://github.com/virbicoin/vbc-explorer/actions/workflows/lint.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/virbicoin/vbc-explorer/lint.yml?style=flat-square&label=CI" alt="CI">
  </a>
  <img src="https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js" alt="Next.js">
  <img src="https://img.shields.io/badge/TypeScript-7-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Mongoose-9-47A248?style=flat-square&logo=mongodb&logoColor=white" alt="Mongoose">
  <img src="https://img.shields.io/badge/Node.js-22.18%2B%20%7C%2024.11%2B-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/EIP--3091-Supported-brightgreen?style=flat-square" alt="EIP-3091">
  <a href="https://opensource.org/licenses/MIT">
    <img src="https://img.shields.io/badge/License-MIT-yellow?style=flat-square" alt="License: MIT">
  </a>
</p>

---

A modern, real-time blockchain explorer for any EVM-compatible network built with Next.js 16 App Router, TypeScript, and MongoDB. Features advanced NFT support, contract verification, comprehensive token analytics, built-in DEX, a cross-chain bridge, and Token Launchpad.

**This project is a fork of [ETC Explorer](https://github.com/ethereumclassic/explorer), enhanced with modern technologies and additional features.**

## ✨ Key Features

- **🔍 Advanced Search** - Search blocks, transactions, addresses, tokens, and contracts with intelligent filtering
- **💎 NFT Explorer** - Complete ERC-721 and ERC-1155 support with metadata, image galleries, and collection analytics
- **📊 Real-time Analytics** - Network statistics, gas price tracking, and blockchain performance metrics
- **⛽ Gas Tracker** - Real-time gas price tracking with slow/standard/fast/instant tiers
- **📈 Daily Statistics** - Historical transaction and block statistics with charts
- **🌐 Network Info** - Node version, client info, and network details
- **🛡️ Contract Verification** - Smart contract source code verification with Solidity compiler integration
- **📋 Contracts List** - Browse all verified and unverified contracts
- **⏳ Pending Transactions** - View pending transactions in mempool
- **💰 Token Management** - Comprehensive ERC-20, ERC-721, and ERC-1155 token tracking with holder analytics
- **📈 Rich List** - Real-time account balance tracking and wealth distribution analysis
- **📥 CSV Export** - Etherscan/BscScan-compatible transaction & token-transfer CSV downloads per address (tax-tool friendly)
- **🏷️ Address Name Tags** - Public labels for known addresses (DEX, Launchpad, Bridge, pools) with config-driven overrides
- **🔍 Decoded Input Data** - Transaction calldata decoded against verified contract ABIs (function signature + arguments)
- **🛂 Token Approval Checker** - Review and revoke ERC-20 allowances at `/approvals` (BscScan-style, wallet-connected revoke)
- **💸 Price Tracking** - Live price updates with priority fallback (CoinGecko → CoinMarketCap → Coinpaprika → DEX)
- **⚡ Live Updates** - New blocks show within seconds: the pages follow the node's public WebSocket (`network.wsUrl`) and fall back to polling
- **📱 Responsive Design** - Mobile-first design optimized for all devices
- **🔗 EIP-3091 Support** - Direct URI redirection for ethereum: links
- **🔄 DEX (Swap)** - Decentralized token exchange with Uniswap V2 style AMM
- **💧 Liquidity Pools** - Provide liquidity and earn trading fees
- **🌾 Yield Farming** - Stake LP tokens to earn rewards
- **🌉 Cross-Chain Bridge** - Lock-and-mint bridge that moves the native coin 1:1 to a wrapped token on a remote chain
- **🎨 Token Launchpad V2** - No-code token creation with metadata, transfer, approve, burn, and pause features
- **⚙️ Dynamic Configuration** - All settings configurable via config.json for multi-chain support

## 💱 DEX Features

The explorer includes a built-in decentralized exchange (DEX) with the following features:

### Swap
- Token swapping with automatic price calculation
- Slippage tolerance configuration
- Price impact warnings
- Multi-hop routing support
- **Operator's note on a token (optional)** - `tokenNotes` in `config.json` maps a contract address to one line (for example who issued the token and what backs it). The swap and liquidity forms show it next to the token. Keys are addresses only: a note never follows a symbol.

### Liquidity Pools
- Add/remove liquidity for token pairs
- LP token management
- Real-time pool statistics
- Trading fee earnings (0.3%: 0.25% to LPs, 0.05% protocol)

### DEX API Integrations

#### GeckoTerminal Compatible (Full V2 API)
| Endpoint | Description |
|----------|-------------|
| `/api/dex/geckoterminal/networks` | Network/chain information |
| `/api/dex/geckoterminal/dexes` | DEX list |
| `/api/dex/geckoterminal/pools` | All pools with statistics |
| `/api/dex/geckoterminal/pool/[address]` | Single pool detail with tokens |
| `/api/dex/geckoterminal/token/[address]` | Token information |
| `/api/dex/geckoterminal/ohlcv/[pool]` | OHLCV candlestick data |
| `/api/dex/geckoterminal/trades/[pool]` | Recent trades/swaps |
| `/api/dex/geckoterminal/simple/price` | Batch token prices |
| `/api/dex/geckoterminal/trending_pools` | Trending pools by volume |
| `/api/dex/geckoterminal/new_pools` | Recently created pools |
| `/api/dex/geckoterminal/search/pools` | Search pools by query |
| `/api/dex/geckoterminal/info` | DEX metadata |

#### CoinMarketCap Compatible
- `/api/dex/cmc/summary`, `/api/dex/cmc/ticker`, `/api/dex/cmc/assets`

#### DefiLlama Compatible
- `/api/dex/defillama`, `/api/dex/defillama/tvl`, `/api/dex/defillama/pools`

#### Farms
- `/api/dex/farms`: the MasterChef's farms and the reward APR of each (`{ data: [{ pid, lpToken, apr }] }`, percent a year, null when unknown); the farm page shows it

#### Where the figures come from
Every DEX API (the DEX pages and the three formats above) takes its figures from one calculation,
`lib/dex/market.ts`. The pools' reserves now are read from the node; their history comes from the
event log index (the `logs` job): the pair's `Sync` event after every change of the reserves and
its `Swap` event for every trade, complete from the pair's creation. USD values are the DEX's own:
the stablecoin is $1, the wrapped coin is worth what it trades for against the stablecoin, another
token is worth its rate in its deepest pool against the stablecoin or the coin, and a past value
uses the reserves at that time (a trade is valued at the prices of its block). A figure that
cannot be read from these sources (a pool with neither the stablecoin, the coin nor a priced token
in it, a creation time the indexes do not have) is `null`, never an estimate.

#### Price Data
- `/api/dex/external-price` - Native coin price (with its source) and DEX TVL

### Yield Farming
- Stake LP tokens to earn reward tokens
- Real-time APR calculation
- No lock-up period - withdraw anytime
- Harvest rewards at any time

### Contract Requirements

To enable DEX features, deploy and configure the following contracts:

| Contract | Description |
|----------|-------------|
| Factory | UniswapV2Factory for creating pairs |
| Router | UniswapV2Router02 for swapping |
| MasterChef | Farming rewards distribution |
| Reward Token | Token distributed as farming rewards |
| WETH/Wrapped Native | Wrapped native currency token |

Configure contract addresses in `config.json` under the `dex` section.

## 🎨 Token Launchpad

The explorer includes a Token Launchpad feature for creating and managing custom tokens:

### Create Tokens
- **No-Code Token Creation** - Create ERC-20 tokens without writing code
- **Custom Metadata** - Set logo URL, description, and website
- **External Image Support** - Use any HTTPS image URL for token logo
- **Draft Persistence** - Form inputs survive tab switches, so filled-in metadata is never silently lost
- **Configurable Supply** - Define total supply and decimals
- **Creation Fee** - Configurable fee per token creation

### Factory-Authenticated Registration (v0.8.7)

`POST /api/launchpad/register` accepts only `{ "tokenAddress": "0x..." }`. The server asks the configured TokenFactory contracts (`launchpad.factoryAddress` and `launchpad.legacyFactories`) whether they created the token — `isFactoryToken()`, or membership in `getAllTokens()` for legacy factories without it — and takes creator, name, symbol, decimals, supply, creation time and metadata from `tokenInfo()` and the token contract (`lib/launchpad/factory.ts`). Nothing from the request body is persisted. Addresses no factory knows get `404`; an already registered address returns `200` with the stored record; the creator's first holder row uses the real `balanceOf()`. `GET /api/launchpad/sync` is read-only (last sync time and result from `scan_progress`), `POST /api/launchpad/sync` runs an immediate import with a 60 s cooldown (`429`), and the periodic factory → `tokens` import runs inside `npm run tokens` (startup and hourly; `npm run tokens -- --sync-launchpad` for one shot). `npm run flag-spam-tokens -- --audit-launchpad` lists Launchpad-sourced tokens no factory knows and records `factoryVerified: false`; the token page shows a "Not factory-verified" badge for them.

### Security Features
- **HTTPS-Only Images** - Only secure HTTPS URLs allowed for token logos
- **XSS Protection** - Malicious URL patterns blocked (javascript:, data:, etc.)
- **SVG Sandboxing** - External SVG images rendered with CSP restrictions
- **Input Validation** - All token metadata validated before display

### Manage Your Tokens
- **📤 Transfer** - Send tokens to other addresses
- **✅ Approve** - Set allowances for DEX and smart contracts (with unlimited option)
- **🔥 Burn** - Permanently burn tokens to reduce supply
- **⏸️ Pause/Unpause** - Pause token transfers (owner only)
- **📝 Edit Metadata** - Update logo, description, and website after creation in a single transaction (owner only); tokens without a logo show a "No Logo" badge pointing here
- **🦊 MetaMask Integration** - One-click add tokens to MetaMask wallet

### Token Details Page
- **Overview** - Total supply, decimals, creator, and owner info
- **👥 Holders** - View all token holders with balance and percentage
- **📜 Transfers** - Complete transaction history with pagination

### Contract Requirements

Deploy a TokenFactory contract and configure the address in `config.json` under the `launchpad` section.

### Token Features
- Native `burn()` function for token burning
- `pause()` / `unpause()` functions for owner control
- On-chain metadata (logo URL, description, website)
- Ownable with ownership transfer support
- Full ERC-20 compatibility

## 🌉 Cross-Chain Bridge

The explorer includes an optional lock-and-mint bridge that moves the native coin between this chain and a remote EVM chain at a 1:1 ratio.

### How It Works

- **Deposit (native → wrapped)** - Lock the native coin in the vault contract on this chain; the relayer mints an equal amount of the wrapped token on the remote chain.
- **Withdraw (wrapped → native)** - Approve and burn the wrapped token on the remote chain; the relayer releases the locked native coin back on this chain.
- **Recipient override** - Send the bridged amount to any address, not just the connected wallet.
- **Backing** - The page reads the coins locked in the vault and the wrapped supply from both chains and shows the first as a percentage of the second, cut (not rounded) to two decimals, so a vault below the supply never reads as 100%.
- **Operator's notice (optional)** - `route.notice` lists what the bridge's operator states about the route, one paragraph per entry: who holds the validator and admin keys, audits, limits, what cannot be refunded. The page shows it above the form. The page itself makes no claim about who runs a bridge: that is a fact of a deployment, not of this code.
- **Minimum and fee (optional)** - When the bridge's relayer applies a minimum deposit and a fee, list them in `route.depositTerms`: the form then shows both, the amount that will arrive (deposit minus fee), and refuses a deposit below the minimum. Terms that start at a later block are announced on the form in advance, and the form already holds deposits to them from an hour before they start (a deposit is mined after the form checked it, and the relayer goes by the block it was mined in). The terms are the relayer's; the page only displays them.
- **Review of large transfers (optional)** - When the bridge's signers hold back large transfers until the operator has approved them, describe that in `route.review`: a transfer above `above` waits about `hours` hours and then for the approval, in both directions. One that takes the smaller transfers of the last `hours` hours above `total` waits about `hours` hours too: a deposit then for the approval, a withdrawal only until there is room again. The form says so before the transfer is sent. The page only states it; the signers decide.

### Convert to Other Assets

When configured, the bridge can also deliver remote-chain assets (e.g. BNB or USDT) instead of just the wrapped token — both via a config-driven Uniswap-V2 router:

- **In-page Convert widget** - Swap already-bridged wrapped tokens into the configured outputs with live quotes, slippage presets and multi-hop routing (`route.remote.swap`).
- **One-transaction auto-convert** - A "Receive as" selector on the deposit form. The deposit goes through a lock-and-swap contract that records the desired output and a guaranteed minimum on-chain; the remote executor converts on arrival, falling back to the wrapped token if the minimum can't be met (`route.autoSwap.lockAndSwap`).

### Security

- Cross-chain mints and releases require **M-of-N validator signatures** (EIP-712), each validator re-verifying the source-chain event before signing. Who holds the validator keys differs per deployment: state it in `route.notice`.
- The off-chain relayer only relays; it cannot mint or release without a valid quorum of signatures.

### Contract Requirements

To enable the bridge, deploy and configure:

| Contract | Chain | Description |
|----------|-------|-------------|
| Vault | This chain | Locks/releases the native coin |
| Wrapped Token | Remote chain | BEP-20/ERC-20 minted against locked coins |
| Bridge | Remote chain | Mints on deposit, burns on withdraw, verifies signatures |

Set `bridge.enabled: true` and configure the `bridge` section in `config.json`. The Bridge navigation link and page appear only when the bridge is enabled. The bridge is defined as a list of routes so more assets/destinations can be added over time:

```jsonc
"bridge": {
  "enabled": true,
  "relayEtaSeconds": 180,
  "routes": [
    {
      "id": "native-bsc",
      "asset": { "kind": "native", "symbol": "TOKEN", "decimals": 18 },
      "vault": "0x…",                                  // lock vault on this chain
      "autoSwap": { "lockAndSwap": "0x…" },            // optional: one-tx auto-convert entry
      "depositTerms": [                                // optional: the relayer's minimum and fee,
        { "fromBlock": 3450000, "min": "100", "fee": "10" }  // from a block of this chain on
      ],
      "review": {                                      // optional: transfers that wait for the operator,
        "fromBlock": 3600000, "above": "2000", "total": "5000", "hours": 24  // from a block of this chain on
      },
      "notice": [ "…" ],                               // optional: the operator's statements, shown above the form
      "remote": {
        "chainId": 56, "name": "BNB Smart Chain", "nativeSymbol": "BNB",
        "rpcUrl": "…", "explorer": "…",
        "bridge": "0x…", "wrappedToken": "0x…", "wrappedSymbol": "wTOKEN",
        "dexName": "PancakeSwap", "swapUrl": "…",       // optional: external DEX link
        "swap": {                                        // optional: in-page Convert widget
          "router": "0x…", "wrappedNative": "0x…",
          "outputs": [ { "symbol": "BNB", "kind": "native", "decimals": 18 } ]
        }
      }
    }
  ]
}
```

`asset.kind` is `native` or `erc20` (with a `token` address). The legacy single `vault` + `remote` shape (without `routes`) is still supported. See `config.example.json` for the full annotated template.

Deprecated or broken contracts can be hidden from the contracts list via `blacklist.contracts` (an array of `{ address, name, reason }`); their address pages remain reachable.

## 🚀 Multi-Chain Compatibility

This explorer is designed to work with any Ethereum-compatible blockchain. Easily configure it for different networks:

### Quick Setup for Other Chains

```bash
# Clone the repository
git clone https://github.com/virbicoin/vbc-explorer
cd vbc-explorer

# Install dependencies
npm install

# Copy and edit configuration
cp config.example.json config.json
# Edit config.json with your chain's settings

# Start the explorer
npm run dev
```

### Configuration Example

`config.json` holds only what neither the chain nor a default can supply. The smallest one:

```json
{
  "web3Provider": { "url": "http://localhost:8545" },
  "currency": { "name": "Ether", "symbol": "ETH" },
  "network": { "chainId": 1, "name": "Ethereum" },
  "database": { "uri": "${MONGODB_URI}" }
}
```

`config.example.json` shows the optional sections (DEX, Launchpad, bridge, prices, block rewards, name tags, ...). For a DEX, `dex.router` and `dex.masterChef` are enough: the factory, the wrapped native token (`WETH()`, or the coin's own name such as `WBNB()`), the reward token, every pair with its tokens and the farms are read from those contracts when the explorer and its jobs start and every ten minutes. A value written in `config.json` is used instead of the chain's.

### Plain block explorer

The DEX, the Token Launchpad, the bridge and the richlist are optional. Without them the explorer is a plain block explorer: blocks, transactions, addresses, tokens and NFTs, contracts and their verification, internal transactions (with a trace node), stats, and the Etherscan / Blockscout APIs.

Each part has a switch in `config.json`; [lib/features.ts](lib/features.ts) reads them:

| Part | Switch | Default |
|------|--------|---------|
| DEX (pages, `/api/dex/*` incl. the GeckoTerminal / CMC / DefiLlama APIs, the DEX price, swap and LP sync) | `dex.enabled` | off (the section also needs the contract addresses) |
| Token Launchpad (pages, `/api/launchpad/*`, the factory sync) | `launchpad.enabled` | off |
| Bridge page | `bridge.enabled` | off |
| Richlist (page, `/api/richlist`, the `richlist` app that keeps account balances) | `richlist.enabled` | on |

For a plain block explorer, leave the `dex`, `launchpad` and `bridge` sections out (or set `enabled` to false), switch the richlist off, and turn off the DEX price source:

```json
{
  "richlist": { "enabled": false },
  "currency": {
    "priceApi": { "dex": { "enabled": false } }
  }
}
```

A part that is off has no pages and no API: its paths answer 404 (`proxy.ts`; JSON in the API's error format, the not-found page for pages), the header hides its link, the sitemap leaves it out, and the worker does not run its jobs (`npm run worker -- --plan`). `/api/v2/stats` reports `total_addresses` as null without the richlist, which is what keeps the account balances.

Pages are prerendered when the app is built, so after changing a switch run `npm run build` and restart the explorer, as for any `config.json` value shown on pages (the 404s follow the running config after a restart; the header and the sitemap follow the build). The background jobs follow the same switches: a part that is off has no job running (see "Background jobs").

Checked on a fresh install (2026-11-27): with all four parts off, their pages and API routes answer 404, the header and the sitemap list none of them, the stats page has no Rich List card, `tokens` skips the LP and Launchpad syncs, and the worker does not start the richlist job.

### Supported Networks
- ✅ Your Chain (native support)
- ✅ Any EVM-compatible blockchain
- ✅ Custom gas units and currency symbols
- ✅ Configurable RPC endpoints
- ✅ Multi-chain token standards (ERC-20/721/1155)

## 📋 Core Features

### 🔍 **Advanced Explorer**
- **Real-time Blockchain Sync** - The sync follows the chain head; the home page and the lists refresh on their own
- **Block Explorer** - Detailed block information with transaction lists
- **Transaction Analytics** - Gas tracking, status monitoring, and transfer analysis
- **Address Analytics** - Balance history, transaction patterns, and token holdings

### 💎 **NFT & Token Support**
- **ERC-721 NFT Gallery** - Image galleries with metadata display and collection analytics
- **ERC-1155 Multi-Token** - Advanced multi-token standard support
- **ERC-20 Tracking** - Complete token analytics with holder distribution
- **Token Metadata** - Automatic metadata loading and IPFS support
- **Collection Statistics** - Floor prices, volumes, and trading analytics

### 🛡️ **Smart Contract Features**  
- **Contract Verification** - Solidity source code verification and publishing
- **Contract Interaction** - Read and write any contract from the browser (`/contract/interact?address=…`): the functions of a verified contract are listed without pasting an ABI, reads go to the node, writes are signed in the connected wallet after the call was tried against the node (a call that would revert says why before the wallet is asked). Call data is shown as the function it calls when the target is verified, and can be built from a function of the target, which makes the classic multisig wallets usable: an owner sees what transaction 7 does, and whether its call succeeds when tried now, before confirming or executing it. Once a write is mined, the page lists the events it emitted (a multisig wallet may succeed while reporting, with an event, that the call it made failed). A link can name the function and its arguments (`&method=confirmTransaction&args=7`); values that came from a link are marked as such
- **Bytecode Analysis** - Contract bytecode inspection and analysis
- **ABI Support** - Automatic ABI detection and function calling

### 📊 **Analytics & Statistics**
- **Network Statistics** - Hashrate, difficulty, and network health metrics  
- **Rich List** - Real-time wealth distribution and account rankings
- **Price Tracking** - Multi-API price feeds with historical data
- **Gas Analytics** - Gas price tracking with unit customization (Gniku/niku)
- **Block Reward Countdown** - Live countdown to the next change in the configured block reward schedule
- **Performance Metrics** - Transaction throughput and network performance

### 🔗 **Advanced Integration**
- **EIP-3091 URI Support** - ethereum: link handling for seamless wallet integration
- **REST API** - Complete API for external integrations
- **Multi-language Support** - Configurable currency units and symbols
- **Mobile Responsive** - Optimized experience across all devices

### 🔎 **SEO & Discoverability**
- **Per-entity metadata** - Server-rendered titles, descriptions and canonical URLs for every block, transaction, address and token, enriched off the render path with live data (token name/symbol, tx value, address balance)
- **Dynamic Open Graph images** - Branded 1200×630 link-preview cards generated per entity (`summary_large_image`)
- **Structured data (JSON-LD)** - BreadcrumbList on entity pages; WebSite (with a sitelinks search action) and Organization site-wide
- **Sitemap & robots.txt** - Generated `sitemap.xml` and `robots.txt`, custom `noindex` 404, and shareable `/search?q=` URLs
- **Config-driven & generic** - All names derive from `config.json`, so SEO works on any chain with no hardcoded coin names

## 🛠️ Tech Stack

### Frontend
- **Next.js 16+** - App Router with React Server Components
- **React 19+** - Latest React with Concurrent Features  
- **TypeScript 7+** - Native (Go-based) compiler with full type safety
- **Tailwind CSS v4+** - Utility-first styling with custom design system
- **Heroicons** - Beautiful SVG icon library

### Backend & API
- **Next.js API Routes** - Serverless API endpoints
- **Node.js 22.18+ / 24.11+** - Runtime environment (Node 24 LTS recommended, see `.nvmrc`; Node 20 reached end-of-life on 2026-04-30)
- **viem 2** - Node access (JSON-RPC, contract calls, ABI encoding) on the server and in the browser; **wagmi 3** for wallets
- **MongoDB 8+** - Document database for scalable data storage
- **Mongoose 9+** - ODM for MongoDB with schema validation

### Development & Tooling
- **TypeScript** - Static type checking and IntelliSense
- **ESLint** - Code linting with custom rules
- **Prettier** - Automated code formatting  
- **Vitest** - Unit tests for pure logic plus MongoDB tests via mongodb-memory-server (`npm run test`)
- **tsx** - TypeScript execution for tools and scripts (ts-node replacement for TypeScript 7)

### Deployment & Production
- **Docker** - Containerized deployment
- **PM2** - Production process management
- **Next.js Build** - Optimized production builds

### Key Directories

- **`app/`** - Next.js App Router with page components and API routes
- **`lib/`** - Shared utilities, database connections, and configuration
- **`models/`** - MongoDB schemas and data models  
- **`tools/`** - Background services for blockchain synchronization
- **`public/`** - Static assets including images, CSS, and client libraries
    
## System Architecture

```mermaid
graph TB
    subgraph "Frontend Layer"
        A[Next.js App Router]
        B[React Components]
        C[TypeScript]
        D[Tailwind CSS]
    end
    
    subgraph "API Layer"
        E[Next.js API Routes]
        F[Data Fetching]
        G[Real-time Updates]
    end
    
    subgraph "Data Processing Layer"
        H[Sync Service]
        I[Stats Service]
        J[Price Service]
        K[Tokens Service]
        L[Richlist Service]
    end
    
    subgraph "Database Layer"
        M[MongoDB]
        N[Mongoose ODM]
        O[Data Models]
    end
    
    subgraph "Blockchain Layer"
        P[EVM Node]
        Q[viem]
        R[RPC Connection]
    end
    
    subgraph "External Services"
        S[Price APIs]
        T[NFT Metadata]
        U[Contract Verification]
    end
    
    A --> E
    B --> E
    C --> E
    D --> A
    
    E --> F
    F --> G
    
    F --> H
    F --> I
    F --> J
    F --> K
    F --> L
    
    H --> N
    I --> N
    J --> N
    K --> N
    L --> N
    
    N --> M
    O --> N
    
    H --> Q
    I --> Q
    J --> Q
    K --> Q
    L --> Q
    
    Q --> R
    R --> P
    
    J --> S
    K --> T
    L --> U
    
    style A fill:#1e40af
    style B fill:#1e40af
    style C fill:#1e3a8a
    style D fill:#0ea5e9
    style M fill:#059669
    style P fill:#ea580c
```

## Data Flow Architecture

```mermaid
sequenceDiagram
    participant User
    participant Frontend
    participant API
    participant Sync
    participant Database
    participant Blockchain
    
    User->>Frontend: Access Explorer
    Frontend->>API: Request Data
    API->>Database: Query Stored Data
    Database-->>API: Return Data
    API-->>Frontend: Send Response
    Frontend-->>User: Display Information
    
    loop Real-time Sync
        Sync->>Blockchain: Poll New Blocks
        Blockchain-->>Sync: Block Data
        Sync->>Database: Store Block Data
        Sync->>Database: Update Statistics
        Sync->>Database: Process Transactions
        Sync->>Database: Update Token Balances
        Sync->>Database: Update Rich List
    end
    
    loop Price Updates
        Sync->>External APIs: Fetch Price Data
        External APIs-->>Sync: Price Information
        Sync->>Database: Update Price Data
    end
```

## Project Structure

```
/
|-- app
|    |-- api
|    |   |-- address/         # Address info, transactions, tokens, mining
|    |   |-- block/           # Block details
|    |   |-- blocks/          # Block listing
|    |   |-- blockheight/     # Current block height
|    |   |-- circulating_supply/  # Circulating supply
|    |   |-- compile/         # Solidity compilation
|    |   |-- config/          # Client config API
|    |   |-- contract/        # Contract verification & interaction
|    |   |-- contracts/       # Contract listing
|    |   |-- dex/             # DEX APIs (core, CMC, DefiLlama, GeckoTerminal)
|    |   |-- launchpad/       # Token Launchpad APIs
|    |   |-- network/         # Network/node info
|    |   |-- realtime/        # Real-time data
|    |   |-- richlist/        # Rich list API
|    |   |-- search/          # Search APIs
|    |   |-- stats/           # Network statistics, gas, daily stats
|    |   |-- tokens/          # Token APIs
|    |   |-- total_supply/    # Total supply
|    |   |-- transactions/    # Transaction listing & pending
|    |   |-- tx/              # Transaction details
|    |   |-- v2/              # Blockscout v2 compatible APIs
|    |   |-- web3relay/       # Web3 RPC relay
|    |   |-- route.ts         # Etherscan-compatible API
|    |-- api-docs/            # API documentation page
|    |-- components/          # Page-specific components
|    |-- address/             # Address pages
|    |-- block/               # Block pages
|    |-- blocks/              # Blocks list page
|    |-- contract/            # Contract verification pages
|    |-- contracts/           # Contracts list page
|    |-- dex/                 # DEX pages (Swap, Pool, Farm, Analytics, Docs)
|    |-- ethereum/            # EIP-3091 redirect handler
|    |-- launchpad/           # Token Launchpad pages
|    |-- network/             # Network info page
|    |-- richlist/            # Rich list pages
|    |-- search/              # Search results page
|    |-- stats/               # Statistics page
|    |-- token/               # Token detail pages
|    |-- tokens/              # Tokens list page
|    |-- transactions/        # Transactions list page
|    |-- tx/                  # Transaction detail pages
|    |-- txs/                 # Pending transactions page
|    |-- page.tsx             # Homepage
|    |-- layout.tsx           # Root layout
|    |-- globals.css          # Global styles
|-- abi/                      # Smart contract ABIs
|-- components/               # Shared React components
|-- config/                   # Configuration files (farming.ts)
|-- hooks/                    # Custom React hooks
|-- lib/
|    |-- cache/               # In-memory caching
|    |-- db/                  # Database helpers (connected handle, indexes, URI)
|    |-- dex/                 # DEX utilities & cache service
|    |-- security/            # Input validation & rate limiting
|    |-- services/            # NFT ownership and metadata
|    |-- utils/               # Utility functions
|    |-- web3/                # Node client (viem): getClient(), callContract()
|    |-- bigint-utils.ts      # BigInt utilities
|    |-- client-config.ts     # Client-side config
|    |-- config.ts            # Server-side config
|    |-- db.ts                # Database connection
|    |-- etherUnits.ts        # Unit conversion
|    |-- price-service.ts     # Price data service
|    |-- stats.ts             # Statistics utilities
|    |-- supply.ts            # Supply calculation
|    |-- transaction-utils.ts # Transaction utilities
|-- models/
|    |-- index.ts             # Mongoose models
|-- tools/
|    |-- worker.ts            # Runs the background jobs below (started by the explorer; --plan, --only)
|    |-- sync.ts              # Blockchain synchronization
|    |-- tokens.ts            # Token data sync (NFT/ERC20/VRC-1155, DEX LP pairs, Launchpad)
|    |-- internal-txs.ts      # Internal transactions from call traces (--once, --from, --status)
|    |-- logs.ts              # Event logs from receipts (--once, --from to read again, --status)
|    |-- richlist.ts          # Rich list (incremental balances; --from 0 starts over)
|    |-- price.ts             # Coin price into Market
|    |-- optimize-indexes.ts  # Create/check schema indexes (--dry-run, --check)
|    |-- repair-chain.ts      # Verify the stored chain / replace orphaned blocks (--check, --sample, --fix)
|    |-- backfill-uncle-rewards.ts  # Record the uncle issuance of stored blocks (Block.uncleReward)
|    |-- backfill-verification-settings.ts  # Optimizer / EVM version / license of old verified records
|    |-- flag-spam-tokens.ts  # Hide tokens and contracts whose names look like URLs (backfill)
|    |-- rescan-contracts.ts  # Detect the token standard of stored contracts again
|    |-- add-token.ts         # Manual token addition
|-- types/
|    |-- global.d.ts          # Global type declarations
|-- logs/                     # Log files
|-- public/
|    |-- img/                 # Static images
|-- .github/                  # GitHub workflows
|-- package.json
|-- ecosystem.config.json     # PM2 configuration
|-- config.json               # Main configuration (not in git)
|-- config.example.json       # Configuration template
|-- proxy.ts                  # Request proxy with security headers
|-- next.config.ts
|-- tsconfig.json
|-- tsconfig.tools.json       # TypeScript config for CLI tools
|-- eslint.config.mjs
|-- Dockerfile
|-- docker-compose.yml
|-- README.md
|-- CLAUDE.md                 # AI assistant guide
|-- SECURITY.md               # Security policy
|-- LICENSE
```

## Database Models

All models are defined once in `models/index.ts`, and its interfaces are the only description of the stored documents (`Plain<IToken>` for a document read with `.lean()`). Collection names are explicit and match the production database: `Block`, `Transaction`, `Account`, `Contract`, `Market`, `VerificationJob`, `tokens`, `tokentransfers`, `tokenholders`, `scan_progress`, `InternalTransaction`, `Log`. (A `DexSwap` collection written by older versions is no longer read; the DEX APIs read the pairs' events from `Log`.)

### Block
Stores block information (real-time sync via tools/sync.ts):
- `number`: Block number (unique identifier)
- `hash`: Block hash (32-byte hex string)
- `parentHash`: Parent block hash
- `miner`: Miner address (20-byte address)
- `timestamp`: Block timestamp (Unix timestamp)
- `difficulty`: Block difficulty (BigInt as string)
- `gasUsed`: Gas used by all transactions in the block
- `gasLimit`: Maximum gas limit for the block
- `transactions`: Array of transaction hashes included in the block
- `size`: Block size in bytes
- `nonce`: Proof-of-work nonce

### Transaction
Stores transaction information (real-time sync via tools/sync.ts):
- `hash`: Transaction hash (unique identifier)
- `from`: Sender address (20-byte address)
- `to`: Recipient address (20-byte address, null for contract creation)
- `value`: Transaction value in wei (BigInt as string)
- `blockNumber`: Block number containing the transaction
- `transactionIndex`: Position within the block
- `gasUsed`: Actual gas used by the transaction
- `gasPrice`: Gas price in wei
- `timestamp`: Transaction timestamp (inherited from block)
- `status`: Transaction status (1 = success, 0 = failed)
- `contractAddress`: Created contract address (for contract creation txs)
- `input`: Transaction input data (hex string)

### Account
Stores account balance information (updated via tools/richlist.ts):
- `address`: Account address (unique 20-byte address)
- `balance`: Account balance in wei (BigInt as string)
- `type`: Account type ('contract' | 'external')
- `blockNumber`: Last updated block number
- `txCount`: Total transaction count for this address
- `lastSeen`: Last transaction timestamp
- `firstSeen`: First transaction timestamp
- `isContract`: Boolean flag for contract accounts

### Token
Stores comprehensive token information (managed via tools/tokens.ts):
- `address`: Token contract address (unique identifier)
- `name`: Token name (e.g., "My Token")
- `symbol`: Token symbol (e.g., "MTK")
- `decimals`: Token decimals (typically 18 for ERC-20)
- `totalSupply`: Total token supply (BigInt as string): the contract's `totalSupply()`, else the sum of what the holders have. A contract that refuses the call (a revert, an opcode the chain does not have yet) is asked again a day later (`supplyRefusedAt`), not every round
- `type`: Token standard ('ERC-20' | 'ERC-721' | 'ERC-1155')
- `verified`: Contract verification status
- `metadata`: Additional token metadata (JSON object)
- `holders`: Number of token holders
- `transfers`: Total number of transfers
- `createdAt`: Token creation timestamp
- `updatedAt`: Last metadata update timestamp

The DEX's wrapped native coin (`dex.wrappedNative`, built like WETH9) mints with `Deposit` and burns with `Withdrawal` events, not with `Transfer`. The token job stores those events as transfers from and to the zero address, as Blockscout does for WETH, so the coin's holders and supply match the contract.

A database written before the job read those events (none of the coin's mints is stored) has the coin's whole history read once more. `wrappedDepositsScanned` on the token records that its deposits and withdrawals have been read, so a coin that nobody has wrapped into yet is read on from its marker, not from block 0 in every round.

### Contract
Stores verified contract information (via contract verification API):
- `address`: Contract address (unique identifier)
- `contractName`: Contract name from source code
- `compilerVersion`: Solidity compiler version used
- `optimization`: Compilation optimization settings
- `sourceCode`: Complete verified source code
- `abi`: Contract ABI (JSON array)
- `bytecode`: Contract bytecode (hex string)
- `verified`: Verification status and timestamp
- `verifiedAt`: Verification completion timestamp
- `verifier`: Address that submitted verification
- `constructorArgs`: Constructor arguments used during deployment

### Price
Stores native currency price data (updated via tools/price.ts):
- `timestamp`: Price timestamp
- `price`: Price in USD
- `volume24h`: 24-hour trading volume
- `marketCap`: Market capitalization
- `change24h`: 24-hour price change percentage
- `source`: Price data source (e.g., "coingecko", "coinmarketcap")
- `currency`: Price currency (typically "USD")

### Database Indexes

Indexes are declared on the Mongoose schemas in `models/index.ts` and created **explicitly**: `autoIndex` stays disabled, the Next.js app never touches indexes, and every data-writing tool (`sync`, `tokens`, `internal-txs`, `logs`, `richlist`, `price`, `repair-chain`, `backfill-uncle-rewards`, `flag-spam-tokens`, `rescan-contracts`, `add-token`) calls `ensureIndexes()` right after connecting. Existing indexes are never dropped, a unique index is skipped (and reported with the key and counts) when the collection holds duplicate keys, and a failure never stops the tool. Set `SKIP_INDEX_SYNC=1` to disable the startup check.

```bash
npm run optimize-indexes              # create every missing schema index (manual run)
npm run optimize-indexes -- --dry-run # show what would be created, change nothing
npm run optimize-indexes -- --check   # exit 1 when any schema index is missing
```

Every index is backed by a real query:

| Collection | Index | Used by |
|-----------|-------|---------|
| Block | `{ number: 1 }` unique | sync upsert and range sync, block pages, latest-block lookups |
| Block | `{ hash: 1 }` unique | block lookup by hash (v2 blocks API, transaction details) |
| Block | `{ miner: 1, number: -1 }` | mined blocks per address (address API, blockscout `getminedblocks`, search) |
| Block | `{ timestamp: -1 }` | daily block counts (`/api/stats/daily`), blockscout `getblocknobytime` |
| Block | `{ uncleReward: 1 }` sparse | total uncle issuance for the supply endpoints (`lib/supply.ts`) |
| Transaction | `{ hash: 1 }` unique | transaction lookups; sync relies on the duplicate-key error for de-duplication |
| Transaction | `{ blockNumber: -1, transactionIndex: -1 }` | latest transactions, transactions of a block |
| Transaction | `{ from: 1, blockNumber: -1, transactionIndex: -1 }`, `{ to: 1, blockNumber: -1, transactionIndex: -1 }` | address transaction history (address API, v2, blockscout, CSV export) |
| Transaction | `{ creates: 1, blockNumber: -1 }` sparse | contract creation lookup (`/api/contract/status`, blockscout `getcontractcreation`) |
| Transaction | `{ timestamp: -1 }` | daily / 24h transaction counts (`/api/stats/daily`, v2 stats) |
| Account | `{ address: 1 }` unique, `{ balance: -1 }` | address pages, richlist |
| Contract | `{ address: 1 }` unique | contract pages, verification |
| Market | `{ timestamp: -1 }` | latest price |
| VerificationJob | `{ guid: 1 }` unique | verification status polling |
| tokens | `{ address: 1 }` unique | token pages, token sync upsert |
| tokentransfers | `{ tokenAddress: 1, timestamp: -1 }`, `{ from: 1, timestamp: -1 }`, `{ to: 1, timestamp: -1 }`, `{ transactionHash: 1 }`, `{ tokenAddress: 1, tokenId: 1, blockNumber: 1, to: 1 }` | token transfer history, address token transfers, transaction details, NFT sync upsert key |
| tokentransfers | `{ tokenType: 1, blockNumber: 1 }` sparse | ERC-1155 sync rewriting a block range |
| InternalTransaction | `{ transactionHash: 1, index: 1 }` unique | internal transactions of a transaction (tx APIs, writer key) |
| InternalTransaction | `{ blockNumber: -1, transactionIndex: -1, index: -1 }` | latest internal transactions, those of a block, block ranges (`txlistinternal`, indexer) |
| InternalTransaction | `{ from: 1, blockNumber: -1, transactionIndex: -1, index: -1 }`, `{ to: 1, … }`, `{ createdContract: 1, blockNumber: -1 }` sparse | internal transactions of an address |
| tokenholders | `{ tokenAddress: 1, holderAddress: 1 }` unique, `{ tokenAddress: 1, rank: 1 }`, `{ holderAddress: 1 }` | holder ranking, tokens held by an address, holder upsert |
| scan_progress | `{ scanType: 1 }` unique | progress markers (listener, repair, and the range jobs: logs, internal transactions, ERC-1155, token scan) and the heights being rewritten (`replacing`) |

Rules for contributors: define models only in `models/index.ts` (no inline `mongoose.model()`), set `collection` explicitly to the real collection name, declare indexes in the schema, keep `autoIndex: false`, query addresses and hashes with lowercase equality instead of `$regex`, and never call `syncIndexes()` (it drops indexes that are not in the schema).

### Internal Transactions and ERC-1155 Transfers

**Internal transactions** (calls, contract creations and selfdestructs made inside a transaction) come from the node's call traces. The pm2 app `internal-txs` (`tools/internal-txs.ts`) traces every stored transaction with `trace_transaction` and keeps the `InternalTransaction` collection in step with the chain:

- Source: `traces.url` in `config.json` (or `TRACE_RPC_URL`) - the IPC socket path or an http(s) / ws(s) URL of a node that answers the Parity-style `trace_transaction` (OpenEthereum / Ovbc started with `--tracing on`, archive; Erigon and Nethermind work too) or, on Geth and its forks (Gvbc, core-geth), `debug_traceTransaction` with the built-in `callTracer`: the app tries `trace_transaction` first and switches when the node answers -32601. A Geth-style node needs the `debug` namespace on that endpoint and, for old blocks, `--gcmode archive`. Ovbc usually opens the trace API on its IPC socket only (`~/.local/share/openvirbicoin/jsonrpc.ipc`), which needs no change to the public RPC. Without a source the app logs a warning and stays idle.
- Every frame except the top-level call is stored, as on Blockscout (a top-level creation is kept: it names the created contract). `error` is the frame's own error; `reverted` is also true below a failed call, whose effects were undone.
- A call into a precompile (0x01-0x11, 0x100) that moves no value is not stored. OpenEthereum's trace leaves it out, and so did Geth's JS `callTracer` before 1.10; Geth's native `callTracer` (1.10 and later) lists it, one frame per ecrecover. Dropping it gives a transaction the same frames on either kind of node.
- It follows the confirmed part of the chain (stored head minus `sync.confirmations` minus one, and never past a block that is not stored yet: while the history is still being filled in, it follows right behind it) block range by block range; each range is rewritten as a whole, so runs can be repeated. A frame is only written when the node traced it in the block the database holds. Deeper reorganisations rewind its marker (`scan_progress` `internal-transactions`) and the heights are indexed again. A transaction that cannot be traced is given up on (listed by `--status`) only for the block it is stored in: once that block is replaced, the transaction is traced again.
- Contracts created by contracts are registered in `Contract` (and, when they are tokens, in `tokens` by the `tokens` app), like the ones a transaction creates.

```bash
npm run internal-txs                    # follow the chain (what the worker's job runs)
npm run internal-txs -- --once          # index up to the confirmed head, then exit
npm run internal-txs -- --from 0        # index everything again
npm run internal-txs -- --status        # marker, stored documents, skipped transactions
```

On VirBiCoin the full history (about 46,000 transactions) is indexed in about a minute. The APIs: Etherscan / Blockscout `txlistinternal`, Blockscout v2 `/api/v2/transactions/{hash}/internal-transactions`, `/api/v2/addresses/{address}/internal-transactions`, `/api/v2/blocks/{numberOrHash}/internal-transactions`, `/api/v2/internal-transactions`, and `has_error_in_internal_transactions` on v2 transactions (null until the indexer has reached the transaction). The transaction page and the address page (tab "Internal Txns") show them.

**ERC-1155 (VRC-1155) transfers** are synced by the `tokens` job every minute (`npm run tokens -- --sync-erc1155` once): every `TransferSingle` / `TransferBatch` log is read with a topic-filtered `eth_getLogs`, so collections deployed by factories are found too. An emitter is accepted when it answers ERC-165 `supportsInterface(0xd9b67a26)` and still has code; it is registered as a `VRC-1155` token. Each token id of an event is one `tokentransfers` document (`tokenType: 'VRC-1155'`, the id as a decimal string, the amount in `value`, `batchIndex` for TransferBatch). Holders are recomputed from the transfers (`tokenholders` keeps the sum over all ids per holder; the APIs list ERC-1155 holdings per token id). APIs: `token1155tx`, the v2 token transfer lists (`type=ERC-1155`, `total.token_id` + `total.value`), v2 `token-balances` / `tokens` of an address.

### Chain Integrity (Reorg Handling)

The block listener (`tools/sync.ts`) is reorg-aware (`lib/sync/`):

- Blocks are **upserted by `number`** and transactions **by `hash`** (`bulkWrite`); a transaction re-included in another block is moved, never dropped. `insertMany` with ignored duplicate-key errors is gone.
- Before a new block N is stored its `parentHash` is compared with the stored block N-1. On a mismatch the listener walks back to the last height where DB and node agree (at most `maxReorgDepth`, default 64) and replaces every height above it, each in this order: the height is marked as being rewritten (`scan_progress` `replacing`), and the range jobs (logs, internal transactions, ERC-1155, token scan) are handed no range that contains it; their markers are rewound, so that nothing that reads an index by its marker takes the height for indexed while its rows are going; what is stored at the height for another block (transactions, token transfers, logs, internal transactions) is deleted; the canonical transactions are upserted; the token positions and, once more, the range markers are rewound; the canonical block is upserted last; and the mark is taken off. A stored block is what says that a height is done. When a step fails, the mark stays: the next attempt rewrites the height, and a height nobody came back to within two minutes is written again by the listener from the block the node has then, whatever hash is stored. A block is only written when it builds on the block stored below it: a node that changed its branch between two answers is asked again on the next poll. A reorg deeper than `maxReorgDepth` is logged and recorded in `scan_progress` (`reorg-pending`) for the repair tool; the recorded range widens with every such reorg instead of being overwritten.
- Every poll also re-verifies the last `confirmations` heights (default 12) against the node, from the lowest up, so a reorg that happened between polls is caught too. When the lowest of these heights differs, the block below it is compared with the parent the node's block names, and a fork that reaches below the window is replaced first, down to the common ancestor (within `maxReorgDepth`). A height the node has no header or block for at that moment ends the pass: nothing above it is replaced until the next poll.
- The history below the head is filled in by a bulk import, batch by batch. It stores only heights that hold no block: a height the listener or the repair tool stored after the batch was fetched is left as it is, and a block one of whose transactions is stored for the block at another height (or is in another block of the same batch) is left for the next pass, which fetches it again. A transaction is in one block of a chain, so one of the two blocks is of a branch the node has left since. For the heights it stores, the range markers are rewound first, transactions left there for a block that was never stored are deleted (by height and block hash), then the transactions are written and the blocks last.
- The listener position is persisted in `scan_progress` (`sync`) and restored on restart.
- Configure in `config.json` (`"sync": { "confirmations": 12, "maxReorgDepth": 64 }`) or with `SYNC_CONFIRMATIONS` / `SYNC_MAX_REORG_DEPTH`.

Repair an existing database (orphaned blocks left by older versions):

```bash
npm run repair-chain -- --check            # gaps + parentHash mismatches, exit 1 when mismatches exist (~2 min for 3M blocks)
npm run repair-chain -- --sample 1000      # compare 1000 random heights with the node
npm run repair-chain -- --fix --dry-run    # list the heights / hashes that would be replaced
npm run repair-chain -- --fix              # replace orphans (resumable), then re-check; exit 0 only when 0 mismatches remain
```

Blocks with uncles also store `uncleReward`: the coins created for their uncles (each uncle miner gets `(uncle + 8 − block) / 8` of the block reward, the including miner `1/32` of it per uncle). The amount needs each uncle's height, so the sync looks the uncles up on the node; `replaceBlock()` refuses to write a height whose uncle lookup fails, the bulk range sync stores the block without the field and logs a warning. Blocks stored before the field existed are filled once with:

```bash
npm run backfill-uncle-rewards -- --dry-run   # count the blocks and the amount, write nothing
npm run backfill-uncle-rewards                # fill them (resumable via scan_progress 'uncle-rewards'); exit 1 if any block failed
npm run backfill-uncle-rewards -- --from 0    # rescan everything, e.g. to retry failed blocks (filled blocks are skipped)
```

Run `repair-chain -- --check` first: the backfill checks every block against the node and reports stored blocks that are not canonical instead of filling them. Expect about two RPC calls per block with uncles.

Blocks stored before the sync kept the receipts root have no `receiptRoot` (API v2 answers `receipts_root: null` for them, `/api/blocks` an empty `receiptsRoot`). They get it from the node's headers with:

```bash
npm run repair-chain -- --fill-headers --dry-run   # count the blocks without it, write nothing
npm run repair-chain -- --fill-headers             # one header read per block (about 1,700 blocks a second on a local node); exit 1 if orphans or unreadable heights remain
```

A block whose stored hash is not the node's is left alone and listed (`--fix` replaces it, with the field). Writes match on number and hash. An interrupted run is simply started again: only the blocks still without the field are read.

After `--fix` nothing else is needed: the token scan re-indexes transfers automatically, and richlist balances come from the node (no action). Run it against the local node only; it issues about two RPC calls per replaced block. Back up `Block` and `Transaction` first.

## 🔒 Security

### Environment Variables

Secrets live in environment files in the project root, never in `config.json`, `ecosystem.config.json` or pm2's saved environment:

```bash
# Copy the example and fill in your values
cp .env.example .env

# Edit (DO NOT commit .env or .env.local)
vi .env
```

- `.env` is read first, `.env.local` overrides it, and a variable that is already set in the environment wins over both. Production uses `.env`.
- Next.js and the CLI tools read the same files: every `tools/*.ts` starts with `import '../lib/env'`, which loads them with `process.loadEnvFile()` before anything else runs. `pm2 start ecosystem.config.json` from the project root is enough; no `export`, no `--update-env`.
- `MONGODB_URI` is required and has no default: `connectDB()` stops with `MONGODB_URI is not set` instead of connecting to an unauthenticated `localhost` (`lib/db/uri.ts`).
- Percent-encode reserved characters in the password (`@` → `%40`, `:` → `%3A`, `/` → `%2F`, `?` → `%3F`, `#` → `%23`).
- Only the host and database name of the URI are ever logged; credentials are not.

**Required environment variables:**

| Variable | Description | Example |
|----------|-------------|---------|
| `MONGODB_URI` | MongoDB connection string (a user with `readWrite` on the database) | `mongodb://explorer:<percent-encoded-password>@localhost:27017/explorerDB?authSource=explorerDB` |

**Optional environment variables:**

| Variable | Description | Default |
|----------|-------------|---------|
| `WEB3_PROVIDER_URL` | Web3 RPC endpoint | `http://localhost:8545` |
| `NODE_ENV` | Environment mode | `development` |
| `TRUSTED_IP_HEADER` | Header that carries the real client IP (set by nginx) | `X-Client-IP` |
| `SOLC_CACHE_DIR` | Directory of the sha256-verified Solidity compilers | `~/.cache/vbc-solc` |

### Using Environment Variables in config.json

You can reference environment variables in `config.json` using `${VAR_NAME}` syntax:

```json
{
  "database": {
    "uri": "${MONGODB_URI}"
  }
}
```

An unset variable resolves to an empty string with a warning. For `database.uri` an empty value is an error: the process stops with `MONGODB_URI is not set` rather than falling back to a default.

### Security Best Practices

1. **Never commit credentials** - Use `.env` / `.env.local` for sensitive values and keep them out of `config.json`, `ecosystem.config.json` and pm2's environment
2. **Configure CORS** - Restrict origins in production
3. **Enable rate limiting** - Protect API endpoints from abuse
4. **Use HTTPS** - Enable Strict-Transport-Security in production
5. **Regular audits** - Run `npm audit` periodically

### Rate Limiting and the Client IP

Limits are keyed on the **client IP taken from one trusted header only** (`TRUSTED_IP_HEADER`, default `X-Client-IP`), which the reverse proxy must set from Cloudflare's `CF-Connecting-IP` and overwrite on every request. `X-Forwarded-For` and `X-Real-IP` are never read, so a client cannot choose its bucket. Requests without a valid trusted IP share one `unknown` bucket with a tenth of the normal limit. An IPv6 client is counted by its /64 (one subscriber's network, where a client can take any address), an IPv4-mapped IPv6 address as its IPv4 address. The table of clients holds at most 50,000 entries; when it is full, entries not used for two minutes go first (every bucket is full again within one minute), then the least recently used, down to 90 %. Buckets live in `lib/security/rate-limits.ts`:

| Bucket | Limit | Routes |
|--------|-------|--------|
| `api` | 100/min | the read APIs, including every route under `/api/dex/` (the DEX pages' routes and the GeckoTerminal / CoinMarketCap / DefiLlama feeds) and `GET /api/contract/[address]` |
| `verify` | 5/min | `/api/compile`, `/api/contract/verify`, v2 verification, Etherscan `verifysourcecode` (compiles queue in the solc worker, see below) |
| `write` | 10/min | `POST /api/launchpad/register`, `POST /api/launchpad/sync` (chain-authenticated writes) |
| `interact` | 30/min | `/api/contract/interact` |
| `tokenMetadata` | 10/min | `/api/tokens/[address]?tokenId=` (reads tokenURI, fetches metadata) |
| `launchpad` / `relay` | 30 / 60 per min | Launchpad reads, `/api/web3relay` |
| `trace` | 30/min | `/api/v2/transactions/{hash}/raw-trace` (asks the node for a call trace), counted besides `api` |
| `bulk` | 10/min | Etherscan-format list pages of more than 1000 rows (`listcontracts`, whose rows carry whole sources: more than 100), counted besides `api` |
| `scan` | 10/min | `GET /api/address/[address]/export` (CSV) and `GET /api/address/[address]/approvals`: each reads a whole history |

Exceeding a limit returns `429` with `Retry-After`, in the error shape of the API family that was asked (`{ error, retryAfter }` by default, `{ message }` for the Blockscout v2 routes, the Etherscan envelope for `/api?module=...`, GeckoTerminal's `{ errors: [{ status, title }] }` under `/api/dex/geckoterminal`); every denial is logged and 20 denials from one IP within a minute produce one warning line (a seed for a crowdsec scenario). See [docs/nginx-explorer.conf.example](docs/nginx-explorer.conf.example) for the nginx side (header rewrite, optional `real_ip`, `limit_req` as a second line of defence).

Links do not prefetch. Next.js fetches every link that scrolls into view by default; the home page and the lists hold 60-210 links, so one page view sent up to 130 requests for other pages within two seconds, and an intrusion-prevention system in front of the explorer (crowdsec's `http-crawl-non_statics` bans an address after 40 different pages in a burst) locked ordinary visitors out. Every link therefore goes through `components/Link.tsx`, which sets `prefetch={false}`: a page view sends only the page and its own API calls, and navigation stays client-side.

### SSRF Protection (NFT metadata)

The only code that fetches a URL coming from the chain (`tokenURI`) is `safeFetchJson()` in `lib/security/safe-fetch.ts`: https only (`ipfs://` is rewritten to `images.ipfsGateway`, default `https://ipfs.io/ipfs/`), no IP-literal hosts, every DNS answer checked against private / link-local / loopback / CGNAT / multicast ranges (IPv4, IPv6, mapped forms), the socket pinned to the validated address, no redirects, `application/json` only, 256 KiB cap, 5 s timeout, every rejection logged with the contract address. `tokenURI` is only read for ERC-721 / ERC-1155 contracts (DB classification, ERC-165 when unknown) and the metadata is reduced to `name`, `description`, `image` and `attributes` with length caps. `next/image` only optimizes the explorer host, the IPFS gateway and `images.allowedHosts`; chain-derived images are rendered `unoptimized`.

### Hidden (spam) Tokens

Tokens and contracts whose name or symbol looks like a URL, contains control / zero-width / bidi characters or HTML, or is too long are flagged `hidden` when they are written (sync, token scan, Launchpad registration). Records whose address has no contract code at all (`eth_getCode` is empty: an externally owned account registered as a token by the old Launchpad API, a typo, a self-destructed contract) are hidden by the `--audit-code` pass with `hiddenReason: 'no-code'`, and new records are never created for such addresses (the scanner, the Launchpad sync and `POST /api/launchpad/register`, which answers `404 NO_CODE`, all check the code first). List APIs skip hidden entries, detail pages show a badge worded after the reason with the shortened address instead of the name, and names are always rendered through `components/DisplayName.tsx` (control characters removed, length capped, never linkified). Backfill or manage flags with:

```bash
npm run flag-spam-tokens -- --dry-run                 # list what would change
npm run flag-spam-tokens                              # classify every Contract and Token
npm run flag-spam-tokens -- --address 0x... --hide    # hide one address (reason: manual)
npm run flag-spam-tokens -- --address 0x... --unhide  # clear a flag
npm run flag-spam-tokens -- --unhide-all              # clear every flag
npm run flag-spam-tokens -- --audit-launchpad         # Launchpad-sourced tokens no factory knows → factoryVerified: false
npm run flag-spam-tokens -- --audit-code --dry-run    # addresses without contract code (eth_getCode); omit --dry-run to hide them
```

`--audit-code` never deletes anything and never hides an address that has token transfers in the database (a self-destructed contract looks the same to `eth_getCode`); those are listed as "needs review". Already hidden records keep their reason, and the automatic name pass never clears a `no-code` or `manual` flag.

### Solidity Compiler Isolation (v0.8.7)

Contract verification compiles in a `worker_threads` worker (`lib/contract/compile-worker.ts`, `lib/contract/solc-worker.cjs`), never on the request thread: one compile at a time (`compiler.concurrency`), at most five waiting (`compiler.maxQueue`, then `503` + `Retry-After`), a 60 s timeout (`compiler.timeoutMs`; the worker is terminated), a 1024 MB memory limit (`compiler.maxOldGenerationSizeMb`: the JavaScript heap, and the growth of the whole process while the compile runs, because the compiler works in a WebAssembly memory that the heap limit does not count), 500 KB input and 20 MB output caps. Compilers come only from `lib/contract/compiler-cache.ts`: a release build is downloaded from `https://binaries.soliditylang.org/bin` (`list.json`: 15 s, 2 MB), its sha256 is compared with the one published in `list.json`, and only then is it stored as `<cacheDir>/<version>.js` next to `<version>.sha256` (default `~/.cache/vbc-solc`; `compiler.cacheDir` or `SOLC_CACHE_DIR`). The hash is checked again on every read. Downloads run one at a time and at most two other versions wait for one (beyond that `503` with `COMPILER_BUSY` and `Retry-After`). Nightly builds, releases older than 0.4.11 (they cannot read standard JSON input), versions outside `releases` and versions outside the optional `compiler.allowedVersions` list are refused, before they take one of the waiting places. Of a submitted standard JSON input, only the settings that shape the bytecode reach solc (`remappings`, `optimizer`, `evmVersion`, `eofVersion`, `viaIR`, `debug`, `metadata`, `libraries`); others such as `modelChecker` are dropped and `outputSelection` is the verifier's own; `solc.loadRemoteVersion` is not used anywhere. Every compile logs version, duration and result. `/api/compile` only looks up stored verification data (it never compiled). Settings live in the `compiler` section of `config.json` (see `config.example.json`).

### Pagination Limits (v0.8.7)

Every route that accepts `limit` / `page` (including DataTables `start` / `length` on `/api/richlist`) goes through `validatePagination()` in `lib/security/validation.ts`: `limit` is clamped to the route's maximum (100 for lists, 300 for GeckoTerminal trades, 1000 for OHLCV), a `page` below 1 or non-numeric becomes 1, and `page × limit` above 100,000 (`DEFAULT_MAX_OFFSET`) is refused with `400`, because such skips scan the collection even with indexes.

### Public RPC Method Filter (nginx njs)

For public JSON-RPC hostnames fronted by nginx, [docs/njs/rpc-filter.js](docs/njs/rpc-filter.js) inspects every POST body (single call or batch) and answers `403` with a JSON-RPC error for methods starting with `trace_`, `parity_`, `debug_`, `personal_`, `admin_` or `miner_`, `400` for non-JSON bodies or non-string methods and `413` for bodies above the buffer; everything else is forwarded unchanged to the node. [docs/nginx-rpc.conf.example](docs/nginx-rpc.conf.example) shows the vhost wiring (`js_import`, `/_rpc_post`, `/_rpc`, `limit_req`); the node's own `--jsonrpc-apis` is not changed. The classifier is unit-tested in `tests/ops/rpc-filter.test.ts`.

### Security Features (v0.8.7)

- ✅ **Factory-authenticated Launchpad** - registration accepts only tokens the TokenFactory contracts vouch for; creator and metadata come from the chain
- ✅ **Compiler isolation** - solc runs in a worker thread with timeout and memory limits, from a sha256-verified local cache (no nightly builds)
- ✅ **Pagination caps** - every `limit` / `page` clamped by `validatePagination()`; deep pages refused

- ✅ **Input Validation** - All addresses, hashes, and pagination parameters validated
- ✅ **Rate Limiting** - Token bucket per client IP from the proxy-set `X-Client-IP` header only; per-purpose buckets, `429` + `Retry-After`
- ✅ **SSRF-safe metadata fetch** - tokenURI metadata only through `safeFetchJson()` (https, public addresses, no redirects, size/content-type limits)
- ✅ **Spam-name hiding** - URL-like / control-character names flagged `hidden`, excluded from lists, rendered safely
- ✅ **Reorg-aware sync** - orphaned blocks are replaced, transactions upserted by hash; `repair-chain` verifies the stored chain
- ✅ **Security Headers** - X-Content-Type-Options, X-Frame-Options, X-XSS-Protection
- ✅ **ReDoS Protection** - Safe RegExp patterns with input sanitization
- ✅ **Method Whitelist** - The server-side `/api/contract/interact` only calls a fixed list of read-only methods; the contract interaction page does not go through the server (reads go to the node, writes to the visitor's own wallet)
- ✅ **Content-Type Validation** - API endpoints validate request content types

For detailed security information, see [SECURITY.md](SECURITY.md).

## Quick Start with PM2 (Recommended)

### Prerequisites

- **Node.js 22.18+ or 24.11+** (Node 24 LTS recommended, see `.nvmrc`) and npm 10+
- **MongoDB 6.0+** (8.0 recommended) running on localhost:27017 with authentication enabled (see [Database Setup](#database-setup)). On Debian 13 (trixie) MongoDB's own trixie repository carries only the tools (mongosh, database tools) as of 2026-11; the server installs from the bookworm repository (`deb [signed-by=/usr/share/keyrings/mongodb-server-8.0.gpg] http://repo.mongodb.org/apt/debian bookworm/mongodb-org/8.0 main`) and runs on trixie.
- **EVM Node** running with RPC enabled (e.g., localhost:8545). For internal transactions the node needs call traces: Ovbc / OpenEthereum / Erigon / Nethermind (`trace_transaction`) or Gvbc / Geth (`debug_traceTransaction`, so add `debug` to `--http.api` and run `--gcmode archive`, synced with `--syncmode full` if old blocks are to be traced). Keep that endpoint on localhost.
- **PM2** installed globally: `npm install -g pm2`

### Installation

1. **Clone and setup**
```bash
git clone https://github.com/virbicoin/vbc-explorer
cd vbc-explorer
npm install
```

2. **Configure environment**
```bash
# Credentials: MONGODB_URI (required) and other secrets. Read by Next.js and by the tools.
cp .env.example .env
vi .env

# Chain, DEX, Launchpad and compiler settings (keep "uri": "${MONGODB_URI}")
cp config.example.json config.json
vi config.json
```

3. **Build the web app** (`next start` refuses to run without a production build)
```bash
npm run build
```

4. **Start the explorer with PM2**
```bash
# One app: the website, which also starts the background jobs. Run it from the project root:
# the processes read .env themselves. Do not run this from a shell that has sourced .env
# (pm2 would keep MONGODB_URI in its saved env).
pm2 start ecosystem.config.json

# Check status and logs
pm2 status
pm2 logs explorer
```

### Background jobs

`npm start` (the pm2 app `explorer`) runs the website and starts the background jobs next to it, in a child process (`tools/worker.ts`, started by `instrumentation.ts`), so a sync catching up does not slow down the pages and no job can stop the website. `config.json` decides which jobs run; there is no second app to start or to keep in step with it:

| Job | Runs | Work |
|-----|------|------|
| `sync` | always | blocks and transactions (catch-up, then each new block; reorgs) |
| `tokens` | always | token discovery and updates, NFTs, ERC-1155; DEX LP pairs and Launchpad factories when those are on |
| `internal-transactions` | with a trace source (`traces.url` or `TRACE_RPC_URL`) | internal transactions from call traces |
| `logs` | always | event logs of the stored transactions, from the node's receipts |
| `richlist` | unless `richlist.enabled` is false | account balances, read again every five minutes for the addresses touched since the last pass |
| `price` | with a price source (`currency.priceApi`, or the DEX) | coin price |

```bash
npm run worker -- --plan        # which jobs run with this config.json, and why
npm run worker -- --only sync   # run jobs in the foreground (e.g. to debug one; stop the explorer's first)
```

Each log line of a job starts with its name (`[sync] ...`). The child is started again a minute after it ends and stops with the website. Its heap is limited to 512 MB (V8 collects only near its limit, so the limit is what it takes); set `EXPLORER_WORKER_MEMORY_MB` for a large chain. To run the jobs elsewhere (several web servers on one database, or a separate machine), set `EXPLORER_WORKER=off` for the website and run `npm run worker` on one host. In development (`npm run dev`) the jobs start only with `EXPLORER_WORKER=on`. One-off maintenance still uses the separate commands (`npm run sync -- --start`, `npm run tokens -- --rescan`, `npm run internal-txs -- --from`, `npm run richlist -- --from 0`).

Indexes are created automatically the first time the sync tools start (`Block.number` and `Block.hash` take a few minutes on a large chain). To create or verify them by hand:

```bash
npm run optimize-indexes            # create missing indexes
npm run optimize-indexes -- --check # exit 0 when every index exists
```

5. **Access the explorer**
```
http://localhost:3000
```

### PM2 Management Commands

```bash
# Start all services
pm2 start ecosystem.config.json

# Stop all services
pm2 stop ecosystem.config.json

# Restart all services
pm2 restart ecosystem.config.json

# View status
pm2 status

# View logs (the website and the background jobs)
pm2 logs explorer

# Monitor resources
pm2 monit

# Delete all services
pm2 delete ecosystem.config.json

# Setup auto-restart (production)
pm2 startup
pm2 save
```

Credentials are not part of `ecosystem.config.json` and must not be added to pm2's environment: the explorer and its jobs read `.env` from the project root on start. `pm2 restart explorer --update-env` is never needed for `MONGODB_URI`; after changing `.env`, `pm2 restart explorer` is enough.

## Local Installation (Development)

### Prerequisites

- **Node.js 22.18+ or 24.11+** (Node 24 LTS recommended, see `.nvmrc`) and npm 10+
- **MongoDB 6.0+** with authentication enabled
- **EVM Node** running with RPC enabled (e.g., localhost:8545)
- **Minimum 4GB RAM** and **20GB storage** for full blockchain data

### Setup

1. **Clone the repository**
```bash
git clone <repository-url>
cd explorer
```

2. **Install dependencies**
```bash
npm install
```

3. **Create the database user** (MongoDB with `security.authorization: enabled`, see [Database Setup](#database-setup))
```bash
# As the MongoDB administrator; mongosh prompts for the passwords, nothing is typed on the command line
mongosh -u admin --authenticationDatabase admin
use explorerDB
db.createUser({
  user: "explorer",
  pwd: passwordPrompt(),
  roles: [{ role: "readWrite", db: "explorerDB" }]
})
exit
```
Then put the connection string into `.env`: `MONGODB_URI=mongodb://explorer:<percent-encoded-password>@localhost:27017/explorerDB?authSource=explorerDB`.

4. **Set up configuration**
```bash
# Copy and customize configuration
cp config.example.json config.json
# Edit config.json for your blockchain node settings
```

5. **Create database indexes** (optional: the sync tools do this on startup)
```bash
npm run optimize-indexes            # create the indexes defined in models/index.ts
npm run optimize-indexes -- --check # verify (exit 1 if any index is missing)
```

6. **Start EVM node** (ensure RPC is enabled)
```bash
# Verify node is running and accessible
curl -X POST -H "Content-Type: application/json" \
     --data '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}' \
     http://localhost:8545
```

7. **Start the development server**
```bash
npm run dev
```

8. **Initialize blockchain data** (in a separate terminal)
```bash
# The background jobs (npm run dev does not start them unless EXPLORER_WORKER=on)
npm run worker

# Or one job alone
npm run sync    # Blockchain synchronization
npm run richlist # Account balances (one pass)
npm run tokens  # Token tracking
npm run price   # Price tracking
```

The explorer will be available at `http://localhost:3000`

### Alternative: Docker Setup

```bash
cp config.example.json config.json   # point web3Provider.url at your node
docker compose up -d --build

# The explorer will be available at http://localhost:3000
```

One image runs the web app and every sync tool (`docker-compose.yml`). A node on the Docker
host is reachable from the containers as `http://host.docker.internal:<port>`. MongoDB runs in
the `db` service and is not published on the host; its data is kept in the `mongo-data` volume.

## Data Management Tools

### PM2 Management

```bash
pm2 start ecosystem.config.json   # the explorer: website and background jobs
pm2 restart explorer              # also restarts the jobs
pm2 logs explorer                 # job lines start with the job's name: [sync], [tokens], ...
pm2 status
npm run worker -- --plan          # which background jobs this config.json runs, and why

# One-off maintenance (the commands, not pm2)
npm run sync -- --sync-all              # sync everything again from startBlock
```

### NPM Script Usage

```bash
# Background jobs (the explorer starts them itself in production)
npm run worker       # all jobs config.json enables (--plan: list them, --only: some of them)
npm run sync         # Blockchain synchronization
npm run richlist     # Rich list calculation
npm run tokens       # Token and NFT tracking (--once: every job once; --help lists the one-off runs)
npm run price        # Price monitoring
npm run internal-txs # Internal transactions from call traces (--once / --from <block> / --status)
npm run logs         # Event logs from the node's receipts (--once / --from <block> to read again from there / --status)

# Database indexes (defined in models/index.ts, created automatically by the tools above)
npm run optimize-indexes              # Create missing indexes
npm run optimize-indexes -- --dry-run # Show what would be created
npm run optimize-indexes -- --check   # Exit 1 if any index is missing

# Chain integrity and spam tokens
npm run repair-chain -- --check       # Verify parentHash links (exit 1 on mismatches)
npm run repair-chain -- --fix         # Replace orphaned blocks with the node's canonical blocks
npm run backfill-uncle-rewards        # Record the uncle issuance of blocks stored before it was tracked
npm run backfill-verification-settings -- --dry-run # Settings of contracts verified before they were stored (from their standard JSON input)
npm run flag-spam-tokens -- --dry-run # Classify token/contract names (URL-like names are hidden)
npm run flag-spam-tokens -- --audit-launchpad # Launchpad tokens no factory knows → factoryVerified: false
npm run flag-spam-tokens -- --audit-code      # Hide token/contract records whose address has no code

# PM2 management (the apps are defined in ecosystem.config.json)
pm2 start ecosystem.config.json
pm2 restart explorer
pm2 status
pm2 logs explorer
pm2 monit

# Development
npm run dev
npm run build
npm run lint
npm run lint:fix
npm run typecheck
```

### Direct Execution

Every tool script is `tsx tools/<name>.ts` (`npm run sync` runs `tsx tools/sync.ts`), so `npx tsx tools/<name>.ts --flag` runs a tool without npm.

## Configuration

### Configuration (config.json)

All configuration is now centralized in `config.json`. The following settings are available:

### Application Configuration (config.json)

Start from `config.example.json`. Sections and keys left out take these defaults:

| Key | Default |
|-----|---------|
| `web3Provider.url` | `http://localhost:8545` |
| `currency.unit` / `decimals` / `gasUnit` | `wei` / `18` / `Gwei` |
| `bulkSize`, `startBlock`, `endBlock`, `syncAll` | `100`, `0`, the head, `true` |
| `sync.confirmations` / `maxReorgDepth` / `bulkConcurrency` / `bulkDelayMs` | `12` / `64` / `8` / `0` |
| `traces.url` | none (no internal transactions); `traces.concurrency` `4` |
| `network.blockTime` | measured: seconds per block over the last 200,000 stored blocks (used for the times shown ahead of a block: the reward countdown, the bridge's upcoming terms, the farm APR; none is shown while it is unknown) |
| `priceUpdateInterval` | `300000` (5 minutes) |
| `compiler` | cache `~/.cache/vbc-solc`, one compile at a time, queue 5, 60 s, 1024 MB, every release |
| `database.options` | the pool settings in `lib/config.ts` |
| `dex.factory`, `wrappedNative`, `rewardToken`, `tokens`, `lpTokens`, `farmPools` | read from the chain (see "Configuration Example") |

Settings that used to appear here but were never read (`enableNFT`, `enableContractVerification`, `enableTokenTracking`, `apiRateLimit`, `webSocketEnabled`, `useRichList`, `maxRetries`, `retryDelay`, `logLevel`, `features`, `api`, `logging`, `performance`, `caching`, `explorer.version`, `explorer.apiUrl`) have been removed. The behaviour they suggested is configured elsewhere: rate limits in `lib/security/rate-limits.ts`, the log level with `LOG_LEVEL`, tool memory with `MEMORY_LIMIT_MB`, the solc versions with `compiler.allowedVersions`. `quiet` (or `--quiet` for `tools/sync.ts`) silences the progress logs; `priceUpdateInterval` is the price refresh interval in milliseconds (default 5 minutes).

## Database Setup

### MongoDB Authentication (Required in Production)

Production runs MongoDB with `security.authorization: enabled`. The application connects as a user with `readWrite` on `explorerDB` (the `MONGODB_URI` in `.env`); administrative work (user management, `serverStatus`, profiling) is done with a separate admin account whose password stays with the server administrator and is never stored in the repository, in `config.json` or in pm2.

1. **Create the admin user** (before enabling authorization; `passwordPrompt()` asks for the password instead of putting it on the command line or in the shell history)
```bash
mongosh
> use admin
> db.createUser({
    user: "admin",
    pwd: passwordPrompt(),
    roles: ["userAdminAnyDatabase", "backup", "clusterMonitor"]
  })
```

2. **Create the application user**
```bash
> use explorerDB
> db.createUser({ user: "explorer", pwd: passwordPrompt(), roles: [{ role: "readWrite", db: "explorerDB" }] })
```
`readWrite` is enough for the explorer, the sync tools, `mongodump` and `mongorestore`. It cannot run the `profile` command (`db.getProfilingStatus()`), so profiling and `serverStatus` are checked with the admin user.

3. **Enable authentication**
```yaml
# /etc/mongod.conf
security:
  authorization: enabled
```
Then `systemctl restart mongod` (a short outage: stop the writers first with `pm2 stop sync stats richlist tokens price`).

4. **Put the URI into `.env`** (percent-encode the password) and restart the pm2 apps from the project root. `config.json` keeps `"uri": "${MONGODB_URI}"`.
```bash
MONGODB_URI=mongodb://explorer:<percent-encoded-password>@localhost:27017/explorerDB?authSource=explorerDB
```

### Running mongosh with the Application Credentials

Load `.env` into the shell and let mongosh connect from the variable, so the password never appears on the command line or in `ps`:
```bash
set -a; . ./.env; set +a
mongosh --nodb --quiet --eval 'const db = connect(process.env.MONGODB_URI); printjson(db.runCommand({ ping: 1 }))'
```

### Backup and Restore

`mongodump` and `mongorestore` read the URI from a config file, so it is not visible in the process list (`--uri mongodb://user:password@...` on the command line would be). The application user is sufficient for both.
```bash
# Backup (as the deploy user; the YAML holds a single line: uri: mongodb://...)
umask 077
printf 'uri: %s\n' "$(sed -n 's/^MONGODB_URI=//p' .env)" > /tmp/md.yaml
mongodump --config /tmp/md.yaml --gzip --out "$HOME/backup/explorerDB-$(date +%F)"
rm -f /tmp/md.yaml

# Restore (stop the writers first: pm2 stop sync stats tokens)
umask 077
printf 'uri: %s\n' "$(sed -n 's/^MONGODB_URI=//p' .env)" > /tmp/md.yaml
mongorestore --config /tmp/md.yaml --gzip --drop "$HOME/backup/explorerDB-<date>/explorerDB"
rm -f /tmp/md.yaml
npm run optimize-indexes -- --check   # the dump carries the indexes; verify they are all there
pm2 start sync stats tokens
```

## Running the Application

### Development Mode

```bash
# Start the development server
npm run dev

# Background jobs (npm run dev does not start them; EXPLORER_WORKER=on npm run dev does)
npm run worker       # all jobs config.json enables
npm run sync         # Blockchain synchronization
npm run richlist     # Rich list calculation
npm run tokens       # Token and NFT tracking
npm run price        # Price monitoring
```

### Production Mode with PM2

```bash
# Build and start with PM2
npm run build
pm2 start ecosystem.config.json

# Check status
pm2 status

# View logs
pm2 logs

# Monitor resources
pm2 monit
```

### Docker Deployment

```bash
# Build and start the web app, the sync tools and MongoDB (create config.json first)
docker compose up -d --build

# View logs
docker compose logs -f explorer sync

# Stop services (the mongo-data volume is kept)
docker compose down
```

## API Endpoints

### Blockscout/Etherscan Compatible API

The explorer provides a Blockscout/Etherscan compatible API endpoint at `/api`. All requests use query parameters in the format `?module=<module>&action=<action>&...params`.

**Base URL:** `https://your-explorer.com/api`

**Response Format:**
```json
{
  "status": "1",       // "1" for success, "0" for error
  "message": "OK",     // Status message
  "result": "..."      // Response data
}
```

Errors serve both kinds of clients: `message` carries the reason (as Blockscout does) and `result` Etherscan's text, which Hardhat and Foundry match on (`{"status":"0","message":"Invalid address format","result":"Error! Invalid address format"}`, `"Contract source code not verified"`, `"Error! Missing Or invalid Action name"`). Lists without rows answer `{"status":"0","message":"No transactions found","result":[]}`. In the `proxy` module a refused parameter is a JSON-RPC error with code `-32602`.

#### Account Module

| Action | Description | Parameters |
|--------|-------------|------------|
| `balance` | Get address balance (wei) | `address` |
| `balancemulti` | Get multiple balances (max 20) | `address` (comma separated) |
| `eth_get_balance` | Balance from the node, in the JSON-RPC envelope (Blockscout) | `address`, `block` (optional) |
| `txlist` | Transactions of an address | `address`, `startblock`, `endblock`, `page`, `offset`, `sort` |
| `tokentx` | Token transfer events of fungible tokens (`value`) | `address` and/or `contractaddress`, `startblock`, `endblock`, `page`, `offset`, `sort` |
| `tokennfttx` | NFT (ERC-721) transfer events (`tokenID`) | same as `tokentx` |
| `token1155tx` | ERC-1155 transfer events, one row per token id (`tokenID`, `tokenValue`) | same as `tokentx` |
| `txlistinternal` | Internal transactions: calls that moved value, contract creations and selfdestructs | `txhash`, `address` or `startblock` / `endblock`; `page`, `offset`, `sort` |
| `tokenlist` | Tokens an address holds (Blockscout) | `address` |
| `tokenbalance` | Get specific token balance | `address`, `contractaddress` |
| `balancehistory` | Native balance at a block (needs an archive node) | `address`, `blockno` |
| `tokenbalancehistory` | Token balance at a block (needs an archive node) | `address`, `contractaddress`, `blockno` |
| `addresstokenbalance` | ERC-20 holdings (`TokenAddress`, `TokenName`, `TokenSymbol`, `TokenQuantity`, `TokenDivisor`) | `address`, `page`, `offset` |
| `addresstokennftbalance` | NFT collections held (`TokenQuantity` = items) | `address`, `page`, `offset` |
| `addresstokennftinventory` | Token ids an address owns in a collection | `address`, `contractaddress`, `page`, `offset` |
| `fundedby` | First transfer of the native coin into the address (transaction or internal) | `address` |
| `pendingtxlist` | Pending transactions from or to the address (node pool: `txpool_content` or `parity_pendingTransactions`) | `address`, `page`, `offset` |
| `txsBeaconWithdrawal` | Always empty: a proof-of-work chain has no beacon withdrawals | `address` |
| `listaccounts` | Addresses by balance, largest first (Blockscout) | `page`, `offset` |
| `getminedblocks` | Get blocks mined by address (`blockReward` = reward + fees + uncle inclusion) | `address`, `page`, `offset` |

The list actions follow Etherscan's paging: a call without `page` / `offset` returns up to 10000 rows, `offset` may be at most 10000 and `page × offset` at most 100000. Calls that ask for more than 1000 rows per page (`listcontracts`, whose rows carry whole sources: more than 100) are additionally limited to 10 per minute per client. `sort` is `desc` unless `asc` is given. A list without rows is answered with `{"status":"0","message":"No transactions found","result":[]}`.

`isError` / `txreceipt_status` come from the stored receipt (`txreceipt_status` is empty when a transaction was saved without one), `confirmations` from the newest stored block, and `contractAddress` is the contract a creation transaction deployed. `cumulativeGasUsed` is not stored and reported as `0`; `functionName` is always empty. Transfers of tokens hidden as spam are left out of `tokentx` / `tokennfttx` / `token1155tx` unless that contract is asked for with `contractaddress`.

`txlistinternal` reads the internal transactions indexed from call traces (see [Internal Transactions and ERC-1155 Transfers](#internal-transactions-and-erc-1155-transfers)). As on Etherscan and Blockscout it lists calls that moved value plus every contract creation and selfdestruct; zero-value calls are in the Blockscout v2 lists only. Rows carry both naming styles (`hash` / `transactionHash`, `traceId` / `index`, `type` / `callType`). `isError` is `1` when the call failed or a call around it failed (the value did not move); `errCode` is the call's own error. `input` is not stored and always empty.

**Examples:**
```bash
# Get balance
curl "https://explorer.example.com/api?module=account&action=balance&address=0x950302976387b43e042aea242ae8dab8e5c204d1"

# Get multiple balances
curl "https://explorer.example.com/api?module=account&action=balancemulti&address=0xaddr1,0xaddr2,0xaddr3"

# Get transaction list
curl "https://explorer.example.com/api?module=account&action=txlist&address=0x...&startblock=0&endblock=99999999&page=1&offset=10&sort=desc"

# Get token transfers of an address (ERC-20), and its NFT transfers
curl "https://explorer.example.com/api?module=account&action=tokentx&address=0x...&page=1&offset=100&sort=asc"
curl "https://explorer.example.com/api?module=account&action=tokennfttx&address=0x..."

# Get the tokens an address holds
curl "https://explorer.example.com/api?module=account&action=tokenlist&address=0x..."

# Get token balance for specific token
curl "https://explorer.example.com/api?module=account&action=tokenbalance&address=0x...&contractaddress=0x..."

# Get mined blocks
curl "https://explorer.example.com/api?module=account&action=getminedblocks&address=0x..."
```

#### Block Module

| Action | Description | Parameters |
|--------|-------------|------------|
| `getblockreward` | Block reward (Etherscan semantics: static reward + fees + uncle inclusion reward), each uncle's miner and reward, and the uncle inclusion reward | `blockno` |
| `getblocknobytime` | Get block by timestamp | `timestamp`, `closest` (before/after) |
| `getblockcountdown` | Blocks and estimated seconds until a future block | `blockno` |
| `eth_block_number` | Current block number from the node, in the JSON-RPC envelope (Blockscout) | - |

**Examples:**
```bash
# Get block reward
curl "https://explorer.example.com/api?module=block&action=getblockreward&blockno=1234567"

# Get block by timestamp
curl "https://explorer.example.com/api?module=block&action=getblocknobytime&timestamp=1609459200&closest=before"
```

#### Transaction Module

| Action | Description | Parameters |
|--------|-------------|------------|
| `gettxinfo` | Transaction details in the Blockscout layout (`success`, `confirmations`, `gasLimit`, `logs`, ...) | `txhash` |
| `getstatus` | Contract execution status (Etherscan): `isError`, `errDescription` | `txhash` |
| `gettxreceiptstatus` | Receipt status: `1` success, `0` failed | `txhash` |

**Examples:**
```bash
# Get transaction info
curl "https://explorer.example.com/api?module=transaction&action=gettxinfo&txhash=0x..."

# Get transaction status
curl "https://explorer.example.com/api?module=transaction&action=gettxreceiptstatus&txhash=0x..."
```

#### Token Module

| Action | Description | Parameters |
|--------|-------------|------------|
| `gettoken` | Token information in the Blockscout layout | `contractaddress` |
| `tokeninfo` | Token information in the Etherscan layout (one-element array: `tokenName`, `divisor`, `tokenType`, ...) | `contractaddress` |
| `gettokenholders` | Holders by rank (Blockscout: `address`, `value`) | `contractaddress`, `page`, `offset` |
| `tokenholderlist` | Holders by rank (Etherscan: `TokenHolderAddress`, `TokenHolderQuantity`) | `contractaddress`, `page`, `offset` |
| `tokenholdercount` | Holders with a positive balance | `contractaddress` |
| `tokenlist` | Get all tokens list (tokens hidden as spam are left out) | `page`, `offset` |

Token types are reported with their ERC name (`ERC-20`, `ERC-721`, `ERC-1155`).

**Examples:**
```bash
# Get token info
curl "https://explorer.example.com/api?module=token&action=gettoken&contractaddress=0x..."

# Get token holders
curl "https://explorer.example.com/api?module=token&action=gettokenholders&contractaddress=0x...&page=1&offset=10"

# Get all tokens
curl "https://explorer.example.com/api?module=token&action=tokenlist&page=1&offset=100"
```

#### Stats Module

| Action | Description | Parameters |
|--------|-------------|------------|
| `ethsupply` / `coinsupply` | Get total coin supply (wei) | - |
| `ethsupply2` | The supply (`EthSupply`), the fees burned under EIP-1559 (`BurntFees`: base fee × gas of every stored block that has one, `"0"` before London), and `Eth2Staking` / `WithdrawnTotal` (`"0"` on a chain without beacon withdrawals, null on one with them: they are not indexed) | - |
| `tokensupply` | Get token total supply | `contractaddress` |
| `tokensupplyhistory` | A token's `totalSupply()` at a block (needs an archive node for old blocks) | `contractaddress`, `blockno` |
| `ethprice` | Latest stored coin price with Etherscan's field names (`ethusd`, `ethbtc`) | - |
| `coinprice` | The same price with Blockscout's field names (`coin_usd`, `coin_btc`) | - |
| `dailytx` | Transactions per UTC day from `startdate` through `enddate` (YYYY-MM-DD, both included; at most 366 days a call; by default the last 30 days and today) | `startdate`, `enddate`, `sort` |
| `totalfees` | Transaction fees paid on a UTC day, in wei (Blockscout) | `date` (YYYY-MM-DD) |

**Examples:**
```bash
# Get native coin supply
curl "https://explorer.example.com/api?module=stats&action=ethsupply"

# Get token supply
curl "https://explorer.example.com/api?module=stats&action=tokensupply&contractaddress=0x..."

# Get daily transactions (last 30 days)
curl "https://explorer.example.com/api?module=stats&action=dailytx&startdate=2025-01-01&enddate=2025-01-31"
```

#### Gas Tracker Module

| Action | Description | Parameters |
|--------|-------------|------------|
| `gasoracle` | Gas price tiers in gwei from the latest transactions (`SafeGasPrice`, `ProposeGasPrice`, `FastGasPrice`), `LastBlock`, `gasUsedRatio` | - |
| `gasestimate` | Seconds until a transaction paying `gasprice` (wei) is expected in a block: the average block time when the price is at least the node's `eth_gasPrice`; a lower price is refused (`message: "Gas price too low"`) | `gasprice` |

```bash
curl "https://explorer.example.com/api?module=gastracker&action=gasoracle"
```

#### Contract Module

| Action | Description | Parameters |
|--------|-------------|------------|
| `getabi` | Get contract ABI | `address` |
| `getsourcecode` | Get contract source code | `address` |
| `getcontractcreation` | Get contract creation info | `contractaddresses` (max 5, comma separated) |
| `listcontracts` | Contracts with their verified source, newest first (Blockscout) | `filter` (`verified`, `unverified`, `decompiled`, `not_decompiled`), `page`, `offset` (max 1000, also the default; pages of more than 100 rows count against the stricter limit above) |
| `verifysourcecode` | Submit contract for verification (POST) | See below |
| `checkverifystatus` | Check verification status | `guid` |
| `verifyproxycontract` | Link a proxy to its implementation (POST; EIP-1967, beacon, EIP-1822, zos, EIP-1167 are read from the chain) | `address`, `expectedimplementation` (optional) |
| `checkproxyverification` | Result of `verifyproxycontract` | `guid` |

`getsourcecode` reports `Proxy` / `Implementation` for any proxy it recognises, read from the chain on each request (cached for five minutes), so an upgrade shows at once.

**Examples:**
```bash
# Get contract ABI (verified contracts only)
curl "https://explorer.example.com/api?module=contract&action=getabi&address=0x..."

# Get contract source code
curl "https://explorer.example.com/api?module=contract&action=getsourcecode&address=0x..."

# Get contract creation info
curl "https://explorer.example.com/api?module=contract&action=getcontractcreation&contractaddresses=0x...,0x..."

# Submit contract for verification (form-urlencoded)
curl -X POST "https://explorer.example.com/api" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "module=contract&action=verifysourcecode&contractaddress=0x...&sourceCode=...&contractname=MyContract&compilerversion=v0.8.30%2Bcommit.73712a01&optimizationUsed=1&runs=200"

# Submit contract for verification (JSON body)
curl -X POST "https://explorer.example.com/api?module=contract&action=verifysourcecode" \
  -H "Content-Type: application/json" \
  -d '{
    "contractaddress": "0x...",
    "sourceCode": "// SPDX-License-Identifier: MIT\npragma solidity 0.8.30;\n...",
    "contractname": "MyContract",
    "compilerversion": "v0.8.30+commit.73712a01",
    "optimizationUsed": "1",
    "runs": "200",
    "evmversion": "paris"
  }'

# Check verification status
curl "https://explorer.example.com/api?module=contract&action=checkverifystatus&guid=<guid>"
```

**Verification Parameters:**

| Parameter | Required | Description |
|-----------|----------|-------------|
| `contractaddress` | Yes | Contract address to verify |
| `sourceCode` | Yes | Solidity source code |
| `contractname` | Yes | Contract name |
| `compilerversion` | Yes | Compiler version (e.g., `v0.8.30+commit.73712a01`) |
| `optimizationUsed` | No | `1` for enabled, `0` for disabled (default: `0`) |
| `runs` | No | Optimization runs (default: `200`) |
| `evmversion` | No | EVM version (default: `compiler.defaultEvmVersion` in config.json, else the compiler's default) |
| `constructorArguements` | No | ABI-encoded constructor arguments |
| `licenseType` | No | SPDX license identifier |

**Supported Compiler Versions:** every release listed in binaries.soliditylang.org's `list.json` from 0.4.11 (the first that reads standard JSON input) to the latest (nightlies are refused), optionally limited by `compiler.allowedVersions`. `GET /api/contract/compiler-versions` returns the list.

#### Logs Module

| Action | Description | Parameters |
|--------|-------------|------------|
| `getLogs` | Get event logs | `address`, `fromBlock`, `toBlock`, `topic0-3`, `page`, `offset` |

`address` or at least one topic is required. Topics are matched by position (`topic0` and `topic2` leave `topic1` open) and combined with `and`; the `topicN_M_opr=or` operators are refused. At most 1000 records are returned per call, oldest first (`page` × `offset` up to 100,000). Every record carries `timeStamp`, `gasPrice` and `gasUsed` as hex, like Etherscan. They are taken from what is stored for the block the log names: at a height the node has just replaced, where what is stored is still the other block, they are empty instead of another block's figures.

The records come from the explorer's log index (`Log`, built by the `logs` job from the node's receipts) for the blocks it covers; only the blocks after it — normally the confirmation window, about `sync.confirmations` blocks — are asked of the node with `eth_getLogs`. A range that reaches more than 1000 blocks past the index (while the index is still catching up) is refused with the height the index has reached, instead of making the node collect a whole history in one answer. What the index does not hold is never answered as an empty list. The index starts at `startBlock`, like every list of the explorer: `earliest`, and a call without `fromBlock`, start there, and a `fromBlock` or `toBlock` below it is refused (`Logs are indexed from block N: ask from there (earliest)`). A range with a block where the index gave up on a transaction (the node had no usable receipt for it; `npm run logs -- --status` lists them) is refused with the height of that block, and the ranges before and after it are answered. The index is read by its marker, before a page and again after it: when a reorganisation or a repair rewrote indexed blocks in between, the page is read again after a short wait, and a call that meets this three times in a row, or for ten seconds, is answered with `Logs are being re-indexed: try again`. The index queries of one call (its page reads and counts) share a limit of ten seconds; a call that uses it up is answered with `Query timed out: narrow the block range`. `fromBlock` / `toBlock` take a height, `earliest` or `latest`; a range that ends before it starts is an empty list.

**Examples:**
```bash
# Get logs for contract
curl "https://explorer.example.com/api?module=logs&action=getLogs&address=0x...&fromBlock=0&toBlock=latest"

# Get logs with topic filter
curl "https://explorer.example.com/api?module=logs&action=getLogs&address=0x...&topic0=0xddf252..."
```

#### Proxy Module (JSON-RPC)

| Action | Description | Parameters |
|--------|-------------|------------|
| `eth_blockNumber` | Get current block number (hex) | - |
| `eth_getBlockByNumber` | Get block by number | `tag`, `boolean` |
| `eth_getUncleByBlockNumberAndIndex` | Get an uncle of a block | `tag`, `index` |
| `eth_getBlockTransactionCountByNumber` | Number of transactions in a block | `tag` |
| `eth_getTransactionByHash` | Get transaction by hash | `txhash` |
| `eth_getTransactionByBlockNumberAndIndex` | Get a transaction by its position in a block | `tag`, `index` |
| `eth_getTransactionCount` | Number of transactions sent from an address (nonce) | `address`, `tag` |
| `eth_getTransactionReceipt` | Get transaction receipt | `txhash` |
| `eth_call` | Execute contract call | `to`, `data`, `tag` |
| `eth_getCode` | Get contract bytecode | `address`, `tag` |
| `eth_getStorageAt` | Value of a storage slot | `address`, `position`, `tag` |
| `eth_gasPrice` | Get current gas price (hex) | - |
| `eth_estimateGas` | Estimate gas for transaction | `to`, `data`, `value`, `from`, `gas`, `gasPrice` |

The node's result is returned unchanged in the JSON-RPC envelope Etherscan uses for this module: `{"jsonrpc":"2.0","id":1,"result":...}` (with `status` / `message` added for older clients). `tag` is `latest`, `earliest`, `pending` or a block number in hex or decimal. `eth_sendRawTransaction` is not offered; broadcast through the RPC endpoint.

**Examples:**
```bash
# Get current block number
curl "https://explorer.example.com/api?module=proxy&action=eth_blockNumber"

# Get block by number
curl "https://explorer.example.com/api?module=proxy&action=eth_getBlockByNumber&tag=latest&boolean=true"

# Get transaction by hash
curl "https://explorer.example.com/api?module=proxy&action=eth_getTransactionByHash&txhash=0x..."

# Get transaction receipt
curl "https://explorer.example.com/api?module=proxy&action=eth_getTransactionReceipt&txhash=0x..."

# Execute contract call
curl "https://explorer.example.com/api?module=proxy&action=eth_call&to=0x...&data=0x..."

# Get contract code
curl "https://explorer.example.com/api?module=proxy&action=eth_getCode&address=0x..."

# Get gas price
curl "https://explorer.example.com/api?module=proxy&action=eth_gasPrice"

# Estimate gas
curl "https://explorer.example.com/api?module=proxy&action=eth_estimateGas&to=0x...&value=0x0"
```

### Blockscout API v2

`/api/v2/` answers with Blockscout's current field names (older names are kept next to them for existing clients). Lists return 50 rows per page; `next_page_params` can be sent back as the query of the next request as it is.

An Etherscan-style request may name the chain with `chainid` (Etherscan's API v2 does): another chain id is refused (`message: "Unsupported chainid"`) instead of being answered with this chain's data.

| Area | Routes |
|------|--------|
| Home page | `main-page/blocks` (4 newest, an array), `main-page/transactions` (6 newest, an array), `main-page/indexing-status` |
| Settings and health | `config/backend-version` (this explorer's version), `config/json-rpc-url` (the public RPC for wallets), `smart-contracts/verification/config` (solc releases, EVM versions, license numbers, the two verification routes), `/api/health` (200 while the node answers and the newest stored block is under five minutes old, else 503 with the reason) |
| Stats | `stats`, `stats/charts/transactions` (per UTC day, the 31 days before today), `stats/charts/market` (last stored USD quote of each day, 30 days, and `available_supply`) |
| Blocks | `blocks` (`type=uncle` and `type=reorg` are empty: only consensus blocks are stored), `blocks/{numberOrHash}`, `…/transactions`, `…/internal-transactions` |
| Transactions | `transactions`, `transactions/{hash}`, `…/token-transfers`, `…/logs`, `…/internal-transactions`, `…/raw-trace` (the node's call trace; needs the trace source of the internal transactions, 30 a minute), `transactions/stats` (the last 24 hours and the node's pool), `internal-transactions`, `token-transfers` (the chain's, newest first; `type=ERC-20,ERC-721,ERC-1155`) |
| Withdrawals | `withdrawals`, `withdrawals/counters`, `blocks/{numberOrHash}/withdrawals`, `addresses/{hash}/withdrawals`: none on a chain without beacon withdrawals; on a chain with them the block's list is read from the node and the others answer 501 (not indexed) |
| Addresses | `addresses` (the largest coin balances, from the richlist's balances, with `total_supply` and `exchange_rate`; 404 without the richlist), `addresses/{hash}`, `…/transactions`, `…/token-transfers`, `…/internal-transactions`, `…/logs` (`topic=`), `…/tokens`, `…/token-balances`, `…/counters`, `…/tabs-counters` (each capped at 51, as on Blockscout), `…/blocks-validated`, `…/coin-balance-history`, `…/coin-balance-history-by-day` (`days=`, at most 90), `…/nft` and `…/nft/collections` (the NFTs the address holds now, `type=ERC-721,ERC-1155`; a collection lists its first nine instances) |
| Tokens | `tokens`, `tokens/{hash}`, `…/holders`, `…/transfers`, `…/counters`, `…/instances`, `…/instances/{id}`, `…/instances/{id}/transfers`, `…/instances/{id}/transfers-count`, `…/instances/{id}/holders` (every holder of a VRC-1155 id; the owner of a VRC-721 id, where Blockscout lists nobody) |
| Contracts | `smart-contracts`, `smart-contracts/counters`, `smart-contracts/{hash}`, verification via `flattened-code` and `standard-input` |
| Search | `search`, `search/quick` (the same results as one array), `search/check-redirect`; a name searches tokens and verified contracts |

Transaction objects name the function called (`method`): from the ABI when the called contract is verified here (then `decoded_input` carries the arguments), else from a short list of standard functions (token transfers, approvals, wrapped coins, Uniswap V2 routers), else the four-byte selector. `transaction_types` lists `token_transfer` when the transaction moved tokens, `contract_creation` / `token_creation`, `contract_call`, and `coin_transfer` when it carried value. Token transfer objects carry their block hash and the function of their transaction; token objects carry the icon every API gives the token.

Block objects carry what the explorer can derive, as Blockscout does on PoW chains:

- `transaction_fees` is the sum of gasUsed × gasPrice of the block's transactions. `burnt_fees` is base fee × gas used on chains with London (the sync stores `baseFeePerGas` when the node returns it), else `"0"`.
- `rewards`: the miner's reward is what consensus credits it: the block reward from the `rewards` schedule, plus the fees not burnt, plus 1/32 of the reward per included uncle (Etherscan's `getblockreward` uses the same figure). The uncle reward is the stored uncle issuance without that nephew part; it is absent until `backfill-uncle-rewards` has filled the block. The block page names the types `Miner Reward` / `Uncle Reward`; lists use the raw types `validator` / `uncle`, as Blockscout does.
- `gas_used_percentage` and `gas_target_percentage` are numbers. `nonce` is 16 hex digits.
- `internal_transactions_count` is only on the block page, and null until the internal transaction indexer has reached the block. `withdrawals_count` is null (withdrawals are not indexed).

Event logs come from the `logs` job (`tools/logs.ts`): it reads the receipt of every stored transaction and keeps the `Log` collection in step with the chain the same way as the internal transactions (confirmed part of the chain only, whole block ranges rewritten, a reorganisation rewinds it). `npm run logs -- --from <block>` reads the logs again from that block on. It only moves the marker back: a block above what the index has read is refused, because the blocks in between would count as read and `getLogs` would answer them as blocks without logs (to start the history at a later block, set `startBlock` in `config.json`). The logs of a transaction (`transactions/{hash}/logs`) are read from the node's receipt directly; `addresses/{hash}/logs` and the `logs_count` tab come from `Log`.

NFT instances list the token ids of a collection, highest first. A VRC-721 id belongs to the receiver of its last transfer (burned ids are left out); VRC-1155 ids have many holders, so `owner` is null, as on Blockscout. `metadata` is null in the list; `instances/{id}` reads it from `tokenURI` through the same safe fetch and rate limit (10 a minute) as `/api/tokens/{address}?tokenId=`.

The coin balance history lists the balance at each block where the address may have changed it (its transactions, its value-moving internal transactions, the blocks it mined), newest first, with the change from the older entry; `…-by-day` gives the balance at the end of each UTC day. Both read the balances from the node at those heights, so old heights need an archive node.

`main-page/indexing-status` compares the stored blocks with the node's height; the collection's estimated count may trail a running sync, so up to 0.1 % of the chain (at most 1,000 blocks) short counts as indexed. Internal transactions are compared with the stored height, which the indexer follows `sync.confirmations` + 1 blocks behind (it polls, so the same allowance applies). The internal transaction ratio is `"1.00"` when no trace source is configured, as Blockscout reports with that fetcher disabled.

### Supply APIs (CoinGecko / CoinMarketCap Compatible)

These endpoints return plain text numbers only, as required by CoinGecko and CoinMarketCap.

#### Total Supply
```
GET /api/total_supply
```
Returns the total supply of VBC as a plain text number.

**Response:** `28645090.25` (plain text, no JSON)

**Calculation:** `Pre-mine Amount + block rewards of blocks 1..head + uncle issuance`

- Block rewards follow the `rewards` schedule in `config.json` (see [Block reward schedule](#block-reward-schedule-configjson-rewards)); without it the explorer uses Ethereum's and logs a warning.
- Uncle issuance is the sum of `Block.uncleReward` (uncle rewards plus nephew rewards). Blocks stored before the field existed count only after `npm run backfill-uncle-rewards` has run; `uncleRewardsBackfill` in the debug output shows how far it got (`null` = never run).
- Block and uncle rewards are the only ways new coins are created, so this is the issued supply. `/api/v2/stats` and the Etherscan-compatible `stats/ethsupply` return the same figure in wei.

**Debug Mode:** Add `?debug=true` to get detailed JSON response (example values; `blockReward` is the reward per block at the current height):
```json
{
  "blockNumber": "3397826",
  "blockReward": 8,
  "premineAmount": 1,
  "blockRewards": 27182608,
  "uncleRewards": "1462481.25",
  "uncleRewardsBackfill": { "lastScannedBlock": 3397826, "lastUpdateTime": "2026-11-24T12:00:00.000Z" },
  "totalSupply": 28645090.25,
  "circulatingSupply": 28645089.75,
  "excludedAddresses": [
    {
      "address": "0x0000000000000000000000000000000000000000",
      "label": "Burn Address",
      "balance": "0.5"
    }
  ]
}
```

#### Circulating Supply
```
GET /api/circulating_supply
```
Returns the circulating supply of VBC as a plain text number.

**Response:** `28645089.75` (plain text, no JSON)

**Calculation:** `Total Supply - (Sum of Excluded Wallet Balances)`

**Excluded Addresses:** Configured in `config.json` under `supply.excludedAddresses`

#### Configuration (config.json)
```json
{
  "supply": {
    "premineAmount": 1,
    "excludedAddresses": [
      {
        "address": "0x0000000000000000000000000000000000000000",
        "label": "Burn Address"
      },
      {
        "address": "0x12A656c2DeE0EA2685398d52AcF78974fCD67B27",
        "label": "MasterChef Contract"
      }
    ],
    "cacheDuration": 60
  }
}
```

#### Block reward schedule (config.json `rewards`)

The explorer runs on Ethereum, Ethereum Classic and their forks, so it does not know a chain's block rewards. The supply endpoints, mining rewards (`getblockreward`, `getminedblocks`, the address and mining pages) and the reward countdown on `/stats` read them from `rewards`:

- `blockReward`: the reward keyed by the first block it applies to, the same shape as an OpenEthereum chainspec's `blockReward` (decimal or `0x` block numbers; rewards in coins, or in wei as `0x` hex, so a chainspec map can be copied as is).
- `flatUncleRewardFrom` (optional): from this block on an uncle earns a flat 1/32 of the block reward (ECIP-1017). Before it, an uncle earns (uncle + 8 − block) / 8 of the reward (Ethash). The including miner always gets 1/32 per uncle.
- `forkNames` (optional): names shown by the countdown for the blocks where the reward changes.

Without `rewards` the schedule is Ethereum's:
```json
"rewards": {
  "blockReward": { "0": "5", "4370000": "3", "7280000": "2", "15537394": "0" },
  "forkNames": { "4370000": "Byzantium", "7280000": "Constantinople", "15537394": "Paris" }
}
```

Ethereum Classic (ECIP-1017: 20% less every 5,000,000 blocks; add eras as needed):
```json
"rewards": {
  "blockReward": { "0": "5", "5000001": "4", "10000001": "3.2", "15000001": "2.56", "20000001": "2.048", "25000001": "1.6384" },
  "flatUncleRewardFrom": 5000001
}
```

VirBiCoin (8 VBC, 1 VBC less every 2,100,000 blocks from block 4,200,000, down to 1 VBC):
```json
"rewards": {
  "blockReward": { "0": "8", "4200000": "7", "6300000": "6", "8400000": "5", "10500000": "4", "12600000": "3", "14700000": "2", "16800000": "1" },
  "forkNames": { "4200000": "Quiche", "6300000": "Miche", "8400000": "Rusk", "10500000": "Celestia", "12600000": "Mafuyu", "14700000": "Kipfel", "16800000": "Lumina" }
}
```

### Core Statistics APIs
- `GET /api/stats` - Basic network statistics (blocks, transactions, difficulty)
- `GET /api/stats?enhanced=true` - Extended statistics with network hashrate and mining data
- `GET /api/stats/gas` - Gas price tracker (slow/standard/fast/instant tiers)
- `GET /api/stats/daily` - Daily statistics (transactions, blocks, gas) with period parameter

### Network APIs
- `GET /api/network/node` - Node information (version, client, peers, sync status)

### Contract List APIs
- `GET /api/contracts` - List all contracts with pagination and filters (verified, type)

### Pending Transaction APIs
- `GET /api/transactions/pending` - Pending transactions in mempool

### Address Type APIs
- `GET /api/address/[address]/type` - Check if address is token, contract, or wallet

### Blockchain Data APIs
- `GET /api/blocks` - Blocks, newest first (`page`, `limit`), each with its transaction count
- `GET /api/block/[number]` - One block with its transactions, read from the node (`[number]` is a block number, a block hash, or a tag such as `latest`)
- `GET /api/transactions` - Transactions, newest first (`page`, `limit`)
- `GET /api/tx/[hash]` - Transaction details by hash
- `GET /api/blockheight` - Current blockchain height

### Address and Account APIs
- `GET /api/address/[address]` - Address details, balance, and transaction history
- `GET /api/richlist?page=1&limit=50` - Wealth distribution and top addresses

### Token and NFT APIs
- `GET /api/tokens` - The chain's coin and the tokens someone holds, most holders first (`page`, `limit` up to 100, `type=vrc20` or `type=nft`). Read from the database only; hidden and blacklisted tokens are left out. `logoUrl` is the icon `tokenIcons` gives the contract (by address), else the token's own logo
- `GET /api/tokens/[address]` - A token with its contract, statistics and one page each of holders and transfers (`holdersPage`, `holdersLimit`, `transfersPage`, `transfersLimit`); an NFT collection also lists its items (`nftsPage`, `nftsLimit`, at most 12 a page). 404 when the address is no token
- `GET /api/tokens/[address]?tokenId=<id>` - One NFT: metadata read from `tokenURI`, the current holder (`owner`, null for a burned token), the contract's creator, the mint time and the transfers. 404 when the id does not exist
- `GET /api/tokens/[address]/balance?wallet=<address>` - Balance, share and rank of one holder

### Contract APIs
- `GET /api/contract/status/[address]` - Contract verification status
- `GET /api/contract/compiler-versions` - Solidity releases available for verification (binaries.soliditylang.org, newest first, limited by `compiler.allowedVersions`)
- `GET /api/contract/[address]` - Contract details and ABI
- `POST /api/contract/verify` - Submit contract source code for verification
- `POST /api/contract/interact` - Execute contract function calls

#### REST API Contract Verification (`POST /api/contract/verify`)

This endpoint provides a direct REST API for contract verification, supporting both single-file and Standard JSON Input formats.

**Request Body:**

| Parameter | Required | Description |
|-----------|----------|-------------|
| `address` | Yes | Contract address to verify |
| `sourceCode` | Yes* | Solidity source code (single file mode) |
| `standardJsonInput` | Yes* | Standard JSON Input (multi-file mode) |
| `compilerVersion` | Yes | Compiler version (e.g., `0.8.30`) |
| `contractName` | No | Contract name (auto-detected if not provided) |
| `optimization` | No | Enable optimization (default: `false`) |
| `optimizationRuns` | No | Optimization runs (default: `200`) |
| `evmVersion` | No | EVM version (default: `compiler.defaultEvmVersion` in config.json, else the compiler's default) |
| `constructorArguments` | No | ABI-encoded constructor arguments |

*Either `sourceCode` or `standardJsonInput` is required.

**Single File Mode Example:**
```bash
curl -X POST "https://explorer.example.com/api/contract/verify" \
  -H "Content-Type: application/json" \
  -d '{
    "address": "0x...",
    "sourceCode": "// SPDX-License-Identifier: MIT\npragma solidity 0.8.30;\n\ncontract MyContract {\n    string public message;\n    constructor(string memory _message) {\n        message = _message;\n    }\n}",
    "compilerVersion": "0.8.30",
    "contractName": "MyContract",
    "optimization": true,
    "optimizationRuns": 200,
    "evmVersion": "paris"
  }'
```

**Standard JSON Input Mode Example:**
```bash
curl -X POST "https://explorer.example.com/api/contract/verify" \
  -H "Content-Type: application/json" \
  -d '{
    "address": "0x...",
    "standardJsonInput": "{\"language\":\"Solidity\",\"sources\":{\"MyContract.sol\":{\"content\":\"// SPDX-License-Identifier: MIT\\npragma solidity 0.8.30;\\n\\ncontract MyContract { ... }\"}},\"settings\":{\"optimizer\":{\"enabled\":true,\"runs\":200},\"evmVersion\":\"paris\"}}",
    "contractName": "MyContract.sol:MyContract",
    "compilerVersion": "0.8.30"
  }'
```

**Success Response:**
```json
{
  "verified": true,
  "contract": {
    "address": "0x...",
    "contractName": "MyContract",
    "compilerVersion": "0.8.30",
    "optimization": true,
    "sourceCode": "...",
    "abi": "[...]"
  },
  "message": "Contract successfully verified"
}
```

**Error Response:**
```json
{
  "verified": false,
  "message": "Bytecode mismatch - verification failed",
  "details": {
    "similarity": "95.00%",
    "note": "Compiled with solc 0.8.30 (EVM: paris, optimizer: enabled, runs: 200)"
  }
}
```

### Search APIs
- `GET /api/search/blocks-by-miner?miner=[address]` - Blocks mined by specific address

### Utility APIs
- `POST /api/web3relay` - Legacy lookups for the pages (not JSON-RPC): a transaction (`{ "tx": "0x..." }`), an address (`{ "addr": "0x...", "options": ["balance", "count", "bytecode"] }`) or a block (`{ "block": 123 }`). Coin amounts are in whole coins, other quantities of the node decimal strings; a malformed request is a `400`. A transaction carries `confirmations`, `null` while the node does not give its head; a stored transaction is answered also when the node is away.

### Live Updates
- `GET /api/realtime` - The latest block number with the newest 10 blocks and transactions. The home page reads it when the node announces a block (see Live Updates below). The explorer itself has no WebSocket endpoint

### Enhanced Statistics Response
`GET /api/stats?enhanced=true` returns:
```json
{
  "latestBlock": 215221,
  "avgBlockTime": "13.41",
  "networkHashrate": "7.12 GH/s",
  "networkDifficulty": "95.46 GH",
  "totalTransactions": 4878,
  "avgGasPrice": "21000",
  "activeMiners": 1,
  "isConnected": true,
  "lastBlockTime": "2h ago"
}
```

## Advanced Features

### Live Updates
The home page and the block list learn of a new block from the node's public WebSocket: they subscribe to `newHeads` at `network.wsUrl` of `config.json` (a `wss://` URL the visitors' browsers can reach) and then read the explorer's API again, so a block shows a few seconds after the node has it. The explorer itself serves no WebSocket; `next start` keeps everything on one port. Without `wsUrl`, or when the socket cannot be reached, the pages poll instead (the home page every 3 seconds, the block list every 5); pending transactions refresh every 5 seconds, the transaction list and the statistics every 30.

### NFT Support
Complete NFT functionality:
- ERC-721 and ERC-1155 token tracking
- Metadata retrieval and caching
- Image loading and fallback handling
- Token holder tracking
- Transfer history with proper TokenID display

### Contract Verification
Smart contract verification system:
- Source code compilation with multiple Solidity versions (release builds from a sha256-verified local cache, compiled in a worker thread — see [Solidity Compiler Isolation](#solidity-compiler-isolation-v087))
- Bytecode comparison: the compiled runtime code must equal the deployed code, apart from immutable values, linked library addresses and (for a partial match) the CBOR metadata; a verified contract cannot be verified again
- ABI generation
- Contract interaction interface
- Verification status tracking

### Data Export
The transactions and token transfers of an address can be downloaded as Etherscan-compatible
CSV (UTF-8 with BOM, oldest first, up to 5,000 rows), from the address page or directly
(10 exports a minute per client):

```bash
curl -o txs.csv "http://localhost:3000/api/address/0x.../export?type=txs&startblock=0&endblock=99999999"
curl -o tokentxs.csv "http://localhost:3000/api/address/0x.../export?type=tokentxs"
```

Database backups are taken with `mongodump` (see [Backup and Restore](#backup-and-restore)).



## Troubleshooting

### Common Issues

1. **MongoDB Connection Error**
```bash
# Check MongoDB status
sudo systemctl status mongod

# Restart MongoDB
sudo systemctl restart mongod
```

2. **EVM Node Connection Error**
```bash
# Test RPC connection - Get current block number
curl -X POST -H "Content-Type: application/json" \
     --data '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}' \
     http://localhost:8545

# Expected response (normal):
# {"jsonrpc":"2.0","id":1,"result":"0x39c01"}
# 
# Error response (connection failed):
# curl: (7) Failed to connect to localhost port 8545: Connection refused
```

3. **PM2 Service Issues**
```bash
# Check PM2 status
pm2 status

# View detailed logs
pm2 logs --lines 100

# Restart specific service
pm2 restart explorer
```

4. **Memory Issues (1GB RAM)**
```bash
# Check memory usage
pm2 monit

# Restart with memory optimization
pm2 restart ecosystem.config.json
```

5. **Database Connection Issues**
```bash
# The web app and the tools read MONGODB_URI from .env; without it they stop with
# "MONGODB_URI is not set" (there is no default URI)
grep -c '^MONGODB_URI=' .env

# Authenticate with the application credentials; the password stays out of the command line
set -a; . ./.env; set +a
mongosh --nodb --quiet --eval 'const db = connect(process.env.MONGODB_URI); printjson(db.runCommand({ ping: 1 }))'

# Authentication failures recorded by the server
grep -a -c 'Authentication failed' /var/log/mongodb/mongod.log
```

6. **EVM Node Connection Issues**
```bash
# Check node status and block height
curl -X POST -H "Content-Type: application/json" \
     --data '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}' \
     http://localhost:8545

# Expected response (normal):
# {"jsonrpc":"2.0","id":1,"result":"0x39c01"}

# Check node synchronization
curl -X POST -H "Content-Type: application/json" \
     --data '{"jsonrpc":"2.0","method":"eth_syncing","params":[],"id":1}' \
     http://localhost:8545

# Expected response (synchronized):
# {"jsonrpc":"2.0","id":1,"result":false}
# 
# Expected response (syncing):
# {"jsonrpc":"2.0","id":1,"result":{"startingBlock":"0x0","currentBlock":"0x1000","highestBlock":"0x39c01"}}
# 
# Note: "result":false means the node is fully synchronized and up to date
```


7. **Performance Issues (slow queries, high mongod CPU)**
```bash
# Verify that every schema index exists (exit 1 lists the missing ones)
npm run optimize-indexes -- --check

# Create the missing ones (safe to re-run; never drops an index)
npm run optimize-indexes

# Confirm a block lookup uses the index: the plan must contain IXSCAN
# (or EXPRESS_IXSCAN on MongoDB 8) and totalDocsExamined must be 1
set -a; . ./.env; set +a
mongosh --nodb --quiet --eval '
  const db = connect(process.env.MONGODB_URI);
  const s = db.Block.find({ number: 1 }).explain("executionStats");
  printjson(s.queryPlanner.winningPlan);
  print("totalDocsExamined:", s.executionStats.totalDocsExamined);'

# Slow-query log lines stop increasing once the indexes exist
grep -a -c "Slow query" /var/log/mongodb/mongod.log

# Monitor memory usage
pm2 monit
htop
```

8. **Data Synchronization Issues**
```bash
# Force resync from specific block
SYNCALL=true npm run sync


# Check sync status
pm2 logs explorer --lines 200 | grep '\[sync\]'
```

9. **Orphaned blocks (parentHash mismatches, stale transactions)**
```bash
# Count broken links in the stored chain (exit 1 when any exist)
npm run repair-chain -- --check

# Preview, then replace the orphans with the node's canonical blocks (back up Block and Transaction first)
npm run repair-chain -- --fix --dry-run
npm run repair-chain -- --fix


# Reorgs the live sync could not resolve are recorded here
set -a; . ./.env; set +a
mongosh --nodb --quiet --eval 'const db = connect(process.env.MONGODB_URI); db.scan_progress.find({ scanType: "reorg-pending" }).forEach(printjson)'
```

10. **Spam tokens with URL-like names, or token records at addresses without code**
```bash
npm run flag-spam-tokens -- --dry-run              # list what would be hidden (URL-like names)
npm run flag-spam-tokens                           # write the hidden flags
npm run flag-spam-tokens -- --audit-code --dry-run # addresses with no contract code (eth_getCode)
npm run flag-spam-tokens -- --audit-code           # hide them (hiddenReason: no-code)
```

### Performance Optimization

For low-resource environments (1GB RAM):

1. **Reduce batch sizes in config.json**
```bash
# Edit config.json and reduce bulkSize and other batch settings
```

2. **Enable swap**
```bash
# Create swap file
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
```

3. **Monitor resources**
```bash
pm2 monit
```

4. **Adjust bulkSize**: Increase bulkSize for large data processing
5. **Indexes**: Created automatically from the schemas by the sync tools; verify with `npm run optimize-indexes -- --check` (see [Database Indexes](#database-indexes))
6. **Memory**: Ensure sufficient memory for large blockchains
7. **Network**: Ensure high-speed connection to EVM node
8. **Caching**: Implement Redis caching for frequently accessed data
9. **CDN**: Use CDN for static assets and images

## Security

1. MongoDB runs with authorization enabled; the application user has `readWrite` only and the credentials live in `.env` (see [Database Setup](#database-setup))
2. Properly restrict RPC access to EVM node
3. Set appropriate permissions for log files
4. Implement proper firewall settings in production
5. Validate contract verification inputs
6. Implement rate limiting for API endpoints

## Development

### Adding a Background Job
The jobs run in the worker that the explorer starts (`tools/worker.ts`, see [Background jobs](#background-jobs)). To add one:
1. Write `tools/<name>.ts` with an exported `main(args)` that throws on failure instead of calling `process.exit` (exit codes and signal handling belong in its `require.main === module` block only).
2. Add its name to `JobName` / `JOB_NAMES` and `planJobs()` in `lib/features.ts` (with the `config.json` setting that turns it on) and its start to `STARTERS` in `tools/worker.ts`; `npm run worker -- --plan` then lists it.
3. Read the node through `lib/web3/provider.ts`: `getClient()` (a viem public client) or `callContract(abi, address, functionName, args)`. Raw `client.request()` answers keep the node's hex quantities.

## Deployment

### Production Setup
1. Use PM2 for process management
2. Configure log rotation
3. Set up monitoring and alerting
4. Back up with `mongodump --config` (see [Backup and Restore](#backup-and-restore))
5. Configure CDN for static assets
6. Set up Redis for caching

### Docker Support
```dockerfile
FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
RUN npm run build
CMD ["npm", "start"]
```

### Configuration
All configuration is now centralized in `config.json`. See the Configuration section above for details.

## Migration Guide

### From JavaScript to TypeScript
1. Rename `.js` files to `.ts`
2. Add type definitions
3. Update import/export statements
4. Configure `tsconfig.json`

### From Pages Router to App Router
1. Move pages to `app/` directory
2. Update routing structure
3. Implement server components
4. Update API routes

### Database Schema Updates
```typescript
// Add new fields to existing collections
await db.collection('tokens').updateMany({}, {
  $set: {
    type: 'ERC-20',
    verified: false,
    metadata: null
  }
});
```

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Acknowledgments

- **Community** - For blockchain network support
- **Next.js Team** - For the amazing React framework
- **MongoDB Team** - For the robust database solution
- **wevm** - For viem and wagmi

These tools enable the EVM Explorer to track the latest blockchain data in real-time, manage NFT collections, verify smart contracts, and provide comprehensive statistical information for the EVM-compatible network.
