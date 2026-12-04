# AGENTS.md

Practical instructions for AI coding agents working in this repository.

## Scope
- Applies to the whole workspace.
- Prefer concise, minimal changes that match existing patterns.
- Do not duplicate long docs here; follow links in the Reference section.

## Quick Start
- Requirements: Node.js 22.18+ or 24.11+ (Node 24 LTS per `.nvmrc`; Node 20 is end-of-life since 2026-04-30 and no longer satisfies Vitest 5 / Babel 8), npm >= 10.
- Install: `npm install`
- Environment: copy `.env.example` to `.env` (or `.env.local`, which takes precedence); `MONGODB_URI` is required. Next.js and every `tools/*.ts` (through `lib/env.ts`, always their first import) read these files. There is no default URI: `connectDB()` stops with `MissingMongoUriError`. Credentials never go into `ecosystem.config.json`, pm2's environment, logs, docs or chat.
- Dev server: `npm run dev`
- Quality gate: `npm run check`
- Tests: `npm run test` (Vitest; `npx vitest` watches). DB tests use mongodb-memory-server, which downloads a MongoDB 8.0 binary on first run (`MONGOMS_SYSTEM_BINARY=/usr/bin/mongod` uses a local binary instead).
- Individual checks:
  - `npm run lint`
  - `npm run typecheck`
  - `npm run format:check`

## Architecture Map
- App routes and pages: `app/`
- API routes: `app/api/`
- Etherscan-compatible API split by domain: `lib/api/blockscout/` (`app/api/route.ts` is a thin dispatcher)
- Shared components: `components/`
- Business logic and utilities: `lib/`
- Pure helpers with unit tests: `lib/security/`, `lib/services/`, `lib/contract/`, `lib/address/`, `lib/db/get-db.ts`, `lib/logger.ts`
- Database models and indexes: `models/index.ts` (the only place models are defined; `lib/models.ts` re-exports it; index helpers in `lib/db/indexes.ts`)
- Sync and maintenance tools: `tools/`
- Unit tests (Vitest): `tests/`
- Runtime configuration: `config.json` via `lib/config.ts`

## Coding Conventions
- TypeScript strict mode is enabled; keep types explicit and safe.
- Reuse shared types/constants from `lib/types/` (for example `ZERO_ADDRESS`).
- Prefer existing service/utility layers in `lib/services/`, `lib/utils/`, `lib/db/` before adding new logic.
- Keep App Router API handlers thin; push heavy logic into `lib/services/` or `lib/api/blockscout/`.
- Preserve response patterns from `lib/api-response.ts` for consistency.
- Server-side code (API routes, tools, DB layer) should log via `lib/logger.ts` instead of `console.*`.
- When extracting pure logic, add Vitest coverage under `tests/` and keep behavior identical.
- Links: import `Link` from `@/components/Link`, never from `next/link` (ESLint rejects it). The wrapper turns background prefetching off: with the Next.js default a list page fetched every visible link (up to 130 requests per page view), and an intrusion-prevention system in front of the explorer banned ordinary visitors as crawlers. Pass `prefetch` only on a link that is worth fetching ahead, never on the links of a list.
- Language: every public-facing text is English — UI strings, README / AGENTS.md / docs, code comments, tool output, commit messages, PR titles and bodies. `CLAUDE.md` is the only file written in Japanese.

## API Security Checklist
For new or modified API handlers in `app/api/**`:
1. Apply rate limiting at the top of the handler with `enforceRateLimit(request, '<bucket>')` or `withRateLimit('<bucket>', handler)` from `lib/security/rate-limits.ts`; add new buckets to `RATE_LIMITS` there, never inline numbers. Do not put Map-based limits in `proxy.ts` (Edge runtime).
2. Validate and sanitize all external input (address/hash/pagination/image URLs).
3. Return security headers on responses.
4. Avoid regex-based untrusted DB matching when exact/sanitized matching is possible.
5. Never fetch a chain-derived string (name, symbol, logoUrl, tokenURI, metadata contents) outside `safeFetchJson()` (`lib/security/safe-fetch.ts`): https only, DNS answers validated, no redirects, size and content-type limits. Plain `fetch()` of such URLs is forbidden.
6. The client IP comes only from `getClientIp()` (trusted header `TRUSTED_IP_HEADER`, default `X-Client-IP`, set by nginx). Never read `X-Forwarded-For` / `X-Real-IP`.
7. Render chain-derived names through `components/DisplayName.tsx`; list queries must exclude `hidden: true` documents and there is no `includeHidden` parameter on public APIs.
8. Never persist values a client asserts about a token (creator, name, supply, metadata). Launchpad registration resolves the address through `resolveFactoryToken()` (`lib/launchpad/factory.ts`: `isFactoryToken` / `getAllTokens` + `tokenInfo` via eth_call) and writes chain values only; such POSTs use the `write` bucket. `GET` handlers never write.
9. Never run solc on the request thread and never call `solc.loadRemoteVersion`. Compile only through `compileStandardJson()` (`lib/contract/compile-worker.ts`: worker thread, timeout, heap limit, queue → 503), which loads compilers from the sha256-verified cache (`lib/contract/compiler-cache.ts`; release builds only). `grep -rn "solc\." app lib` must only match those two files.
10. Every `limit` / `page` (and DataTables `start` / `length`) goes through `validatePagination()` with an explicit `maxLimit`, followed by `rejectDeepPagination()` (`page × limit` > 100,000 → 400).
11. Never count a collection without a filter: `countDocuments()` / `countDocuments({})` walk the whole index (1 s+ on Block) and ESLint rejects them. Totals go through `countAll()` (`lib/db/count.ts`, `estimatedDocumentCount`); keep `countDocuments(filter)` for filtered counts, and decide "has next page" from one extra row rather than a total.
12. An address without contract code is never a token: `POST /api/launchpad/register` answers `404 NO_CODE` before any DB or factory lookup, `registerFactoryToken()` skips such factory entries, `tools/tokens.ts` checks `eth_getCode` before creating a record, and existing records are hidden (never deleted) with `hiddenReason: 'no-code'` by `flag-spam-tokens --audit-code`; addresses with token transfers are only reported.

## Data and Sync Notes
- Tools in `tools/` are production-relevant and use memory-limited scripts in `package.json`.
- NFT transfer sync logic must preserve multi-event correctness; avoid simplistic dedupe by tx hash only.
- Blocks are written with `upsertBlocks()` (by `number`) and transactions with `upsertTransactions()` (by `hash`) from `lib/sync/`. Never reintroduce `insertMany` with ignored E11000 errors; `Transaction.hash` stays unique.
- Replacing a height goes through `replaceBlock()` (`lib/sync/reorg.ts`), which also removes the orphan's transactions / token transfers / internal transactions, drops the BlockStat, rewinds the token scan and the range indexers (`rewindRangeScans()`). `tools/repair-chain.ts` reuses it for existing orphans.
- Internal transactions come only from the node's call traces (`trace_transaction`; `traces.url` or `TRACE_RPC_URL`, the Ovbc IPC socket in production) through `tools/internal-txs.ts` / `lib/sync/internal-transactions.ts`. Every frame except the top-level call is stored; `reverted` is true below a failed frame. `txlistinternal` lists value transfers and creations / selfdestructs only, the v2 lists every frame. Never present ordinary transactions as internal ones.
- Range indexers (`internal-transactions`, `erc1155`) move their marker only through `lib/sync/range-scan.ts` (`claimRange()` → rewrite the range → `completeRange()`); never write their `lastScannedBlock` directly.
- Token transfer kinds are selected with `transferKindFilter()`: no `tokenId` = ERC-20, `tokenId` without `tokenType` = ERC-721, `tokenType: 'VRC-1155'` = ERC-1155 (`tokenId` stored as a decimal string through the driver). VRC-1155 contracts are accepted only when ERC-165 `supportsInterface(0xd9b67a26)` is true and code exists (`lib/sync/erc1155.ts`).
- Names written to `tokens` / `Contract` must pass `hiddenFields()` (`lib/security/display-name.ts`) so URL-like or control-character names are flagged `hidden`.
- `tools/stats.ts` reads `RESCAN=<interval>:<range>` (range × interval blocks back from the head) or `RESCAN_FROM=<height>` (height → head); `tools/repair-chain.ts` prints the latter after a repair, and both forms exit when done.
- The Launchpad factory → `tokens` import lives in `lib/launchpad/sync.ts` (`syncLaunchpadTokens`), run by `tools/tokens.ts` and `POST /api/launchpad/sync`; it never rewrites existing names or attributions, only adds `factoryVerified` / `factory`.
- Production runs MongoDB with `security.authorization: enabled`: the application user has `readWrite` on `explorerDB` and cannot run `profile`; administrative commands use a separate admin account whose password is not stored anywhere in the repository. The URI comes from `.env` through `lib/env.ts` / `lib/db/uri.ts`; never reintroduce a default `mongodb://localhost` fallback.
- Backups use `mongodump --config <YAML with a uri: line>` and restores `mongorestore --config ... --gzip --drop` (README "Backup and Restore"); never pass `--uri user:password@...` or `-p <password>` on a command line, in docs or in examples.
- `hiddenReason` values `manual` and `no-code` are sticky (`STICKY_HIDDEN_REASONS`): the automatic name classification never clears them. The badge wording comes from `hiddenNameLabel()` / `hiddenReasonDescription()`.

## Database Models and Indexes
- Define Mongoose models only in `models/index.ts`. Never write inline `mongoose.models.X || mongoose.model('X', schema)` in routes or tools; import the model instead (`grep "mongoose.model("` must only match `models/index.ts`).
- Set `collection` explicitly to the real production collection name (`Block`, `Transaction`, `Account`, `Contract`, `BlockStat`, `Market`, `DexSwap`, `VerificationJob`, `tokens`, `tokentransfers`, `tokenholders`, `scan_progress`, `InternalTransaction`); `tests/db/model-collections.test.ts` enforces the allowlist.
- Declare indexes on the schema and nowhere else, and only when a real query (`find` / `findOne` / `aggregate` / `sort` keys) needs them.
- Keep `autoIndex: false`. Indexes are created by `ensureIndexes()` from `models/index.ts`, called by the data-writing tools on startup and by `npm run optimize-indexes` (`--dry-run`, `--check`). Never call `syncIndexes()` (it drops indexes) and never create indexes from the Next.js app.
- Query addresses and hashes with lowercase equality, not `$regex`/`RegExp`: writers store them lowercase and the schemas use `lowercase: true`; regex matching bypasses the indexes.
- DB tests run against mongodb-memory-server (`tests/db/`, `tests/tools/`); never point tests at a real database.

## Known Pitfalls
- Secrets must not be committed. Use `.env` (or `.env.local`) and `${ENV_VAR}` references in `config.json`; never put them in `ecosystem.config.json`, pm2's environment or log output (`describeMongoUri()` logs host and database only).
- DEX endpoints rely on cache and blacklist behavior from `lib/dex/cache-service.ts`; preserve that behavior when editing.
- Prefer singleton/provider patterns already implemented in `lib/web3/` and `lib/db/connection.ts`.
- Only `connectDB()` in `models/index.ts` calls `mongoose.connect`; `lib/db/connection.ts` is a wrapper over it and pool / timeout options live in `config.database.options` alone.
- The solc worker (`lib/contract/solc-worker.cjs`) is started by path from `process.cwd()`; keep it a plain CommonJS file without TypeScript, and keep `solc` in `serverExternalPackages`.

## Reference
- Primary project guide: [CLAUDE.md](CLAUDE.md)
- Setup and feature overview: [README.md](README.md)
- Security policy and hardening details: [SECURITY.md](SECURITY.md)
- Config template: [config.example.json](config.example.json)
- Environment variables: [.env.example](.env.example); loading: [lib/env.ts](lib/env.ts), URI resolution: [lib/db/uri.ts](lib/db/uri.ts)
- nginx examples: [docs/nginx-explorer.conf.example](docs/nginx-explorer.conf.example) (explorer, trusted client IP), [docs/nginx-rpc.conf.example](docs/nginx-rpc.conf.example) + [docs/njs/rpc-filter.js](docs/njs/rpc-filter.js) (public RPC method filter)
