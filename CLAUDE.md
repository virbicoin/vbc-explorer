# CLAUDE.md - VBC Explorer プロジェクトガイド

このファイルは、Claude Code（claude.ai/code）が本コードベースで作業する際のガイドです。

## プロジェクト概要

VBC Explorer は、VirBiCoin 向けに作られたモダンなブロックチェーンエクスプローラーです。**ETH・ETC やそのフォークコインでもそのまま動く汎用プロジェクト**なので、チェーン固有の値（ネットワーク名・通貨記号・ラップドトークン名・RPC ポート・チェーン ID・報酬スケジュール・フォーク名・premine）はすべて `config.json` に置き、コードには Ethereum 互換の既定値だけを書く（本番の設定で値が埋まっていて表に出ない直書きも不具合として扱う）。Next.js 16 App Router・TypeScript・MongoDB で構築しています。

主な機能は次のとおりです。

- NFT の表示・管理
- スマートコントラクトの検証
- DEX（分散型取引所）と Token Launchpad
- GeckoTerminal / CoinMarketCap / DefiLlama 互換の API エンドポイント

## 技術スタック

- **ランタイム**: Node.js 22.18+ または 24.11+（`.nvmrc` は 24 LTS、本番 TK04 は 24.22.3（2026-11-26 時点、MongoDB 8.0.38）。Node 20 は 2026-04-30 に EOL で、Vitest 5 / Babel 8 の engines も満たさない）
- **フレームワーク**: Next.js 16+（App Router）
- **言語**: TypeScript 7+（Go ネイティブ版 tsc。JS コンパイラ API は同梱されない）
- **データベース**: MongoDB（Mongoose 9）
- **スタイリング**: Tailwind CSS 4
- **Ethereum**: viem 2（サーバーとブラウザのノード読み取り・ABI）、wagmi 3（ウォレット）。web3.js と ethers.js は 2026-11-27 に外した（「新機能（2026-11）: Ethereum ライブラリは viem だけ」）
- **状態管理**: @tanstack/react-query 5
- **テスト**: Vitest 5（DB テストは mongodb-memory-server / MongoDB 8.0）
- **Lint/型**: ESLint 10（flat config: @babel/eslint-parser + @next/eslint-plugin-next + react-hooks）。型検査は tsc（TS7）が担当
- **CLI ツールランナー**: tsx（esbuild ベース。ts-node は TS7 非対応のため置き換え）
- **プロセスマネージャー**: PM2
- **プロキシ**: proxy.ts（非推奨の middleware.ts を置き換え）

### TypeScript 7（ネイティブ版）移行メモ（2026-07）

TypeScript 7 は Go 実装のネイティブコンパイラで、`typescript` パッケージは JS コンパイラ API
（`ts.createProgram` / `ts.transpileModule` など）を同梱しなくなった。これに伴う構成変更:

- **typecheck**: `npm run typecheck` が `tsc --noEmit`（tsgo、全体を数秒）と
  `tsconfig.tools.json`（`module`/`moduleResolution: nodenext`。旧 `node10` は TS7 で削除）での
  tools/ の検査を続けて行う（`npm run check` に組み込み済み）
- **lint**: typescript-eslint / @eslint-react は JS API 依存のため撤去（canary も TS7 未対応）。
  TS/TSX の構文解析は `@babel/eslint-parser`＋`@babel/preset-typescript`（Babel 8、型情報なし）。
  `.tsx` は `@babel/plugin-syntax-jsx` を明示（Babel 8 は自動で JSX を有効化しない）。
  `no-undef` など tsc が担保するルールは off。`@typescript-eslint/no-explicit-any` 等の
  型依存ルールは失われた（typescript-eslint が TS7 対応したら復帰を検討）
- **CLI ツール**: ts-node は JS API 依存のため tsx へ移行（`tsx tools/<name>.ts`。別名 `@/` は既定の
  tsconfig.json で解決できるので `--tsconfig` は付けない）。tsx は実行時に型検査しないため、型担保は
  `npm run typecheck` の tools/ の検査が代替
- **Next.js ビルド**: `@typescript/native-preview` を devDependencies に入れることで、Next 16.2 が
  tsgo 利用を検出しビルド内型チェックを安全にスキップする（型検査は `npm run check` 側で実施）。
  これを外すと `next build` が「TypeScript 未インストール」誤検出でクラッシュするので注意

## プロジェクト構造

```
app/                    # Next.js App Router のページと API ルート
  api/                  # API エンドポイント
    address/            # アドレス情報、トランザクション、トークン、マイニング
    block/              # ブロック詳細
    blocks/             # ブロック一覧
    blockheight/        # 現在のブロック高
    circulating_supply/ # 循環供給量（CoinGecko/CMC 互換）
    compile/            # Solidity コンパイル
    config/             # クライアント設定
    contract/           # コントラクト検証・操作
    contracts/          # コントラクト一覧
    dex/                # DEX API
      cmc/              # CoinMarketCap 互換エンドポイント
      defillama/        # DefiLlama 互換エンドポイント
      geckoterminal/    # GeckoTerminal V2 互換エンドポイント
      chart/            # 価格チャートデータ
      pairs/            # 取引ペア
      pools/            # 流動性プール
      tokens/           # DEX トークン
      stats/            # DEX 統計
      external-price/   # 外部価格データ
    launchpad/          # Token Launchpad API
    network/            # ネットワーク/ノード情報
    realtime/           # リアルタイムデータ
    richlist/           # リッチリスト
    search/             # 検索 API
    stats/              # ネットワーク統計、ガス、日次
    tokens/             # トークン API
    total_supply/       # 総供給量（CoinGecko/CMC 互換）
    transactions/       # トランザクション一覧・保留中
    tx/                 # トランザクション詳細
    v2/                 # Blockscout v2 互換 API
    web3relay/          # Web3 RPC リレー
    route.ts            # Etherscan 互換 API
  api-docs/             # API ドキュメントページ
  components/           # ページ固有のコンポーネント
  dex/                  # DEX ページ（Swap, Pool, Farm, Analytics, Docs）
  launchpad/            # Token Launchpad ページ
  token/[address]/      # トークン詳細ページ
  
abi/                    # スマートコントラクト ABI
  MasterChefABI.ts      # MasterChef ファーミングコントラクト
  TokenFactoryABI.ts    # 旧トークンファクトリ
  TokenFactoryV2ABI.ts  # メタデータ付き V2 トークンファクトリ
  
components/             # 共有コンポーネント
config/                 # 設定（farming.ts）
hooks/                  # カスタム React フック
  useDexConfig.ts       # DEX 設定フック
  useDexTokens.ts       # DEX トークンフック
  useFarming.ts         # ファーミングフック
  useLaunchpadConfig.ts # Launchpad 設定フック
  useTokenConfig.ts     # トークン設定フック
  
lib/                    # ユーティリティライブラリ
  cache/                # インメモリキャッシュ
  db/                   # DB の補助（get-db.ts: 接続済みの Db ハンドル, indexes.ts, uri.ts: MONGODB_URI 解決・既定なし, count.ts: estimatedDocumentCount）
  dex/                  # DEX 固有ユーティリティ & キャッシュサービス
  security/             # 入力検証（validation.ts, url.ts, pagination.ts）・レート制限（rate-limits.ts）・SSRF 安全 fetch（safe-fetch.ts）・表示名判定（display-name.ts）
  sync/                 # リオーグ対応の同期共通モジュール（normalize / reorg / chain-check / chain-node）
  launchpad/            # Launchpad ファクトリー照会（factory.ts: eth_call でチェーン認証）と tokens への同期（sync.ts）
  contract/             # solc 補助（solc-utils.ts）・検証済みコンパイラキャッシュ（compiler-cache.ts）・worker_threads コンパイル（compile-worker.ts, solc-worker.cjs）
  services/             # NFT の所有者計算（nft.service.ts）とメタデータ取得（nft-metadata.service.ts）
  utils/                # ユーティリティ関数
  web3/                 # ノードのクライアント（viem）: getClient() / callContract()
  bigint-utils.ts       # BigInt ユーティリティ
  client-config.ts      # クライアント側設定
  config.ts             # サーバー側設定
  db.ts                 # データベース接続
  env.ts                # .env / .env.local の読み込み（tools の最初の import。資格情報はログに出さない）
  price-service.ts      # 価格データサービス
  reward-schedule.ts    # ブロック報酬スケジュールの計算（純粋モジュール、クライアント/サーバー共用。値は config.json の rewards、サーバーは getRewardSchedule()）
  stats.ts              # 統計ユーティリティ
  supply.ts             # 供給量計算
  transaction-utils.ts  # トランザクションユーティリティ
  
models/                 # Mongoose モデル（index.ts が唯一の定義場所。インデックス定義もここ）
tools/                  # ブロックチェーン同期用 CLI ツール
  worker.ts             # 以下のジョブを動かす（explorer が起動する。--plan / --only）
  sync.ts               # ブロックチェーン同期
  tokens.ts             # トークンデータ同期（NFT / ERC20 / VRC-1155、DEX の LP、Launchpad）
  internal-txs.ts       # コールトレースから内部取引を索引（--once / --from / --status）
  logs.ts               # レシートからイベントログを索引（--once / --from は読み直し / --status）
  richlist.ts           # リッチリスト（残高の差分更新。--from 0 でやり直し）
  price.ts              # コインの価格（Market）
  optimize-indexes.ts   # スキーマ定義インデックスの作成/確認（--dry-run / --check）
  repair-chain.ts       # 保存済みチェーンの検査と孤児ブロックの置換（--check / --sample / --fix）、古いブロックの receiptRoot の埋め戻し（--fill-headers）
  backfill-uncle-rewards.ts # 保存済みブロックのアンクル発行量（Block.uncleReward）の埋め戻し
  backfill-verification-settings.ts # 古い検証済み記録の optimizer / EVM バージョン / ライセンスの埋め戻し
  flag-spam-tokens.ts   # URL 名トークン/コントラクトの hidden フラグ付与（バックフィル）、--audit-launchpad でファクトリー外トークンの列挙
  rescan-contracts.ts   # 保存済みコントラクトのトークン規格の判定し直し
  add-token.ts          # 手動トークン追加
  
types/                  # TypeScript 型定義
logs/                   # ログファイル
public/                 # 静的アセット
```

## パフォーマンス最適化

### ノードのクライアント（`lib/web3/provider.ts`）
- サーバー（API ルートとツール）はノードを viem のクライアント 1 つで読む（`getClient()`、遅延初期化）。URL は `WEB3_PROVIDER_URL`、無ければ config.json の `web3Provider.url`
- コントラクトの view 関数は `callContract(abi, address, functionName, args)`。詳細は「新機能（2026-11）: Ethereum ライブラリは viem だけ」

### インメモリキャッシュ（`lib/cache/memory-cache.ts`）
- TTL 対応の LRU 風キャッシュ
- データベースクエリと RPC 呼び出しを削減
- メモリ上限を設定可能（デフォルト 50MB）
- 期限切れエントリの自動クリーンアップ

```typescript
import { apiCache, CACHE_TTL } from '@/lib/cache';

// 1 分間キャッシュ
const data = await apiCache.getOrSet('key', fetcher, CACHE_TTL.MEDIUM);
```

### DEX キャッシュサービス（`lib/dex/cache-service.ts`）
DEX と GeckoTerminal の API 向けにキャッシュを一元管理し、RPC 呼び出しを減らします。キャッシュの種類は次のとおりです。
- **トークン情報キャッシュ**: TTL 30 分（symbol, name, decimals はほぼ変化しない）
- **プール情報キャッシュ**: TTL 10 秒（リザーブは頻繁に変化）
- **プール統計キャッシュ**: TTL 10 秒（出来高/トランザクション統計）
- **VBC 価格キャッシュ**: TTL 10 秒
- **レスポンス単位キャッシュ**: API レスポンス全体を 30〜60 秒

主な利点:
- 高負荷時に RPC 呼び出しを 80% 以上削減
- 並列数制限付きのバッチ処理（一度に 2〜3 プール）
- 全リクエストでプロバイダインスタンスを共有

```typescript
import {
  getCachedVBCPrice,
  getCachedPoolInfo,
  getCachedPoolStats,
  getCachedTokenInfo,
  getLPAddresses,
} from '@/lib/dex/cache-service';

// キャッシュ済みデータを取得（未キャッシュなら自動で取得）
const poolInfo = await getCachedPoolInfo(poolAddress);
const vbcPrice = await getCachedVBCPrice();
```

### Next.js 最適化（`next.config.ts`）
- `output: 'standalone'` は使っていない（本番はチェックアウトで `next start`）。`outputFileTracingIncludes` は standalone / サーバーレスで出力するときのための設定
- `env` ブロックは置かない（`MONGODB_URI` がビルド成果物に平文で埋め込まれていた。サーバーは実行時の `process.env` を読む）
- `optimizePackageImports` - 大きなパッケージのツリーシェイキング
- `serverExternalPackages` - 重いサーバー依存のバンドルを防止
- `compress: true` - Gzip 圧縮を有効化

### データベースインデックス（`npm run optimize-indexes`）
- インデックスは `models/index.ts` のスキーマ定義が唯一の真実。`autoIndex: false` のまま、書き込みツールが起動時に `ensureIndexes()` で明示的に作成する（Web は触らない）
- `npm run optimize-indexes` は同じ関数を呼ぶラッパー。`-- --dry-run` で作成予定、`-- --check` で不足検査（不足があれば exit 1）
- 既存インデックスは削除しない（`syncIndexes()` は使わない）。unique は重複チェック後に張り、重複があればそのインデックスだけ見送って報告する
- 詳細は「新機能（2026-10）: DB インデックス管理とモデル一本化」を参照

## よく使うコマンド

```bash
# 開発
npm run dev             # 開発サーバーを起動
npm run build           # 本番ビルド
npm run start           # 本番サーバーを起動

# コード品質
npm run lint            # ESLint を実行
npm run lint:fix        # ESLint の問題を修正
npm run typecheck       # TypeScript 型チェック
npm run format          # Prettier でコード整形
npm run format:check    # 整形チェック
npm run check           # lint, typecheck, format:check を実行

# テスト
npm run test            # Vitest でユニットテストを実行

# バックグラウンドのジョブ（本番は explorer が自分で起動する。手で動かすのは調べるとき）
npm run worker -- --plan  # この config.json で動くジョブと理由を表示
npm run worker            # 有効なジョブを前面で実行（--only sync,tokens で一部だけ）

# 各ジョブを単独で / 一回だけのメンテナンス
npm run sync            # ブロックチェーンデータを同期
npm run tokens          # トークンのジョブをタイマーで実行（-- --once: 全ジョブを 1 回だけ / --rescan / --update-all-vrc20 / --update-all-vrc721 / --update-single <address> / --sync-lp-tokens / --sync-launchpad / --sync-erc1155）
npm run richlist        # 残高を差分で 1 回更新（-- --from 0 で全部やり直し）
npm run price           # コインの価格を更新（価格 API / DEX プール）
npm run internal-txs    # 内部取引をコールトレースから索引（--once / --from <block> / --status）

# データベース管理
npm run optimize-indexes              # スキーマ定義のインデックスを作成（不足分のみ、削除なし）
npm run optimize-indexes -- --dry-run # 作成予定を表示（変更なし）
npm run optimize-indexes -- --check   # 不足があれば一覧を出して exit 1
npm run repair-chain -- --check       # 保存済みチェーンの parentHash 連結検査（不一致で exit 1）
npm run repair-chain -- --fix         # 孤児ブロックをノードの正規ブロックで置換（--dry-run あり）
npm run repair-chain -- --fill-headers # receiptRoot のないブロックに、ノードのヘッダーから入れる（--dry-run は数えるだけ。--from / --to）
npm run backfill-uncle-rewards -- --dry-run # アンクル発行量が未記録のブロックを数える（引数なしで書き込み）
npm run backfill-verification-settings -- --dry-run # 検証済みで設定が未記録の記録に、保存済みの standard JSON の設定を入れる（引数なしで書き込み）
npm run flag-spam-tokens -- --dry-run # URL 名トークンの hidden 判定を表示（引数なしで書き込み）
npm run flag-spam-tokens -- --audit-launchpad # ファクトリーが知らない Launchpad トークンを列挙し factoryVerified を記録
npm run flag-spam-tokens -- --audit-code --dry-run # コードのないアドレス（eth_getCode が 0x）の token / Contract を列挙（--dry-run なしで hidden: no-code）

# バックアップ（URI は YAML 経由で渡し、コマンド行や ps に出さない。アプリ用ユーザーで可）
umask 077; printf 'uri: %s\n' "$(sed -n 's/^MONGODB_URI=//p' .env)" > /tmp/md.yaml && mongodump --config /tmp/md.yaml --gzip --out "$HOME/backup/explorerDB-$(date +%F)"; rm -f /tmp/md.yaml

# PM2（アプリは explorer の 1 つだけ。画面とジョブの両方）
pm2 restart explorer    # 画面とジョブを再起動
pm2 logs explorer       # ログを表示（ジョブの行は [sync] [tokens] などで始まる）
pm2 status              # 状態を確認
```

## 価格 & DEX データアーキテクチャ

### 価格ソース（tools/price.ts, lib/price-service.ts）
価格は次の API を上から順に試し、最初に取得できた値を使います。
1. **CoinGecko** - `https://api.coingecko.com/api/v3/simple/price`
2. **CoinMarketCap** - 環境変数 `CMC_API_KEY` が必要
3. **Coinpaprika** - `https://api.coinpaprika.com/v1/tickers`
4. **DEX** - ラップドネイティブ / ステーブルコインのプールのリザーブから算出するオンチェーン価格（`lib/dex/native-price.ts`）

`config.json` の `currency.priceApi` で設定します:
```json
"priceApi": {
  "coingecko": { "enabled": false, "id": "virbicoin" },
  "cmc": { "enabled": false, "id": "virbicoin" },
  "coinpaprika": { "enabled": false, "id": "vbc-virbicoin" },
  "dex": { "enabled": true }
}
```
- **更新間隔**: 価格は 5 分ごと
- **VBC は DEX が唯一の出どころ**: 外部 API には VBC の価格が無い（CoinGecko は未掲載、Coinpaprika は登録されているが 2026-05-29 から非アクティブ）ので、上の例のように API を止めて DEX だけにする
- **WikaEx は削除済み（2026-11、ユーザーの判断）**: 価格の取得先・設定・文書から WikaEx を消した。取得先に戻さない。`Market` の出どころ不明の旧データ（2026-05-28〜10-01、32,182 行）はほぼその取引所の値。ユーザーの判断で残している（今の画面と API は最新の行と 24 時間前の行しか読まない）
- **DEX 価格の前提**: `dex.wrappedNative` と `dex.tokens.usdt`（または `priceApi.dex.stablecoinAddress`）が設定されていること。プールは `priceApi.dex.pairAddress`、無ければ `dex.lpTokens` / `dex.farmPools` から探す。プールが空のときは価格を保存しない（0 や無限大を書かない）。BTC 建ては取れないので `quoteBTC` は 0
- **`getReserves()` は 2 値で宣言する**: この DEX のペアは `(reserve0, reserve1)` の 2 値を返す。Uniswap V2 の 3 値（`uint112, uint112, uint32`）で宣言すると復号に失敗し、価格が一切取れなくなる（2026-10 から価格が 0 になっていた原因）。宣言は `PAIR_VIEW_ABI` を使う
- **出どころの記録**: `Market` の各行に `source`（`dex` / `coingecko` など）を保存し、`/api/dex/external-price` の `source.price` は `priceSourceLabel()` で返す

### 価格サービス（lib/price-service.ts）
すべての API ルートから価格データを取得するための共通モジュールです。
```typescript
import { getNativePrice, getPriceFromDatabase } from '@/lib/price-service';

// ソース情報付きの現在価格を取得
const priceData = await getNativePrice();
// 戻り値: PriceData | null — { symbol: 'VBC', priceUSD: 0.000809, priceBTC: 0, timestamp: <ms>, source: 'database', origin: 'dex' }
// 表示用の出どころ名は priceSourceLabel(priceData)（'DEX' / 'CoinGecko' / 'Market DB' など）
```

### DEX の市場データ（`lib/dex/market.ts`）
- DEX の API（DEX の画面・GeckoTerminal・CMC・DefiLlama の形）の値は、すべてここで計算する。出どころはノードの今の準備金と、イベントログの索引（`Log`）のペアの `Sync`（準備金の変化）と `Swap`（取引）。詳細は「修正（2026-12-01）: DEX の市場データを 1 か所に」
- `DexSwap` コレクションと価格ジョブのスワップの写しは 2026-12-01 に廃止した（コレクションは本番に残っているが読まない）

## セキュリティ機能

### 入力検証（`lib/security/validation.ts`）
- `sanitizeAddress()`, `sanitizeHash()` によるアドレス/ハッシュ形式の検証
- `validatePagination()` によるページネーションパラメータの検証
- ReDoS 攻撃を防ぐための正規表現エスケープ
- **NoSQL インジェクション対策**: `$regex` の代わりに小文字での直接マッチングを使用
- **画像 URL 検証**: 外部トークン画像向けの `isValidImageUrl()`
  - HTTPS のみ許可（http:// をブロック）
  - 危険なスキームのブロック（javascript:, data:, vbscript:, file:）
  - XSS パターン検出（onclick=, onerror=, <script）
  - 無効な URL に対して null を返す `sanitizeImageUrl()` ラッパーを使用

### レート制限（`lib/security/rate-limits.ts`）
- クライアント IP は `getClientIp()` が **信頼ヘッダ 1 本**（`TRUSTED_IP_HEADER`、既定 `X-Client-IP`。nginx が Cloudflare の `CF-Connecting-IP` から付け直す）だけから取る。`X-Forwarded-For` / `X-Real-IP` は読まない（クライアントが詐称できるため）。不正・欠落なら `unknown` バケット（上限 1/10）
- IPv6 は /64 で数える（`rateLimitSubject()`。IPv4 射影の IPv6 は IPv4 として）。制限の表は 50,000 件まで（満杯なら、2 分使われていない項目、次に最後に使われたのが古い順に、90% まで減らす）。429 を数える表も 10,000 アドレスまで。「修正（2026-12-13）: 外部レビューの残り（r58）」
- バケットは `RATE_LIMITS` に集約（キーは `バケット名:ip`）: `api` 100/分、`verify` 5/分（コンパイル自体はワーカーキューが直列化するので mutex は持たない）、`interact` 30/分、`tokenMetadata`（`/api/tokens/[address]?tokenId=`）10/分、`write` 10/分（`POST /api/launchpad/register` と `POST /api/launchpad/sync`）、`launchpad` 30/分、`relay` 60/分、`trace` 30/分（v2 の raw-trace）、`bulk` 10/分（Etherscan 形式の一覧で 1 ページ 1,000 行を超える要求。`listcontracts` は 100 行を超える要求）、`scan` 10/分（アドレスの CSV の書き出しと、トークン承認の走査）。`trace` と `bulk` は `api` とは別に、重ねて数える
- **ルートの上限は `enforceRateLimit(request, 'バケット名')` か `withRateLimit()` で書く。`checkRateLimit()` をルートから直接呼ばない。** 引数は（キー、一度に使える数、**1 秒あたり**に戻る数）で、「1 分あたり」ではない。CSV の書き出しは `checkRateLimit(key, 60, 10)` と書いて「1 分 10 回」のつもりだったが、実際は一度に 60 回・1 分に 600 回まで通していた（2026-12-13 に `scan` へ）
- **DEX の外部向け API（`/api/dex/geckoterminal/*`・`/api/dex/cmc/*`・`/api/dex/defillama/*` の 23 ルート）も `api` バケット**（2026-12-07。それまで制限がなかった）。GeckoTerminal の系統は `enforceRateLimit(request, 'api', { format: 'jsonapi' })` で、429 もその系統のエラーの形（`{ errors: [{ status: '429', title }] }`）で返す。CMC と DefiLlama は既定の形。`tests/api/dex-rate-limits.test.ts` がこの 3 系統のルートをディスクから探して全部確かめるので、ルートを足して制限を入れ忘れるとテストが落ちる。DEX の画面が読む `/api/dex/config`・`pairs`・`pools/[address]`・`stats`・`tokens` と `GET /api/contract/[address]` も 2026-12-08 から `api` バケット（既定の形の 429）。同じテストが `app/api/dex` の下の全ルートとこのルートを確かめるので、制限のない API ルートはもうない（v2 は `v2Route` が、CSV の書き出しと承認の走査は `scan` がかける。この 2 つのルートも同じテストが確かめる）
- 各 route.ts の先頭で `enforceRateLimit(request, 'api')` か `withRateLimit('verify', handler)` を呼ぶ。超過は 429 + `Retry-After`、`logger.warn` で記録。同一 IP が 1 分に 20 回 429 になると警告 1 行（crowdsec の種）。`proxy.ts`（Edge）には Map ベースの制限を置かない
- nginx 側の設定例は `docs/nginx-explorer.conf.example`

### セキュリティヘッダ（`proxy.ts`）
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `X-XSS-Protection: 1; mode=block`
- `Strict-Transport-Security`（本番のみ）
- API ルート向けの `Content-Security-Policy`

### DEX ブラックリストフィルタリング（`lib/dex/cache-service.ts`）
- `config.json` の `blacklist.lpPairs` に列挙した LP ペアは、すべての DEX API から除外
- `/api/dex/geckoterminal/pools`、`/api/dex/stats` などに影響
- 非推奨/テスト用プールに使用

### トークン一覧（`/api/tokens`）

`/tokens` の画面が読む。2026-11-30 に書き直した（665 行 → 約 140 行、1 回 0.3〜1.1 秒 → 約 0.015 秒）。以前はリクエストのたびに全コントラクト（ソースコードごと）と全トークンを読み、VRC-20 ごとに `totalSupply()`、ロゴのないトークンごとに `logoUrl()`、NFT ごとに `totalSupply()`、Launchpad のファクトリーごとに `getAllTokens()` をノードへ問い合わせていた（本番で 1 回あたり約 200 回）。

- **`tokens` コレクションだけから作る。ノードには問い合わせない。** 絞り込み・並び（保有者の多い順、同数はアドレス順）・ページングは DB の 1 つの検索で行う（インデックス `{ holders: -1, address: 1 }`）。全件を読んでメモリーで絞らない
- 載る条件: 保有者がいる（`tokens.holders > 0`。トークンのジョブが dead アドレスを除いた数を保存する）、代替可能トークンは供給量がある、`hidden` でない、`config.json` の `blacklist` にない
  - `blacklist.tokens` / `blacklist.lpPairs`: アドレス一致。`blacklist.symbols`: シンボルの完全一致（大文字小文字は区別しない。例: `TEST`/`FIX`/`FIX2`）
  - 全量が dead アドレスにあるトークン（本番の FLT・SLT・TLT）は載らない。以前は保存値の「保有者 1」で載っていた
- 1 行目はチェーンのコイン（`type=nft` 以外）。`type=vrc20` はコインと VRC-20、`type=nft` は VRC-721 / VRC-1155、指定なしは LP も含む全部
- 応答の項目は `address, name, symbol, type, decimals, holders, supply, totalSupply, verified, logoUrl` だけ。DB の文書をそのまま広げない（以前は `_id` や `transfersScannedTo` まで出ていた）
- **アイコンはコントラクトのアドレスで決める**（`lib/config.ts` の `configuredTokenIcon()`）。`tokenIcons` のキーは、コントラクトのアドレスか、チェーンのコインと DEX 自身のトークン（`dex.wrappedNative` / `rewardToken` / `dex.tokens`）のシンボル。後者はアドレスが一致したときだけ使う。**シンボルが同じというだけではアイコンを付けない**（誰でも「USDT」を作れる）。設定がなければトークン自身の `logoUrl`（`sanitizeImageUrl()` と旧ドメインの置き換えを通す）
- Launchpad のトークンは、登録 API と Launchpad の同期（起動時と 1 時間ごと）で `tokens` に入る。一覧のたびにファクトリーを読まない
- テストは `tests/api/tokens-list.test.ts`（ノードを呼んだら失敗する）。変えるときは TK01 の `~/tokens-refactor/snap-list.sh` で前後を比べる
- 本番 TK04 には 2026-11-30 22:21 に反映済み（r37。下の 3 点も実施）。応答は 0.6〜1.3 秒 → 約 0.1 秒（HTTPS 越し）。FLT・SLT・TLT が一覧から外れ、ほかの保有者数と供給量は変わっていない
- 本番反映時の注意（ほかの環境にこの書き直しを入れるとき）:
  - 反映後に `npm run tokens -- --recompute-holders` を 1 回流す（explorerDB への書き込み。承認が要る）。流すまで `tokens.holders` は dead アドレスを含む古い数のままで、全量が焼却済みのトークンが「保有者 1」で一覧に残る
  - `tokenIcons` がシンボルだけのトークンはアイコンが消える。本番では SUGAR（OsatoNFT `0x117d3428a569c25b5d51f6d0a71d62255ac02a8e`）が該当するので、config.json の `tokenIcons` にそのアドレスのキーを足す
  - インデックス `tokens { holders: -1, address: 1 }` は worker の起動時に作られる。供給量（`storeSupply()`）と Launchpad のロゴは通常のジョブが埋める

### トークンのアイコン（どの画面でもコントラクトのアドレスで決める）

2026-11-30 に、トークン一覧（上の節）と同じ決め方を全画面にそろえた。それまで取引・アドレス・DEX の各画面は、画面側で `tokenIcons` をシンボルで引いていた（偽の「USDT」にも本物のアイコンが付く）。API ごとに別の取り方もしていた: `/api/dex/config` は存在しない `contracts` コレクションの `image_url` を読んでいてファームのロゴは常に空、`/api/dex/pairs` も同じコレクションとシンボルを引き、`/api/dex/pools/[address]` と `/api/tx/[hash]` はリクエストのたびにノードへ `logoUrl()` を聞いていた。

- **ロゴを決めるのは `tokenLogoUrl(address, own)`（`lib/config.ts`）だけ。** 設定のアイコン（`configuredTokenIcon()`）→ トークン自身のロゴ（`sanitizeImageUrl()` と旧ドメインの置き換えを通す）の順。`address` が null ならチェーンのコイン。ロゴを返す API はすべてこれを通す: `/api/tokens`、`/api/tokens/[address]`、`/api/address/[address]/tokens`、`/api/tx/[hash]`、`/api/dex/tokens`、`/api/dex/pairs`、`/api/dex/pools/[address]`、`/api/dex/config`（ファームのプールとコイン）
- 複数のトークンのロゴをまとめて引くときは `getTokenLogos(addresses)`（`lib/dex/cache-service.ts`）。`tokens` を 1 回検索するだけで、ノードには聞かない（トークン自身のロゴは Launchpad の同期が `tokens.logoUrl` に入れている）
- **画面はシンボルでアイコンを引かない。** 描くのは `components/TokenIcon.tsx` だけ（API のロゴ、なければ頭文字）。ロゴとして描くのは、このサイトのパス（`/img/USDT.svg`）か `isValidImageUrl()` を通る https の URL だけ。画面ごとにアイコンの部品を書かない（DEX の 7 画面に同じ部品が別々にあった。約 390 行）
- `/api/config/client` は `tokenIcons` の一覧を返さない。`currency.icon` と `dex.wrappedNative` / `rewardToken` / `tokens` の `icon` は `configuredTokenIcon()` の値。DEX 画面が自分で組み立てるコインの項目（`lib/dex/config.ts` の `getNativeToken()`）はこの `currency.icon` を `logoURI` に入れる
- プールの一覧と分析の画面は、ロゴをトークンのアドレスで結び付ける（シンボルで結ぶと、ラップドコインを「VBC」と表示する行でロゴが外れる）
- 色（`tokenIcons` の `color`。頭文字の背景と、一覧のロゴの縁）はシンボルで引いたまま。飾りであってロゴではない
- 本番 TK04 には 2026-11-30 23:46 に反映済み（r38）。反映前後の 228 個の応答の差は、ロゴの URL（パスや旧ドメインから `explorer.url` 付きの URL へ。ファームと、コイン・ラップドコインなどのトークン詳細には初めて入った）、`/api/config/client` の `tokenIcons` の削除、NFT の供給量だけだった
- テスト: `tests/api/tokens-list.test.ts`（`configuredTokenIcon` / `tokenLogoUrl` / `getTokenLogos`）、`tests/lib/token-icon.test.ts`。画面は TK01 で、ページごとのアイコン（画像か頭文字か）を headless Chromium で一覧して確かめる。ファームのタブはウォレットがつながらないと出ないので、読み取り専用の代役の `window.ethereum` を入れて開く

### ブリッジ画面の最小額と手数料（2026-12）

ブリッジのリレイヤーが預け入れに最小額と手数料を設ける場合（決めるのはブリッジ側。この画面は表示するだけ）、config.json の `bridge.routes[].depositTerms` に `[{ "fromBlock": <このチェーンのブロック>, "min": "100", "fee": "10" }]` と書く（額は資産の単位の 10 進文字列。無ければ従来どおり）。

- 画面は、次のブロックのルールと、この先 1 時間（`DEPOSIT_TERMS_MARGIN_SECONDS`）以内に始まるルールのうち、最小額・手数料それぞれの大きいほうで判定する（`depositTermsForForm()`、`app/bridge/lib/config.ts`）。リレイヤーは預け入れが**採掘されたブロック**のルールで判定するので、画面が見た高さの次のブロックだけで判定すると、最小額が上がる直前に通した預け入れが切り替え後に採掘され、中継されない（金庫は受け取るので、資金が送信元側に残る。2026-12-01 のレビューで指摘。それまでは `depositTermsAt()` で次のブロックだけを見ていた）。最小額未満では送信できず、届く額（預けた額 − 手数料）を表示する。自動変換の見積もりと `minOut` も、手数料を引いた額で計算する（リモート側の実行コントラクトに届くのはその額）
- まだ始まっていないルールは、開始ブロックとおよその時期（`network.blockTime` から）を添えて入力欄の下に予告する（`upcomingDepositTerms()`）。先に config.json に入れておけば、利用者は開始前に知ることができる
- 値はブリッジ側の設定と同じブロック・同じ額にする。ずれると、画面の表示と実際に届く額が食い違う
- 本番 TK04 には 2026-12-01 00:58 に反映済み（r39、承認あり）。config.json の VBC → BSC の経路に `depositTerms: [{ fromBlock: 3453000, min: "100", fee: "10" }]` を入れた（前の版は `config.json.bak-20261201-r39`）。`/api/config/client` の差はこの 1 項目だけで、ブリッジ画面には開始前の予告が出ている
- **大きい転送の審査は `bridge.routes[].review`**（2026-12-27）: `{ "fromBlock": <このチェーンのブロック>, "above": "2000", "total": "5000", "hours": 24 }`。橋の署名の側が、大きい転送（`above` を超える 1 件と、直近 `hours` 時間の小さい転送の合計が `total` を超えることになる 1 件）を、約 `hours` 時間と運営の承認まで待たせるときに書く。入力欄の下に、送る前に出す（両方の向き。`above` を超える額を入れると琥珀色）。送ったあとの文も「承認のあと、早くて約 24 時間」になる。それまでは、どの額でも「~180s で届く」と出していた。決めるのは橋の側で、画面は書いてあることを伝えるだけ。開始の 1 時間前（`DEPOSIT_TERMS_MARGIN_SECONDS`）から出す。項目が 1 つでも読めなければ出さない（`normalizeReview()` / `reviewForForm()`）。所要時間（`relayEtaSeconds`）は 2 分から「7 min」の形で出す（`formatEta()`）
- テスト: `tests/lib/bridge-terms.test.ts`

### DEX 価格セキュリティ
- **オンチェーン価格導出**: VBC/USDT ペアはプールのリザーブ比率で価格を計算
- 外部 API の操作による攻撃を防止
- TVL は両トークンのリザーブ合計として計算（50/50 プール）

### API セキュリティ
- リクエストボディサイズの上限
- Content-Type の検証
- ソースコードサイズの上限（コントラクト検証で 500KB）
- すべての書き込み操作に対する入力検証

```typescript
import { 
  sanitizeAddress,
  sanitizeHash,
  isValidAddress,
  isValidHash,
  isValidBlockNumber,
  isValidImageUrl,
  sanitizeImageUrl,
  validatePagination,
  getSecurityHeaders
} from '@/lib/security';
import { enforceRateLimit } from '@/lib/security/rate-limits';

// API ルート内 - 完全な例
export async function GET(request: NextRequest) {
  // 1. レート制限（バケットは lib/security/rate-limits.ts の RATE_LIMITS。超えていれば 429 の応答が返る）
  const limited = enforceRateLimit(request, 'api');
  if (limited) return limited;

  // 2. 入力検証
  const address = searchParams.get('address');
  if (!isValidAddress(address)) {
    return NextResponse.json(
      { error: 'Invalid address format' },
      { status: 400, headers: getSecurityHeaders() }
    );
  }

  // 3. サニタイズして使用
  const sanitizedAddress = sanitizeAddress(address);
  // ... DB クエリで sanitizedAddress を使用

  return NextResponse.json(data, { headers: getSecurityHeaders() });
}
```

## 主要な実装の詳細

### トークンのジョブ（tools/tokens.ts）

2026-11-30 に整理した（約 1,500 行 → 約 750 行。保存されるデータは変えていない。TK01 で空の状態から古い版と新しい版を走らせ、tokens 185・tokentransfers 4,220・Contract 231 が一致。tokenholders は NFT の `percentage` の桁だけが違う）。

- ジョブは `JOBS` の 1 つの表（名前・間隔・関数）。起動時に全ジョブを順に 1 回、そのあと各自のタイマー。前の回が終わっていなければ次の回は始めない。`--once` は 1 巡して終了する
- 転送を読むのは `updateToken(address, kind, toBlock)` の 1 本。`kind` は `fungible`（VRC-20 と LP）か `nft`（VRC-721）で、保存済みの `type` から決める。`--update-single` も種類を見て読む（以前は VRC-20 を NFT として読み、`tokenId` に金額を入れた文書を書いていた）
- 保有者の計算も `recomputeHolders()` の 1 本（BigInt。NFT は 1 回の転送で 1）。`percentage` は小数 2 桁で切り捨て。`tokens.holders` は dead アドレスを除いた数（行は残す。画面と一覧 API が同じ数を出す）
- 供給量: NFT は今ある ID の数（最後の受け取り手が burn アドレスでない ID。トークン画面と同じ `calculateNftOwnership()`。2026-11-30 までは mint の数で、焼却した ID も数えていたので、一覧とトークン画面で数が違った）。代替可能トークンはコントラクトの `totalSupply()`（`storeSupply()`。毎回読む。ラップドコインの預け入れは Transfer を出さず、ペアはゼロアドレスに最小流動性を固定するので、転送の合計とは合わない）。答えないときだけ保有者の合計
  - **コントラクトが断ったトークンには、1 日あとまで聞かない**（2026-12-10）: ノードは答えたが呼び出しが失敗した（revert・この鎖にまだない命令・コードなし）ときは、`tokens.supplyRefusedAt` に時刻を残し、その間は保有者の合計のまま。答えが返ったら項目を消す。ノードが不在（`nodeIsAway()`）のときは記録せず、次の回に聞く。5 分ごとに聞くと、断られるたびにノードのログに警告が 1 行出る: VirBiCoin では paris 向けにビルドした WVBC 9 個（現役 1 個と古い配備 8 個）の `totalSupply()` が Miche（6,300,000）まで SELFBALANCE で落ち、TK04 の Gvbc に 1 日約 2,600 件（ノードの警告の約 8 割）出ていた
- **ラップドコインの預け入れと引き出しは、発行と焼却として保存する**（2026-12-10）: DEX のラップドコイン（`dex.wrappedNative`。config.json か、チェーンから読んだもの）の `Deposit(dst, wad)` / `Withdrawal(src, wad)` を、ゼロアドレスからの転送・ゼロアドレスへの転送として `tokentransfers` に入れる（`wrappedCoinTransferLog()`、`lib/sync/token-transfers.ts`。Blockscout の WETH と同じ扱い。キーは各イベントの `transactionHash + logIndex`）。それまでは Transfer だけを読んでいて、本番の WVBC は供給量 1,276,615 VBC（実際はコントラクトの残高 1,250,309.657）、保有者 16 人（うち 3 人は引き出し済みで残高 0。実際は 13 人）と出ていた。発行・焼却を数えた合計はコントラクトの残高と 1 wei まで一致し、全保有者の `balanceOf()` とも一致する（2026-12-10 に TK04 のノードで確かめた。`Deposit` 656・`Withdrawal` 151・`Transfer` 846 件）
  - 発行の文書が 1 つもないラップドコインは、全履歴を 1 回読み直す（`updateToken()`。WETH 型の残高は預け入れからしか生まれないので、発行がないのは預け入れを読んでいない印）。読み直すのは 1 回だけ: 預け入れと引き出しを読んで位置を進めた回に `tokens.wrappedDepositsScanned` を立て、立っていれば発行がなくても位置から読み進める（2026-12-10。それまでは、まだ誰も預けていないラップドコインを、5 分ごとの回のたびにブロック 0 から読み直していた）。テストは `tests/tools/tokens.test.ts` の「that nobody has wrapped a coin into yet」
  - 対象は DEX のラップドコインだけ。ほかの WETH 型のコントラクトは対象外（同じ形の `Deposit` を出す別のコントラクトを発行と取り違えない。Blockscout も対象を設定で列挙する）。DEX を切った構成でも、config.json に `dex.wrappedNative` を書けば対象になる
- `--recompute-holders`: 転送が保存されている全トークンの保有者・保有者数・供給量を、保存済みの転送から作り直す（ノードのログは読まない）。転送が 1 件もないトークン（Launchpad の登録が作成者の残高だけ入れたもの）は触らない。数え方を変えたときに 1 回流す（NFT の供給量の数え方を変えた 2026-11-30 の版を入れたあとも 1 回。流すまで、焼却のあった NFT コレクションの一覧の供給量は mint の数のまま。本番 TK04 は同日 23:47 に実施済み: 55 コレクションのうち 53 の保存値が変わり、一覧に出ているものでは SUGAR が 115 → 114）
- 転送のキーは VRC-20 も VRC-721 も `transactionHash + logIndex`（イベント 1 件につき 1 文書。`lib/sync/token-transfers.ts`）。VRC-721 は 2026-12-01 まで `tokenAddress + tokenId + blockNumber + to` で、同じブロックの中で同じ ID が同じ相手に 2 回渡る（A→B→A→B）と 1 文書に上書きされ、保有者が狂った。`logIndex` のない VRC-721 の文書は旧形式で、`updateToken()` がそのコレクションの全履歴を先頭ブロックから読み直せた回に、新形式を書いてから消す（`legacyNftTransferFilter()`。VRC-20 のときと同じやり方。ノードがログを返さなかった回は消さない）
- **VRC-721 の ID は正確な値で保存する**（`nftTokenId()`）: 2^53 − 1 までは数値（今までの文書と同じ）、それを超えたら 10 進文字列。ID は uint256 で、`Number()` に通すと 2^53 と 2^53 + 1 が同じ値になり、2 個のトークンが 1 個と数えられた。ID を数値として引き算・`Number()` しない。並べるのは `compareNftTokenIds()`、URL やリクエストの ID は `parseNftTokenId()`、所有者の計算（`calculateNftOwnership()`）のキーも `nftTokenId()` を通した値。文字列の ID の文書はドライバーで読む・絞る（Mongoose は Number にキャストする。VRC-1155 と同じ）。`tokenURI` は `BigInt(id)` で呼ぶ
- **保有者の並び順はイベントの順**: NFT の転送は `{ blockNumber: 1, logIndex: 1 }` で並べる（同じブロックの転送は時刻が同じ）
- **リオーグで転送を失ったトークンは、保有者を作り直す**: `replaceBlock()` が、消す転送のトークンの `tokens.reorgedTransfers` を、消す前と消した後に 1 ずつ増やす（置き換え後の範囲にそのトークンの転送がなければ、ほかに再計算のきっかけがなく、消えた転送の保有者が残っていた。消した後の 1 回は 2026-12-13 から: 消す前の印だけだと、トークンのジョブが、転送がまだ残っているうちに印を見て保有者を計算し、印を消せた）。`updateToken()` は新しい転送があるとき**か** `reorgedTransfers > 0` のときに `recomputeHolders()` を呼び、0 に戻す。VRC-1155 は `syncErc1155Range()` が同じことをする
- `updateToken()` の最後の位置の更新は、読み始めたときの `transfersScannedTo` と `reorgedTransfers` が変わっていないときだけ行う（その間に `replaceBlock()` が巻き戻した位置を上書きしない。上書きすると、その高さを読み飛ばす）
- 新しいトークンの判定は `probeToken()` だけ: name・symbol・decimals が答えれば VRC-20、そうでなく `supportsInterface(0x80ac58cd)` が true なら VRC-721、false を返したときだけ `tokenURI(1)` を試す（revert したら試さない。判定を広げると再スキャンで登録が増える）
- **「トークンではない」と決めるのは、コントラクトが答えたときだけ**（2026-12-01）: `probeToken()` は、呼び出しが失敗しても、ノードが不在（`nodeIsAway()`、`lib/web3/provider.ts`: その呼び出しに応答がなく、ブロック番号にも答えない）なら判定せずに例外を投げる。`scanForTokens()` は位置を進めずに次の回にやり直し（2026-12-13 からは範囲ごとにやり直す。それまでは未確認の作成の手前まで進めていた）、`adoptContractsCreatedByContracts()` は確認済みの印を付けない。それまでは失敗をすべて「トークンではない」と扱って位置を進めていたので、ノードの再起動に重なった作成は `--rescan` するまで登録されなかった（本番で起きた形跡はない。コードを読んで見つけた）
  - 応答はないがノードがほかの要求には答える場合（その呼び出しだけがノードの手に余る）は、コントラクトの側の問題として「トークンではない」にする。待つと、走査がそのコントラクトで止まり続ける
  - VRC-1155 の索引も同じ（`createErc1155Node().call`）: 「ERC-1155 ではない」と空の名前は一度記録すると直らないので、ノードが不在のときは範囲ごとやり直す
  - **失敗を「コントラクトの答え」として永続的に記録する処理を足すときは、`nodeIsAway()` で分ける。** Ovbc では revert も接続の失敗もログ上は同じ「RPC Request failed.」に見える
  - TK01 で確かめた: ジョブの開始直後にノード（gvbc）を止めると「Token scan stopped: the node did not answer」と出て、位置は未確認の作成の手前（1,200,000）のまま、「トークンではない」の判定は 0 件。ノードを戻すと、外しておいたトークンが同じ内容で登録され、位置は先端まで進んだ
- `Contract` の文書は sync が先に作る。無いときだけ `$setOnInsert` で足す（`ERC` は `ERC_CODES`。以前は VRC-721 に 3 = ERC223 を書いていた）
- ABI は人が読める形式の 1 つの配列（`callContract` が解釈する）。JSON の ABI を足さない
- 単発実行（フラグ付き）は終わったら `process.exit(0)` する。キャッシュのタイマーなどが残り、以前は終了しなかった
- テストは `tests/tools/tokens.test.ts`（`main()` を通す）。ロジックを変えたら、TK01 で `~/tokens-refactor/` の `reset.js` → `tokens --once` → `export.js` の結果を前後で比べる
- LP の登録は 1 本: LP 同期・スキャン・コントラクトが作ったコントラクトの採用のどれが先に見つけても、`registerTokenContract()` で登録して `markPair()` が LP として名前を付ける（2026-11-30 まで、LP 同期が先だと `verified: true`・既定値なしの別の形の文書になっていた）
- Launchpad のトークンも登録順に依存しない: スキャンが先に登録した文書にも、Launchpad の同期（`lib/launchpad/sync.ts` の `registerFactoryToken()`）がチェーンの言うロゴ・説明・サイト（`logoUrl` と `metadata`）を入れる。チェーンが値を持たない項目は保存値を残す（2026-11-30 まで、スキャンが先だと `metadata` が入らず、Etherscan 形式の `tokeninfo` の `description` / `website` が空だった。本番 TK04 では反映後の最初の同期が 6 トークンに入れた）
- 残っている制限（未修正）: `adoptContractsCreatedByContracts()` は、コントラクトが作ったコントラクトを毎回すべて読む（VirBiCoin は 44 件。ファクトリーが何百万もコントラクトを作るチェーンでは、位置を覚えて差分だけ読む形に変える）

### トークン詳細 API（app/api/tokens/[address]/route.ts）

トークン画面・NFT 画面・コントラクト画面・Launchpad のトークン画面が読む。2026-11-30 に書き直した（約 1,390 行 → 約 420 行）。

- **値はすべて保存済みのチェーンデータかノードから取る。** トークンでないアドレスと、存在しない `tokenId` は 404。以前は「Unknown Token・供給量 100 万」や乱数の出来高（`volume24h`）、固定の `floorPrice` を 200 で返していた。こういう埋め草は足さない
- 作成者・作成取引・作成日時は `Transaction.creates`、なければ内部取引の索引の `createdContract`（コントラクトが作ったトークン。作成者はそのファクトリー）から引く。バイトコードの先頭一致で推測しない（以前は全作成取引を毎回読み込んでいた）
- NFT 1 個（`?tokenId=`）の `owner` は最後の転送の受取人で、焼却済みは null。以前は最初の受取人を返していた
- NFT コレクションの供給量は今ある ID の数（`lib/services/nft.service.ts` の所有マップ。転送をタイムスタンプ順にたどり、ゼロアドレス・dead アドレス宛てで消す）
- 代替可能トークン（LP を含む）の供給量はコントラクトの `totalSupply()`。ノードが答えないときだけ保存値
- `logoUrl` は `sanitizeImageUrl()` を通す（https・公開ホストだけ。ペンテストのトークンは `http://127.0.0.1:…` を返す）。`explorer.legacyUrls` のホストは今のホストに置き換える
- 転送の `from` は実アドレスのまま返す（mint はゼロアドレス。「System (Mint)」と表示するのは画面の仕事）
- 金額の整形は `lib/utils/format.ts` の `formatTokenAmount()`（BigInt で計算し 6 桁に丸める。`BigInt(10 ** decimals)` は 22 桁を超えると狂うので使わない）、種別の表記は `lib/contract/erc.ts` の `displayTokenType()`
- DB の文書は `Plain<IToken>` などモデルの型で読む（`models/index.ts` の `Plain<T>`。`Record<string, unknown>` にキャストしない）
- テストは `tests/api/token-detail.test.ts`。応答を変えるときは、TK01 で全トークンの応答を前後で比べる

### データベースコレクション

- `blocks` - ブロックデータ
- `transactions` - トランザクションデータ
- `contracts` - 検証済みコントラクト（ERC フィールド: 0=コントラクト, 2=ERC20, 721=VRC-721, 1155=VRC-1155）
- `tokens` - トークンメタデータ（モデル `Token`）
- `tokentransfers` - トークン転送イベント（モデル `TokenTransfer`。フィールドは tokenAddress / transactionHash / from / to / value / tokenId（NFT のみ） / logIndex（VRC-20・VRC-1155。イベント 1 件につき 1 文書） / blockNumber / timestamp(Date)。VRC-1155 は `tokenType: 'VRC-1155'`・`batchIndex`・`operator` も持ち、`tokenId` は 10 進文字列）
- `InternalTransaction` - 内部取引（コールトレースの各フレーム。`tools/internal-txs.ts` が書く）
- `tokenholders` - トークン保有者残高（モデル `TokenHolder`）
- `scan_progress` - 進捗マーカー（モデル `ScanProgress`）: `sync`（リスナー位置）、`reorg-pending`（maxReorgDepth 超のリオーグ範囲。`meta` に from/to）、`repair`（repair-chain の再開位置）、`internal-transactions`・`erc1155`・`logs`・`tokens`（範囲索引器。`generation` / `inFlightTo` を持ち、ログと内部取引は `skipped` も。`tokens` は tools/tokens.ts のトークンの作成の走査で、2026-12-13 から範囲索引器）、`replacing`（`replaceBlock()` が書き換えている高さ。`pending` に高さ・時刻・書き手）
- `Account` - アカウント残高
- `Market` - 複数ソースからの価格データ（price.ts が更新）
- `DexSwap` - 2026-12-01 から読まない（DEX の API はペアのイベントを `Log` から読む）。本番には残してある
- `VerificationJob` - Etherscan 互換検証 API のジョブ

コレクション名はすべて `models/index.ts` の `{ collection }` で明示し、本番の実在名と一致させる（`tests/db/model-collections.test.ts` が allowlist で検証）。

### コントラクトタイプ判定（`app/api/contracts/route.ts`）
API は、次の複数の手がかりからトークンの種類を推定します。
1. **ERC フィールド** - 2/20=VRC-20, 721=VRC-721, 1155=VRC-1155
2. **type フィールド** - VRC-XX 形式に正規化（ERC20 → VRC-20）
3. **名前からの推定** - 'nft'/'721' を含む名前 → VRC-721
4. **シンボルからの推定** - symbol + decimals あり → VRC-20
5. **tokenName フィールド** - 設定あり → VRC-20

すべてのタイプは `lib/api-response.ts` の定数を使用: `ContractTypes.VRC20` など。

### 設定

メイン設定ファイル: `config.json`（git 管理外。`config.example.json` をテンプレートとして使用）

秘密情報は `.env`（または `.env.local`。後者が優先。どちらも git 管理外）に置く。`MONGODB_URI` は必須で既定値はない（未設定なら `connectDB()` が `MissingMongoUriError` で止まる）。Next.js も tools も同じファイルを読む（tools は `lib/env.ts` を最初に import する）。`config.json` の `database.uri` は `${MONGODB_URI}` のまま。本番の MongoDB は 2026-10-30 から認証あり（アプリ用ユーザーは explorerDB の readWrite。管理ユーザーのパスワードはサーバー管理者の手元にあり、リポジトリには置かない）。

主な設定セクション:
- `web3Provider` - RPC エンドポイント
- `database` - MongoDB 接続
- `dex` - DEX コントラクトアドレス
- `launchpad` - トークンファクトリアドレス
- `network` - チェーン ID と名称

## よくある問題と解決策

### NFT トークン ID の欠落
一部の NFT が表示されないときは、`npm run tokens -- --update-single <address>`（1 つのトークン）か `-- --update-all-vrc721` を実行する。1 つのトランザクションに複数の Transfer イベントがあっても、1 件ずつ保存される。

### トークンアイコンが表示されない（旧ドメイン 502）
Launchpad トークン（例: STEN/VBCAT）のアイコンが消える場合、オンチェーンの `logoUrl()` が旧エクスプローラードメイン `explorer.digitalregion.jp`（現在は HTTP 502）を指していることが原因です。`/api/tokens` は次の方針でこれを解決します。

- **アイコン解決順序（2026-11-30 から）**: `config.json` の `tokenIcons`（コントラクトのアドレス、または DEX 自身のトークンのアドレス一致）→ `tokens` に保存した `logoUrl`（Launchpad の同期が、トークン自身の `logoUrl()`、なければファクトリーの記録から入れる）。シンボルだけの一致では付けない
- **旧ドメインの正規化**: DB・オンチェーン由来の `logoUrl` は `normalizeLegacyLogoUrl()`（`lib/utils/format.ts`）で現行ドメイン（`config.explorer.url` のホスト）へ書き換え。旧ドメインと新ドメインは同じ画像パス（`/img/STEN.svg` 等）を提供するため、ホスト名のみ差し替えればよい
- **設定駆動（ハードコードしない）**: アイコンのベース URL は `config.explorer.url`、書き換え対象の旧ドメインは `config.explorer.legacyUrls`（フルURLの配列）から取得。`normalizeLegacyLogoUrl()` はネットワーク非依存の純粋関数で、`legacyUrls` が空なら no-op。本番 TK04 の config.json には `legacyUrls` がなく、STEN・VBCAT のロゴが旧ドメイン `explorer.digitalregion.jp` のまま返っていた。2026-11-30（r37）に `"legacyUrls": ["https://explorer.digitalregion.jp"]` を入れ、新ドメインの URL で返るようになった（画像は新ドメインにもある）
- 恒久的にアイコンを差し替えたい場合は `config.json` の `tokenIcons` に、そのコントラクトのアドレスをキーにしてパスを追加
- **Launchpad ページも同様に正規化（2026-07）**: `/launchpad`（TokenList/MyTokens/トークン管理ページ）はチェーンを直接読むため、クライアント側でも `normalizeLegacyLogoUrl()` を表示時に適用。`explorer.url` / `explorer.legacyUrls` は `/api/config/client` が公開し、`useLaunchpadConfig` が `explorerHost` / `legacyExplorerHosts` として提供

### Launchpad の登録はファクトリー認証（2026-10）
`POST /api/launchpad/register` はリクエスト本文の creator / name / metadata を一切使わず、ファクトリーがそのアドレスを作ったとチェーンが答えた場合だけ登録する（詳細は「第 3 次修正」節）。ファクトリー外で作られたトークンは Launchpad 一覧には出ず、通常の tokens 一覧には従来どおり出る（意図した動作）。

### Launchpad トークンの metadata が空になる問題（2026-07 対策済み）
作成フォームはタブ切替でアンマウントされ state が消えるため、metadata（ロゴ等）を入れたのに素の `createToken` で作成してしまう事故が起きうる（実例: SSBC）。対策:

- **フォームドラフト**: 入力値を sessionStorage に保存しタブ切替後に復元（`CreateTokenForm.tsx` の `DRAFT_KEY`）
- **後から設定可能**: トークン管理ページ（`/launchpad/token/[address]`）の Edit Metadata は owner 限定の `setAllMetadata()` を 1 トランザクションで呼ぶ（旧実装は setLogoUrl/setDescription/setWebsite を連続発火し、複数フィールド変更時に最後の 1 つしか追跡されなかった）。twitter/telegram/discord は `getMetadata()` の現在値を透過
- MyTokens には logoUrl 未設定トークンに「No Logo」チップを表示（Manage → Edit Metadata へ誘導）

### window.ethereum の型エラー
グローバル型定義は `types/global.d.ts` にあります。

### 同期ツールのメモリ問題
メモリ上限は `MEMORY_LIMIT_MB` 環境変数で設定します。必要に応じて npm スクリプト内で調整してください。

## 新機能（2026-06-15）: SEO・メタデータ・構造化データ

エンティティページとサイト全体の SEO を体系的に整備。**すべての名称は config（`config.json`）由来で、コイン固有名はソース（コメント・テスト固定値を含む）にハードコードしない**（マルチチェーン前提）。

### per-entity メタデータ（`lib/seo.ts`）
- `block/[number]`・`tx/[hash]`・`address/[address]`・`token/[address]` をサーバーコンポーネント化し `generateMetadata` を付与。各 `page.tsx` は薄いサーバーラッパーで、巨大なクライアント本体は同ディレクトリの `*Client.tsx` に退避（`params` Promise をそのまま転送＝挙動不変）。
- `lib/seo.ts` は純関数のビルダー（`buildBlock/Tx/Address/TokenMetadata`、`buildEntityMetadata`、`formatNativeAmount`、`shortenHex`）。title/description/canonical/OG/Twitter を生成。ユニットテストは `tests/lib/seo.test.ts`。
- ルート `layout.tsx` に `metadataBase`（`config.explorer.url` 由来）＋サイト既定 OG/Twitter。

### スニペットのライブ強化（`lib/seo-data.ts`）
- token は実名/シンボル（`Name (SYMBOL)`）、block は miner＋日付、tx は値/from/to/status、address は残高を description に付与。
- DB アクセスは共有ヘルパー `cachedDbLookup`：**`tryGetDb()` で非ブロッキング・throw しない・正/不在のみキャッシュ**（`generateMetadata` を絶対にハングさせない）。未取得時はパラメータ由来へフォールバック（加点のみ）。

### OG 画像（`lib/og.tsx` ＋ 各ルートの `opengraph-image.tsx`）
- `next/og` でエンティティ別 1200×630 カードを動的生成（ブランド名・種別・主値・ネットワーク/ドメイン）。token カードは実名表示。Twitter は `summary_large_image`。

### 構造化データ（`app/components/JsonLd.tsx`）
- エンティティページに BreadcrumbList、サイト全体（root layout）に WebSite（SearchAction → `/search?q=`）＋ Organization（`sameAs` は `config.social` 由来）。`<` をエスケープして `</script>` ブレイクアウトを防止。
- `/search` は `?q=` を読んで自動検索（`Suspense`＋`useSearchParams`）＝共有可能な検索URL。

### サイト全体
- `app/robots.ts`（`/api/` を Disallow＋sitemap 参照）、`app/sitemap.ts`（主要ハブの絶対URL）。
- ハブページ（blocks/transactions/tokens/contracts/richlist/stats/network）と `/api-docs` にセグメント `layout.tsx` で固有メタデータ。
- `app/not-found.tsx`：カスタム 404＋`robots: noindex`。

### 耐障害性・汎用化
- `proxy.ts` の `/address` タイプ判定 fetch に AbortController（2s）を追加 → DB 停止時も `/address` がハングしない（従来 ~15s）。
- DEX サブシステム（`geckoterminal/info`・`pool`、`dex` ページ、`useFarming` のウォレット追加 `nativeCurrency`）の真のハードコード固有名を config 由来に。クライアントは `lib/client-config`（`getNetworkName`/`getCurrencyConfig`）または `useDexConfig`（`currency` フィールド追加）から取得。設定済みの本番では出力は不変。

## 新機能（2026-11）: Ethereum ライブラリは viem だけ

2026-11-27 まで、ノードとコントラクトの読み取りに web3.js 4（同期の中核と API 約 25 本）、ethers.js 6（DEX の API 約 20 本、価格ジョブ、VRC-1155、トレース、Launchpad、ファーミング画面）、viem 2（画面と一部の API）の 3 つが混在していた。DEX の API はリクエストごとに ethers の provider を作って公開 RPC（`network.rpcUrl`）を読み、ワーカーは web3 と ethers の両方を読み込み、web3 の依存（zod 3）が `npm audit` の high 19 件の経路だった。ユーザーの判断（「web3 を外して viem に」、ethers はその後）で同日に viem 1 つにした。

### 設計ルール（必ず守る）
- **サーバーのノード読み取りは `lib/web3/provider.ts` だけ**: `getClient()`（viem の public client。`WEB3_PROVIDER_URL` → `web3Provider.url`）、`getCode()`、`callContract(abi, address, functionName, args, { blockNumber, from })`。ルートやツールで provider / client を作らない。公開 RPC（`network.rpcUrl`）はブラウザとウォレットのためのもので、サーバーは読まない（画面に URL を渡すだけ。例外は公開 RPC そのものの状態を出す `/api/network/node`）。2026-11-27 までは DEX の API、Etherscan 互換 API（`lib/api/blockscout/shared.ts`）、供給量（`lib/supply.ts`）が公開 RPC を先に読んでいた
- `callContract()` は JSON の ABI も human-readable の ABI（`'function name() view returns (string)'`）も受ける。戻り値は 1 つならその値、複数なら名前でも引ける配列（`r[0]` / `r.reserve0` / `const [a, b] = r`）。アドレスは小文字、整数は bigint（48 ビット以下の型、例えば `decimals()` の uint8 は number）。revert と空の応答は throw
- **生の `client.request()` の応答はノードの形（16 進の数量）のまま。** 数にするときは `toNumber()`（`lib/sync/normalize.ts`。16 進も読む）か `Number()` / `BigInt()` を使い、`parseInt(x, 10)` を使わない。viem に移した直後は `eth_getUncleByBlockHashAndIndex` のアンクルの高さ（`0x886a2`）を 0 と読み、一括同期がアンクル報酬を保存せず、`replaceBlock()` と埋め戻しはアンクルのあるブロックをすべて拒む状態だった（TK01 での一からの同期で見つけて修正。テストの偽ノードも 16 進で答える）
- **DB の保存形式は web3.js の頃と同じ**。ブロックの `nonce` は 10 進の文字列（viem は 16 進で返す）
- 内部取引のトレース取得（`createTraceSource()`）は viem の http / webSocket / ipc（`viem/node`）のトランスポートで、リトライしない（失敗の扱いは索引器が決める）。失敗したら socket を閉じ、次の呼び出しでつなぎ直す（`tests/sync/internal-transactions.test.ts` に IPC の偽サーバーのテスト）
- ブラウザ: wagmi の中では `usePublicClient()` / `useReadContract()` / `useWriteContract()`。wagmi の外のウォレット操作（`hooks/useFarming.ts`）は `createWalletClient({ transport: custom(window.ethereum) })` の `writeContract()` と `waitForTransactionReceipt()`（`status` が `success` でなければ失敗）。uint256 の引数は bigint で渡す（ethers は number も受け付けた）
- viem の `formatUnits(value, decimals)` は bigint だけを受け、整数を `1` と返す（ethers は文字列も受け、`1.0` と返した）
- `/api/contract/interact` は結果の bigint を 10 進の文字列にして返す（以前は uint を返す関数がすべて「Do not know how to serialize a BigInt」の 500 だった）

### TK04 の古いデータ（2026-11-27 に、web3 版の TK04 と viem 版の TK01 で同じチェーンを同期して比べたときに分かったこと）
- コントラクト作成の取引 204 件すべてで `Transaction.creates` が空だった（normalize.ts より前の同期は保存していなかった。今の同期はレシートの `contractAddress` を保存する）。Etherscan の `getcontractcreation`、`txlist` の `contractAddress`、v2 の `created_contract` と `type=contract_creation` が空になっていた。2026-11-27 の反映時に、ローカルのノードのレシートから補修した（値は TK01 の一からの同期と全件一致）
- ガス価格 0 の取引 1 件の `gasPrice` が null だった（今の同期は `'0'`。同じときに補修）。2,298,155 より古いブロックに `receiptRoot` が無い（v2 の `receipts_root` が null。補修していない）

## 新機能（2026-11）: config.json にはチェーンや既定値で足りない値だけを書く

ユーザーの指示（「config.jsonが長すぎるので、オンチェーンから情報を取った方がいい場合はそうしてください」、2026-11-27）。本番の config.json は 392 行、config.example.json は 362 行だった。

### 設計ルール（必ず守る）
- **DEX は `dex.router` と `dex.masterChef` だけ書けばよい。** ファクトリー（`factory()`）、ラップドトークン（`WETH()`、無ければ通貨記号から作った `W<記号>()`。VirBiCoin は `WVBC()`）、報酬トークン（`rewardToken()`）、ファクトリーの全ペアとそのトークン（`tokens` のキーは小文字のシンボル。`tokens.usdt` が価格の基準）、ファーム（`poolLength()` / `poolInfo()`）は `loadDexSettingsFromChain()`（`lib/dex/cache-service.ts`）がサーバー（`instrumentation.ts`）とワーカーの起動時と 10 分ごとに読み、`mergeDexSettings()`（`lib/config.ts`）が `readConfig()` の値の下に敷く。config.json に書いた項目はそのまま使う（リストは丸ごと。チェーンの分を足さない）。値は globalThis で共有する（Next.js はモジュールをバンドルごとに読み込むため）。DEX を使う側（70 か所以上）は従来どおり `config.dex.*` を読む
- 単独で動かす price / tokens は `loadDexSettingsFromChain({ onlyIfMissing: true })` を自分で呼ぶ（tokens は DEX が有効なときだけ require する）
- `knownTokens` は使わない。コントラクト一覧（`/api/contracts`）の名前・シンボル・種別は `tokens` コレクション（トークンジョブがチェーンから読んだもの）から引く
- 既定値と同じ値・使われていない値を config.example.json に書かない（`nodeAddr` / `port` / `wsPort` はコードからも削除）。既定値の一覧は README の「Application Configuration」

## 新機能（2026-11）: バックグラウンド処理を explorer 1 つに

2026-11-27 まで、同期・統計・トークン・richlist・価格・内部取引は pm2 の別アプリ 6 つで、どれを起動するかは `ecosystem.config.json` の固定の一覧が決めていた（`config.json` の切り替えとは別管理。本番は 7 プロセス・428 MB）。richlist は計算を 1 回しかせず（本番で残高が 2 日古かった）、`tools/sync.ts` は stats / richlist / tokens / all のモードも持ち、`npm run all` は price と内部取引を含まない半端な重複だった。ユーザーの指示（「単純化」「ファイルを増やさない」）で次の形にした。

### 設計ルール（必ず守る）
- **pm2 のアプリは `explorer` だけ。** `npm start`（`next start`）が起動すると `instrumentation.ts` が `tools/worker.ts` を子プロセスで起動する（本番のみ。`EXPLORER_WORKER=off` で止め、別のホストで `npm run worker` を動かせる。`npm run dev` では `EXPLORER_WORKER=on` のときだけ）。子プロセスにするのは、同期の重い処理で画面を遅くしないためと、ジョブの失敗でサイトを止めないため。子が終わったら 60 秒後に起動し直し、サーバーが止まると一緒に止まる（IPC が切れたら自分で止まる）。止めるときはすぐ終わる（書き出すバッファはない。DB を先に閉じると、書き込み中のジョブが全部失敗をログに出していた。ジョブは保存済みの位置から再開し、書き込みは upsert）
- **どのジョブを動かすかは `lib/features.ts` の `planJobs()` だけが決める**（`config.json` の機能の切り替え、`traces.url` / `TRACE_RPC_URL`、`currency.priceApi`）。`npm run worker -- --plan` で一覧と理由が出る。pm2 の構成にジョブを並べない
- **ジョブは共有の設定を書き換えない。** 全ジョブが 1 つのプロセスで `lib/config.ts` の同じオブジェクトを読むので、`readConfig()` の値は凍結してある（書き換えると TypeError）。ツール固有の設定（sync のコマンドライン引数など）はコピーに置く。2026-11-27 まで同期ジョブが起動時に生の config.json をこのオブジェクトに上書きしており、チェーンから読んだ DEX の設定（factory・ペア・トークン）が同じワーカーのトークン・価格ジョブから消えていた（本番は config.json に全部書いてあるので表に出ていなかった）
- ジョブのログは AsyncLocalStorage で `[job名]` を付ける。ジョブの起動が失敗したらそのジョブだけ 1 分（最大 10 分まで倍）後にやり直す
- **ツールのジョブの経路で `process.exit` しない**（エラーは throw。exit とシグナル処理は各ツールの `require.main === module` のブロックだけ）。ワーカーはツールを `require` で読み、有効なジョブのツールしか読み込まない。ツール同士を import しない（sync.ts が stats / richlist / tokens を読み込んでいた）
- 統計ジョブ（`tools/stats.ts` と `BlockStat`）は削除した（2026-11-27）。BlockStat を読む API・画面・ツールが無く、5 分ごとに DB にあるブロックをノードから取り直して誰も使わないデータを作っていた。本番の `BlockStat` コレクションは消していない。統計が要るときは保存済みの `Block` から集計する（`/api/v2/stats/charts/transactions` と同じ）
- richlist（`tools/richlist.ts`）は差分方式: `scan_progress` の `richlist` の位置から保存済みの先端までに出てきたアドレス（取引の from / to / creates、ブロックの miner、内部取引）の残高を `latest` で読む。ワーカーでは 5 分ごと。`Account.percentage` は誰も読まないので書かない
- 本番の切り替えは `pm2 delete sync stats richlist tokens price internal-txs`（ecosystem から消えたアプリ）→ ビルド → `pm2 restart explorer` → `pm2 save`

## 新機能（2026-11）: 単純なブロックエクスプローラーとしての構成

DEX・Token Launchpad・ブリッジ・richlist は任意の機能で、すべて切ると単純なブロックエクスプローラー（ブロック・取引・アドレス・トークン / NFT・コントラクトと検証・内部取引・統計・Etherscan / Blockscout API）になる。設定例と pm2 の起動は README の「Plain block explorer」。

### 設計ルール（必ず守る）
- **機能の有無は `resolveFeatures()`（`lib/features.ts`）だけが決める。** サーバーは `getFeatures()`（lib/config.ts）、画面は `/api/config/client` の `features` を使う。`config.dex?.enabled` などを個別に読まない。DEX・Launchpad・ブリッジは各セクションの `enabled: true` で有効、richlist は `richlist.enabled: false` で無効（本番の config.json を変えずに済むよう、既定は有効）
- **無効な機能のページと API は `proxy.ts` がまとめて 404 にする**（API は `{ error: { code: 'FEATURE_DISABLED' } }`、`/api/dex/geckoterminal` は JSON:API の `errors`、ページは存在しないパスへの rewrite で not-found ページ）。ルートごとに有効かを確かめない（2026-11-27 までは DEX の 14 ルートが個別に確かめ、CMC・DefiLlama などは確かめていなかった）。機能のページや API を足すときは `FEATURE_PATHS` に足す
- リンクも同じ判定で隠す: ヘッダー（`Header.tsx` → `HeaderNav` の `features`）、stats ページの Rich List カード、`sitemap.ts`。ヘッダーとサイトマップはビルド時に静的に作られるので、切り替えを変えたら `npm run build` と再起動が要る（404 は再起動だけで新しい設定に従う。2026-11-27 に TK01 で確認）
- ジョブも同じ判定に従う: 切った機能のジョブ（richlist、DEX だけの価格）はワーカーが起動しない（`planJobs()`）。動いているジョブの中では `getFeatures()` で処理を飛ばす（`tokens` の Launchpad 同期と LP 同期、`price` の DEX 価格）
- richlist を切ると `Account`（残高）が作られない。`/api/v2/stats` の `total_addresses` は null、`listaccounts` は空、ホームの集計（`lib/stats.ts`）は最近の取引から数える。`loadAddressFacts()` のコントラクト判定は Contract と tokens で足りる
- テスト: `tests/lib/features.test.ts`（判定、proxy の 404 と通過、サイトマップ）、`tests/api/v2-blocks-stats.test.ts`（richlist なしの `total_addresses`）

## 新機能（2026-11-30）: ライブ更新はノードの公開 WebSocket で

**背景**: 画面は 3〜5 秒ごとのポーリングで更新していて、`/api/realtime` には 10 秒のキャッシュがあった。新しいブロックが画面に出るまで最大 18 秒ほどかかっていた（同期のポーリング 5 秒 + キャッシュ 10 秒 + 画面のポーリング 3 秒）。

### 設計ルール（必ず守る）
- **エクスプローラー自身は WebSocket を提供しない。** `next start` は route handler で WebSocket を受けられず、作るには独自サーバーか別ポート + nginx の設定が要る（「pm2 のアプリ 1 つ・ポート 1 つ」が崩れる）。Blockscout 形式のソケット（Phoenix channels）を使う連携先も確認できていない
- 画面が、ノードの公開 WebSocket（config.json の `network.wsUrl`。本番は `wss://ws.virbicoin.com`）に `eth_subscribe newHeads` で購読し、新しいブロックの通知を受けたら今までどおり API を読み直す（`hooks/useNewBlocks.ts`）。データは必ずエクスプローラーの API から取る（通知のヘッダーを画面に直接出さない。リオーグや未保存のブロックを扱わずに済む）
- 通知から 1.5 秒後に読み、エクスプローラーがそのブロックを保存するまで 2 秒おきに最大 6 回読み直す。購読中は定期のポーリングを 15 秒に落とす（取りこぼしの保険）。`wsUrl` がない・届かない（3 回続けて失敗）・https のページに `ws:` の URL、のどれかならポーリングのまま（ホーム 3 秒、ブロック一覧 5 秒）
- 使っている画面はホームとブロック一覧（1 ページ目）。ほかの画面に足すときも `useNewBlocks(読み直す関数)` を呼ぶだけにする
- `/api/realtime` とブロック一覧 1 ページ目のキャッシュは 1 秒（同時に見ている人が 1 回の読み取りを共有する）。同期のポーリングは 2 秒（1 回につき `eth_blockNumber` 1 つ）
- 購読の本体は `subscribeNewHeads()`（再接続は 5 秒から倍々で 1 分まで）。テストは `tests/lib/new-heads.test.ts`

### 本番反映時の注意
- 設定の変更は要らない（本番の `network.wsUrl` は以前から入っている）。nginx も変えない（WebSocket の接続先はノード側のホスト）
- 確かめ方: ホームを開いて開発者ツールのネットワークで `wss://…` の接続と、通知ごとの `/api/realtime` を見る。TK01 では通知から 2〜6 秒で表示された
- **本番 TK04 には 2026-11-30 23:46 に反映済み**（r38、承認あり）。本番のホームでも、通知から 1.6〜5.6 秒で新しいブロックが出た（定期の読み直しは 15 秒おき）

## 修正（2026-11-30）: 古いブロックの receiptRoot・ブロック一覧の取引数

**背景**: 本番 TK04 では、343 万ブロックのうち約 325 万（高さ 0〜3,251,946 のほぼ全部）に `receiptRoot` がなかった。2026-11 の同期（`lib/sync/normalize.ts`）より前に保存されたブロックで、v2 の `receipts_root` が null になる。あわせて `/api/blocks`（ブロック一覧の画面が読む）が、取引数を常に `'0'`、`receiptsRoot` を常に空で返していた。

### 設計ルール（必ず守る）
- 埋め戻しは `npm run repair-chain -- --fill-headers`（`lib/sync/chain-check.ts` の `fillReceiptRoots()`）。新しいツールや npm スクリプトは足さず、`repair-chain` のモードにした
- ノードのヘッダーのハッシュが保存済みのハッシュと同じブロックにだけ書く。違うブロック（孤児）は数えて残す（`--fix` が置き換え、そのとき項目も入る）。書き込みの条件は number と hash
- 進捗マーカーは持たない。「`receiptRoot` がない」こと自体が残りを表すので、止めたらもう一度流すだけ
- `/api/blocks` の取引数は `loadBlockTotals()`（lib/api/v2/common.ts）で保存済みの取引から数える。応答に定数を入れない

### 本番反映時の注意
- 埋め戻しは explorerDB への書き込みなので、コマンドを名指しした承認が要る。先に `--dry-run` で件数を見る。TK01 では 60 万ブロックが 358 秒（毎秒約 1,700）で、外す前の値と指紋が一致した
- **本番 TK04 は 2026-11-30 に実施済み**（承認あり）: 3,248,862 ブロックを 31 分で埋め、不一致 0。無作為の 40 ブロックがノードと一致し、`receiptRoot` のないブロックは 0 件。元に戻すための一覧（先に値があった 3,085 個の高さ）は TK04 の `/home/aoi/backup/r36-receiptroot-had.txt`
- v2 の `receipts_root` が全ブロックで埋まった。直後の夜のバックアップは Block の差分が大きい

## 修正（2026-12-14）: 橋のページは言い切らない・運営者の説明とトークンの注記は config.json から

橋のページのコードは、どのチェーンのどの橋にも同じ文を出す。それまでは「Independent validators」「always backed 1:1」「Backed 1:1」「Multi-validator signatures」と書いていた。検証者が互いに独立かどうか、裏付けがいつもあるかどうかは橋ごとの事実で、コードには分からない（VirBiCoin の橋は、検証者の鍵も管理の鍵も運営者 1 人が持っている）。交換画面は、トークンが自分で名乗る名前（誰でも「Tether USD」と名乗れる）とロゴだけを出していた。

### 設計ルール（必ず守る）
- **橋のページのコードは、橋について言い切らない。** 誰が検証者の鍵を持つか、監査の有無、上限、払い戻しができるかどうかは書かない。コードが書くのは仕組み（lock して mint、署名は M-of-N）と、チェーンから読んだ数だけ
- **運営者の説明は config.json の `bridge.routes[].notice`**（文字列か、文字列の配列。1 つが 1 段落）。その経路のページの、統計とフォームの上に「About this bridge」の枠で出す（`BridgeShell.tsx`、`data-testid="bridge-notice"`）。なければ枠を出さない。読むのは `normalizeNotice()`（`app/bridge/lib/config.ts`。文字列でない値と空の文は捨てる）。`/api/config/client` は `routes` をそのまま渡すので、API は変えていない。文を変えたときは再起動だけでよい
- **裏付けの割合は `backingPercent()`**（同じファイル）: 金庫の残高 ÷ ラップドトークンの発行量を、bigint のまま小数 2 桁で**切り捨てる**（足りない金庫を 100% と出さない）。発行が 0、またはどちらかをまだ読めていないときは「—」。以前は `Math.round` で整数にしていて（99.5% でも「100%」）、発行が 0 のときも「100%」だった
- **トークンの注記は config.json の `tokenNotes`**（コントラクトのアドレス → 1 行。大文字小文字は問わない。文字列でない値と空の文は無視する）。`tokenNote()`（`lib/config.ts`）→ `/api/dex/tokens` の `note` → 交換と流動性の画面の、選んだトークンの入力欄の下（`TokenInput.tsx`、`data-testid="token-note"`）と、トークンの一覧の名前の下（`TokenSelector.tsx`）。**シンボルでは引かない**（アイコンと同じ理由: 誰でも同じシンボルのトークンを作れる）。注記のないトークンの応答に `note` の項目は付かない
- 発行者・担保・鍵の持ち主のようなチェーン固有の文をコードに書かない。本番の文は config.json にある（このリポジトリには置かない）

### もとからの不具合（確かめの途中で見つけて、一緒に直した）
- 橋のページは、幅 528px 未満の画面（スマートフォンの全部）で横スクロールが出ていた（ページ幅 528px）。2 列のグリッドに 1 列のときの指定がなく（`grid lg:grid-cols-2`）、入力欄の最小の幅が列を押し広げていた。交換画面も同じ形で、幅 320px のときにページ幅が 352px だった。どちらも `grid-cols-1` を足した（交換画面は、チャートの時間足の行の折り返しも）
- **グリッドには 1 列のときの `grid-cols-1` も書く**（`minmax(0, 1fr)` になり、中身の最小の幅が列を押し広げない）
- 橋の統計の値の文字は、小さい画面で 1 段小さい（`text-xl sm:text-2xl`）。「100.00%」が幅 320px で「…」に切れないようにするため

### 確かめたこと（2026-12-14、手元）
- `npm run check`・`npm test`（83 ファイル・1,259 件）・`npm run build`
- テスト: `tests/lib/bridge-terms.test.ts`（`normalizeNotice`、`fetchBridgeConfig` が経路ごとに説明を運ぶこと、`backingPercent` の切り捨てと「—」）、`tests/api/tokens-list.test.ts`（`tokenNote`）、`tests/api/dex-tokens.test.ts`（注記のあるトークンにだけ `note` が付くこと）。直した箇所を 1 つずつ元に戻して、落ちることを確かめた（9 か所）
- 画面（ヘッドレスの Chromium、幅 320・360・390・1280）: 本番と同じ形の config.json に説明 4 段落と注記 1 件を足した構成を、手元の MongoDB と公開 RPC で動かした。橋のページは枠が 4 段落、裏付けは 100.00%（ブラウザーが両方のチェーンから読んだ金庫 2,182,479.43・発行 2,182,419.43）、古い表現はない。交換と流動性の画面は、一覧 6 件のうち注記は 1 件で、選ぶと入力欄の下に 1 行出る（URL で選んでも同じ。注記のないトークンには出ない）。14 通りとも横スクロールなし。直す前の本番は、橋のページが 320・390px でページ幅 528px、交換画面が 320px で 352px だった
- 画面のレイアウトの 3 か所（`grid-cols-1` 2 つ、折り返し 1 つ）と文字の大きさにテストはない（上の画面の確かめだけ）

### 本番反映時の注意
- 通常の手順（ビルドと再起動）のあと、config.json に `bridge.routes[].notice` と `tokenNotes` を足して再起動する（足さなければ、枠も注記も出ないだけで、ほかは変わらない）
- 足したあとの確かめ: `/api/config/client` のその経路に `notice`、`/api/dex/tokens` のそのトークンにだけ `note`。橋のページと交換画面を幅 320〜390px でも開く
- DB の変更はない。ロールバックは、前の commit に戻してビルドし、再起動（config.json の 2 つの項目は、前の版は読まない）

## 修正（2026-12-13）: Etherscan 形式の getLogs は索引から（8-2）

外部レビュー（2026-12-12 の 8 回目、「中」）の指摘。以前の `logs/getLogs` は `fromBlock`〜`toBlock`（既定は `earliest`〜`latest`）をそのままノードの `eth_getLogs` に渡し、答えを全部メモリーに読んでから 1,000 行のページを切っていた。ログの多いアドレスの全履歴を聞かれると、ノードもエクスプローラーも毎回その全部を扱った。

- **索引が持つブロックは `Log` から読み、その先だけをノードに聞く。** 索引の位置は scan_progress `logs` の `lastScannedBlock`（読むだけ。印は作らない）。ノードに聞くのは、ふだんは確定の窓の十数ブロック。並びは古い順（ブロック・`logIndex`）で、索引の行のあとにノードの行が続く。索引の行を越えたページは、先にノードに聞き、ノードに行があるときだけ索引の件数を数える（件数は一致する行を全部読む。ノードに行がなければ、そのページは空）
- 索引の先が 1,000 ブロック（`MAX_NODE_LOG_BLOCKS`）を超える範囲は断る（「Logs are indexed up to block N: ask for at most 1000 blocks after it」）。索引が追いついていない間（新しい環境や、ジョブが止まっていたあと）は、新しいブロックを含む広い範囲が断られる。黙って索引の分だけ返さない
- `page × offset` は 100,000 まで。`bulk` には数えない（1,000 行が getLogs の既定のページ）
- **索引の検索は、1 回の要求で合わせて 10 秒まで**（`LOG_QUERY_MS`）: 対象は `Log` のページの検索と件数の検索で、読み直しの分も同じ 10 秒から使う。どの検索も、始める時点の残り時間だけをもらい（`timeLeft()`。その前にノードの答えを待った時間も減っている）、残りがなければ始めない（MongoDB は `maxTimeMS(0)` を「制限なし」と読むので、0 は渡さない）。そのときの答えは「Query timed out: narrow the block range」で、MongoDB が検索を途中で打ち切ったとき（エラーコード 50）も同じ文にする（「Error fetching logs」はほかの失敗だけ）。時刻とガスの引き当て（`Block`・`Transaction`。そのページの高さとハッシュで引く）は、これとは別に各 10 秒
- トピックだけの検索（アドレスなし）は、ブロックの索引で範囲を読みながらトピックを比べる（トピックの索引は作っていない）。VirBiCoin の量では軽いが、ログの多い鎖では時間切れになりうる
- **索引が持っていないブロックを、空として答えない。**
  - `startBlock`（config.json。既定 0）より下: 索引はそこから始まる。`earliest` と、`fromBlock` のない要求は `startBlock` から読む。数で指定した `fromBlock` / `toBlock` が `startBlock` より小さければ断る（「Logs are indexed from block N: ask from there (earliest)」）。`startBlock` が 0（VirBiCoin）なら何も変わらない
  - 索引が諦めた取引（scan_progress `logs` の `skipped`。ノードがレシートを返さなかった）のあるブロック: 索引から読む範囲にそのブロックがあれば断る（「Logs of block N are not indexed (a receipt could not be read): ask for the blocks before and after it」）。その前後の範囲は答える。記録が今も有効か（その取引が、記録の言うブロックに今も保存されているか）は `skippedHeights()`（`lib/sync/range-scan.ts`）で見る。記録は、印の位置と同じ 1 回の読み取りで読む
  - 印を先へ置く操作も断る: `npm run logs -- --from <block>` は印を**戻すだけ**（`restartLogIndex()`、`tools/logs.ts`）。索引がまだ読んでいないブロックより先を指すと、間のブロックが「読んだ」ことになり、getLogs はそこを索引から「ログなし」と答えるので、何も書かずにエラーで終わる（終了コード 1。印がまだないときも同じ）。`startBlock` 以下の値は「最初から」（`--from 0` はいつでも通る）。履歴を途中のブロックから始めたいときは config.json の `startBlock`。以前（3c5f935 まで）は、`--from` の言う位置にそのまま印を置いた
- **索引は印で信じ、印はページを読む前と後の 2 回読む**（`logIndexPosition()`: scan_progress `logs` の `lastScannedBlock` と `generation`）。`replaceBlock()` は孤児の行を消す**前に**印を巻き戻す（`generation` が増える）ので、前後で `generation` が同じで位置が下がっていなければ、読んでいる間にそのページの行は消えていない。変わっていたら、0.2 秒（3 回目の前は 0.4 秒）待ってから、そのときの印で読み直す（3 回まで。印を動かした書き換えはまだ続いているので、すぐ読み直すとまた当たる）。それでも動いていれば「Logs are being re-indexed: try again」（修復や長いリオーグが、索引済みのブロックを書き換えている最中）。読み直す前に 10 秒を使い切っていたときも、読み直さずにこの文で答える（印が動いたことのほうを伝える）。印を 1 回読むだけだと、そのあとに巻き戻しと削除が入ったページから、行が黙って欠ける。索引から何も読まなかったページ（全部が索引の先、または断った範囲）は印に左右されないので、照らさない。ノードの `eth_getLogs` の呼び出しは、この 10 秒では打ち切らない（クライアントの待ち時間 30 秒のまま）
- `earliest` / `latest` は大文字小文字を問わない。`toBlock` が `fromBlock` より小さい範囲は、索引もノードも見ずに空の一覧。保存値のない項目（`timeStamp`・`gasPrice`・`gasUsed`）は空文字、位置（`logIndex`・`transactionIndex`）は `0x0`（数でない保存値で 500 にしない）
- **`timeStamp`・`gasPrice`・`gasUsed` は、そのログの名指すブロックのものだけ**: ノードから来た行（確定の窓）は、ノードが置き換えたばかりの高さだと、保存されているブロックと取引がまだ前の枝のもののことがある。時刻は保存済みのブロックのハッシュが、ガスの 2 つは保存済みの取引の `blockHash` が、ログの `blockHash` と同じときだけ入れる（`ofBlock()`。大文字小文字は問わない。どちらかのハッシュが分からないときは、違うと見なさない）。違えば空文字（別のブロックの値を出さない）。`gasPrice` もブロックごとの値として扱う（ベースフィーのある鎖では、保存されているのはそのブロックで払われた価格）。以前は、時刻は高さ、ガスは取引のハッシュだけで引いていた
- テスト: `tests/api/etherscan-compat.test.ts` の `logs/getLogs`（索引だけで答える範囲、索引とノード、ページが境目をまたぐ、索引の先が長すぎる範囲、読んでいる間に索引が巻き戻されたときの読み直し、索引が先へ進んだだけのページはそのまま使うこと、巻き戻しが続くときの答え、制限時間を使い切ったら読み直さないこと、索引の検索がそれぞれ残り時間だけをもらうこと、残りがなければページの検索も件数の検索も始めないこと、MongoDB に打ち切られた検索の答え、索引から読まなかったページは印と照らさないこと、ノードに行がないときは件数を数えないこと、保存値の欠けた行、時刻とガスをログの名指すブロックからだけ入れること、`startBlock` より下の範囲、索引が諦めた取引のあるブロックを含む範囲と、その取引がそのブロックになくなったあと）
- 本番反映時の注意: 通常の手順だけ（config.json の変更はない。DB は次の節の「本番反映時の注意」）。反映の前に `npm run logs -- --status` で、`lastScannedBlock` が先端 − 13 付近で `skipped` が空なことを確かめる（読むだけ。`skipped` に有効な記録があると、そのブロックを含む範囲の getLogs は断られる）

## 修正（2026-12-13）: 外部レビューの残り（r58）

2026-12-12 の外部レビューの 7 回目（外向きの守り）・8 回目（データ API）・12 回目（同期）の指摘のうち、判断の要らないものを直した。コミットの前に全体を 2 つの外部レビューにかけ直し、そこで出た指摘（リオーグと範囲索引器の競合、諦めた取引の記録、トークンの作成の走査、一括取り込み、getLogs、取引ページのログ、CLI の `--from`、`/api/web3relay`）も入れた。どれもコードを読んで見つけたもので、本番で起きた形跡は確かめていない。

- **レート制限は IPv6 を /64 で数える**（7-4）: `getClientIp()` は `rateLimitSubject()`（`lib/security/validation.ts`）を通した値を返す。IPv6 は先頭 64 ビット（`2001:db8:1:2::/64`。利用者 1 人に渡される単位で、その中のアドレスは利用者が自由に使える）、IPv4 射影の IPv6（`::ffff:203.0.113.5`）は IPv4 のまま。以前は 1 アドレスごとに数えていて、/64 の中でアドレスを替えればどの上限も越えられた
- **レート制限の表に上限**: 50,000 件（`MAX_RATE_LIMIT_ENTRIES`）。満杯のときに新しい相手が来たら、2 分使われていない項目（どのバケットも 1 分で満杯に戻るので、消しても新しい項目と同じ）、次に最後に使われたのが古い順に、90% まで減らしてから足す（Map の並びを、使うたびに末尾へ移す）。作られた順に消すと、上限に達したまま来続けている相手が、新しいアドレスで表を埋められたときに最初に忘れられ、また通される。以前は 1 時間ごとの掃除だけで、アドレスを替え続ける相手に表を太らされた
- **429 を数える表にも上限**: 10,000 アドレス（`MAX_DENIED_IPS`）。超えたら 1 分を過ぎた記録を消し、それでも超えていれば古い順に 90% まで消す（消えたアドレスは、警告までの数が 1 からになるだけで、拒否は変わらない）。以前は 1 分を過ぎた記録を消すだけで、1 分のうちに 10,000 を超えるアドレスが拒否されると、表は増え続け、拒否のたびに端から端まで読まれた
- **CSV の書き出しと承認の走査は `scan`（10/分）**: `GET /api/address/[address]/export` は自前の `checkRateLimit(key, 60, 10)`（「1 分 10 回」のつもりで、実際は一度に 60 回・毎秒 10 回の補充）、`…/approvals` は `api`（100/分。文書には 6/分とあった）で数えていた。どちらも `enforceRateLimit(request, 'scan')` にした
- `runExclusive` とバケットの `exclusive` を消した（7-10。どのバケットも使っておらず、後片付けの比較は常に偽だった）
- **コンパイラの取得**（7-3）: 0.4.11 より古い版は断る（standard JSON を読めない。ダウンロードもしない）。ダウンロードは 1 つずつで、ほかの版の待ちは 2 つまで（`MAX_WAITING_DOWNLOADS`。超えたら `CompilerDownloadBusyError` → 503 `COMPILER_BUSY`・`Retry-After: 30`）。**待ちの場所を取るのはリリースの版だけ**: list.json にない版（でたらめな版番号）は、待ちに入る前に断る（`findReleaseBuild()`。list.json は同時の要求が 1 回の取得を共有する）。待ちに入ってから確かめると、でたらめな版が待ちの 2 つを占め、本物の版の要求が「混雑」で断られる。以前は待ちに上限がなく、版を替えた要求を並べると、1 つ 3 分まで待つダウンロードがいくらでも積まれた
- **solc に渡す設定はコードを決める項目だけ**（7-1 の設定の部分）: `compileSettings()`（`lib/contract/verify.ts`）が `remappings`・`optimizer`・`evmVersion`・`eofVersion`・`viaIR`・`debug`・`metadata`・`libraries` を残し、`outputSelection` は検証側のものにする。`modelChecker`（SMT ソルバーを動かす。メタデータに入らず、コードも変わらない）や `stopAfter` などは落とす。`debug` はメタデータに入りコードを変えるので残す（同梱の solc 0.8.38 で確かめた）。コンパイルのメモリーの上限は下の「未決」
- **SPDX の読み取り**（7-6）: `SPDX-License-Identifier:` のあとの、同じ行の最初の識別子だけ（英数字と `.+-`、64 文字まで。間に入ってよいのは空白・タブ・開き括弧）。`(MIT OR Apache-2.0)` は MIT、`MIT*/` は MIT。HTML のような値と、次の行の語は読まない（以前のパターン `\s*([^\s*]+)` は、どちらも読んだ）。**パターンは、どの部分も 1 通りにしか当てはまらない形にする**: この読み取りは Web のプロセスで、誰でも送れるソース（500 KB まで）と、ライセンスが未記録のコントラクトの `/api/contract/status/[address]` の読み取りのたびに走る。空白の繰り返しを 2 つ隣り合わせると（たとえば `\s*\(?\s*`）、タグのあとに空白が 500 KB 続くソースで約 2 分かかる（手元で 4 万字 0.7 秒、2 乗で伸びる。今のパターンは 500 KB で約 1 ms。この 2 乗の形は r58 の最初の下書きにあり、コミットの前の再レビューで見つかった。本番に出たことはない）
- **同じアドレスの検証が同時に 2 つ通っても、記録は 1 つ**（7-7）: 保存は `verified: { $ne: true }` を条件にした upsert（以前は条件なしの upsert で、後のほうが先のソースを上書きできた）。条件に合う記録がないと upsert は挿入になり、`Contract.address` の unique 索引で E11000 になる。そのときは 1 回だけやり直す: ぶつかった相手は、検証済みの記録か、その間に同期が作った未検証の記録（サーバーはこの upsert を自分ではやり直さない）。やり直しは未検証の記録なら更新し、検証済みの記録に当たったときだけもう一度 E11000 になる（→ `already-verified`）。1 回目の E11000 をそのまま `already-verified` にすると、同期と重なった検証が「検証済み」と断られる
- `/api/contract/verify`（7-9）: 503 に DB のエラーの文を出さない。本文の型を確かめる（JSON のオブジェクト、文字列の項目、`evmVersion` は solc の名前の形（英字。`tangerineWhistle`・`spuriousDragon` のように中に大文字が入るものもある）、`optimizationRuns` は 0〜2^32−1 の整数かその文字列で null は「指定なし」、`optimization` は真偽値・数・文字列。違えば 400。以前は確かめておらず、型によっては 500 だった: `sourceCode` がオブジェクト、本文が `null` など）。optimizer は `true`・`1`・`"1"`・`"true"` で有効
- **standard JSON の入力は、JSON の「オブジェクト」であることまで確かめる**（`standardJsonObject()`、`lib/contract/verify.ts`。画面・Etherscan 形式・v2 の standard-input が共有）: `null`・数・文字列・配列も JSON として読めるので、`JSON.parse` が通るだけでは足りない（オブジェクトでない値が、そのまま検証の流れに渡っていた）。v2 の 2 つの検証ルートは、JSON として読めない本文に 400 `Invalid request body`（以前は 500）。Etherscan 形式の `POST /api` は、JSON の本文の値を文字列にして action に渡す（`readBody()`。数や真偽値はその JSON、オブジェクトで送られた standard JSON はその文字列。配列や素の値の本文は「Invalid content type」）
- **単一ファイルの検証で solc に渡す設定は `optimizer` と `evmVersion` だけ**（`/api/contract/verify` と Etherscan 形式）: 以前は `viaIR: false` と `metadata: { bytecodeHash: 'ipfs', useLiteralContent: false }` も送っていた。この 2 つを知っている solc では既定値で、同梱の solc 0.8.38 は、あり・なしで同じコードと同じメタデータを出す（optimizer 3 通り × EVM 3 通りで確かめた）。知らないキーは何の役にも立たず、同梱の solc は知らないキーを `Unknown key` で断る（古いリリースがどう扱うかは確かめていない）
- **Etherscan 形式**（8-1・8-3・8-4）: action の表は自分の項目だけを引く（`Object.hasOwn`。以前は普通のオブジェクトとして引いていたので、`module=account&action=constructor` で `Object(...)` が呼ばれ、応答でない値が返って 500 になった。今は「Unknown action」）。`listcontracts` は 1 ページが 100 行を超えると `bulk` にも数える（1 行が検証済みのソースと ABI を丸ごと持つ。`offset` を付けない要求は上限の 1,000 行なので数える。以前の条件はほかの一覧と同じ「1,000 行を超える」で、上限が 1,000 行のこの一覧では一度も数えられなかった）、読む項目は応答に使うものだけ（`filter=unverified` は `address` と `verified`）。`dailytx` は UTC の日で `startdate` から `enddate` まで（終わりの日を含む。以前は終わりの日の 0 時ちょうどまでしか数えなかった）、1 回 366 日まで、既定は 30 日前から今日まで、1 分キャッシュ、集計は 10 秒で打ち切り（打ち切られたときは「Query timed out: narrow the date range」）
- **`/api/web3relay`**（7-5）: 形の違う要求は 400（`{ error: true, message }`）。コインの額（`value`・`balance`・`gasPriceEther`・`txFee`）はコインの単位（viem の `formatEther`）、`gasPriceGwei` は gwei、ノードの bigint は 10 進の文字列（以前は JSON にできず、ブロックは正しい番号でも常に `{ error: true }`、取引は `confirmations` が bigint だったので保存済みでも常に 500 だった）。以前の `lib/etherUnits.ts` は 10^18 で 2 回割っていて（1 VBC が「1e-18」、1 VBC 未満は「0」）、gwei は wei のままだった。使っていたのはこのルートだけなので、ファイルごと消した。どの応答にもセキュリティヘッダーを付ける（以前は付いていなかった）。DB につながらなくても、ノードに聞いて答える（以前は最初に DB へつなぎ、つながらなければアドレスやブロックの要求まで 500）。ノードが先端を答えないときは `confirmations: null`（保存済みの取引は、ノードがなくても答える）。法定通貨の額（`settings.useFiat`）は、DB につながっていて価格が読めたときだけ足す（価格が読めないだけで 500 にしない。DB がないときは読みに行かない: つながっていないモデルの検索は、ドライバーが諦めるまで待たされる）。記録にない値・数でない値から作る項目（`value`・`gasPriceGwei`・`gasPriceEther`・`txFee`、ブロック番号の読めない記録の `confirmations`）は null（0 にしない。数でない保存値で 500 にもしない）。`block` は 256 ビットまでの数（数値、10 進の文字列、16 進の文字列）
- **リオーグ**（12-1・12-2・12-3）:
  - 孤児の取引のデータを消す条件に高さも入れる（`transactionHash` と `blockNumber`。ログ・内部取引・トークン移動も同じ）。同じ取引が別の高さの正規のブロックに入っていると、ハッシュだけの条件では、そちらのデータまで消していた
  - 確定の窓（先端 − `confirmations`〜先端）の一番下が違っていたら、**それを置き換える前に**、その 1 つ下を DB とノード（そのブロックの `parentHash`）で比べ、違えば `handleReorg()` で共通祖先まで先に置き換える。以前は窓より深いフォークを窓の下端で止め、切れ目を残していた。窓を先に直す順番だと、下へ遡る途中で失敗したとき、窓は次のポーリングで一致してしまい、その下の孤児を誰も見なくなる
  - **`replaceBlock()` の順番**: ① その高さを「書き換え中」にする（`holdHeight()`。scan_progress `replacing`）→ ② 範囲索引器の印を巻き戻し、その高さの「諦めた取引」の記録を消す → ③ その高さにあって、ノードのブロックのものでない取引・トークン移動・ログ・内部取引を消す → ④ 正規の取引を書く → ⑤ トークンの読み取り位置と範囲索引器の印をもう一度巻き戻す → ⑥ ブロックを最後に書く → ⑦ 「書き換え中」を外す。**保存されたブロックが「その高さは済んだ」の印**で、**書き換え中の高さは範囲索引器に渡さない**（次の項目）。①〜③ と ⑦ は、その高さに片付けるものがあるとき（保存済みのブロックが別のハッシュ、ブロックはないが別のブロックの取引がある、`finishReplacements()` からの呼び出し）だけ。何もない高さ（先端の新しいブロック、穴埋め）は ④〜⑥ だけで、⑤ は穴埋めでも印を巻き戻す。② が ③ より先なのは、印で索引を信じる読み手（getLogs）が、行を消している最中の高さを索引済みと見ないため。途中で失敗したら「書き換え中」は残り、次の試行か `finishReplacements()` が書き直す。以前（3c5f935 まで）はブロックを書いてから印を巻き戻していたので、その間で失敗すると、ログ・内部取引・トークン移動を消したまま、その高さが「済み」になった
  - **書き換え中の高さ（scan_progress `replacing`）**: 印の巻き戻しだけでは、孤児の取引を消してから正規の取引を書くまでの間に、範囲索引器がその高さを「取引なし」と読んで済みにできた（書き換えがそこで止まると、もう一度巻き戻す者がいない）。`nextStoredRange()` は書き換え中の高さの手前までの範囲しか渡さず、`claimRange()` は書き換え中の高さを含む範囲を断る。`claimRange()` は先に告知（`inFlightTo`）を書き、あとで書き換え中の高さを見る: 見たあとに始まった書き換えは、巻き戻しが告知を見つけて `generation` を上げるので、`completeRange()` が断る
    - 記録は書き手ごと（`owner`: プロセス ID と乱数）。リスナーと `repair-chain -- --fix` が同じ高さを書き換えているとき、片方が終わっても、もう片方の記録は残る。同じプロセスのやり直しは自分の記録を置き換える（1 つの高さに 1 プロセス 1 つ）
    - **誰も戻ってこなかった高さは、リスナーが仕上げる**（`finishReplacements()`。`tools/sync.ts` の `poll()` が毎回最初に呼ぶ）: 2 分（`REPLACEMENT_TAKEOVER_MS`）より古い記録のある高さを、低いほうから、ノードの今のブロックで書き直す。保存済みのブロックが同じハッシュでも書き直す（孤児の取引を消したところで止まり、その間にノードが元のブロックに戻ると、ハッシュは合っているのに取引がない。ほかの誰もその高さを書かない）。書き直したら、その時刻までの記録を、誰のものでも外す。ノードがその高さのブロックを返さなければ、そこでやめて次のポーリングでやり直す
    - 受け入れた残り: 書き換えの途中で 2 分より長く止まったプロセスの記録は、リスナーに引き取られる。落ちたプロセスの記録は、起動し直しても 2 分たつまで残る（その間、範囲索引器はその高さの手前で待つ。もともと先端から確定数 + 1 だけ遅れて進むので、ふだんは追いつかない）。`poll()` の中の呼び出しには単体テストがない（`tools/sync.ts` にテストがない）
  - **最初の候補の取引も片付ける**: ブロックの取引はブロックより先に書く。ブロックの書き込みが失敗し、次の試行までにノードのブロックが別のものに替わると、最初の候補の取引がその高さに残った（以前は、保存済みのブロックのハッシュの取引だけを探していた）。今は、その高さにあってノードのブロックのハッシュでない取引を、ブロックがなくても消す（`staleTransactions()`）
  - **親を確かめてから書く**（`buildsOnStored()`）: ノードは 1 回に 1 つの問いに答え、その合間に枝を替えうる。書こうとするブロックの `parentHash` が、1 つ下の保存済みのブロックのハッシュと違えば書かない（`handleReorg()` の各高さ、リオーグを解決したあとの `processNewBlock()`、確定の窓の各高さ。1 つ下が保存されていなければ比べない）。リスナーは例外にして次のポーリングでやり直し、確定の窓はそこでやめる。以前は、別々の枝のブロックを重ねて保存しえた。maxReorgDepth を超えたリオーグ（`reorg-pending`）のあとは、今までどおり書いて進む
  - 確定の窓は低いほうから比べ、ノードがヘッダーやブロックを返さない高さで、その回をやめる（以前は飛ばして上を置き換えていた。飛ばした高さが窓の一番下だと、次のポーリングでは窓がその上に動いて一致し、孤児を誰も見なくなる）
  - **一括取り込みは `storeNewBlocks()`**（履歴の穴埋め。`tools/sync.ts` の `syncChain()` がバッチごとに呼ぶ）: **保存されていない高さだけ**を書く。① すでにブロックのある高さを外す → ② ほかのブロックが持つ取引を含むブロックを外す → ③ 範囲索引器の印を巻き戻す → ④ その高さに残っている、別のブロックの取引を消す → ⑤ 取引を書く → ⑥ ブロックを書く。以前（3c5f935 まで）は、取引をハッシュで、ブロックを高さでそのまま upsert し、そのあとで印を巻き戻していた
    - ① 取り込みは、足りない高さを調べてからバッチを取得する。その間にリスナー（先端）や修復がその高さを書いていたら、そのまま残す（その高さの取引も書かない）。以前は、ノードが枝を替える前に取得したブロックが、新しいほうを `replaceBlock()` の手順なしに上書きできた
    - ② `contestedHeights()`: 取得したブロックの取引が、**別の高さに保存されたブロックの取引として保存されている**（その行の `blockHash` が、その高さの保存済みのブロックのハッシュと同じ）か、同じ回の別のブロックにも入っているとき、そのブロックは書かずに次の回に回す（警告 `Blocks left for the next pass: a transaction of theirs is in another block`。次の回が取得し直す）。取引は 1 本の鎖の 1 つのブロックにしかないので、どちらかはノードが離れた枝のものだが、どちらなのかはここからは分からない。以前は取引をハッシュだけで書いたので、古い取得結果が、保存済みのブロックの取引を自分の高さへ移した。その古いブロックがあとで置き換えられると、取引は消えたままになった（持ち主のブロックはハッシュが合っているので、誰も書き直さない）。保存先の高さにブロックがない行・別のハッシュのブロックがある行（途中で止まった書き込みの残り）と、`blockHash` のない古い行は、今までどおり移す
    - ③ が ⑥ より先: 範囲索引器は保存されていないブロックの手前で止まるので、ふだんはこの高さより下にいる。先にいた印（古い版が進めた、または保存済みより下を手で同期した）は巻き戻され、ブロックが保存されるまで最初の高さで待つ。以前はブロックを書いてから巻き戻していた（その間でプロセスが終わると、索引器は読んでいないブロックの先にいた）
    - ④ リスナーはブロックより先に取引を書くので、ブロックの書き込みに失敗した高さには、保存されなかったブロックの取引が残る（以前は残ったまま）。削除そのものが高さとブロックを名指しする（`blockNumber` が同じで `blockHash` が違う行）。先に探してから `_id` で消す形にしない（探したあとで別の高さのブロックへ入った取引まで消す）
    - 受け入れた残り: ② の確認から ⑤ の書き込みまでの間（ふつう数ミリ秒）に、リスナーが同じ取引を別の高さへ書いた場合は、あとから書いたほうが取る。取引を持っている保存済みのブロックのほうが孤児で、正規のブロックが穴の側にあるとき、その高さは孤児が置き換えられるまで取り込まれず、回のたびに上の警告が出る（確定の窓の中なら次のポーリングで直る。窓より下なら `repair-chain -- --fix`）
  - `rewindRangeScans()` は告知（`inFlightTo`）も消す。以前は残り、その索引器が次の範囲を告知するか済みにするまで、告知より下の高さの書き換えのたびに（同じ書き換えの 2 回目の巻き戻しでも）`generation` が上がった
  - **告知は下げない**（`claimRange()` は `inFlightTo` を `$max` で書く）: ジョブとその CLI（`--once`・`--from`）は、同じ印から、それぞれの範囲を同時に告知しうる（先端を読んだ時点が違えば、範囲の上端が違う）。以前は後の告知が前の告知を置き換えたので、低いほうが後から来ると、その上の高さの書き換えは告知を見つけられず（`generation` が上がらない）、高いほうの範囲を読んでいた側が、読んでいる間に書き換えられた高さを「済み」にできた
  - 孤児の検索と削除は、どれも高さ（`blockNumber`）を条件に入れる。Transaction・Log・InternalTransaction にブロックハッシュの索引はなく、ハッシュだけの条件は全件を読んでいた
  - `reorg-pending`（maxReorgDepth を超えたリオーグ）の記録は、前の記録を上書きせず範囲を広げる（`fromHeight` は小さいほう、`toHeight` は大きいほう。パイプラインの upsert）。maxReorgDepth を超えたときも、新しいブロックは書いて進む（記録した範囲は `repair-chain -- --fix` が直す。ここは設計どおり）
- **諦めた取引の記録（`skipped`）はブロックごと**: 記録に `blockHash` を入れ、**その取引が、記録の言うブロックに保存されている間だけ有効**とする（`blockHash` のない以前の記録は、その取引がその高さに保存されている間。取引が保存されていなければ無効）。読むのは `loadSkipped()` と `skippedHeights()`（`lib/sync/range-scan.ts`）だけ。以前は取引のハッシュだけで見ていて、孤児の中で諦めた取引は、正規のブロックに入っても読まれなかった。索引器（ログ・内部取引）は、範囲を告知したあとに毎回読む（以前は 1 回の実行に 1 度。置き換えで `completeRange()` に断られた範囲を、古い一覧のまま読み直していた）。`replaceBlock()` は書き換える高さの記録を消す（`forgetSkipped()`）。失敗の回数も、取引のブロックが替わったら 1 から数える。`loadSkipped()` はハッシュを小文字で返す（比べる側は小文字。DB に大文字のハッシュが入る経路はないので、そろえただけ）
- **取引ページのログ（`GET /api/tx/[hash]` の `logs`）は、索引が読んでいない取引を「ログなし」と答えない**: 索引が諦めた取引（その記録が有効な間。見るのはその取引の記録だけで、同じブロックの別の取引の記録は関係ない）と、`startBlock` より下の取引は `null`（分からない）。以前は、印がその高さを越えていれば空の一覧（ログのない取引）だった。印がまだ届いていない取引が `null` なのは今までどおり。getLogs と違い、印を読むのは 1 回だけ（書き換えの最中に当たった表示は、読み直せば直る）
- **CLI の `--from` は 10 進の数字だけ**（`blockArgument()`、`lib/sync/range-scan.ts`。ログと内部取引の CLI）: 以前は `parseInt` で読んでいて、`0x64` はブロック 0（全履歴の読み直し）、`100abc` は 100 になり、値のない `--from`（最後の引数）は黙って無視された。今はどれも `--from needs a block number` で終わり、何も書かない。ログの CLI の `--from` は印を戻すだけ（前の節）。内部取引の CLI は、今までどおり先へも置ける（古い状態を持たないノードで、トレースできる高さから始める使い方がある。飛ばしたブロックの内部取引は読まれない）。richlist の `--from` は変えていない（`parseInt` のまま: 値がなければエラーで、`0x64` は 0 と読まれて全部を数え直す）
- **トークンの作成の走査は範囲索引器**（`scanForTokens()`、scan_progress `tokens`。`RANGE_SCAN_TYPES` に入れた）: 保存済みの先端 − 確定数 − 1 まで、保存されていないブロックと書き換え中の高さの手前まで、1 回 100,000 ブロックずつ読む。読んでいる間にその範囲のブロックが置き換えられたら、済みにせず読み直す。以前は保存済みの先端そのものまで、保存されていないブロックを越えて進み、位置を条件なしで書いていた（あとから埋まったブロックと、読んでいる間に置き換えられたブロックの作成は、`--rescan` するまで見られなかった）。`replaceBlock()` は、孤児のない高さ（穴埋め）でもこの印を巻き戻す（以前は孤児を置き換えたときだけ、それも正規の取引を書く前に巻き戻していた）。`tokens -- --rescan` は印を消さず、0 に戻す（`resetRangeScan()`）
- 同期の、使われていなかった書き込み（`writeBlockToDB` / `writeTransactionsToDB`。失敗で `process.exit(9)`）とバッファの書き出し（`flushPendingWrites`）を消した。ワーカーは止まるときに何も書き出さない（書き出すものがなかった）
- `decimals()` が 0 を返したトークンを、コントラクトの記録に 18 で保存していた（12-9。`|| 18`）。0 は 0 のまま、答えがないときだけ 18
- DEX の市場データで、配列を `Math.max(...)` / `Math.min(...)` に広げていた 4 か所を 1 回のループにした（要素が約 10 万を超えると RangeError）

### 未決（ユーザーの判断待ち）
- コンパイルのメモリー（7-1）: solc の wasm のメモリーは worker の `resourceLimits` に入らない。案: コンパイルを子プロセスにして、`--max-old-space-size` と wasm のメモリーの上限を付ける

### 確かめたこと（2026-12-14、手元）
- `npm run check`・`npm test`（82 ファイル・1,251 件）・`npm run build`（ビルドの警告 4 件は `instrumentation.ts` のもので、前の版のビルドにも同じものが出る）
- テスト: `tests/security/rate-limits.test.ts`（/64 と射影、/64 の別のアドレスで上限を越えられないこと、表の上限、最後に使われたのが古い順に消えること、2 分使われていない項目が先に消えること、429 を数える表の上限）、`tests/api/dex-rate-limits.test.ts`（CSV の書き出しと承認の走査は 1 分に 10 回まで）、`tests/contract/compiler-cache.test.ts`（古い版はネットワークに出ずに断る、待ちは 2 つまで、でたらめな版は待ちの場所を取らない、list.json の取得は 1 回）、`tests/contract/verification-backfill.test.ts`（SPDX: 同じ行だけ、500 KB の入力でも速いこと）、`tests/api/contract-verify-source.test.ts`（型の違う本文は 400、同時の 2 つの検証で記録は 1 つ、E11000 のやり直し、`compileSettings()`、単一ファイルの設定が 2 経路とも `optimizer` と `evmVersion` だけなこと）、`tests/api/etherscan-compat.test.ts`（action の表、`listcontracts` の bulk、`dailytx`、JSON の本文の型）、`tests/api/web3relay.test.ts`（ヘッダー、数でない保存値は null、ノードの先端がないとき、法定通貨の額）、`tests/sync/reorg.test.ts`（窓より深いフォーク、maxReorgDepth 超の記録を広げる、移った取引のデータを残す、印を巻き戻してから消すこと、途中の失敗のあとのやり直し、ノードがヘッダーやブロックを返さない高さでその回をやめること、親が合わないブロックを書かないこと、最初の候補の取引、消した後の 2 回目の印、書き換える高さの「諦めた取引」を消すこと、穴埋めでも印を巻き戻すこと、書き換え中の高さ（範囲索引器に渡さない、10 分待ったときの警告、書き手ごとの記録、リスナーの引き取りとその順番）、`storeNewBlocks()`（印を先に巻き戻すこと、保存済みになった高さを残すこと、残った取引の削除とその条件、ほかのブロックが持つ取引を含むブロックを次の回に回すこと、保存先のブロックが持っていない行と `blockHash` のない行は移すこと、取引を書けなかったブロックを書かないこと））、`tests/sync/internal-transactions.test.ts` と `tests/api/logs-instances-balances.test.ts`（「諦めた取引」の記録は、記録の言うブロックに取引がある間だけ有効なこと、置き換えられたブロックの取引を同じ実行の中で読み直すこと、告知を下げないこと、戻すだけのリセット、`--from` の読み方、ログの CLI の `--from` が戻すだけで、断るときは何も読まないこと）、`tests/api/chain-stats.test.ts`（取引ページのログ: 索引が諦めた取引と `startBlock` より下は null）、`tests/tools/tokens.test.ts`（作成の走査は保存済みのブロックだけ・書き換え中の高さの手前まで、読んでいる間に置き換えられた範囲の読み直し、`--rescan`）、`tests/sync/contracts.test.ts`（decimals 0）
- 待ちの上限のテストは、忙しい機械で 1 回、決め打ちの 50 ms の待ちが 2 つの待ちの数え上げに負けて落ちた（4 つ目が待ちに入り、保留中のダウンロードとお互いを待った）。今は待ちの数（`queuedCompilerDownloads()`）が 3 になるのを待ってから 4 つ目を送る
- 新しいテストは、直した箇所を 1 つずつ元に戻して、落ちることを確かめた。最後の版で 114 か所（どれも落ちた）: レート制限の表 3（作られた順に戻す、空きの時間を 10 分に戻す、上限を外す）、429 を数える表 3（並びを戻す、上限を外す、端から端まで読む）、2 つのルートを元のバケットに戻す、action の表を普通のオブジェクトとして引く、web3relay 7、getLogs 21（読み直し 5、断り 5、検索の時間 5、時刻とガスの出どころ 6）、確定の窓 2、書き換え中の高さと印 9、範囲の印 9（告知を下げる、戻すだけのリセット 4、`--from` の読み方 3、諦めた取引のハッシュの小文字）、諦めた取引 5、`replaceBlock()`・`finishReplacements()`・親の確認 19、一括取り込み 14、ログと内部取引の索引器 5、ログの CLI の `--from` 6、取引ページのログ 5、トークンの作成の走査 3
  - 途中の版で確かめた 72 か所は、最後のコードでもう一度流した（そのうち 5 か所は、あとの直しで元の行がなくなったので、今のコードに合わせて書き直した: 一括取り込みの順番 3、getLogs の締め切り 2）
  - このうち 2 か所は、最初は落ちるテストがなかったので、テストに確認を足した: maxReorgDepth を超えたフォークのあとも窓を追うこと、ノードがヘッダーを返さない高さでその回をやめること（あとから入れた親の確認が、同じ場面を先に止めていた。テストは、その回にノードへそれ以上聞かないことを見る）
  - 元に戻す検査をしていない変更もある（コンパイラの取得、SPDX、検証の保存と本文の型、`listcontracts` と `dailytx`、decimals 0、DEX の `Math.max`）。これらは、新しいテストが通ることを見ただけ（DEX の `Math.max` は、以前からあるテストが通ることだけ）
  - `tools/sync.ts` にはテストがない: `poll()` が `finishReplacements()` を呼ぶこと、一括取り込みが `storeNewBlocks()` を呼ぶことは、読んで確かめただけ

### 本番反映時の注意
- 通常の手順（ビルドと再起動）だけ。config.json の変更はない。DB の移行もない（索引も足していない）
- 反映の前に、読むだけで確かめる: `npm run logs -- --status` と `npm run internal-txs -- --status` の `lastScannedBlock` が先端 − 13 付近で、`skipped` が空なこと（`blockHash` のない以前の記録は、その取引がその高さに保存されている間だけ有効として読む。ログの索引に有効な記録があると、そのブロックを含む範囲の getLogs は断られる）
- DB に増えるもの・変わるもの（どれも通常の動作の中で書かれる）:
  - scan_progress に `replacing` の文書ができる（最初にブロックを書き換えたとき。`pending` は、ふだんは空の配列）
  - scan_progress `tokens` は範囲索引器の印として読む（`lastScannedBlock` の意味は同じ「そこまで見た」。`generation` と `inFlightTo` が付く）。前の版の走査は保存済みの先端まで進んでいたので、反映後の最初の走査は、先端が確定数 + 1（既定で 13 ブロック）進むまで何もしない
  - 新しい `skipped` の記録には `blockHash` が付く。`tokens.reorgedTransfers` は、移動のあるブロックの置き換え 1 回につき 2 増える（トークンのジョブが 0 に戻す）
- ログで見るもの: 書き換えの途中で止まった高さがあれば、約 2 分後に同期のログに `Finished the interrupted rewrite of block(s) …`。範囲索引器が同じ高さで 10 分待つと `Range scan: waiting for a block that is being replaced`（または `… that is not stored`）の警告。一括取り込みが、ほかのブロックの持つ取引を含むブロックを次の回に回すと `Blocks left for the next pass: a transaction of theirs is in another block`（同じ高さで出続けるなら、取引を持っている保存済みのブロックのほうが孤児: `npm run repair-chain -- --check` で見る）
- 運用のコマンドで変わるもの: `npm run logs -- --from <block>` は印を戻すだけ（索引が読んでいないブロックより先は断る）。ログと内部取引の CLI の `--from` は 10 進の数字だけ
- 新しいトークンの登録は、確定数の分（既定で 13 ブロック、約 3 分）遅れる（作成の走査が、ほかの範囲索引器と同じ上端になった）
- ロールバック: 前の commit に戻してビルドし、再起動。DB は戻さなくてよい（前の版は `replacing` の文書と `blockHash` を読まず、`tokens` の印を位置として読む）
- レート制限の表はメモリーの中なので、再起動で空になる（今までと同じ）

## 修正（2026-12-13）: ノードの一時的な失敗で、同期と索引を止めない・取り違えない

外部レビュー（2026-12-12 の 12 回目・15 回目の「中」）の指摘と、その確認の e2e で見つけた 2 件。どれもノードの再起動や一時的な無応答で起きる。本番で起きた形跡は確かめていない（コードを読んで見つけた）。

- **同期の起動（12-6.2・15-13）**: ワーカーは、ジョブの起動が例外を投げたときだけ起動し直す。`tools/sync.ts` のリスナーの開始と埋め戻し（`prepareSync()`）は、ノードがその瞬間に答えないと 1 行出して終わり、`main()` は正常に戻っていた。エクスプローラーは何も言わずにチェーンを追わなくなり、次の再起動まで戻らなかった。今は通るまでやり直す（`untilDone()`。リスナーは 5 秒から倍々で 1 分まで、埋め戻しは 1 分から 10 分まで）。起動時のノードの確認も待つ（以前は `process.exit(1)` で、ワーカーのほかのジョブも一緒に止めていた）。DB に届かないときは例外にする（ワーカーが 1 分から 10 分の間隔で起動し直す）
- **レシート（12-8）**: ノードが答えなかったレシートを null にしていた（`lib/sync/chain-node.ts` の `.catch(() => null)`、`fetchReceipts()`、一括取り込み）。その取引は status 不明・gasUsed 0・作ったコントラクトなしで保存され、取り直されなかった。今、null になるのは、ノードが「その取引を知らない」と答えたとき（viem の `TransactionReceiptNotFoundError`）だけ（status 不明で保存する）。答えがなかったときは、そのブロックを保存しない: リスナーは次のポーリングで、一括取り込みは埋め戻しの次の回（`fillHistory()`）で取り直す。一括取り込みのレシートも 5 件ずつ（以前は 1 ブロックの全部を同時に）
- **`ChainNode` の約束**: null は「ノードが、そのブロック・ヘッダー・レシートはないと答えた」（`BlockNotFoundError` / `TransactionReceiptNotFoundError`）。答えがないとき・エラーは例外。以前はリオーグの判定（`findCommonAncestor()`）で、取れなかったヘッダーを「一致しない」と数え、浅いリオーグを maxReorgDepth 超の `reorg-pending` と記録しえた。今は例外で、次のポーリングでやり直す。`repair-chain -- --sample` も、ノードのエラーを不一致に数えずに止まる。`--fill-headers` は従来どおり「読めない」と数えて次の回に残す
- **置き換えの順番**: `replaceBlock()` は、ノードに聞くこと（アンクル・レシート）を全部済ませてから孤児を消す。途中で失敗したら孤児はそのまま残り、次の試行で置き換える。`handleReorg()` は、置き換えの途中でノードがブロックを返さなくなったら（ノード自身のリオーグ）例外にする（以前は途中でやめて「解決した」と返していた）
- **トレース（15-4）**: `createTraceSource()` の失敗を分ける。ノードがその取引にエラーで答えた（Geth のトレーサーの時間切れなど）、またはノードはブロック番号に答えるのにトレースだけ時間切れになった → `TraceFailedError`（その取引の失敗として数える。接続は閉じない）。接続できない・何も答えない、またはトレースのメソッドがない（ノードの設定）→ 例外のまま（索引器は待ってやり直し、接続を開き直す）。以前はノードが答えたエラーも接続の失敗と同じに扱い、重いトレースが 1 つあると同じ範囲を 1 分ごとに永久にやり直していた。どのエラーでも共有のソケットを閉じ、同時に流していたほかの取引のトレースまで失敗させていた。Geth のトレーサーの制限時間は、こちらの待ち時間より 5 秒短い（重すぎるトレースはノードのエラーとして返る。以前はどちらも 30 秒で、Geth は状態を用意してから数え始めるので、いつもこちらが先に切れ、接続の失敗として扱っていた）
- **取引を飛ばす条件**（`tools/internal-txs.ts`）: 3 回以上失敗し、**10 分以上**失敗し続け、**そのすぐ下（なければ上）の保存済みの取引ならノードがトレースできる**とき（`nodeTracesNeighbour()`）だけ、`skipped` に記録して進む。以前は 3 回（約 30 秒）で飛ばしていたので、ノードの再起動が長引くと取引の内部取引を失った。古いブロックの状態を持たないノードや、トレースを後から有効にしたノードでは、古い取引を全部飛ばしえた。隣の取引もトレースできないときはノードの問題として飛ばさず、10 分ごとに警告を 1 行出して待つ。トレースできた取引の失敗の記録は消す
- **VRC-1155（15-6）**: 範囲内で新しく見つけたコントラクトの最初のブロックを `Math.min(...高さ)` で求めていた。1 つのコントラクトのログが範囲内に約 10 万件を超えると RangeError になり、その範囲を永久にやり直す。`firstBlockByEmitter()`（1 回のループ）にした
- **ブロック番号の写し（e2e で見つけた）**: viem の `getBlockNumber()` は、同じクライアントで 4 秒以内に読んだ値を返す（クライアントの `cacheTime`。既定は `pollingInterval` の 4 秒）。そのため、リスナーの 2 秒ごとのポーリングは 4 秒に 1 回しかノードに聞いておらず、新しいブロックの保存が最大 4 秒遅れていた（「ライブ更新」の節の「同期のポーリングは 2 秒」は、実際には 4 秒だった）。また `isNodeConnected()`（`nodeIsAway()` の中）は、ノードが落ちた直後の最大 4 秒、写しを見て「つながっている」と答えた。トークンのジョブは、その間に答えのなかった呼び出しを、コントラクトの答えとして「トークンではない」と記録しえた（r42 で防いだはずの取り違え）。今は、ノードの今の状態を見るところ（`createChainNode().getBlockNumber()`、`isNodeConnected()`、同期の起動時の確認）は `getBlockNumber({ cacheTime: 0 })`。画面の API（`/api/blockheight` など）は写しのまま（4 秒古くてよく、ノードへの問い合わせを抑える）
- **埋め戻しの待ち時間（e2e で見つけた）**: `fillHistory()` は、最初の回から 2 分待っていた（範囲は欠けたブロックから始まるので、「進まなかった」の判定が最初の回に当たっていた）。今は 1 分、同じブロックが残るあいだ倍々で 10 分まで
- 同期の失敗の行は viem の `shortMessage`（1 行）。viem の `message` は URL と要求の本文まで含む

### 設計ルール（必ず守る）
- **ノードが「ない」と答えたことと、答えなかったことを分ける。** 答えなかったものを null・0・「なし」として保存しない（取り直す機会がなくなる）。viem では、`getBlock` の null は `BlockNotFoundError`、`getTransactionReceipt` の null は `TransactionReceiptNotFoundError` になる。生の `request()` は null をそのまま返す
- ノードが答えたかどうかは、エラーの `cause` の連なりに `RpcRequestError` があるかで見る（http・ipc・ws で同じ）。`lib/web3/provider.ts` の `nodeGaveNoAnswer()` は、IPC の接続の失敗（`UnknownRpcError`、code -1）を「答えた」と読むので、IPC では使わない（今は HTTP のクライアントにだけ使っている）
- **ノードの今の状態を確かめるときは `getBlockNumber({ cacheTime: 0 })`。** 既定のままだと、4 秒前の答えが返る
- ジョブの起動の段階でノードや DB を待つ処理は、失敗を握りつぶして戻らない。待つ（`untilDone()`）か、例外にする（ワーカーが起動し直す）
- 「この取引は飛ばす」のように永続的に記録するのは、ノードがほかの取引ならできると確かめてから

### 確かめたこと（2026-12-13、手元）
- `npm run check`・`npm test`（80 ファイル・1,139 件）・`npm run build`
- テスト: `tests/sync/chain-node.test.ts`（偽の JSON-RPC ノード。ブロック番号を毎回聞くこと）、`tests/lib/provider.test.ts`（ブロック番号に答えた直後に落ちたノードを「不在」と見ること）、`tests/sync/reorg.test.ts`（レシート・ヘッダーが取れないとき、孤児が残ること、ノードがブロックを返さないとき）、`tests/sync/internal-transactions.test.ts`（`TraceFailedError`、飛ばす条件、偽のノードでのエラーの分け方、IPC の接続を閉じないこと、IPC のソケットがないときはノードの不在と見ること、トレーサーの制限時間）、`tests/sync/erc1155.test.ts`（20 万件のログ）。ブロック番号の 2 件は、66cbb96 では落ちる
- e2e: 偽の JSON-RPC ノード（ブロック 0〜20、ブロック 5 に取引 1 件）と mongodb-memory-server で `tools/sync.ts` を動かし（`syncAll: true`）、本番の 66cbb96 と比べた。入れた失敗は、起動時に 12 秒止まる（修正版だけ）、一括取り込みが先端のブロックを読んだときから 12 秒 `eth_blockNumber` に答えない（そのブロックは 5 秒遅れて返す。viem の写しが切れてから、リスナーと埋め戻しが始まる）、ブロック 5 のレシートはノードが起きてから 30 秒答えない。ブロック 21・22 は、ノードが起きてから 40 秒・45 秒で出る

| | 66cbb96（本番） | 修正版 |
|---|---|---|
| 起動時にノードがない | （試していない） | 5 秒・10 秒あけて待ち、ノードが起きたあとの確認でつながった |
| リスナーの開始が失敗 | 「Error starting block listener」の 1 行で終わり、ブロック 21・22 は 82 秒後の終わりまで保存されなかった | 5 秒後のやり直しで始まり、21・22 を出てから 0.4 秒・1.4 秒で保存（`eth_blockNumber` は 2 秒ごと） |
| 埋め戻しの開始が失敗 | 「Error in prepareSync」の 1 行で終わる | 60 秒後のやり直しで、ブロック 5 がないことを見つけて保存 |
| ブロック 5 の取引 | status null・gasUsed 0 で保存（取り直さない） | 一括取り込みでは保存せず、埋め戻しで status 0・gasUsed 21000 |

### 本番反映時の注意
- 通常の手順（ビルドと再起動）だけ。config.json と DB の変更はない
- 反映の前に、本番の `Transaction` で status が 0 でも 1 でもない取引を、読み取りだけで数える（ノードの再起動で取りこぼした分が残っていないか。直すかどうかは別に決める）
- リスナーの `eth_blockNumber` は 4 秒に 1 回から 2 秒に 1 回になる（ローカルのノードに対して。負荷は無視できる）

## 修正（2026-12-05）: ブロックをハッシュで開く

ユーザーの判断（「直す」）。画面には、ブロックのハッシュから `/block/<ハッシュ>` へのリンクが 5 か所ある（ホームの最新ブロック、ブロック一覧、取引の詳細の Block Hash、ブロック詳細の Parent Hash、検索結果）。ブロックの API（`/api/block/[number]`）は、2026-01-01 に入れた入力の検査（49112d2）から数字しか受けず、ハッシュには 400 を返していた。そのため、どのリンクも開くと「Error: Block not found」になっていた。`latest` などのタグは同じ検査を通ったあと `BigInt('latest')` で落ちて、500 を返していた。

- `/api/block/[number]` は、番号・ブロックのハッシュ（32 バイト）・タグ（`latest`・`earliest` など）を受ける。それ以外は 400（`Invalid block number or hash`）で、ノードには問い合わせない。ノードにないブロックは 404
- ハッシュか番号のないブロックは 404。`pending` がこれに当たる（まだブロックではない。番号は、付けるクライアントと付けないクライアントがある）。ただし OpenEthereum 系のノードは、採掘していないとき `pending` に最新のブロックをそのまま答えるので、そのブロックが出る（下の「本番」）
- `/block/<ハッシュ>` のページは、ノードでハッシュを番号に直して `/block/<番号>` へ転送する（307）。1 つのブロックの URL を 1 つにするため（タイトル・canonical・OG 画像は番号のページのものになる）。ノードが知らないハッシュは転送せず、ページが「Block not found」を出す
- 画面のリンクは変えていない
- テスト: `tests/api/block-detail.test.ts`（6 件。直す前のコードでは 5 件が落ちる）

### TK01 で確かめたこと（2026-12-05）
- API: 番号・ハッシュ（小文字と大文字）・`latest`・`earliest` は 200。番号で聞いた応答とハッシュで聞いた応答は同じ。`pending`・`finalized`（PoW のチェーンにはない）・ノードが知らないハッシュ・取引のハッシュ・大きすぎる番号は 404。`abc`・`0x64`・`-1` は 400
- ページ: `/block/<ハッシュ>` は 307 で `/block/<番号>` へ。`Location` は相対パスなので、nginx の後ろでもそのまま通る
- 実際のブラウザー（ヘッドレスの Chromium）で、ホーム・ブロック一覧・ブロック詳細の Parent Hash・取引の詳細の Block Hash のリンクを押した。どれも番号のページに着いて、ブロックが表示された。直す前は、同じ操作で「Error: Block not found」

### 本番反映時の注意
- 通常の手順（ビルドと再起動）だけ。config.json と DB の変更はない

### 本番（r50、2026-12-05、承認あり）
- TK04: 12-05 03:33:40 に 1a955ed → 3baa164（ビルドして再起動。1 秒後に応答）。OSK01: 03:38:53 に、TK04 のビルドをそのまま写して再起動（OSK01 ではビルドしない。3,089 ファイルが一致。`.env` と config.json はそのまま）
- 直す前の本番（両台）: ハッシュは 400、`latest`・`earliest`・`pending`・`finalized` は 500、`/block/<ハッシュ>` は 200 で「Block not found」の画面
- 直した後（両台）: 番号・ハッシュ（小文字と大文字）・`latest`・`earliest` は 200 で、番号で聞いた応答とハッシュで聞いた応答は同じ。ノードが知らないハッシュと `finalized` は 404、番号でもハッシュでもタグでもないものは 400。`/block/<ハッシュ>` は 307 で `/block/<番号>` へ（公開の URL でも同じ）
- **`pending` の答えはノードで違う**: TK04（Gvbc）は 404、OSK01（Ovbc）は 200 で最新のブロック。Ovbc に直接聞くと、`pending` と `latest` は同じ番号・同じハッシュのブロックを答える（OpenEthereum 系は、採掘していないとき `pending` に最新のブロックを答える）。ルートは「番号とハッシュのあるブロックだけ出す」ので、どちらもノードの答えのとおり
- 公開の URL（TK04 が答える）の画面を、実際のブラウザー（ヘッドレスの Chromium）で確かめた。ホームの最新ブロック・ブロック一覧・ブロック詳細の Parent Hash・取引の詳細の Block Hash のリンクは、どれも `/block/<番号>` に着いてブロックが出る。ノードが知らないハッシュと取引のハッシュは、URL はそのままで「Block not found」
- TK04 の API の応答 249 個は、前後で状態コードがすべて同じ（225 個は完全に一致。違った 24 個は、どれも時間で変わる値）

## 修正（2026-12-04）: リンクの先読みをやめる

ユーザーの判断（「エクスプローラーを直す」）。Next.js の `<Link>` は、画面に入ったリンクの行き先を裏で先に取りに行く（`…?_rsc=…`）。ホームと一覧にはブロック・取引・アドレスへのリンクが 60〜210 個あり、1 回開くだけで、別々のページへの通信が 2 秒ほどのうちに最大 130 件飛んでいた。エクスプローラーの前に置いた侵入防止には、普通の閲覧者が巡回に見える。本番（TK04）の CrowdSec の `http-crawl-non_statics`（同じアドレスが別々のページを続けて 40 件より多く読むと 4 時間止める。0.5 秒に 1 件ずつ減る）は、直近 7 日でブラウザーの閲覧者を 12 回検知していた（7〜8 人）。2026-12-04 04:26 に Cloudflare 経由をやめてからは、検知された人が本当に開けなくなる。

- 動的なルート（`/block/…`・`/tx/…`・`/address/…`）に `loading.tsx` はなく、先読みの応答にページの中身は入っていなかった（本番のログで 251〜1,403 バイト）。得るものがないのに通信だけしていた
- `/address/…` の先読みは、1 件ごとに proxy の種類の判定（`/api/address/…/type`）も呼び、その閲覧者の API の枠（1 分 100 回）を使っていた

### 設計ルール（必ず守る）
- **リンクは `@/components/Link` を使う。`next/link` を直接読み込まない**（ESLint の `no-restricted-imports` が止める。例外は `components/Link.tsx` だけ）。中身は `next/link` に `prefetch={false}` を付けただけで、ほかの属性はそのまま渡す
- 先読みしたいリンクには、そのリンクに `prefetch` を書く（書いたものが優先）。一覧の行のリンクには付けない
- 「マウスを乗せたときだけ先読みする」形（Next.js の文書の HoverPrefetchLink）にはしない。一覧の上でポインターを動かすだけで、行の数だけ飛ぶ
- テスト: `tests/lib/link.test.ts`

### TK01 で確かめたこと（2026-12-04）
ヘッドレスの Chromium で、同じ 1d42e58 に修正を当てる前と後を数えた。「水位」は上のルールと同じ数え方（40 を超えると検知）。

| 開き方 | 直す前: 先読み / 水位 | 直した後 |
|---|---|---|
| ホーム（縦 1,000px の画面で下まで見る） | 69 件 / 49（1.7 秒で検知） | 0 件 / 6 |
| ブロック一覧（同上） | 130 件 / 111（1.7 秒で検知） | 0 件 / 5 |
| 取引一覧（同上） | 130 件 / 107（1.7 秒で検知） | 0 件 / 5 |
| コントラクト一覧（同上） | 82 件 / 59（0.4 秒で検知） | 0 件 / 2 |
| ノート PC の画面（1366×650）で開くだけ: ホーム・ブロック一覧・取引一覧 | 23 件 / 15、42 件 / 27、46 件 / 28 | 0 件 / 5〜6 |
| 一覧のリンク 25 個にポインターを乗せる | さらに 16 件 | 0 件 |

- ほかの画面（アドレス・取引・ブロック・トークン・コントラクト・DEX・Launchpad・ブリッジ・richlist・API の文書など 20 種あまり）も、直した後は先読み 0 件、水位 6 以下。`/address/<コントラクト>` から `/contract/…` への転送も変わらない
- ページの移動は変わらない: クリックから URL が変わるまで、直す前 57〜106 ms、直した後 50〜127 ms（ヘッダーの Blocks → ブロック → 採掘者 → ホーム → 取引。どれもアプリ内の移動で、ページ全体の読み直しはない）
- `/dex` は、選んだトークンを URL に書くとき（`router.replace`）に自分自身を読む（開いたときに 3 回。直す前は先読みの控えで足りていた）。同じページなので、ルールでは 1 件に数えられる

### 本番反映時の注意
- 通常の手順（ビルドと再起動）だけ。config.json と DB の変更はない
- 前に CrowdSec などを置いていて、反映まで間があるときは、その間だけ上のルールを「記録だけ」（`cscli simulation enable crowdsecurity/http-crawl-non_statics` と `systemctl reload crowdsec`）にし、反映したら戻す（`cscli simulation disable …`）

### 本番（r49、2026-12-04〜05、承認あり）
- TK04: 12-04 23:48:27 に 1d42e58 → 1a955ed（ビルドして再起動）。OSK01: 12-05 00:04:09 に、TK04 のビルドをそのまま写して再起動（OSK01 ではビルドしない。`.env` と config.json はそのまま）
- 本番の画面を、実際のブラウザー（ヘッドレスの Chromium）で数えた。直す前の TK04 は、ホーム 70 件 / 水位 49、ブロック一覧 132 件 / 111、取引一覧 134 件 / 109 で、どれも 2 秒前後で検知された。直した後は TK04・OSK01 とも、ホーム・一覧・トークン・コントラクト・DEX・統計、5 ページ続けての移動、リンクにポインターを乗せる、のどれも先読み 0 件、水位 6 以下
- API の応答 249 個は、前後で同じ（違ったのは 13 個で、どれも時間で変わる値）
- CrowdSec の「記録だけ」は、TK04 が 12-04 22:36:57〜12-05 00:06:57、OSK01 が 22:37:30〜00:07:17。この間に、このルールが記録した閲覧者はいない。いまは両台とも通常（止める）

## 修正（2026-12-02）: ホームと統計の値・ガストラッカー・取引のログ

DEX に続いて、DEX 以外で作った値を出していた箇所を直した。

- `lib/stats.ts`（ホーム・`/stats`・トークン一覧のコインの行）: 値がないときの平均ブロック時間は「13.00」、ハッシュレート・平均ガス価格・取引数は「0」だった。コインの保有者数は richlist が見た全アカウント（残高 0 も含む）で、richlist を切った構成では全取引をメモリーに読み込んでアドレスを数えていた
- `/api/stats`: 起動後の最初の応答は `activeMiners: 0`（あとで裏で計算）、遅いときは全項目 0 を返していた。ホームのカードは「Active Miners: Last 100 blocks」なのに数えていたのは直近 50 ブロック、「Avg Transaction Fee」の中身は平均ガス価格で、値がないと単位まで決め打ちの「0 Gwei」
- ガストラッカー: 取引がないときは全段階に決め打ちの 1 gwei。画面の各段階の待ち時間（「> 10 min」「~ 3 min」「~ 30 sec」「< 15 sec」）は測った値ではなかった
- `/api/tx/[hash]` の `logs` は常に `[]`（取引画面のイベントログの欄は一度も出ていなかった）
- Etherscan 形式の `stats/chainsize` は「1 ブロック 500 バイト + 1 取引 300 バイト」の推定だった（ノードのデータベースの大きさは JSON-RPC で読めない）
- 本番ビルドで `console.error` / `console.warn` まで消えていた（`removeConsole`）
- `/api/network/node`: ノードが答えなかった値（バージョン・高さ・ネットワーク ID・チェーン ID・ピア数）は 0 か「Unknown」、同期状態は「同期していない」としていた
- `/api/stats/daily`: サーバーのタイムゾーン（本番は JST）の 0 時で区切って UTC の日付を付けていた（1 日ずれる）。取引のない日の平均ガス価格は 0、読めなかった日は全項目 0、コントラクト作成の `to`（null）もアドレスに数えていた。画面の日付はブラウザの時差で前日に見えていた

### 設計ルール（必ず守る）
- **ホームと統計の値は `getChainStats()`（`lib/stats.ts`）の 1 回の読み取りから**（1 分キャッシュ）。平均ブロック時間は直近 100 ブロックの（先頭の時刻 − 末尾の時刻）÷（ブロック数の差）、ハッシュレートは先頭の難易度 ÷ それ、採掘者数は同じ 100 ブロックの異なる採掘者。分からない値は null（画面は「--」）
- **コインの保有者数は「残高が 0 でないアカウントの数」**（`Account` は richlist が見たアドレスを残高 0 でも保存する）。richlist を切った構成では null（全取引を読んで数えない）
- `/api/stats` は形にするだけ（裏で計算して後から埋める作りをやめた）
- ガストラッカーの段階は、直近の取引のガス価格の 10・50・75・95 パーセンタイル。画面にもそう書く（待ち時間は測っていないので書かない）。取引がないときはノードの `eth_gasPrice`
- 取引のログは `Log`（索引）から。索引がその取引のブロックに届いていなければ null（「ない」とは言わない）、届いていてログがなければ `[]`
- `next.config.ts` の `removeConsole` は本番で `{ exclude: ['error', 'warn'] }`（`console.log` は消す）
- ノードが答えなかった値は null（`/api/network/node`）。日次統計は UTC の日で区切り、画面も UTC の日付で出す（`timeZone: 'UTC'`）
- テスト: `tests/api/chain-stats.test.ts`、`tests/api/etherscan-compat.test.ts`（`chainsize` は未知の action）

## 修正（2026-12-02）: ブロック時間を決め打ちしない

ユーザーの指示（「vbc/以下で12sになっているものがあれば修正してください」）。config.json に `network.blockTime` がないと、コードは 12 秒とみなしていた: `/api/config/client`・`lib/client-config.ts`・`lib/config.ts` の既定、ブリッジ画面、ファームの 1 年のブロック数（2,628,000）、DefiLlama の pools の報酬 APY、v2 stats の平均ブロック時間、`/stats` の報酬のカウントダウン（コメントには「network target」とあった）。

- **プルーフ・オブ・ワークのチェーンに決まったブロック時間はない。** VirBiCoin の難易度調整（両クライアント、Byzantium 以降の EIP-100。調整の分母は 512、9 秒の区切り）は、親にアンクルがある割合を u として 9 / ln((2 + u) / (1 + u)) 秒に落ち着く（u = 0 で 12.98 秒、u = 0.3 で約 15.8 秒）。本番の実測は全期間で 13.43 秒、月平均は 12.4〜13.5 秒、アンクルが 30% あった 2026-11 は 15.74 秒。`DurationLimit = 12`（go-virbicoin）と chainspec の `durationLimit`（Ovbc）は Frontier の式の値で、今の難易度には使われていない（コンセンサスの値なので変えない）
- **ブロック時間は config.json の `network.blockTime`、なければ `measuredBlockTime()`（`lib/stats.ts`）。** 保存済みの直近 200,000 ブロック（約 1 か月）の（先頭の時刻 − 最古の時刻）÷（ブロック番号の差）。10 分キャッシュ。幅は、このチェーンの履歴で 50 万ブロック先の到達時刻をいちばんよく当てたもの（平均の誤差 1.6 日・最大 6.1 日。100,000 ブロックは 2.0 日・13.3 日、全期間は 2.1 日・6.7 日。2026-12-02 に TK04 の DB で確かめた）。vbc-stats と virbicoin.com のカウントダウンも同じ幅で、3 つが同じ日付を出す（2026-12-02 にそろえた。それまでは設定の 13 秒・100,000 ブロック・200,000 ブロックとばらばらで、日付が最大 3 週間ずれていた）保存済みのブロックが 2 つ未満なら null、DB が答えなければ null（キャッシュしない。`/api/config/client` は DB が落ちていても 200 を返す）。`/api/config/client` の `network.blockTime` がこの値を返し、画面はそれを使う
- **秒数を決め打ちしない。分からないときは出さない**: ファームの APR は null（「--」）、報酬のカウントダウンは残りブロック数だけ、ブリッジ画面は予告済みのルールをすべて当てはめ（1 時間先がどのブロックか分からないので）、時期を書かない、DefiLlama の報酬 APY は null、v2 stats の `average_block_time` は null（ノードが答えなければ `gas_prices` も null。1 gwei にしない）、Etherscan 形式の `getblockcountdown` はエラー
- `/stats` の報酬のカウントダウンは上の長期の値を使う。ホームの「Avg Block Time」（直近 100 ブロック）は 11.8〜15.3 秒と揺れ、数十万ブロック先の時刻が数十日ずれる（vbc-stats と virbicoin.com も同じ 200,000 ブロックの平均）
- 本番 TK04 の config.json からは、2026-12-02 の r48（承認あり）で `network.blockTime: 13` を外した（3 つのサイトのカウントダウンをそろえるため。前の版は `config.json.bak-20261202-r48`）。測った値は 15.42 秒（当時）で、ブリッジの予告・ファームの APR・DefiLlama の APY もこの値になった（APR は 13 秒のときの 0.84 倍）。カウントダウンは 3 つのサイトとも「134 日、2027-04-15」
- ファーム画面の APR は同じ日の次の修正（「修正（2026-12-02）: ファームの APR はサーバーの 1 か所で・アドレスの転送」）でサーバーの計算に替えた
- テスト: `tests/api/chain-stats.test.ts`（測定・クライアント設定・DB 障害）、`tests/api/v2-blocks-stats.test.ts`、`tests/lib/farming-config.test.ts`

## 修正（2026-12-02）: ファームの APR はサーバーの 1 か所で・アドレスの転送

ユーザーの指示（「修正してください」。r46 の反映のときに見つけた 2 件）。

### ファームの APR
- それまでファーム画面（`hooks/useFarming.ts`）がブラウザで APR を計算していた。報酬トークン（VBCG、約 1.7 VBC）をコインの価格で評価し、安定通貨のないプールの価値を両側の枚数の和にし、ステークされた分ではなくプール全体の価値で割っていた。報酬トークンの価格を 180 行かけて求めていたが APR には使っておらず、安定通貨は記号で探し、config.json の固定価格（`dex.rewardToken.priceUSD`）を予備にしていた
- **APR は `farmAprs()`（`lib/dex/market.ts`）だけが計算する**: 1 年の報酬（1 ブロックの報酬 × 配分の割合 × 1 年のブロック数 × 報酬トークンの USD 価格）÷ ステークされた流動性の USD 価値（流動性トークンのうちステークされた割合 × プールの TVL）。ブロック数は config.json の `network.blockTime`、なければ `measuredBlockTime()`。報酬トークンやプールに USD 価値がない・ステークがない・ブロック時間が分からないときは null（画面は「--」）、配分のないファームは 0。1 分キャッシュ
- 画面は `GET /api/dex/farms`（`{ data: [{ pid, lpToken, apr }] }`）を読み、流動性トークンのアドレスで結び付ける。DefiLlama の pools の `apyReward` も同じ値（MasterChef が読めないときは、0 ではなく null）
- `config/farming.ts` は、どこからも使われていなかった定義（`FARMING_CONFIG`・`createFarmingConfig`・ゼロアドレスの `REWARD_TOKEN_ADDRESS` など）と、1 年のブロック数の関数を消した。`useFarming.ts` は 1,120 行 → 約 770 行
- テスト: `tests/api/dex-market.test.ts`（MasterChef の偽装。APR の式、USD 価値のないプールは null、配分のないファームは 0、`/api/dex/farms` と DefiLlama の pools が同じ値）

### アドレスの転送（`/address/…` → `/contract/…`・`/token/…`）
- **本番では一度も転送されていなかった。** `proxy.ts` は判定 API（`/api/address/[address]/type`）に `request.nextUrl.origin` で問い合わせていたが、nginx の後ろではこれが訪問者のプロトコルとサーバー自身のホスト・ポート（`https://localhost:3000`）になり、TLS を話さない `next start` との接続が「wrong version number」で失敗していた（r45 で `console.error` が消えなくなって見えた。12-02 は 0 時から 2 時半までに 214 件）。判定 API も、本番にない `contracts`（小文字）コレクションの、存在しない `isContract` を見ていて、コントラクトは常に `wallet` だった
- 直し方: proxy は同じサーバーに **http で**問い合わせ、訪問者の IP のヘッダー（`TRUSTED_IP_HEADER`、既定 `x-client-ip`）を付ける（付けないと全員が `unknown` の枠、1 分に 10 回に数えられる）。判定 API はモデルで読む: `tokens` にあればトークン（LP も。トークンのページは LP も扱う）、`Contract` にあるか `Account.type` が 1 ならコントラクト、どちらも `no-code` の記録は除く
- テスト: `tests/api/address-type.test.ts`（判定の振り分け、proxy が `http://localhost:3000` に IP 付きで問い合わせて 307 で転送すること、判定できないときはページを出すこと）
- TK01 での再現: nginx と同じ `X-Forwarded-Proto: https` を付けて `/address/<検証済みのコントラクト>` を開くと、直す前は 200（転送なし）でエラーログに「Proxy redirect error」

## 修正（2026-12-01）: DEX の市場データを 1 か所に

ユーザーの指示（作った値を出さない。「持っていないデータは作らない」）で、DEX の API を見直した。30 本の API が別々に価格・出来高・TVL を計算していて、次のような作った値・壊れた値を出していた（本番で確かめたもの）:

- `/api/dex/chart/[pair]`（DEX 画面のチャート）: 期間内にスワップがなければ、現在値の ±1% の**乱数**でローソク足を作っていた。画面の「24h Change / High / Low」は読み込んだ全期間（1H なら 100 時間）から計算していた。公開 RPC を直接読み、ブロック時間を推定して範囲を決めていた
- `/api/dex/defillama/historical`: 30 日の TVL を、今の TVL に**乱数**（±5%）と作った右肩上がりを掛けて作っていた
- CMC: summary / ticker の出来高は固定の 0、変化率 0、高値＝安値＝今の価格。trades は存在しないコレクション（`dex_swaps`）を読んでいて常に `[]`。orderbook は買いと売りが逆（買い板がすべて売り板より上）
- GeckoTerminal: 価格変化率は全部 `'0'`、`pool_created_at` は null、`base_token_price_native_currency` にネイティブ建てではなく相手通貨建ての値、trending の取引数は 0 固定、単一プールの API は VAULT/USDT の USDT を VBC の価格で評価（TVL が一覧 $16,134・単体 $6.54 と食い違い）、記号が「USDT」なら `coingecko_coin_id: 'tether'`。過去のローソク足と取引の USD 換算に**今日の**価格を使っていた
- DefiLlama: ネイティブでも安定通貨でもないプールを「両側の枚数 × VBC の価格」で評価（STEN のプールが $5,413、実際は $16.61）、7 日の出来高は 1 日 × 7、農場の報酬トークン（VBCG）を VBC の価格で評価、`listedAt` はリクエストの時刻、安定通貨の decimals は設定がなければ 6。index と pools は自分の `/api/dex/pairs` を **Host ヘッダーから組み立てた URL** に HTTP で取りに行っていた
- `DexSwap`（価格ジョブの写し）は 6 プール中 2 プール、それも 2,356,000 ブロック以降しか持っていなかった（初回は「今 − 5,000 ブロック」から、設定のプールだけ）。取引者は Swap イベントの sender（ルーター）を数えていた
- `/api/dex/stats` の 2 つ目のトークン（VBCG）の価格に VBC の価格が入っていた（`Promise.all` に 3 つ渡して 2 つ受けていた）

### 設計ルール（必ず守る）
- **DEX の値は `lib/dex/market.ts` だけが計算する。** ルートは形にするだけ（GeckoTerminal の形は `lib/dex/geckoterminal.ts`）。ルートで準備金・価格・USD・出来高を計算しない
- 出どころ: 今の準備金はノード（`getCachedPoolInfo()`）、履歴は `Log` のペアのイベント。`Sync` は Uniswap V2 の `Sync(uint112,uint112)` と SimplePairV2 の `Sync(uint256,uint256)` の両方（データの形は同じ）、取引は `Swap`。`Log` は確定部分まで（先端の 2〜3 分前）なので、「今」の値はノードの準備金で閉じる（ローソク足の最後の足の終値、24 時間の値の終点）。取引者は取引の `from`（`Transaction`）
- **USD は DEX 自身の価格から**: 設定の安定通貨（`ADDRESSES.STABLECOIN`、**アドレス**で判定。記号では判定しない）は $1、ラップドコインは安定通貨との最も深いプールの率、それ以外のトークンは安定通貨（なければコイン）との最も深いプールの率。プールの USD 価値は、USD 価格が分かる側（アンカー: 安定通貨 → コイン → 価格のあるトークン）の 2 倍（定積のプールは自分の率で両側が同じ価値）。**過去の値はその時点の準備金で**（取引はそのブロックの価格で評価する。今日の価格で過去を換算しない）
- **分からない値は null。推定しない。** アンカーのないプールの TVL・USD、作成時刻を索引が持たないプールの `pool_created_at` など。画面は null を「--」と出す（`Number(null)` の 0 を出さない。DEX のプール一覧・詳細・分析の画面を直した）
- 期間（5 分〜24 時間）の始値は「その期間に数える最初の取引の前」の準備金（`reservesAt(points, start - 1)`）。期間の始まりちょうどの取引は期間内に数える。ローソク足も同じ
- 除外リスト（`blacklist.lpPairs`）のペアは、どの DEX API にも出さない。CMC は `dex.lpTokens` のうち一覧に載るもの（`listedPools()`）
- 「売り板・買い板」: 基準通貨をプールに売ると得られる値段が bid、買うのにかかる値段が ask（手数料 0.3% 込み）
- **DB を読む関数は自分で接続する**（`market.ts` は `blockAtOrAfter()` と `contractCreatedAt()` の先頭で `dbConnect()`）。ほかのルートが先に接続していれば動くので、接続を忘れても気づきにくい（TK01 で 10 本が 500、2 本が `{}` を返して見つかった）
- **ルートの `catch` では `logger.error(...)` を使う。** 2026-12-01 まで `next.config.ts` の `removeConsole` が本番ビルドで `console.*(...)` の呼び出しを全部消していて、ルートのエラーはログに何も出なかった（`logger` は `console.error` を値として渡すので消えない）。2026-12-02 から `removeConsole` は `console.error` と `console.warn` を残す（「修正（2026-12-02）」）
- **DEX のコントラクトを読むサーバーのルートは `setServerDexConfig()`（`lib/dex/cache-service.ts`）で設定を渡す。** `setMinimalConfig()` は設定を丸ごと置き換え、全ルートで共有される。2026-12-01 まで `/api/dex/pairs` と `/api/dex/tokens` は通貨を渡しておらず、起動後の最初の DEX のリクエストがどちらかだと、ラップドコインがゼロアドレスで 5 分間キャッシュされ、ペア一覧の向きが逆になり（VBCG/VBC が WVBC/VBCG 0.577 に）、トークン情報のキャッシュに「WVBC」の表示名が残った（r40 で `/api/dex/config` だけ直した不具合の残り）
- テスト: `tests/api/dex-market.test.ts`（3 プールの小さなチェーン: 取引の当時の価格での評価・期間の値・ローソク足・日ごとの TVL・各 API の形・除外リスト・板の向き）、`tests/api/dex-config.test.ts`（`setServerDexConfig()`）

### TK01 で確かめたこと（2026-12-01）
- 65 個の DEX の API を変更前後で比べた（`~/tokens-refactor/dex-snap.sh`、`dex-before/` と `dex-after2/`）: 今の価格・準備金・TVL（$17,997.37）は一致。違いは上に挙げた作った値・壊れた値だけ。GeckoTerminal の取引は 0 件 → 297 件（全履歴、取引者と当時の USD 額）、CMC の trades は `[]` → 100 件、DefiLlama の履歴は乱数から階段状の実データ（20,173 → 17,997。変わり目は実際のスワップの日 11-08・11-17〜18・11-20）
- 画面（headless Chromium）: スワップ画面のチャートのヘッダーが「VBCG/VBC 1.7330 VBC（$0.001403）」でローソク足と一致、USDT/VBC の日足は 10-22 の急落と 11 月の回復を描き、最後の足が現在値 1,235.41 で終わる（旧版は最後の約定価格 1,184.54 で終わり、ヘッダーと食い違っていた）。プール一覧・詳細・分析に NaN やエラーはない

### 本番反映時の注意
- DB には書かない（`DexSwap` は残す。価格ジョブはもう書かない）。設定の変更も要らない
- 反映後、`/api/dex/geckoterminal/pools`・`/api/dex/cmc/summary`・`/api/dex/chart/<VBC/USDT のペア>` が 200 で、summary が `{}` でないこと。スワップ画面のヘッダーの価格とチャートの向きが一致していること

## 新機能（2026-12-01）: Etherscan / Blockscout 互換の追加

ユーザーの依頼（「etherscan blockscotとの互換性を高めてください」）。本家 Blockscout（etc.blockscout.com・eth.blockscout.com、backend v12.1.0）の実際の応答と突き合わせて、無かったエンドポイントと、既存の応答に足りなかった項目を足した。

### 既存の応答に足したもの
- **取引の `method` は関数名**（`lib/api/v2/methods.ts` の `decodeCalls()`）: 呼び先が検証済みなら ABI で読み、`decoded_input`（`method_call`・`method_id`・`parameters`）も出す。検証済みでなければ標準の関数（ERC-20 / 721 / 1155、ラップドコイン、Uniswap V2 のルーター）の名前、それも違えばセレクタ。Blockscout が署名データベースで名前を付けるのと同じ。ABI は呼び先ごとに 10 分覚える
- `transaction_types` は Blockscout の順で複数: `token_transfer`（その取引のトークン移動が保存されている）、`contract_creation` / `token_creation`、`contract_call`、`coin_transfer`（値を送った、または素の送金）。以前は 1 つだけだった
- トークン移動の `block_hash` と `method`（その取引の関数）。一覧はページ単位でまとめて読む `tokenTransferItems()` を使う（`tokenTransferItem()` を 1 件ずつ呼ばない）
- トークンの `icon_url` は全 API と同じ `tokenLogoUrl()`（spam として隠したトークンは null）。v12 の `circulating_supply`・`ui_multiplier` などは null。NFT のインスタンスに `value`・`*_media_type`
- 検索は、検証済みコントラクトの名前の前方一致も返す（`lib/api/v2/search.ts`。`search` と `search/quick` が共有）

### 追加したエンドポイントの決まり
- `addresses`: リッチリストのジョブの残高（`Account`）を**数値で**並べる（`$toDecimal`。文字列のままだと "9…" が "1…" より上に来る）。同じ残高はアドレス順。richlist を切った構成では 404（残高がない）
- `addresses/[address]/nft`・`…/collections`: 今持っている NFT を `tokentransfers` から（VRC-721 は最後の移動の受け取り手、VRC-1155 は移動の差し引き）。コレクションごとの一覧は Blockscout と同じく最初の 9 件。メタデータは読まない（tokenURI を読むのは `instances/[id]` だけ）
- `instances/[id]/holders`: VRC-1155 は全保有者、**VRC-721 は持ち主 1 人**（Blockscout はここを空で返すが、持ち主は分かっているので出す。意図的な違い）
- `transactions/[hash]/raw-trace`: 内部取引の索引器と同じトレース元（`traces.url` / `TRACE_RPC_URL`）にその場で聞く。Parity 形式のフレームから位置の項目（blockHash など）を除いて返す。トレース元がなければ 501、保存していない取引は 404。レート制限 `trace`（30/分、`api` とは別に数える）と 10 分のキャッシュ
- `transactions/stats`: 直近 24 時間の保存済みの取引（件数・手数料の合計と平均）と、ノードのプールの件数（`txpool_status`、なければ `parity_pendingTransactions`、どちらもなければ null）。1 分キャッシュ
- **出金（withdrawals）は `chainHasWithdrawals()` で分ける**（ノードの最新ブロックに withdrawalsRoot か withdrawals があるか。10 分覚える）: ない鎖（VirBiCoin・ETC）は空の一覧と "0"。ある鎖では、ブロックの出金はノードのブロックから読み（gwei → wei）、全体・アドレス別の一覧は 501、件数は null（索引していないので、空と言わない）。Etherscan 形式の `ethsupply2` の beacon の項目も同じ判定
- `/api/health`: ノードが答え、保存済みの最新ブロックが 5 分以内なら 200、それ以外は 503 と理由。Blockscout の形（`healthy`・`metadata.blocks.latest_block.node / db`）。Blockscout の `cache` の項目はない（持っていない）
- `smart-contracts/verification/config`: solc のリリース（`listReleaseLongVersions()`、`v0.8.30+commit…` の形）、EVM の版（`EVM_VERSIONS`、`lib/contract/solc-utils.ts`。検証画面と共有）、ライセンス番号（`BLOCKSCOUT_LICENSE_TYPES`）、検証の経路は flattened-code と standard-input。Vyper は空
- `config/backend-version` は package.json の版、`config/json-rpc-url` は `network.rpcUrl`（本家の v12 では消えたが、それより前の Blockscout の利用者のために置く）

### Etherscan 形式に足したもの
- **`chainid` が別のチェーンなら断る**（Etherscan の API v2 は毎回 chainid を付ける。黙ってこのチェーンのデータを返さない）。GET と POST（検証）の両方
- `gastracker/gasestimate`: ノードの `eth_gasPrice` 以上なら平均ブロック時間（最新 1000 ブロック）の秒数。下回る価格は推測しない（`Gas price too low`）
- `stats/tokensupplyhistory`: そのブロックでの `totalSupply()`（archive が要る）
- `stats/ethsupply2`: 供給量、EIP-1559 で燃やされた手数料（保存済みブロックの baseFee × gasUsed の合計。最新ブロックに baseFee がなければ一度もなかったとして 0、5 分キャッシュ）、beacon の項目

### 罠（2026-12-01 に踏んだ）
- **viem の高水準関数（`getGasPrice()`・`getBlockNumber()` など）はテストの `request` の差し替えを通らない**（public client の action は拡張前のクライアントに結び付いている）。ノードへの問い合わせは `request({ method })` で書く。`lib/supply.ts` のブロック高もこれに直した
- **本番 TK04 には 2026-12-01 17:55 に反映済み**（r43、承認あり。d7b9f82 → 33ed9bd、`r43-deploy.sh`、前のビルドは `explorer-next-r42-20261201-175529`）。同期は 27 秒で先端に戻り、エラーなし。本番の新しい API を HTTPS 越しに確かめた: 生のトレースは Ovbc の IPC から 11 フレーム、スワップの取引は `swapExactVBCForTokens` と引数、`chainid=1` は拒否。`transactions/stats` の `pending_transactions_count` は null（TK04 の Ovbc は txpool / parity の名前空間に答えない）
- TK01 での確認（2026-12-01）: 変更前後で既存の 19 個の応答を比べ、違いは上の「足したもの」だけ（関数名と引数、トークン移動のブロックハッシュ、ロゴ、取引の種類、`chainid` の拒否、新しい block の分の供給量）。上位保有者はリッチリストと同じ順（残高がちょうど同じ 2 アドレスの並びだけ違う。リッチリストの API は順不同）、OsatoNFT の保有者 12 人で「アドレスの NFT の数 = 保有者一覧の残高」、生のトレースは Gvbc の callTracer を変換したフレームで返った

## 新機能（2026-12-01）: コントラクトの読み書きをブラウザから（/contract/interact）

ユーザーの依頼（「MetaMask から管理の取引を送る画面を作ってください」）で、それまで読み取り専用・ABI の貼り付け必須だった `/contract/interact` を作り直した。BSC では BscScan の Write Contract を使うので、VirBiCoin 側でも同じ形（どのコントラクトにも使える汎用の画面）にした。マルチシグ専用の画面は作っていない。

### 設計ルール（必ず守る）
- **画面はサーバーを通さない**: 読み取りはブラウザからノード（wagmi の public client）へ、書き込みは接続したウォレットへ。サーバーの `/api/contract/interact`（固定の読み取り関数だけを呼ぶ）は API の利用者のために残してあるが、この画面は使わない
- **ABI は検証済みコントラクトなら自動で読む**（`/api?module=contract&action=getsourcecode`）。未検証のときだけ貼り付け欄を出す
- **書き込みは、先に接続中のアカウントでノードに試してから（`simulateContract`）ウォレットに頼む。** 失敗する呼び出しは、コントラクトの理由（`already confirmed`・`not owner`・`not executable` など）を出して、署名を求めない
- **失敗の文は `failureText(error, abi)` で作る**（`lib/contract/abi-input.ts`）。ノードの応答に入っている revert データを、その ABI の error と `Error(string)` / `Panic(uint256)` で読む。Geth 系（Gvbc）は 16 進のまま、OpenEthereum 系（Ovbc）は `VM execution error.` に `Reverted 0x…` を添えて返す。後者を viem は「RPC Request failed.」としか言わないので、viem の `shortMessage` をそのまま出さない（公開 RPC の後ろがどちらのクライアントでも同じ文になる）。呼び出しには関数 1 つと ABI の error だけを渡す（`[fn, ...abiErrors(abi)]`。ABI 全体を渡すと、オーバーロードの選択を viem に任せることになる）
- 入力欄の値は `lib/contract/abi-input.ts` の `parseAbiArgument()` で型に合わせる（address・整数・bool・bytes・string はそのまま、配列とタプルは JSON。範囲外や形の違う値は送らずにその欄の説明を出す）。表示は `formatAbiValue()`（整数は 10 進）
- **呼び出しデータ（bytes）は、相手が検証済みなら関数の形で見せる**（`describeCalldata()`）: 読み取り結果に address と bytes が並んでいれば「その address への呼び出し」として表示し、address と bytes の両方を引数に取る書き込み（マルチシグの `submitTransaction(destination, value, data)`）では、宛先の関数を選んで bytes を組み立てられる（`encodeCall()`）
- 古典的なマルチシグの形（`transactions(uint256)` が宛先と呼び出しデータを返す）のコントラクトでは、`transactionId` という名前の引数の欄の下に、その取引が何を呼ぶかと実行済みかを出す（確認・実行の前に中身が分かる）。未実行（`executed` が false）の取引は、ノードで「そのコントラクトから宛先への呼び出し」として試し（`eth_call`、from はそのコントラクト）、通るか・失敗の理由を出す。特定のコントラクトのアドレスや名前はコードに書かない
- **その取引が送るコインの額も出す**（2026-12-12）: `transactions()` が `value`（uint256）も返し、それが 0 でなければ、「Sends N <記号> from this contract.」（実行済みは「Sent …」）を中身の下に出す（`data-testid="queued-value"`）。この額はマルチシグ自身の手持ちから出ていく。それまでは試す呼び出しにだけ渡して表示しておらず、確認する人は額を見ないまま確認できた。記号と桁数は、値を送る欄と同じ `getCurrencySymbol()` と `getChain().nativeCurrency.decimals`。コントラクト固有の判定（たとえば pause を待ち時間なしで通すかどうか）は画面に持ち込まない
- **採掘されたら、レシートのイベントを出す**（`describeLog()`。発行元が検証済みならその ABI、このコントラクト自身なら読み込んだ ABI で読む）。「Succeeded」だけで終わらせない: この種のマルチシグの実行は、内側の呼び出しが失敗しても自分の取引は成功し、`ExecutionFailure` のイベントだけで知らせる（ブリッジの MultiSigTimelock の `_execute()` がそう）。頼んだことが行われたかはイベントで分かる
- リンクで関数と引数を指定できる: `/contract/interact?address=<アドレス>&method=<名前か name(type,…) かセレクタ>&args=<カンマ区切り>`（配列・タプルは指定できない）。**リンクから入った値には、書き込みの関数で注意書きを出す**（信頼されているドメインのリンクで `approve(攻撃者, 無制限)` を入力済みにして開かせる手口があるため。リンクだけで署名までは進まない: ウォレットの接続、Write、ウォレットでの承認が要る）
- テスト: `tests/contract/abi-input.test.ts`。画面は TK01 で、読み取り専用の代役ウォレット（`eth_sendTransaction` を記録して断る）で確かめる。TK01 には本番と同じマルチシグと金庫の検証済み情報を入れてある（本番の `getsourcecode` の内容を TK01 の `verifysourcecode` に送った）

### TK01 で確かめたこと（2026-12-01、ブリッジのマルチシグ `0x5274…`）
- 開くと「Verified · MultiSigTimelock」、Read 16・Write 9。`transactions(7)` の結果に「Calls VBCBridgeVault ← addValidator(0x04fC…)」
- `confirmTransaction` に 7 を入れると「Transaction 7 (not executed yet): … addValidator(…)」。まだ確認していない owner のアドレスでは、ウォレットに `confirmTransaction(7)` の 1 件だけを頼む。確認済みの owner は `already confirmed`、owner でないアドレスは `not owner`、待ち時間内の実行は `not executable` と出て、どれもウォレットには何も頼まない
- `submitTransaction` に金庫のアドレスを入れると金庫の関数を選べ、`setThreshold(3)` を選ぶと bytes が入り「Calls VBCBridgeVault ← setThreshold(3)」と出る
- 未実行の 7・8・9 は「Tried now, this call succeeds.」、実行済みの 3 には試した結果を出さない。ノードの応答を revert に差し替えると「Tried now, this call fails. The call reverted: …」と赤で出る
- 失敗の理由は、TK01 のノード（Gvbc）の実際の応答でも、OpenEthereum の形に差し替えた応答でも同じ文（「The call reverted: already confirmed」）で、どちらもウォレットには何も頼まない
- 採掘後の表示は、代役ウォレットに過去の取引のハッシュを返させて確かめた: 過去の `executeTransaction(3)` で「VBCBridgeVault: ThresholdChanged(threshold: 4)」「MultiSigTimelock: Execution(transactionId: 3)」
- 過去の実行 7 件のガスは 43,891〜95,241 で、ノードの見積もりそのままの上限で内側の呼び出しまで通っている。見積もりは「外側の取引が失敗しない最小のガス」なので、内側の呼び出しがずっと大きい（必要なガスが、外側の失敗時の後始末の約 63 倍を超える。数十万ガス）と「内側はガス切れ・外側は成功」の値になりうる。そのときもイベントに `ExecutionFailure` と出て、ガスの上限を上げてやり直せる

### 本番 TK04 への反映（r41、2026-12-01 15:02、承認あり）

- 9ea812b → c8fea5c。スクリプトは TK04 の `/home/aoi/backup/r41-deploy.sh`（前のビルドは `explorer-next-r40-20261201-150151`。この変更は DB に書かないのでダンプは取っていない）。起動から 26 秒で同期が先端に戻り、エラーなし
- 本番の画面を、ウェブセキュリティを切らないブラウザ（ページから公開 RPC への読み取りは CORS を通る）と、署名しない代役ウォレットで確かめた: 「Verified · MultiSigTimelock」、Read 16・Write 9、未実行の 7〜9 の中身と「Tried now, this call succeeds.」。owner 3 のアドレスでの `confirmTransaction(7)` は、ウォレットにその 1 件だけを頼む。確認済みの owner 2 のアドレスでは「The call reverted: already confirmed」「… not executable」で、ウォレットには何も頼まない
- e58c378（ウォレットが断ったとき、ウォレットの言った内容を添える。「An unknown RPC error occurred.」だけでは分からなかった）は、同じ日の r42（16:42、承認あり。c8fea5c → d7b9f82、`r42-deploy.sh`、前のビルドは `explorer-next-r41-20261201-164146`）で入った。r42 にはトークンの走査の修正（「トークンのジョブ」の節の「トークンではないと決めるのは、コントラクトが答えたときだけ」）も入っている。反映後、同期は 27 秒で先端に戻り、走査は今までどおり進んだ（本番の Ovbc は revert を JSON-RPC のエラー -32015 で返すので「答えた」と扱われる）
- マルチシグをこの画面から使う運用の手順は、そのマルチシグを運用する側が持つ（このリポジトリは公開なので、手順書の置き場所は書かない）

## 修正（2026-12-01）: 外部レビューの 9 件

`main`（158fa4d）への外部レビューで 9 件の指摘を受け、同日に直した。本番 TK04 のデータは読み取りだけで確かめ、実害は出ていなかった（未保存のブロック 0、ガスを使った 39,461 ブロックすべてで取引のガスの合計がブロックと一致、成否不明の取引 0、2^53 以上の NFT の ID 0、どのペアにも取り残された LP なし）。

### DEX: ルーターの関数は署名の前に決める・流動性の引き出しは 1 件の取引

- **ルーターの種類は `getRouterKind()`（`lib/dex/hooks.ts`）が、ウォレットに頼む前に 1 回だけ読む**: `WETH()` に答えれば標準の Uniswap V2（`…ETH` の関数、deadline あり）、`WVBC()` に答えればこのプロジェクトの SimpleRouterV2（`…VBC` の関数、deadline なし）。どちらにも答えなければ何も署名させない（推測で送らない）。答えはルーターごとに覚え、失敗は覚えない
- 以前は `try { writeContract(VBC 用) } catch { writeContract(標準) }` だった。wagmi の `writeContract` は失敗を hook の状態で知らせて例外を投げないので、`catch` には入らない。標準のルーターには、持っていない関数だけが送られていた。**ウォレットの呼び出しを try/catch で出し分けない**
- Launchpad の「DEX に上場」（`ListOnDexModal.tsx`）も同じ判定を使う（`addLiquidityVBC` を直書きしていた）
- **流動性の引き出しはルーターの `removeLiquidity` / `removeLiquidityVBC`（標準は `…ETH`）で、1 件の取引で行う**（`useRemoveLiquidity()`）。先に LP トークンをルーターに承認する（`useApproveLPToken()`。引き出す量だけ。承認は何も動かさないので、そこで止めても何も失わない）。最小受取額はプールのリザーブと `totalSupply` から求め、スリッページを引く
- 以前は「LP をペアに送る」「ペアの `burn()` を呼ぶ」の 2 件に分かれていた。1 件目の確定後に画面を閉じるか 2 件目を拒否すると、LP はペアに残り、次に `burn()` を呼んだ人のものになる。画面を開き直しても途中から再開できなかった。`useTransferLPToPair` / `useBurnLP` と `PAIR_ABI` の `burn` は消した。**2 件に分かれた引き出しを戻さない**
- 本番のルーター（SimpleRouterV2、検証済み）は `removeLiquidity` と `removeLiquidityVBC` を持ち、`removeLiquidityVBC` は過去に 2 回成功している。ペアは `approve` / `transferFrom` を持つ
- テスト: `tests/lib/dex-router.test.ts`（ウォレットの代役は、本物と同じく例外を投げない）

### DEX: ラップドコインのアドレスがゼロになっていた（レビューの確認中に見つけた別件）

- **本番で 2026-11-27 の反映から、VBC を含むスワップの見積もり・流動性の画面が動いていなかった。** `/api/dex/config` の `contracts.wrappedNative` がゼロアドレスで、画面（`initializeDexConfig()`）はそれを `/api/config/client` の正しい値より優先していた。VBC のペアは `getPair(0x000…, トークン)`、経路は `[0x000…, トークン]` になり、`getAmountsOut` は revert する
- 原因は 181de24（2026-11-27、「汎用コードに VirBiCoin の名前を書かない」）: `fetchDexConfig()` はラップドコインを `WETH()`、なければ `W<通貨記号>()` で読むが、`/api/dex/config` が `setMinimalConfig()` に通貨を渡していなかった。記号が既定の `ETH` になって 2 回とも `WETH()` を呼び、失敗してゼロアドレスを返していた
- 直し方: ルートが通貨を渡す。サーバーが知っているアドレス（`dex.wrappedNative`）があれば、ゼロを返さない。画面は、DEX の API のアドレスがゼロや不正なら採らない
- **アドレスの読み取りに失敗した結果（ゼロアドレス）で、分かっているアドレスを上書きしない。** 一覧やアイコンの確認では気づけない（画面は表示される。見積もりだけが出ない）。DEX を触る変更のあとは、スワップ画面に額を入れて見積もりが出ることを見る（TK01 なら `getAmountsOut` の経路の先頭がラップドコインであること）
- テスト: `tests/api/dex-config.test.ts`（偽の JSON-RPC。`WVBC()` だけに答えるルーター、`WETH()` のルーター、どちらにも答えないルーター）

### 同期: ブロックは最後に書く・保存済みのチェーンを読むジョブは穴を越えない

- **取引を先に、ブロックを最後に書く**（`replaceBlock()` と一括取り込み）。「ブロックが保存されている」ことが「その取引も保存されている」ことの印になる。以前はブロックが先で、2 つの書き込みの間で失敗するとブロックだけが残り、次の試行は「ハッシュが同じなので済み」として取引を入れなかった
- **保存済みのチェーンを読むジョブ**（ログ・内部取引・VRC-1155・richlist）**は、保存されていないブロックを越えない**: 範囲は `nextStoredRange()`（`lib/sync/range-scan.ts`。中身は `storedRange()`）が決める。位置の次のブロックから、保存が連続しているところまで。その先頭が未保存なら何もしない（10 分続いたら警告を 1 行）。履歴の始まりは config.json の `startBlock`（既定 0）
  - 以前の上限は「保存済みの先端 − 確定数 − 1」だった。先端より下がそろっているとは限らない: `syncAll: false` ではリスナーが先端を保存しながら履歴を埋め戻すし、一括取り込みはノードが返さなかったブロックを飛ばす。その範囲を「取引なし」で完了扱いにし、あとから入った取引のログ・内部取引を二度と読まなかった
  - 既定の `syncAll: true` では、起動のたびに全範囲を先に確かめてからリスナーを始める（本番と TK01 はこの設定。TK01 で 337 万ブロックの確認に 22 秒）。この流れでは先端の下に穴ができにくく、指摘の状態は主に `syncAll: false` で起きる
  - `tests/` で索引器を通すときは、ブロックを連続して入れる（飛び飛びのブロックでは進まない）
  - 2026-12-13 から、トークンの作成の走査も同じ決まりで進む。範囲索引器（ログ・内部取引・VRC-1155・トークンの作成）は、`replaceBlock()` が書き換えている高さ（scan_progress `replacing`）も越えない（「修正（2026-12-13）: 外部レビューの残り（r58）」）。richlist は `storedRange()` を直接使うので、書き換え中の高さでは止まらない（リオーグで巻き戻されないのも今までどおり）
- **埋め戻しは、最初の未保存ブロックから、全部そろうまで続ける**（`tools/sync.ts` の `prepareSync()` → `fillHistory()`、`firstMissingBlock()`）。以前の `prepareSync()` は「保存済みの先端の次」から始めていて、`syncAll: false` で埋め戻しの途中に再起動すると、先端の下の穴に戻らなかった。`syncAll: true` の全範囲の確認が取りこぼしたブロック（ノードが返さなかった、書き込みに失敗した）も、ここで同じ起動の中で取りに行く（1 分から 10 分まで間隔を伸ばす）。起動時に保存数を 1 回数える（本番で約 1 秒）
- TK01 で確かめた（2026-12-01）: ブロック 3,375,000〜3,389,999 とその取引 240・ログ 497・内部取引 10 を消して起動し直すと、84 秒で埋め直し、範囲の指紋（ブロック・取引・ログ・内部取引・トークン移動）が消す前と一致した
- 一括取り込みは、ブロックを書く前に、その高さより先に進んでいる索引器を巻き戻す（`storeNewBlocks()` の最初の `rewindRangeScans()`。普段は何も起きない。古い版が越えた範囲や、手で指定した範囲の取り込みのため。2026-12-13 までは、書いたあとに巻き戻していた）
- テスト: `tests/sync/reorg.test.ts`、`tests/sync/internal-transactions.test.ts`（`storedRange` / `firstMissingBlock`、穴で止まって埋まれば進む）、`tests/api/logs-instances-balances.test.ts`

### 取引の成否は `transactionOutcome()` で読む

- 保存した `status` は 1（成功）・0（失敗）・それ以外（レシートが取れなかった = 不明）。**API ごとに `=== 1` や `=== 0` で二択にしない**: 取引ページの API は不明を「failed」、v2 は「ok / success」と返していた
- `/api/tx/[hash]` とアドレスの一覧は `'success' | 'failed' | 'unknown'`（画面は Unknown と表示）。v2 は `status: null`・`result: 'awaiting_internal_transactions'`（Blockscout が、成否を持っていない採掘済みの取引に返す値）。Etherscan 形式は従来どおり `txreceipt_status: ''`
- テスト: `tests/api/v2-lists.test.ts`、`tests/lib/transaction-utils.test.ts`

### 本番 TK04 への反映（r40、2026-12-01 06:30、承認あり）

- 1198b39 → 9ea812b。スクリプトは TK04 の `/home/aoi/backup/r40-deploy.sh`（退避 `explorerDB-20261201-062951-r40` = tokentransfers / tokenholders / tokens / scan_progress、前のビルド `explorer-next-r39-20261201-062951`）。起動から 25 秒で同期が先端に戻り、エラーなし
- VRC-721 の転送 1,225 件（55 コレクション）は起動から 2 秒で新しい形式に置き換わった。件数・コレクションごとの件数・保有者（アドレスと残高）・供給量は反映前と同じ（上書きされていた転送はなかった）
- 反映前後で 236 個の応答を比べた（`r40-snap.sh`、URL の一覧は `r40-urls.txt`）: 212 個が完全に同じ。違いは、時刻で変わる値（最新のブロック・経過日数・確認数・供給量・新しい取引 1 件）のほかは次の 3 つだけ
  - `/api/dex/config` の `wrappedNative` がゼロアドレスから本物のアドレスに（スワップ画面で VBC の見積もりが出るようになった。`getAmountsOut` の経路の先頭がラップドコイン）
  - v2 の NFT の移動の `log_index` が null から数値に
  - NFT の保有者一覧で、**残高が同じ保有者どうしの並び順**（rank）が入れ替わった（OsatoNFT の 2 コレクション。転送をイベントの順に並べるようになったため。保有者・残高・持っている ID は同じ）

### 本番反映時の注意（ほかの環境にこの修正を入れるとき）
- 反映後の最初のトークンのジョブで、VRC-721 の転送（本番は 55 コレクション・1,225 件）が新しい形式（`logIndex` つき）に置き換わる（TK01 では起動から 10 秒で終わり、転送数・保有者・供給量は前後で同じだった）。コレクションごとに全履歴を 1 回読み直す（explorerDB への書き込み。承認が要る。反映前に `tokentransfers` と `tokenholders` を mongodump）。確かめ: 「`tokenId` があり `tokenType` が VRC-1155 でなく `logIndex` のない文書」が 0 件、件数が減っていない（上書きされていた転送があれば増える）
- 同期の起動時に `📚 Block N is not stored` と出たら、その高さから埋め戻している（本番は穴がないので出ない）
- DEX の画面は、引き出しのボタンが「Approve LP Tokens」→「Remove Liquidity」の 2 段になる。TK01 で確かめた（2026-12-01）: LP を持つアドレスの代役ウォレットで、承認は「ペアの `approve(ルーター, 引き出す量)`」、引き出しは「ルーターの `removeLiquidityVBC`」の 1 件だけを頼む。その取引をノードで試算すると（承認だけ state override で与える）、見積もりどおりの STEN と VBC が 1 件で届き、承認なしでは `INSUFFICIENT_ALLOWANCE` で何も動かない
- 反映後、スワップ画面で VBC の見積もりが出ることを確かめる（上の別件）

## 新機能（2026-11）: イベントログの索引と Blockscout v2 の追加 API

2026-11-28 にユーザーの選択（「エクスプローラーの機能: イベントログの索引と、足りない API を作る」）で追加した。それまで v2 の `tabs-counters` の `logs_count` は null、アドレスのログ・NFT のインスタンス・チェーン全体のトークン移動・残高の履歴の API は無かった。

### 設計ルール（必ず守る）
- **イベントログはノードのレシートからだけ作る**（`Log` コレクション、`lib/sync/logs.ts`）。内部取引と同じ範囲索引器（scan_progress `logs`、`lib/sync/range-scan.ts`）: ワーカーのジョブ `logs`（`tools/logs.ts`、常に有効）が確定部分（DB の先端 − `sync.confirmations` − 1。ただし保存されていないブロックの手前まで。下の「保存済みのチェーンを読むジョブ」）までをブロック範囲ごとに丸ごと置き換える。DB の取引のブロックハッシュとレシートのブロックハッシュが違うブロックからは書かない。レシートの取れない取引は 3 回やり直してから `skipped` に記録して進む
- `replaceBlock()` は孤児ブロックのログも消し、`rewindRangeScans()` が `logs` も巻き戻す（`RANGE_SCAN_TYPES` に入っている）。範囲索引器が読む取引の取り出し（`loadRangeTransactions()` / `blockTimes()`）は range-scan.ts にまとめた
- 取引のログ（`/api/v2/transactions/{hash}/logs`）は今までどおりノードのレシートを直接読む（索引の進み具合に関係なく全部出る）。アドレスのログ（`/api/v2/addresses/{hash}/logs`、`topic=` で絞れる）と `logs_count` は `Log` から。ログの項目は `logItem()`（common.ts）だけが作る
- **チェーン全体のトークン移動**（`/api/v2/token-transfers`、新しい順、`type=ERC-20,ERC-721,ERC-1155`）は `tokentransfers` の `{ timestamp: -1 }` 索引で並べる。hidden のトークンは外す
- **NFT のインスタンス**（`/api/v2/tokens/{hash}/instances`）は `tokentransfers` から: VRC-721 は最後の移動の受け取り手が持ち主（焼却した id は出さない）、VRC-1155 は持ち主が複数なので `owner` は null（Blockscout と同じ）。一覧の `metadata` は null。`instances/{id}` は `fetchNftMetadata()` で tokenURI から読み、`tokenMetadata` の上限（10/分）も数える。VRC-1155 の id は 10 進文字列なのでドライバーで読む（Mongoose は Number にキャストする）
- NFT かどうかの判定と tokenURI の読み取り（`isNftContract()` / `readTokenUri()`）は `lib/services/nft-metadata.service.ts` に移した（以前は `app/api/tokens/[address]/route.ts` の中だけにあった）
- **残高の履歴**（`/api/v2/addresses/{hash}/coin-balance-history` と `-by-day`）はノードに `eth_getBalance` をその高さで聞く（`balanceAt()`、common.ts。古い高さには archive ノードが要る。TK04 の Ovbc は archive）。変化しうる高さは、その取引・値の動いた内部取引・採掘したブロック。`delta` は一つ古い項目との差（最古の項目はその前のブロックとの差）。日ごとは各 UTC 日の最後の保存済みブロック（`days` は最大 90、1 分キャッシュ）
- **ノードへの呼び出しは `request()` を通す**（viem の `getBalance` などの高水準関数はテストのモックを通らない。v2 の残高もそうした）
- route.ts からは HTTP のハンドラー以外を export しない（Next.js のビルドが通らない）。共通の関数は lib に置く
- テスト: `tests/api/logs-instances-balances.test.ts`

### 本番反映時の注意
- 新しいコレクション `Log` と `tokentransfers` の `{ timestamp: -1 }` 索引ができる（ジョブの起動時の `ensureIndexes()`）。反映前に mongodump。ジョブはワーカーが起動するので pm2 の構成は変えない
- 最初の起動で全履歴（約 46,000 取引）のレシートを読む（内部取引と同じくらいの時間）。`npm run logs -- --status` の `lastScannedBlock` が先端 − 13 付近、`skipped` が空であること
- ロールバック: 前の commit に戻してビルドし再起動。`Log` コレクションと索引は旧コードが読まないので残してよい

## 新機能（2026-11）: 内部取引と VRC-1155 の同期

それまで `txlistinternal` / `token1155tx` / v2 の内部取引は常に空だった。本番（TK04）の全 46,470 取引をトレースした結果、内部取引は 11,059 件（値の移動 1,079 件、計約 4,628,000 VBC）、コントラクトが作ったコントラクトが 44 件（うち 23 件は Contract にも tokens にも無く、VRC-20 が 6 件・旧ファクトリーの LP が 2 件含まれていた）。VRC-1155 のイベントはチェーン上にまだ無い（2026-11-26 時点）。

### 設計ルール（必ず守る）
- **内部取引はノードのコールトレースからだけ作る。** Parity 形式の `trace_transaction`（Ovbc・OpenEthereum・Erigon・Nethermind）を先に試し、ノードが -32601（メソッドなし）と答えたら Geth 系（Gvbc・geth・core-geth）として `debug_traceTransaction` の `callTracer` に切り替える（`parityTracesFromGethCallTrace()` で同じフレームに変換。値が動くのは CALL / CALLCODE だけで、DELEGATECALL / STATICCALL の値は 0。Geth 系は `debug` 名前空間と、古いブロックには archive ノードが要る）。取得先は `config.json` の `traces.url`（または `TRACE_RPC_URL`）。Ovbc は trace API を IPC ソケットにだけ開くので、TK04 では `/home/aoi/.local/share/openvirbicoin/jsonrpc.ipc` を指す。公開 RPC（8329）の `--jsonrpc-apis` は変えない（手引きのとおり）
- **保存するのは最上位の call 以外の全フレーム**（Blockscout と同じ。最上位の create は作られたアドレスを持つので残す）。`index` はトレース内の位置、`error` はそのフレーム自身のエラー、`reverted` は自分か外側のフレームが失敗したら true（効果が残っていない）。v2 の `success` と Etherscan の `isError` は `reverted` から出す
- **ただし、値を動かさない、プリコンパイル（0x01〜0x11・0x100）への呼び出しは枠にしない**（2026-12-12、ユーザーの判断）。OpenEthereum の `trace_transaction` と Geth 1.9 系（今の Gvbc）の JS `callTracer` は出さないが、go-ethereum 1.10 以降の native `callTracer` は出す（ecrecover 1 回ごとに 1 枠。ブリッジの release なら 2 枠）。`parityTracesFromGethCallTrace()` の `isPrecompileCall()` で落とし、Geth 系のノード（TK04）と待機系の Ovbc（OSK01）を同じ枠にそろえる。値付きの呼び出しは残す。1.9 系の JS 版は、値付きの呼び出しもフォークに関係なく 1〜9 を決め打ちで飛ばし、コードのない宛先への呼び出しのガスを出さなかった（保存値は 0）。native 版ではこの 2 つが Ovbc と同じ（値付きは残り、ガスは 2300）になる
- **Etherscan / Blockscout 形式の `txlistinternal` は値が動いた call と create / create2 / selfdestruct だけ**（本家と同じ）。v2 の一覧は値 0 の staticcall / delegatecall も含む全フレーム
- **書き込みはブロック範囲ごとの丸ごと置き換え**（`indexInternalTransactions()`）。DB の取引のブロックハッシュとトレースのブロックハッシュが違うブロックからは書かない。進捗は `lib/sync/range-scan.ts`（`claimRange()` → 書き込み → `completeRange()`、`generation` が変わっていたら記録しない）。`replaceBlock()` は孤児の内部取引を消し、`rewindRangeScans(height)` で範囲索引器を巻き戻す。この仕組みを迂回して `lastScannedBlock` を直接書き換えない（CLI の `--from` は `resetRangeScan()`。その高さ以降の skipped も消すので、やり直しで再試行される。消さないと以後ずっと「索引するものなし」として除外される）
- 索引器は確定部分（DB の先端 − `sync.confirmations` − 1）までしか進まない。トレースできない取引は 3 回やり直してから `skipped` に記録して進む（接続エラーは記録せず待って再試行）
- **VRC-1155 は TransferSingle / TransferBatch のログ（トピック指定の `eth_getLogs`）から見つける。** 受け入れるのは ERC-165 `supportsInterface(0xd9b67a26)` が true でコードがあるコントラクトだけ。別の規格で登録済みのトークンは混ぜない。移動は id ごとに 1 文書、`tokenId` は 10 進文字列（uint256）で、ドライバー経由で書く・読む（Mongoose の Number へのキャストを通さない）
- **トークン登録の判定は `registerTokenContract()`（tools/tokens.ts）だけ**。取引が作ったコントラクト（ブロック走査）とコントラクトが作ったコントラクト（`adoptContractsCreatedByContracts()`、`InternalTransaction.createdContract` から）の両方がここを通る。ペア（token0 / token1 を返す）は LP として名前を付け直す
- `tokens -- --rescan` は `tokens` の進捗だけを最初に戻す（2026-12-13 から、印を消さずに `resetRangeScan()` で 0 に戻す。2026-11 までは `ScanProgress.deleteMany({})` で sync などの進捗まで消していた）

### 実装の要点
- `lib/sync/internal-transactions.ts`: `internalTransactionsFromTraces()`（変換）、`createTraceSource(url)`（IPC / http / ws、30 秒でタイムアウト、失敗したら次回つなぎ直す）、`indexInternalTransactions(source, from, to, { concurrency, maxTransactions, skip })`
- `lib/sync/range-scan.ts`: 範囲索引器の進捗（`internal-transactions` / `erc1155`）。`tools/internal-txs.ts`: `indexToConfirmedHead()`（常駐ループの本体、テスト可能）と CLI。作られたコントラクトは `lib/sync/contracts.ts` の `registerContract()`（tools/sync.ts から移した。取引が作ったコントラクトと同じ処理）で Contract に入る
- `lib/sync/erc1155.ts`: `erc1155TransfersFromLog()`、`erc1155Balances()`、`syncErc1155Range()`（登録・置き換え・保有者の再計算）、`syncErc1155ToConfirmedHead()`。`tools/tokens.ts` が起動時と 1 分ごとに呼ぶ（`--sync-erc1155` で 1 回）
- API: `getInternalTransactions()` / `transferKindFilter()`（account.ts）、v2 の `internalTransactionItem()` / `internalErrorFlags()`（common.ts）、`lib/api/erc1155.ts`。画面: 取引ページの Internal Transactions（既定は値の移動だけ、全件に切り替え可）、アドレスページの「Internal Txns」タブ（`components/InternalTransactionsTab.tsx`）
- テスト: `tests/sync/internal-transactions.test.ts`（本番の実トレース `tests/fixtures/ovbc-traces.json`）、`tests/sync/erc1155.test.ts`、`tests/sync/reorg.test.ts`、`tests/api/internal-and-1155.test.ts`

### 本番反映時の注意
- 反映前に mongodump（`Contract`・`tokens`・`tokentransfers`・`tokenholders`・`scan_progress` に書く）。`config.json` に `"traces": { "url": "/home/aoi/.local/share/openvirbicoin/jsonrpc.ipc" }` を足す（ovbc の再起動・設定変更は不要）
- `pm2 start ecosystem.config.json --only internal-txs && pm2 save`。`sync` は再起動する（`replaceBlock()` の内部取引の削除と巻き戻しを有効にするため）。`tokens` と `explorer` も再起動する
- 確認: `npm run internal-txs -- --status` の `lastScannedBlock` が先端 − 13 付近、`documents` が約 11,000、`skipped` が空。`txlistinternal&txhash=<スワップの取引>` に値の移動が出る、`/api/v2/transactions/<hash>` の `has_error_in_internal_transactions` が true / false（null でない）
- ロールバック: 前の commit に戻してビルドし、`pm2 delete internal-txs`。`InternalTransaction` コレクションは旧コードが読まないので残してよい

## 修正（2026-11）: アンクル報酬を含む供給量・Next.js 16.4.6（v0.8.9）

Next.js を 16.4.6 に更新（16.4.4 以下に中程度の勧告 7 件）。`npm audit` に残る zod（web3 4.x → web3-validator が zod 3 系を要求し、修正は zod 4.6.6 以降のみ）は web3 側の対応待ち。2026-11-26 時点でも web3 4.16.0 / web3-validator 2.0.6 は zod ^3.21.4 のままで、`npm audit` の high 19 件はすべてこの経路（`npm audit fix --force` が示す web3 4.0.3 への格下げはしない）。2026-11-27 に web3 を外して（b6baa40）`npm audit` は 0 件になった。同日、使っていなかった devDependency `postinstall`（2016 年の元プロジェクトから残っていたもの。glob / minimatch の勧告の経路）を外し、brace-expansion を範囲内の修正版にした（v0.8.10）。

`/api/total_supply` などの供給量がアンクル報酬とネフュー報酬を数えておらず、2026-11-24 時点で実際の発行量より 4% 以上少なかった（11 月以降はアンクルがほぼ毎ブロック付き、1 ブロックあたり約 7 VBC が上乗せで発行されている）ことへの対策。

### 設計ルール（必ず守る）
- **新規発行はブロック報酬とアンクル報酬だけ**。供給量 = premine + `calculateTotalMiningRewardWei(schedule, head)`（ブロック 1..head）+ `Block.uncleReward` の合計。式は `lib/reward-schedule.ts`（`getUncleRewardWei` = (uncle + 8 − block) / 8 × 報酬、`flatUncleRewardFrom` 以降は報酬 / 32（ETC の ECIP-1017）、`getNephewRewardWei` = 報酬 / 32、`calculateUncleIssuanceWei`）。VirBiCoin では go-virbicoin の `accumulateRewards` と同じで、本番ブロックの採掘者残高の増分と 1 wei まで一致することを確認済み
- **式は共通ベクトルでも確かめる**。`tests/lib/reward-vectors.test.ts` が `tests/fixtures/quiche_reward_vectors.json`（報酬が 8 → 7 に下がるブロックの 1 つ前・ちょうど・1 つ後に、アンクル 0〜2 個と境目をまたぐアンクルの 14 例。金額は式から別に計算したもの）を `minerRewardWei`・`getUncleRewardWei`・`calculateUncleIssuanceWei` に通して wei まで比べる。同じファイルを go-virbicoin・open-virbicoin・vbc-pool の試験も読み、どれも sha256 を固定している（変えるときは全部で同じバイト列に。書式は prettier のもの）。試験はファイルの数字から報酬の表を作るので、コードにチェーン固有の値は入らない
- **報酬スケジュールをコードに書かない**。値は `config.json` の `rewards`（`blockReward` = 適用開始ブロック → 報酬の表。OpenEthereum の chainspec の `blockReward` と同じ形で、16 進のブロック番号・wei も読める。`flatUncleRewardFrom`、`forkNames`）。サーバーは `getRewardSchedule()`（lib/config.ts）、画面は `/api/config/client` の `rewards` を `parseRewardSchedule()` に渡す。`rewards` が無ければ Ethereum のスケジュール（5 / 3 / 2 / 0）で、起動時に警告を出す。書き方の例（Ethereum・ETC・VirBiCoin）は README の「Block reward schedule」
- **供給量をルートごとに計算しない**。`lib/supply.ts` の `calculateTotalSupply()` / `calculateTotalSupplyWei()` / `calculateCirculatingSupplyWei()` を使う（`/api/v2/stats`、blockscout `ethsupply` も同じ値）。wei で返す API は wei 版を使い、`Math.floor` で端数を落とさない
- **採掘報酬を固定値で書かない**。mining API（`/api/address/[address]/mining`）と blockscout `getblockreward` は報酬スケジュール＋手数料（保存済み Transaction の gasUsed × gasPrice）＋ネフュー報酬で計算する。`getblockreward` の `blockReward` は Etherscan と同じく静的報酬＋手数料＋uncle inclusion reward
- `Block.uncleReward` は wei の 10 進文字列で、アンクルを持つブロックにだけ付く（スパース索引 `{ uncleReward: 1 }`）。アンクルの高さはブロックに含まれないので `ChainNode.getUncle()` でノードに問い合わせる（`lib/sync/uncle-rewards.ts`）
- `replaceBlock()` は**削除より前に**アンクルを取得し、失敗したら何も書かずに throw する（高さを半端に置き換えない）。一括同期（`tools/sync.ts`）は失敗時にフィールドなしで保存して warn し、埋め戻しツールが後で埋める。`upsertBlocks()` はアンクルのないブロックで `uncleReward` を `$unset` し、アンクルはあるが値のない文書では既存値を残す
- 埋め戻し（`npm run backfill-uncle-rewards`）はブロックごとにノードの正規ブロックと照合し、孤児ブロックには値を付けず失敗として報告する。書き込みは number と hash の両方で絞る

### 本番反映時の注意
- 反映前に mongodump。反映後、最初に起動したツールが `{ uncleReward: 1 }` のスパース索引を作る（`npm run optimize-indexes -- --check` で確認）
- `npm run repair-chain -- --check` が 0 → `npm run backfill-uncle-rewards -- --dry-run` で対象件数と量を確認 → 本実行（アンクル付きブロック 1 件あたり RPC 約 2 回。ローカルノードに対して実行する）。終了コード 1 なら `--from 0` で再実行
- `/api/total_supply?debug=true` の `uncleRewardsBackfill.lastScannedBlock` が先端近くまで進み、`uncleRewards` が 0 でないこと。CoinGecko / CMC に出る総供給量はアンクル分（数 %）増える
- ロールバック: 前の commit に戻せばよい（`uncleReward` フィールドとスパース索引は残っても旧コードは読まない）

## 新機能（2026-10）: 第 4 次修正 — .env 読み込み・全件カウント・nginx 例・README・token 整理（v0.8.8）

第 3 次の本番反映と運用タスク E-1〜E-4（njs フィルター、MongoDB 認証、crowdsec、mongod ログローテーション）で見つかった残件への対応。リポジトリ側はタスク A〜E、運用側（本番サーバー）はタスク F。

### 設計ルール（必ず守る）
- **tools は `.env` を自分で読む**。`tools/*.ts` の最初の import は `import '../lib/env';`（`process.loadEnvFile()` で `.env.local` → `.env` の順に読む。環境 > .env.local > .env で、既にある変数は上書きしない。ファイルがなければ何もしない）。dotenv は追加しない。ログに出すのはファイル名と MONGODB_URI のホスト・DB 名だけ（ユーザー名・パスワードは出さない）
- **既定の MongoDB URI を復活させない**。URI は `lib/db/uri.ts` の `resolveMongoUri()`（環境変数 → config.json の `${VAR}` 置換）だけが決め、空なら `MissingMongoUriError` で止まる（無認証の localhost へ接続しない）。`config.json` の `${MONGODB_URI}` が空に解決された場合も同じエラー。エラーメッセージに URI を含めない。資格情報を `ecosystem.config.json`・pm2 の env・README・コミット・ログ・チャットに出さない
- **フィルターなしの `countDocuments` を書かない**。総件数は `countAll()`（`lib/db/count.ts`、`estimatedDocumentCount`）。フィルター付きの `countDocuments(filter)` はそのまま（`estimatedDocumentCount` はフィルターを受け付けない）。ESLint の `no-restricted-syntax` が app/ lib/ models/ tools/ で引数なし・空オブジェクトの `countDocuments` をエラーにする。`/api/v2/blocks` の `hasNextPage` は `limit + 1` 件取得で判定
- **token レコードを削除しない**。コードのないアドレス（`eth_getCode` が `0x`）は `hidden: true, hiddenReason: 'no-code'` で非表示。tokentransfers が 1 件でもあるアドレス（selfdestruct の可能性）は自動で非表示にせず「要確認」として出す。`manual` と `no-code` は名前判定の自動パスで上書きしない（`STICKY_HIDDEN_REASONS`）
- **コードのないアドレスを token として作らない**。`POST /api/launchpad/register` は DB 照会・ファクトリー照会の前に `eth_getCode` を見て 404（`code: NO_CODE`。既存レコードがあっても 200 を返さない）、`registerFactoryToken()` は `skipped`、`tools/tokens.ts` は ERC-20 / VRC-721 / LP の作成前に確認
- `docs/njs/rpc-filter.js` の禁止プレフィックスや判定は変えない。2026-12-02 から、このフィルターを読み込む本番の台はない（TK04 の公開 RPC と、その名前 rpc2・apne4 をやめた。apne4 はその後 OSK01 の名前になった。TK04 の `/etc/nginx/njs/rpc-filter.js` は使われずに残っている）。同じ日に、文書から TK04 の名前を外した（例のホスト名は rpc.example.org）。また本番に入れるときは、このリポジトリの版を入れる（cp → `nginx -t` → reload）
- バックアップ・復元・mongosh の手順は資格情報をコマンド行に出さない形で書く（`mongodump --config <uri を書いた YAML>`、`set -a; . .env; set +a` → `mongosh --nodb --eval 'const db = connect(process.env.MONGODB_URI); …'`）。`-p password` の例は書かない。管理ユーザーのパスワードの置き場所は「サーバー管理者の手元」とだけ書く

### 実装の要点
- `lib/env.ts`: `loadEnvFiles({ cwd, files, log })`（import 時に実行）、`describeMongoUri()`（ホスト・DB・認証有無のみ）。`lib/db/uri.ts`: `resolveMongoUri()`、`MissingMongoUriError` / `InvalidMongoUriError`。`models/index.ts` の `connectDB()` は設定エラーを再 throw し、同期的に失敗した Promise をキャッシュしない（次の呼び出しで再試行できる）。`lib/config.ts` の `getMongoDBURI()` も空なら throw
- `lib/db/count.ts`: `countAll(model | collection)`。置換箇所: `/api/v2/blocks`（`limit + 1` 方式）、`/api/v2/stats`（Transaction / Account）、`/api/richlist`（Account）、`lib/stats.ts`（Account）、`lib/api/blockscout/handlers.ts` の getChainSize（Block / Transaction）
- `lib/security/display-name.ts`: `HiddenReason` に `'no-code'`、`hiddenNameLabel()` / `hiddenReasonDescription()`（理由別のバッジ文言）。`components/DisplayName.tsx` は `hiddenReason` を受け取り、token / address / contract ページが API の値を渡す
- `lib/launchpad/factory.ts`: `FactoryClient.getCode()`、`isContractCode()` / `hasContractCode()`。`lib/launchpad/sync.ts`: `RegistrationStatus` に `'skipped'`、`LaunchpadSyncResult.skipped`
- `tools/flag-spam-tokens.ts`: `--audit-code [--dry-run]`（`auditNoCode(dryRun, { getCode, batchSize })`。10 件ずつ、エラーは数えて続行、`needsReview` を別出し。本番の 6 件は旧 register API が creator の EOA 等を name Unknown / symbol UNKNOWN / totalSupply 0 で保存したもの）
- `docs/nginx-rpc.conf.example`: 本番と同じ構成（http 文脈の `js_import` / `limit_req_zone`、`location /` の OPTIONS → 204 / POST → `rewrite ^ /_rpc_post last` / GET → 4000、`/_rpc_post`、`/_rpc` に `subrequest_output_buffer_size 8m`）と検証コマンド（大きな応答の `cmp`、80 並列のレート制限）。`docs/nginx-explorer.conf.example` は real_ip を `snippets/cloudflare-real-ip.conf` の include で記述（Cloudflare の帯が増えたら crowdsec の whitelist と同時に更新）
- テスト: `tests/lib/env.test.ts`、`tests/db/db-connect.test.ts`（URI なしで reject）、`tests/tools/optimize-indexes.test.ts`（作業ディレクトリの `.env` から読む / 未設定で停止）、`tests/api/v2-blocks-stats.test.ts`、`tests/tools/flag-spam-tokens-audit-code.test.ts`、`tests/api/launchpad-register.test.ts`（404 `NO_CODE`、sync の `skipped`）、`tests/security/display-name.test.ts`（理由別文言）

### 本番反映時の注意
- 反映前に mongodump（上記の `--config` YAML 経由。アプリ用ユーザーで取れる）。`git pull --ff-only origin main` → `npm ci --include=dev` → `npm run check` → `npm test` → `npm run build`（NODE_ENV を export したシェルで `npm ci` を走らせない）
- pm2 の保存環境に残っている `MONGODB_URI`（2026-10-30 の応急処置）を外す: MONGODB_URI を export していないシェルで `pm2 delete sync stats richlist tokens price && pm2 start ecosystem.config.json --only sync,stats,richlist,tokens,price && pm2 restart explorer && pm2 save`。6 アプリが「MongoDB connected successfully」、`pm2 jlist` の pm2_env に MONGODB_URI がない、mongod.log の Authentication failed が増えないこと。`env -u MONGODB_URI npm run optimize-indexes -- --check` が 0。`/home/aoi/backup/pm2-restart-with-env.sh` は不要になる（削除するか「不要」と注記）
- `/api/v2/blocks?limit=10` を 10 回計測して全部 100 ms 未満。`/api/v2/stats` と `/api/richlist` の応答形は従来どおり
- `npm run flag-spam-tokens -- --audit-code --dry-run` で 6 件（name が Unknown の token）を確認してから本実行。`/api/tokens` から消え、それらへの register が 404 になること
- nginx: 本番の vhost と `docs/nginx-rpc.conf.example` の diff が server_name・証明書・ログ・ブロック数だけであることを確認（本番の設定変更は不要）。README のバックアップ手順をそのまま実行して成功すること
- 運用タスク F（F-1 crowdsec のデータファイル不整合、F-2 ovbc の `--jsonrpc-apis` 縮小＝再起動を伴うので要承認、F-3 Cloudflare 経由の遮断＝方針決定と API トークンが先、F-4 apt 保留更新・`pm2 reset rpc`）はユーザーが本番で実施する。推奨順は F-1 → F-4 → F-2 → F-3
- ロールバック: 前の commit に戻してビルド・再起動。旧コードは `.env` を読まないので pm2-restart-with-env.sh でツールアプリを起動する。hidden にした token は `flag-spam-tokens -- --address 0x... --unhide` で戻せる

## 新機能（2026-10）: 第 3 次修正 — Launchpad 認証・solc 分離・ページング・運用（v0.8.7）

第 2 次の調査で残った課題への対応。リポジトリ側はタスク A〜D、運用側（本番サーバー）はタスク E。

### 設計ルール（必ず守る）
- **クライアントが申告した値（creator、名前、供給量、メタデータ）をそのまま永続化しない**。Launchpad の登録は `resolveFactoryToken()`（`lib/launchpad/factory.ts`）でファクトリー（`launchpad.factoryAddress` ＋ `legacyFactories`）に `isFactoryToken()`（無い旧ファクトリーは `getAllTokens()` の包含）を eth_call し、`tokenInfo()` と token 本体の `totalSupply()` / `balanceOf(creator)` から値を取る。どのファクトリーも知らなければ 404
- **GET に書き込みの副作用を持たせない**。`GET /api/launchpad/sync` は `scan_progress`（`scanType: 'launchpad-sync'`）の最終同期時刻と結果を返すだけ。同期は `POST`（`write` バケット＋ 60 秒クールダウン → 429）か `tools/tokens.ts`（起動時＋毎時、`--sync-launchpad`）が `lib/launchpad/sync.ts` の `syncLaunchpadTokens()` を呼ぶ
- **solc をリクエストスレッドで実行しない。`solc.loadRemoteVersion` を使わない。sha256 を照合していないファイルを実行しない。nightly を許可しない**。コンパイルは `compileStandardJson()`（`lib/contract/compile-worker.ts`）のみ: worker_threads（`lib/contract/solc-worker.cjs`、`solc/wrapper` の `setupMethods`）、`resourceLimits.maxOldGenerationSizeMb` 1024、タイムアウト 60 秒で `worker.terminate()`、入力 500 KB・出力 20 MB、同時 1・待ち 5（超過は `CompileQueueFullError` → 503 + `Retry-After`）。コンパイラは `getCompiler()`（`lib/contract/compiler-cache.ts`）が `https://binaries.soliditylang.org/bin/list.json`（15 秒・2 MB）の `releases` にある版だけを取得し、`list.json` の sha256 と一致したときだけ `<cacheDir>/<version>.js` ＋ `<version>.sha256` に保存（読み出し時も再検証、同時ダウンロード 1、同一版は Promise 共有）。`grep -rn "solc\." app lib` はこの 2 ファイル以外で 0 件
- **ワーカー分離を「同時実行 1 のセマフォ」で代替しない**。`verify` バケットの `exclusive` は外した（`runExclusive` も 2026-12-13 に消した）
- **`limit` / `page` を読むルートは必ず `validatePagination(page, limit, maxLimit, { defaultLimit })`** を通し、`rejectDeepPagination()`（`page × limit` > 100,000 → 400）を続ける。DataTables の `start` / `length`（`/api/richlist` POST）も同じ
- DB 接続は `models/index.ts` の `connectDB()` だけが `mongoose.connect` を呼ぶ。`lib/db.ts` の `dbConnect()` はそれを呼び、つながっていなければ例外にする（プール設定は `config.database.options` の 1 箇所）
- 攻撃元 IP の遮断、ovbc / MongoDB の再起動、`--jsonrpc-apis` の縮小はコードでやらない（運用で判断）

### 実装の要点
- `lib/launchpad/factory.ts`: `FactoryClient`（`call(to, data)`、既定は `lib/web3/provider.ts` の viem クライアント。revert / JSON-RPC エラーは '0x'、接続失敗は `FactoryRpcError` → 503）、`getLaunchpadFactories()`、`resolveFactoryToken()`、`describeFactoryToken()`、`listFactoryTokens()`、`readBalanceOf()`。ABI は viem の `parseAbi()` で読む human-readable 断片
- `lib/launchpad/sync.ts`: `registerFactoryToken()`（新規はチェーン値＋ `hiddenFields()` ＋ `factory` / `factoryVerified: true`、creator の実残高で TokenHolder。既存は `factoryVerified` / `factory` を付けるだけで名前や帰属は書き換えない）、`syncLaunchpadTokens()`、`getLaunchpadSyncStatus()`
- `tokens` に `factory`（小文字）と `factoryVerified`（true / false / 未設定）を追加。`/api/tokens/[address]` は `source` / `factory` / `factoryVerified` を返し、`TokenDetailClient` は `source === 'launchpad' && factoryVerified === false` で「ファクトリー外」バッジ。`npm run flag-spam-tokens -- --audit-launchpad [--dry-run]` が Launchpad 由来トークンをファクトリーに照会して記録する（非表示にするかは別判断）
- `CreateTokenForm.tsx` は `tokenAddress` だけを送り、404 なら「トークンのデプロイがまだ確定していません」と表示して 12 秒間隔で最大 3 回再試行
- `config.compiler`（`cacheDir` 既定 `~/.cache/vbc-solc`、`SOLC_CACHE_DIR` で上書き / `concurrency` / `maxQueue` / `timeoutMs` / `maxOldGenerationSizeMb` / `allowedVersions`）を `lib/config.ts` の `getCompilerConfig()` が既定値付きで返す。`next.config.ts` は `outputFileTracingIncludes` でワーカーと `solc` を standalone に含める。`/api/compile` はコンパイルしない（検証データの参照）
- （2026-11-27 に統計ジョブごと削除。BlockStat はどこからも読まれていなかった）`tools/stats.ts`: `RESCAN_FROM=<height>`（`RESCAN_INTERVAL` で間隔）を追加。RESCAN 系は完了時に exit、BlockStat は `bulkWrite` の upsert で再計算（insertMany ＋ E11000 無視は撤去）。`tools/repair-chain.ts` は `RESCAN_FROM=<minReplaced> npm run stats` と等価な `RESCAN=100:<ceil((head − minReplaced) / 100) + 10>` を案内（`lib/sync/chain-check.ts` の `rescanHint()`）
- 運用タスク E-1 の収録物: `docs/njs/rpc-filter.js`（禁止プレフィックス `trace_` / `parity_` / `debug_` / `personal_` / `admin_` / `miner_` を先頭の定数に集約。バッチ対応、本文未バッファ 413、JSON 不正 400 / -32700、method 非文字列 400 / -32600、禁止 403 / -32601、許可は `r.subrequest('/_rpc')` で透過）と `docs/nginx-rpc.conf.example`。純粋関数 `classify()` は `tests/ops/rpc-filter.test.ts` で Node から検証
- テスト: `tests/launchpad/{fake-factory,factory.test}.ts`（偽ファクトリー世界＋モック JSON-RPC ノード）、`tests/api/launchpad-register.test.ts`、`tests/contract/{compiler-cache,compile-worker}.test.ts`（フィクスチャサーバーと同梱 `node_modules/solc/soljson.js`）、`tests/security/validation.test.ts`（limit 丸め・page 正規化・maxOffset）、`tests/sync/chain-check.test.ts`（`rescanHint`）、`tests/db/db-connect.test.ts`

### 本番反映時の注意
- `config.json` に `compiler` セクションを追加し、キャッシュディレクトリ（既定 `~/.cache/vbc-solc`）を explorer の実行ユーザー所有で作る。初回の検証リクエストで対象版をダウンロードする（外向き https が必要）
- 反映後の確認: 任意アドレスの `POST /api/launchpad/register` が 404、ファクトリー製の既存トークンは 200、`GET /api/launchpad/sync` 前後で `tokens` / `tokenholders` の件数が不変。検証 API を 3 並列で送りながら `/api/v2/blocks` が 200 ms 未満、キャッシュに `<version>.js` と `<version>.sha256`。`/api/richlist?limit=100000` が 100 件、`page=0` が 1 ページ目、深いページが 400。`npm run flag-spam-tokens -- --audit-launchpad --dry-run` で対象を確認してから本実行
- 公開 RPC の njs フィルター（E-1）は `apt install libnginx-mod-http-js` → スクリプト配置 → vhost 変更 → `nginx -t` → reload。ovbc の起動オプションは変えない。E-2（MongoDB 認証）・E-3（crowdsec バウンサー）・E-4（mongod ログローテーション）は指示書の手順に従い、停止を伴うものはユーザー承認のうえで実施する

## 新機能（2026-10）: 第 2 次セキュリティ修正 — SSRF・リオーグ・レート制限・URL 名トークン（v0.8.6）

2026-10-24 の偵察（tokenURI 由来 URL のサーバー側取得で 127.0.0.1 の各ポートを探られた）と、リオーグ未対応により DB に残った孤児ブロック 3,101 箇所への恒久対策。

### 設計ルール（必ず守る）
- **チェーン由来の文字列を URL として取得するのは `safeFetchJson()`（`lib/security/safe-fetch.ts`）だけ**。https のみ（`ipfs://` は `images.ipfsGateway` へ変換）、IP リテラルのホスト禁止、`dns.lookup` の全アドレスを非公開帯（127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10, 0/8, 224/4, 240/4, ::1, ::, fc00::/7, fe80::/10, マップ済み IPv4 等）で検証、解決済みアドレスに接続を固定（DNS リバインド対策）、リダイレクト追従なし、`application/json` 系のみ、256 KiB・5 秒上限、拒否は理由・URL・コントラクトを `logger.warn`。素の `fetch()` でチェーン由来 URL を叩かない
- tokenURI は **ERC-721/1155 と判定できたコントラクトだけ**読む（DB の `Contract.ERC` / `type`、不明なら ERC-165 `supportsInterface`）。取得した metadata は name/description/image/attributes のみ、長さ上限付きで返す（`lib/services/nft-metadata.service.ts`）。`{tokenId}.json` フォールバックは廃止
- **`X-Forwarded-For` を再び読まない**。レート制限は「レート制限」節のとおり
- **`insertMany` と E11000 無視を復活させない**。Block は number、Transaction は hash をキーに upsert（`lib/sync/reorg.ts`）。`Transaction.hash` の unique は維持
- 高さの差し替えは `replaceBlock()` 経由（孤児 tx と tokentransfers の削除、正規ブロック/tx の upsert、tokens スキャンの巻き戻し、`logger.warn` のリオーグイベント）
- `tokens` / `Contract` に名前を書くときは `hiddenFields()`（`lib/security/display-name.ts`）を通す。一覧 API は `hidden: { $ne: true }`、詳細 API はフラグ付きで返し、画面は `components/DisplayName.tsx` で描画（制御文字除去・長さ上限・リンク化しない・hidden はバッジ＋短縮アドレス）。公開 API に `includeHidden` は作らない
- 攻撃元 IP や作成者アドレスをコードで遮断しない（Cloudflare / ufw の運用で行う）

### 実装の要点
- `lib/security/url.ts`: ブラウザでも使える URL 判定（`parseSafeHttpsUrl`、`isPrivateIp`、`resolveIpfsUrl`）。`isValidImageUrl` も同じ判定を使う（IP リテラル・認証情報入り URL を拒否）
- `lib/contract/erc.ts`: `Contract.ERC` の値（2 / 721 / 1155）と ERC-165 インターフェース ID の定数
- `next.config.ts`: `images.remotePatterns` は自ホスト・IPFS ゲートウェイ・`images.allowedHosts` のみ（チェーン由来画像は `unoptimized`）
- `lib/sync/`: `normalize.ts`（ノード→DB ドキュメント）、`reorg.ts`（upsert / `replaceBlock` / `findCommonAncestor` / `handleReorg` / `processNewBlock` / `verifyConfirmationWindow` / リスナー位置の永続化）、`chain-check.ts`（`checkChain` / `sampleAgainstNode` / `repairChain`）、`chain-node.ts`（viem のアダプタ）。リスナーは新ブロック N の parentHash と DB の N-1 を比較し、不一致なら共通祖先（最大 `maxReorgDepth`=64）まで遡って置換。毎ポーリングで head−`confirmations`（既定 12）..head も照合。設定は `config.json` の `sync` か `SYNC_CONFIRMATIONS` / `SYNC_MAX_REORG_DEPTH`
- `tools/repair-chain.ts`: `--check`（number 昇順ストリームで欠落と parentHash 不一致を数える。不一致で exit 1）、`--sample k`、`--fix [--from] [--to] [--dry-run]`（共通祖先から連結が復元するまで置換、1 箇所 256 まで、`scan_progress` の `repair` で再開可、完了後に `--check` を自動実行）。本番ではローカルノードに対してのみ実行する
- `tools/flag-spam-tokens.ts`: Contract / Token 全件に `classifyDisplayName` を適用（`--dry-run`、`--address --hide|--unhide`、`--unhide-all`。`manual` フラグは自動判定で上書きしない）
- （2026-11-27 に統計ジョブごと削除。BlockStat はどこからも読まれていなかった）`tools/stats.ts` は import 時に接続しない（sync.ts が全モードで stats の初期化を走らせ、ログのラベルが `tool: 'stats'` に固定されていた）。`tools/sync.ts` も他のツールと同じく `connectDB()`（`lib/db/uri.ts` の `resolveMongoUri()`。環境変数 `MONGODB_URI` を config.json より優先し、`${VAR}` プレースホルダを解決する）で接続する
- テスト: `tests/security/{url,safe-fetch,rate-limits,display-name}.test.ts`、`tests/services/nft-metadata.test.ts`、`tests/sync/{reorg,chain-check}.test.ts`（モックノード＋mongodb-memory-server）、`tests/api/hidden-tokens.test.ts`

### 本番反映時の注意
- nginx の explorer vhost に `proxy_set_header X-Client-IP $http_cf_connecting_ip;` と `X-Forwarded-For` / `X-Real-IP` の上書きを入れる（`docs/nginx-explorer.conf.example`）。入れないと全リクエストが `unknown` バケット（上限 1/10）になる
- nginx の `location` は **末尾スラッシュなしの prefix（`location ^~ /api/tokens`）** で書く。`location /api/tokens/ {` と書くと nginx が `/api/tokens` に 301（`/api/tokens/` へ）を返し、Next.js の 308 と無限リダイレクトになって `/tokens` ページが空になる（2026-10-28 に本番で発生）
- 反映後に `npm run flag-spam-tokens -- --dry-run` で対象（本番 19 件）を確認してから本実行、`npm run repair-chain -- --check` → `--fix --dry-run` → `--fix` → `--check` が 0、`--sample 1000` が 0 を確認。実行前に Block / Transaction / BlockStat を mongodump する
- `/api/tokens/<addr>?tokenId=1` を 19 件のいずれかに実行しても metadata は null（ERC-20 判定なので tokenURI は呼ばれない）

## 新機能（2026-10）: DB インデックス管理とモデル一本化（v0.8.5）

本番 explorerDB にインデックスが 1 本もなく（`_id` のみ）、Block.number 検索が 325 万件の全件走査になっていた問題の恒久対策。スキーマにはインデックス定義があったが、それを DB に反映する経路が存在しなかった（`autoIndex: false` かつ `createIndexes()` 呼び出しなし、旧 optimize-indexes は存在しない `blocks` コレクションを対象にしていた）。

### 設計ルール（必ず守る）
- **モデルは `models/index.ts` のみ**。API ルートやツールに inline の `mongoose.models.X || mongoose.model('X', schema)` を書かない（`grep -rn "mongoose.model("` が models/index.ts 以外で 0 件であること）。モデルは `@/models/index` から import する（別名の `lib/models.ts` は 2026-11 に削除）
- **コレクション名は `{ collection }` で明示**し、本番実在名（Block, Transaction, Account, Contract, Market, VerificationJob, tokens, tokentransfers, tokenholders, scan_progress, InternalTransaction, Log）に合わせる。`tests/db/model-collections.test.ts` の allowlist を更新しない限り新しい名前は使えない
- **インデックスはスキーマで定義**し、実クエリ（`find` / `findOne` / `aggregate` / `sort` のキー）に根拠があるものだけ持つ。根拠は `models/index.ts` のコメントと README「Database Indexes」に記載
- **`autoIndex` は false のまま**。作成は `ensureIndexes()`（models/index.ts）が行い、呼び出すのは DB に書くツールだけ（sync、tokens、internal-txs、logs、richlist、price、repair-chain、backfill-uncle-rewards、flag-spam-tokens、rescan-contracts、add-token）。Next.js（app/）からは呼ばない
- **`Model.syncIndexes()` は使わない**（スキーマにないインデックスを削除する）。`background: true` も渡さない（MongoDB 4.2 以降無視）
- **アドレス/ハッシュの検索は小文字の等価比較**。`$regex: new RegExp(`^${addr}$`, 'i')` はインデックスが効かないので書かない（書き込み側はすべて小文字で保存し、スキーマも `lowercase: true`）

### 実装
- `lib/db/indexes.ts`: 汎用ヘルパー。`schemaIndexSpecs()` でスキーマのインデックスを列挙し、`ensureModelIndexes()` が不足分を 1 本ずつ作成。unique は事前に `$group`（`allowDiskUse` + `maxTimeMS`）で重複を数え、あればそのインデックスだけ `skipped` に積んで続行。E11000 / IndexOptionsConflict(85) / IndexKeySpecsConflict(86) は warn、それ以外は error で続行し `{ created, existing, planned, skipped, failed }` を返す（throw しない）
- `models/index.ts`: `ensureIndexes()`（`SKIP_INDEX_SYNC=1` で no-op）、`checkIndexes()`（不足一覧・読み取り専用）、`ensureIndexesOnStartup(tool)`（プロセスごとに 1 回だけ実行し summary をログ）、`ALL_MODELS` / `MODEL_COLLECTIONS`
- `tools/optimize-indexes.ts`: ラッパー CLI。引数なしで作成（失敗または unique 見送りがあれば exit 1）、`--dry-run` で作成予定（不足 unique の重複チェックも実施）、`--check` で不足検査（不足があれば exit 1）。スキーマに表せないインデックスは同ファイルの `extraIndexes`（現在は空）に理由付きで列挙する
- 主な修正: `BlockSchema.index({ miner: 1, blockNumber: -1 })` → `{ miner: 1, number: -1 }`（Block に blockNumber は存在しない）、Block.hash を unique に、TokenTransfer を実在の `tokentransfers`（tokenAddress / transactionHash 形）へ、CSV エクスポートの `tokentxs` も実在コレクションを読むように修正。マイナー別ブロック一覧の sort を timestamp → number、アドレス別トランザクション一覧の sort を timestamp → blockNumber/transactionIndex に変更（順序は同じ。インデックスで並ぶ）
- テスト: `tests/db/indexes.test.ts`（作成・冪等性・重複スキップ・dry-run・SKIP）、`tests/db/model-collections.test.ts`（allowlist）、`tests/tools/optimize-indexes.test.ts`（CLI を子プロセスで起動し exit code を検証）。mongodb-memory-server は初回に MongoDB 8.0.12 のバイナリをダウンロードする（`MONGOMS_SYSTEM_BINARY=/usr/bin/mongod` でローカルのバイナリを使える）

### 本番反映時の注意
- 反映前に `npm run optimize-indexes -- --dry-run` で作成予定を確認し、Transaction.hash の重複（本番で 3 件）を除去してから `npm run optimize-indexes` を実行する。unique 対象に重複が残っていればそのインデックスだけ見送られ exit 1 になる
- 旧コードで保存された checksum 混在アドレス（miner / from / to）が残っている場合、小文字等価比較では一致しない。その場合は一度小文字へ正規化する（本リポジトリの書き込み経路はすべて小文字）
- `app/api/address/[address]/type/route.ts` の `contracts`（小文字）など、本番に存在しないコレクションを読む native アクセスが一部に残っている（今回の対象外）

## 新機能（2026-07）: Etherscan/BscScan ライク機能

### 取引履歴 CSV エクスポート
- `GET /api/address/[address]/export?type=txs|tokentxs&startblock=&endblock=` — Etherscan/BscScan 互換形式の CSV（UTF-8 BOM 付き、上限 5000 行・古い順）。Gtax/クリプタクト等の税務・会計ツールが取り込める
- 通貨シンボル入りヘッダ（`Value_IN(VBC)` 等）は `config.currency.symbol` 由来（ハードコードなし）
- Method 列は `lib/transaction-utils.ts` の `METHOD_IDS` で解決（未知セレクタは 0x プレフィクスのまま）
- CSV 生成は `lib/utils/csv.ts` の純関数群（`csvEscape` は数式インジェクション対策済み。テスト: `tests/lib/csv.test.ts`）
- UI: アドレスページ（ウォレット/コントラクト両ビュー）の Transactions タブ右上に「CSV (Transactions) / CSV (Token Transfers)」ボタン。ウォレットビューは Token Transfers タブにも配置。両ビューに実装があるため、変更時は 2 箇所とも更新すること（`AddressDetailClient.tsx` 内にコントラクト用とウォレット用の 2 つの描画パスがある）
- レート制限: `scan` バケットの 10 req/min（1 リクエストで最大 5000 行スキャンするため厳しめ。2026-12-13 までは自前の `checkRateLimit(key, 60, 10)` で、実際は 1 分に 600 回まで通していた）

### トランザクション入力データのデコード表示
- `GET /api/tx/[hash]` が `decodedInput` を返す: 宛先コントラクトが**検証済み**なら DB の ABI からセレクタの一致する関数を選び、viem の `decodeFunctionData` で関数シグネチャ+引数を展開、未検証なら `METHOD_IDS` セレクタマップで関数名のみ解決（どちらも不可なら null）
- tx 詳細ページの Input Data セクションに Function シグネチャ + 引数テーブル（#/Name/Type/Data、address 型はリンク化）を表示。生 hex は従来どおり下に併記
- 一覧側の Method バッジ（アドレスページ・/transactions）は従来から存在（`getTransactionTypeGlobal`）

### トークン承認チェッカー（/approvals）
- BscScan の Token Approvals 相当。`GET /api/address/[address]/approvals` が ERC-20 `Approval` イベントを RPC の `eth_getLogs`（owner を indexed topic でフィルタ、ERC-721 Approval は topics 数=4 で除外）から全期間スキャンし、現在の `allowance` が非ゼロの (token, spender) を返す
- 結果は `apiCache` で 10 分キャッシュ（`?refresh=1` で破棄。Revoke 確定後の UI 再取得が使用）。レート制限は `scan` バケットの 10 req/min（2026-12-13 から。それまでは `api` の 100/分で数えていて、ここには 6 req/min と書いてあった）。spender には `buildAddressTags` のラベルを付与
- ページ `/approvals`: 任意アドレスの閲覧可。**Revoke（approve(spender, 0)）は閲覧アドレス＝接続ウォレットのときのみ有効**。`?address=` クエリ対応（アドレスページから導線あり）。wagmi プロバイダは `lib/dex/providers` の `Web3Provider` を再利用
- 2^255 以上の allowance は「Unlimited」表示

### アドレスネームタグ（公開ラベル）
- `lib/address-tags.ts` の `buildAddressTags()` が config からタグを自動導出: DEX（Factory/Router/MasterChef/WVBC/リワード）、Launchpad（現行+legacy ファクトリ）、Bridge（vault/lockAndSwap、route id 付き）、`miners`、`knownTokens`。`config.json` の `addressTags` セクションで追加・上書き（`_comment` キーは無視される）
- `/api/config/client` が `addressTags`（小文字アドレス → ラベルの平坦マップ）を公開、クライアントは `hooks/useAddressTags.ts`（モジュールキャッシュ付き）で取得
- 表示箇所: アドレスページのヘッダ（ウォレット/コントラクト両ビュー）、トランザクション詳細の From/To
- テスト: `tests/lib/address-tags.test.ts`

## 新機能（2026-06）

### ブロック報酬のカウントダウン
- `config.json` の `rewards` で次に報酬が変わるブロック（`forkNames` があればフォーク名）までのライブカウントダウンと期間内の進捗を `/stats` ページに表示（2026-11 までは VirBiCoin の 8→1 VBC のスケジュールとフォーク名がコードに固定されていた）
- 計算は `lib/reward-schedule.ts`（`getNextRewardChange()`）。サーバー専用依存のない純粋モジュールで、クライアントコンポーネントからも利用可能
- コンポーネント: `components/HalvingCountdown.tsx`（`rewards` と通貨記号を props で受け取る）。ブロック高と平均ブロックタイムは既存の `GET /api/stats?enhanced=true`
- VirBiCoin の報酬スケジュールが変わったら（go-virbicoin / open-virbicoin のフォーク追加など）本番の `config.json` の `rewards` を更新する。コードは変えない（テスト: `tests/lib/reward-schedule.test.ts`）

## 新機能（2026-01）

### アドレスタイプによるリダイレクト
- `/address/[address]` は、アドレスタイプに応じて `/contract/` または `/token/` へ自動リダイレクト
- 軽量なタイプ判定 API を用いて `proxy.ts` で実装（2026-12-02 まで本番では動いていなかった。「修正（2026-12-02）: ファームの APR はサーバーの 1 か所で・アドレスの転送」）
- API エンドポイント: `GET /api/address/[address]/type` は `{ type: 'token' | 'contract' | 'wallet' }` を返す

### ガストラッカー
- slow/standard/fast/instant の各ティアによるリアルタイムのガス価格追跡
- API エンドポイント: `GET /api/stats/gas`
- ホームページに表示

### 日次統計
- 過去のトランザクション・ブロック統計
- API エンドポイント: `GET /api/stats/daily?period=7d|30d|90d`
- `/stats` ページにチャートで表示

### ネットワーク情報
- ノードバージョン、クライアント情報、ネットワーク詳細
- API エンドポイント: `GET /api/network/node`
- `/network` ページに表示

### コントラクト一覧
- 検証済み・未検証のすべてのコントラクトを閲覧
- API エンドポイント: `GET /api/contracts`
- ページ: `/contracts`

### 保留中トランザクション
- mempool 内の保留中トランザクションを表示
- API エンドポイント: `GET /api/transactions/pending`
- ページ: `/txs/pending`

### 動的設定
以前はコードに直接書かれていた値を、すべて `config.json` に集約しました。
- ネットワーク名、チェーン ID、RPC URL、エクスプローラー URL
- 通貨名、シンボル、小数桁数
- DEX コントラクトアドレス
- ソーシャルリンク

動的設定を使用するコンポーネント:
- `app/components/AddNetworkButton.tsx` - MetaMask へのネットワーク追加
- `api-docs/page.tsx` - API ドキュメント
- `dex/docs/page.tsx` - DEX ドキュメント
- `contract/verify/page.tsx` - Hardhat 設定例
- `network/page.tsx` - ネットワーク情報

## API レスポンス形式

### 標準レスポンス形式（`lib/api-response.ts`）
ページネーション対応のすべての API は統一されたレスポンス構造を使用します:

```typescript
// 成功レスポンス
{
  "data": [...],
  "meta": {
    "pagination": {
      "page": 1,
      "limit": 25,
      "total": 100,
      "totalPages": 4
    },
    "timestamp": 1737190800000
  }
}

// エラーレスポンス
{
  "error": {
    "code": "RATE_LIMIT_EXCEEDED",
    "message": "Rate limit exceeded. Please try again later.",
    "details": { "retryAfter": 60 }
  }
}
```

### レスポンスユーティリティ
```typescript
import {
  paginatedResponse,    // ページネーション付きデータレスポンス
  successResponse,      // ページネーションなしの成功
  errorResponse,        // カスタムエラー
  rateLimitResponse,    // 429 レート制限
  notFoundResponse,     // 404 not found
  internalErrorResponse, // 500 サーバーエラー
  ContractTypes,        // { VRC20: 'VRC-20', VRC721: 'VRC-721', ... }
  normalizeContractType // ERC20 → VRC-20 正規化
} from '@/lib/api-response';
```

### フロントエンド互換性
フロントエンドのページは新旧両方の形式に対応します:
```typescript
const data = await res.json();
const items = data.data || data.contracts || [];
const total = data.meta?.pagination?.total ?? data.total ?? 0;
```

## API エンドポイント

### トークン API
- `GET /api/tokens/[address]` - `{ token, contract, statistics, holders, transfers, pagination }`、NFT コレクションは `nftItems` と `pagination.nfts` も。トークンでなければ 404
  - クエリパラメータ: `holdersPage`, `holdersLimit`, `transfersPage`, `transfersLimit`, `nftsPage`, `nftsLimit`（NFT は 1 ページ 12 個まで）
  - `?tokenId=<10 進数>` - NFT 1 個: `{ tokenId, address, metadata, owner, creator, createdAt, transfers }`。`tokenMetadata` のレート制限（10/分）
- `GET /api/tokens/[address]/balance?wallet=<address>` - 保有者 1 人の残高・割合・順位（持っていなければ 0）

### コントラクト API
- `POST /api/contract/verify` - コントラクトのソースコードを検証（単一ファイルと Standard JSON Input に対応）
- `GET /api/contract/[address]` - コントラクト情報を取得
- `GET /api/contract/status/[address]` - コントラクトの検証ステータスを取得
- `GET /api/contract/compiler-versions` - 検証に使える solc のリリース一覧（binaries.soliditylang.org の list.json、新しい順、`compiler.allowedVersions` で絞る）。検証画面の選択肢はここから取る（以前は 0.8.17〜0.8.30 の固定リストで、0.6 / 0.8 以外の指定は 0.8.30 にすり替えていた）

### コントラクト検証 API（Etherscan/Hardhat 互換）
- `POST /api?module=contract&action=verifysourcecode` - 検証のためコントラクトを送信（JSON ボディまたは form-urlencoded）
- `GET /api?module=contract&action=checkverifystatus&guid=...` - 検証ステータスを確認
- `GET /api?module=contract&action=getabi&address=...` - コントラクト ABI を取得
- `GET /api?module=contract&action=getsourcecode&address=...` - 検証済みソースコードを取得

**照合と上書きの禁止（2026-11、必ず守る）:**
- 検証が通るのは、コンパイルした runtime コードがチェーン上のコードと一致するときだけ（`matchRuntimeBytecode()`、`lib/contract/bytecode-match.ts`）。違ってよいのは immutable の位置（`immutableReferences` で 0 にそろえる）、リンクしたライブラリのアドレス（`linkReferences`）、partial match のときの末尾の CBOR メタデータだけ。4 つの検証経路（`/api/contract/verify`、Etherscan 形式、v2 の flattened-code / standard-input）はすべてこれを使う。部分文字列・先頭一致・類似度・先頭 80% 一致で通す判定を戻さない（以前はそれで偽のソースを検証済みにできた）
- **検証の流れは `verifySubmission()`（`lib/contract/verify.ts`）の 1 つだけ。** 4 つの経路は引数を読んで standard JSON の入力を作り、結果（`VerificationOutcome`）を自分の応答の形にするだけ（v2 の応答は `lib/api/v2/verification.ts`）。2026-11-27 までは 4 経路がそれぞれ getCode → コンパイル → 出力の選択 → 照合 → 保存を持ち（計約 1,530 行）、保存するコンパイラ版・ライセンスの既定値・名前が見つからないときの扱いが経路ごとに違っていた。名前の指定がなければ、runtime コードを持つ全コントラクトを順に照合して一致したものを採る（`File.sol:Name` のファイル部分はディレクトリなしでも一致）。保存するコンパイラ版は実際にコンパイルした版（`0.8.30+commit.73712a01`）で、API の出力は `fullCompilerVersion()`（短い版で保存された 2026-11-27 以前の記録は `SOLC_RELEASES` で commit を補う。Etherscan / Blockscout と同じ形）。ライセンスは要求の値（SPDX、Etherscan の番号、Blockscout の名前を `requestedLicense()` で SPDX にする）→ ソースの SPDX → `None` の順。v2 の multipart で添付された standard JSON（`files[0]`）はファイルの本文を読む（以前は `[object File]` になって必ず失敗し、JSON の真偽値で送った `is_optimization_enabled` も無効扱いだった）
- **送られたソースをそのままコンパイルし、そのまま保存する**（単一ファイルは送られた文字列、standard JSON は入力全体）。2026-11 まではどの経路も NatSpec や最初の contract 以外の部分・非 ASCII 文字を削り、`throw` / `var` / pragma を書き換えてからコンパイルしていた。そのため完全一致（full match）にならず、`unicode"…"` の文字列を含むコントラクトは通らず、保存される「検証済みソース」が開発者の書いたものではなかった。画面の standard JSON は入力の最初のファイル（依存ファイル）だけを保存していた（テスト: `tests/api/contract-verify-source.test.ts`）
- 検証済みのコントラクトは検証し直さない（`isAlreadyVerified()`、`lib/contract/verified.ts`。Etherscan 形式は `Contract source code already verified`、画面は 409、v2 は 400）。2026-11-09 に検証済みの OsatoNFT（0xdd0b…）の名前とソースが別のソースで上書きされた
- `POST /api/contract/[address]` は置かない。リクエストの本文をそのまま Contract に upsert していたため、記録のないアドレスに「検証済み」の偽の名前・ソースを誰でも作れた（2026-10〜11 に 5 件。「Official VirBiCoin Bridge (Verified)」を名乗るものを含む）。Contract は同期ツールと検証経路だけが書く

**検証の設定の保存（2026-11）:**
- Contract に保存する optimizer の有無・runs・`evmVersion` は、照合に使った standard JSON から `compileSettingsRecord()`（`lib/contract/solc-utils.ts`）で求める。要求パラメータや固定値（以前は runs 200・paris）を保存しない。`evmVersion` を指定しない入力は `'default'`（getsourcecode では `Default`）
- standard JSON の `settings` を要求パラメータ（`evmversion` / `optimizationUsed` / `runs`）で上書きしない。パラメータは入力に無い項目を補うだけ（以前は必ず paris で上書きしていた）
- `optimizationRuns` / `evmVersion` / `license` は 2026-11 までスキーマに無く、保存時に Mongoose が捨てていた。画面の経路は standard JSON でもフォームの optimization を保存していた（本番の standard JSON の 12 件はすべて「無効」と記録、実際は有効）。保存済みのソースが standard JSON の記録は `npm run backfill-verification-settings` でその入力の設定とライセンスを入れられる。単一ファイルの記録は設定が分からないので、getsourcecode の `Runs` は空、v2 の `optimization_runs` / `evm_version` は null のまま（推測で埋めない）
- ライセンスの読み取りは `spdxLicense()`（standard JSON は各ファイルの本文から読む。JSON の文字列のまま正規表現を当てると `MIT\n//` のように読んでいた）
- コンストラクター引数は照合していないので保存しない（クライアントの申告値を事実として出さない）
- VirBiCoin の EVM は Constantinople。検証画面の EVM バージョンには petersburg / constantinople / byzantium も選べる（VBC 上の OsatoNFT のコントラクトは constantinople でコンパイルされている）

**対応コンパイラバージョン:**
- binaries.soliditylang.org の list.json にあるリリースのうち 0.4.11（standard JSON を読める最初の版）から最新まで（nightly は不可。`compiler.allowedVersions` で絞れる）。一覧は `GET /api/contract/compiler-versions`
- `SOLC_RELEASES`（solc-utils.ts）は短い版から commit 付きの名前への対応表で、表示用。検証できる版を制限するものではない

**検証パラメータ:**
| パラメータ | 必須 | 説明 |
|-----------|----------|-------------|
| `contractaddress` / `address` | はい | コントラクトアドレス |
| `sourceCode` | はい* | Solidity ソースコード（単一ファイルモード） |
| `standardJsonInput` | はい* | Standard JSON Input（複数ファイルモード） |
| `compilerversion` / `compilerVersion` | はい | コンパイラバージョン（例: `v0.8.30+commit.73712a01` または `0.8.30`） |
| `contractname` / `contractName` | いいえ | コントラクト名（未指定の場合は自動検出） |
| `optimizationUsed` / `optimization` | いいえ | 最適化を有効化（`1`/`0` または `true`/`false`） |
| `runs` / `optimizationRuns` | いいえ | 最適化の runs（デフォルト: 200） |
| `evmversion` / `evmVersion` | いいえ | EVM バージョン（デフォルト: config.json の `compiler.defaultEvmVersion`、無ければコンパイラの既定。VirBiCoin の本番は `paris`） |
| `constructorArguements` / `constructorArguments` | いいえ | ABI エンコードされたコンストラクタ引数 |

*`sourceCode` または `standardJsonInput` のいずれかが必須です。

**Standard JSON Input 形式:**
```json
{
  "language": "Solidity",
  "sources": {
    "MyContract.sol": {
      "content": "// SPDX-License-Identifier: MIT\npragma solidity 0.8.30;\n..."
    }
  },
  "settings": {
    "optimizer": { "enabled": true, "runs": 200 },
    "evmVersion": "paris"
  }
}
```

**Standard JSON Input でのコントラクト名の形式:**
- `FileName.sol:ContractName`（例: `MyContract.sol:MyContract`）

### DEX API
- `GET /api/dex/pairs` - 取引ペア一覧
- `GET /api/dex/tokens` - トークン一覧
- `GET /api/dex/chart/[pair]` - 価格チャートデータ
- `GET /api/dex/external-price` - ネイティブコインの価格（出どころ付き。VBC は DEX）と DEX の TVL
- `GET /api/dex/farms` - MasterChef のファームと報酬の APR（`farmAprs()`。ファーム画面が読む）

### DEX API - GeckoTerminal 互換（フル V2 API）
どのエンドポイントも、アドレスパラメータを viem の `isAddress()` で検証し、クエリパラメータをサニタイズします。
エラーレスポンスは標準の JSON:API 形式です: `{ errors: [{ status: "404", title: "..." }] }`

| エンドポイント | パラメータ | 制限 |
|----------|------------|--------|
| `/api/dex/geckoterminal/networks` | - | キャッシュ: 1 時間 |
| `/api/dex/geckoterminal/dexes` | - | キャッシュ: 1 時間 |
| `/api/dex/geckoterminal/pools` | - | キャッシュ: 30s |
| `/api/dex/geckoterminal/pool/[address]` | address（検証あり） | キャッシュ: 30s |
| `/api/dex/geckoterminal/token/[address]` | address（検証あり） | キャッシュ: 60s |
| `/api/dex/geckoterminal/ohlcv/[pool]` | timeframe, aggregate, limit, currency | limit: 1-1000, aggregate: 1-60, type: ohlcv_request_response |
| `/api/dex/geckoterminal/trades/[pool]` | limit, trade_volume_in_usd_greater_than | limit: 1-300 |
| `/api/dex/geckoterminal/simple/price` | addresses（カンマ区切り） | 最大 30 アドレス, format: { "0x...": "price" } |
| `/api/dex/geckoterminal/trending_pools` | page | page: 1-100 |
| `/api/dex/geckoterminal/new_pools` | page | page: 1-100 |
| `/api/dex/geckoterminal/search/pools` | query, page | query: 2-100 文字, page: 1-100 |
| `/api/dex/geckoterminal/info` | - | キャッシュ: 1 時間 |

### DEX API - CoinMarketCap 互換
- `GET /api/dex/cmc/summary` - DEX サマリー
- `GET /api/dex/cmc/ticker` - 価格/出来高付きの取引ペア
- `GET /api/dex/cmc/assets` - 上場アセット
- `GET /api/dex/cmc/trades/[pair]` - 最近の取引
- `GET /api/dex/cmc/orderbook/[pair]` - AMM オーダーブックのシミュレーション

### DEX API - DefiLlama 互換
- `GET /api/dex/defillama` - TVL 付きのプロトコル情報
- `GET /api/dex/defillama/tvl` - TVL（プレーンな数値）
- `GET /api/dex/defillama/pools` - プールデータ（yields 形式）
- `GET /api/dex/defillama/prices` - 信頼度付きのトークン価格
- `GET /api/dex/defillama/historical` - 過去の TVL（30 日）

### 統計 API
- `GET /api/stats` - ネットワーク統計
- `GET /api/stats/gas` - ガス価格トラッカー（slow/standard/fast/instant）
- `GET /api/stats/daily` - 日次統計（トランザクション、ブロック、ガス）

### ネットワーク API
- `GET /api/network/node` - ノード情報（バージョン、クライアント、ピア）

### コントラクト一覧 API
- `GET /api/contracts` - ページネーションとフィルタ付きで全コントラクトを一覧

### 保留中トランザクション API
- `GET /api/transactions/pending` - mempool 内の保留中トランザクション

### アドレスタイプ API
- `GET /api/address/[address]/type` - アドレスが token / contract / wallet のいずれかを判定

### CSV エクスポート API
- `GET /api/address/[address]/export?type=txs|tokentxs&startblock=&endblock=` - Etherscan/BscScan 互換 CSV（上限 5000 行）

### トークン承認 API
- `GET /api/address/[address]/approvals` - アクティブな ERC-20 allowance 一覧（`?refresh=1` でキャッシュ破棄）

### Etherscan / Blockscout 形式 API（`/api?module=&action=`）
`app/api/route.ts` が振り分け、処理は `lib/api/blockscout/`（`account.ts` / `handlers.ts` / `proxy.ts` / `shared.ts`）にある。対応している action の一覧は `app/api/route.ts` の先頭と README の「Etherscan API」節。

設計ルール（2026-11 に、形だけ互換で中身が違っていた箇所を直したときのもの。必ず守る）:
- **action は `app/api/route.ts` の表（`ACTIONS` / `POST_ACTIONS`、proxy は `PROXY_ACTIONS`）に 1 行で足す。** 引数は `Params`（`lib/api/blockscout/params.ts`）で読む。欠落・不正は `ParamError` を投げれば、振り分け側がエラーの形にする（proxy は JSON-RPC の `-32602`）。action ごとに「Missing / Invalid」の if を書かない（2026-11 までは 600 行近い if の連なりで、同じ検査が 40 か所以上あった）
- **エラーは `errorResponse(reason)`。** `message` に理由（Blockscout）、`result` に Etherscan の文言（`Error! Invalid address format`、`Contract source code not verified`、`Error! Missing Or invalid Action name` など。対応表は shared.ts の `ETHERSCAN_ERROR_TEXT`、無ければ理由と同じ文）。Hardhat / Foundry は `result` の文で判定するので、`result: null` に戻さない
- **プロキシはチェーンから読む。** `proxyInfo()`（handlers.ts → `lib/contract/proxy-detect.ts`。EIP-1967 実装 / beacon、EIP-1822、zos、EIP-1167）を getsourcecode の `Proxy` / `Implementation` と `verifyproxycontract` / `checkproxyverification`（OpenZeppelin upgrades の流れ）が使う。関係を DB に保存しない（アップグレードがすぐ反映されるように）。ノードへの呼び出しは `publicClient.request` 経由（viem の getCode などの高水準関数はテストのモックを通らない）
- **項目名と意味は Etherscan / Blockscout の公式に合わせる。データが無いものを別のデータで埋めない。** `txlistinternal` は `InternalTransaction`（コールトレース由来）、`token1155tx` は VRC-1155 の移動だけを返す。通常の取引を内部取引として返さない（利用側が同じ送金を二重に数える）
- **成否は `Transaction.status`（数値 1 / 0、レシートなしは null）から `txStatusFields()` で求める。** 真偽値との比較（`status === false`）は常に成功になる
- **トークン移動は `tokentransfers`、保有者は `tokenholders` から返す。** `Transaction` や `Account` から作らない。種別の絞り込みは `transferKindFilter()`（`lib/api/blockscout/account.ts`）だけを使う: `tokenId` なし = ERC-20（`tokentx`）、`tokenId` あり・`tokenType` なし = ERC-721（`tokennfttx`）、`tokenType: 'VRC-1155'` = ERC-1155（`token1155tx`）。`tokenId` の有無だけで NFT を判定しない（VRC-1155 が VRC-721 に混ざる）
- **一覧は `listOptions()` を通す**（`page` / `offset` / `sort` / `startblock` / `endblock`）。Etherscan と同じく既定・上限とも 10000 行（利用側は「返った件数 < offset」で終端を判断するので、黙って少なく返すと取りこぼす）。1000 行を超えるページは `bulk` バケット（10 回/分）にも数える。空の一覧は `emptyListResponse()`
- **`proxy` モジュールと `eth_*` action は `rpcResponse()`**（JSON-RPC の形に `status` / `message` を足したもの）。ノードの結果は加工せずに返し、パラメータは `toBlockParameter()` / `toQuantity()` で検証・正規化する。`eth_sendRawTransaction` は出さない（公開 RPC を使う）
- トークン種別は `ercTokenType()`（`lib/api/token-standard.ts`）で ERC 名にする。hidden のトークンは一覧から外す（コントラクトを名指しした `tokentx` だけは返す）
- `getLogs` は索引（`Log`）が持つブロックを索引から、その先（1,000 ブロックまで）をノードから読む（「修正（2026-12-13）: Etherscan 形式の getLogs は索引から」）。トピックは位置どおり（`and` のみ。`or` 演算子は拒否）。`address` もトピックも無い検索は受けない
- テストは `tests/api/etherscan-compat.test.ts`（DB は mongodb-memory-server、ノードは `publicClient.request` のスパイ）。action を足す・直すときはここに足す

ERC-20 の移動は**イベント 1 件につき 1 文書**（キーは `transactionHash` + `logIndex`、`lib/sync/token-transfers.ts`）。2026-11 までは `transactionHash` + `tokenAddress` がキーで、同じ取引の中で同じトークンが複数回動くと（DEX のスワップ、流動性の出し入れ、手数料付きトークン）1 件しか残らず、`tokentx`・トークンページ・CSV 出力から漏れていた（保有者の残高は全イベントから計算しているので正しかった）。守ること:
- 移動の文書は `erc20TransferFromLog()` で作り、`storeErc20Transfers()` で書く。キーを `transactionHash` + `tokenAddress` に戻さない
- `logIndex` のない ERC-20 の文書は旧形式。`tools/tokens.ts` は、そのトークンの全履歴を読み切れた回にだけ、新形式を書いてから旧形式を消す（`legacyErc20TransferFilter()`。NFT の文書は `tokenId` があるので対象外）。読み切れなかった回は移動・保有者・供給量のどれも書かない（旧形式と新形式を混在させない、欠けた履歴から残高を作らない）
- 本番反映時: 反映前に `tokentransfers` を mongodump。反映後の最初の VRC-20 更新（起動時と 5 分ごと。手動なら `npm run tokens -- --update-all-vrc20`）でトークンごとに置き換わる。確認は「`tokenId` がなく `logIndex` もない文書が 0 件」「置き換え前後で `tokentransfers` の件数が減っていない（増えるのが正常）」

### Blockscout v2 互換 API（`app/api/v2/`）
共通の部品は `lib/api/v2/common.ts`（`v2Route()` = レート制限・DB 接続・エラー応答、`v2Page()` / `paginate()` = ページ送り、`addressParam()` / `tokenInfo()` / `transactionItem()` / `tokenTransferItem()` / `blockItem()` = 一覧に埋め込むオブジェクト、`transactionItems()` / `blockListItems()` = 1 ページ分の組み立て、`blockCondition()` = パスの高さ / ハッシュの解釈）。新しい経路はこれらを使って書く（2026-11 まではブロックの項目が 2 つの経路に直書きで、手数料は常に `'0'`、`rewards` は空、マイナーは常に `is_contract: false`、`?type=uncle` も通常のブロックを返していた）。

- ホーム: `main-page/blocks`（最新 4 件の配列）、`main-page/transactions`（最新 6 件の配列）、`main-page/indexing-status`
- 統計・ブロック: `stats`、`stats/charts/transactions`、`stats/charts/market`、`blocks`、`blocks/[numberOrHash]`、`blocks/[numberOrHash]/transactions`
- 取引: `transactions`、`transactions/[hash]`（一覧と同じ項目＋トークン移動 50 件）、`transactions/[hash]/token-transfers`、`transactions/[hash]/logs`（ノードのレシートから）、`transactions/[hash]/internal-transactions`
- アドレス: `addresses/[address]`、`…/transactions`、`…/tokens`（ページあり）、`…/token-balances`（配列、ページなし）、`…/token-transfers`、`…/counters`、`…/tabs-counters`（各 51 で打ち切り）、`…/blocks-validated`、`…/internal-transactions`
- 内部取引: `internal-transactions`（チェーン全体、新しい順）、`blocks/[numberOrHash]/internal-transactions`
- トークン: `tokens`、`tokens/[address]`、`…/holders`、`…/transfers`、`…/counters`
- 検索: `search`、`search/quick`（同じ結果を配列で）、`search/check-redirect`
- コントラクト: `smart-contracts`（検証済みの一覧）、`smart-contracts/counters`、`smart-contracts/[address]` と検証（`verification/via/flattened-code`、`verification/via/standard-input`）、`smart-contracts/verification/config`
- 2026-12-01 に追加: `addresses`（上位保有者）、`addresses/[address]/nft`・`…/nft/collections`・`…/withdrawals`、`tokens/[address]/instances/[id]/transfers`・`…/transfers-count`・`…/holders`、`transactions/[hash]/raw-trace`、`transactions/stats`、`withdrawals`・`withdrawals/counters`、`blocks/[numberOrHash]/withdrawals`、`config/backend-version`・`config/json-rpc-url`、`/api/health`（次の節）

設計ルール（必ず守る）:
- **項目名は Blockscout の現行のもの**（`block_number`、`transaction_types`、`transaction_hash`、`address_hash`、`holders_count` など）。Blockscout 7 より前の名前（`block`、`tx_types`、`tx_hash`、`address`、`holders`）は既存の利用者のために併記している。本家の応答（例: `https://eth.blockscout.com/api/v2/…`）と突き合わせて決める
- **`next_page_params` は、そのまま次の要求のクエリにすると次ページが返る値にする。** Blockscout の利用側はこれを機械的に送り返す。この実装が読むのは `page` と `limit` なので、必ずその 2 つを入れる（`paginate()` が入れる）。`block_number` や `index` は位置の目安として併記するだけ。1 ページは 50 件（`limit` で小さくできる）。次ページの有無は 1 件多く取って判断し、件数を数えない
- **持っていないデータは null か空にする。作らない。** 索引器がまだ届いていない取引の `has_error_in_internal_transactions` は null（`internalErrorFlags()`）、VRC-721 の移動の `log_index` は null、アドレスの `is_contract` / `is_verified` / `name` は `loadAddressFacts()`（Contract・tokens・Account.type）から引く。hidden の名前は返さない
- **ブロックの項目は `blockItem()` だけが作る。** `transaction_fees` は保存済み取引の gasUsed × gasPrice の合計、`burnt_fees` は `baseFeePerGas`（London 以降のチェーンでノードが返したときだけ同期が保存する）× gasUsed。`rewards` の採掘者分は報酬スケジュール＋燃やされなかった手数料＋アンクル 1 つにつき報酬の 1/32（Etherscan の `getblockreward` と同じ値）、アンクル分は保存済みの `uncleReward` からネフュー分を引いたもの（埋め戻し前は出さない）。種別名はブロックページが `Miner Reward` / `Uncle Reward`、一覧が `validator` / `uncle`（本家と同じ）。`gas_used_percentage` は数値、`nonce` は 16 桁の 16 進。`withdrawals_count` は null（索引していない）。本家の実例は ETC の Blockscout（`https://etc.blockscout.com/api/v2/blocks/20000000`）
- `main-page/indexing-status` のブロックは保存数 ÷ ノードの高さ（保存数は推定値で同期中は少し遅れるので、高さの 0.1 %・最大 1,000 ブロックまでの不足は完了扱い。TK04 で欠けなしでも 32 遅れていた。内部取引の索引器も数秒おきに動くので同じ幅を許す）、内部取引は索引器の位置 ÷（保存済みの先端 − `sync.confirmations` − 1）。トレース元が未設定なら内部取引は `"1.00"`（本家で fetcher を止めたときと同じ）。`tabs-counters` は `countDocuments(...).limit(51)` で数え、索引していないもの（logs・withdrawals、トレース元が無いときの内部取引）は null
- ERC-1155 の保有は token id ごとに 1 行（`erc1155HoldingsOf()`、`lib/api/erc1155.ts`。`tokenholders` は全 id の合計しか持たない）。移動の `total` は `{ decimals: null, token_id, token_instance, value }`
- `smart-contracts` の一覧と詳細は同じ形で返す: `license_type` は保存した SPDX を Blockscout の値にしたもの（`blockscoutLicenseType()`。`mit`・`gnu_gpl_v3` など、無ければ `none`。以前は一覧が常に `none`、詳細が `MIT` だった）、`compiler_version` は `v` 付き（`blockscoutCompilerVersion()`）
- トークン移動の並びは `timestamp` のみ（アドレス別・トークン別の索引で並ぶ）。全トークン横断の移動一覧（`/api/v2/token-transfers`）は、対応する索引が無いので作っていない
- テストは `tests/api/v2-lists.test.ts`（一覧・検索・カウンター）、`tests/api/v2-token-balances.test.ts`、`tests/api/v2-blocks-stats.test.ts`、`tests/api/internal-and-1155.test.ts`（内部取引・VRC-1155）

DefiLlama はこのエクスプローラーを VirBiCoin の Blockscout として登録しており（DefiLlama-Adapters の `projects/helper/utils/blockscout.js`）、アドレスのトークン自動検出で `token-balances` を呼んで `token.address_hash` / `token.type` / `value` を読む。2026-11 まではこの経路が無く 404 だった。

## コードスタイル

- フックを用いた関数コンポーネントを使用
- `.then()` より `async/await` を優先
- TypeScript の strict モードを使用
- ESLint ルールに従う（eslint-config-next）
- スタイリングには Tailwind CSS を使用
- 言語: 表向きの文字列はすべて英語で書く（UI 表示、README / AGENTS.md / docs、コードコメント、ツールのログ、コミットメッセージ、PR のタイトルと本文）。日本語を使うのは CLAUDE.md（このファイル）だけ

## コードの構成・テスト・ログ

### コードの置き場所と型（2026-11 時点）

- **保存データの型は `models/index.ts` の interface（`IBlock`、`ITransaction`、`IToken` …）だけ。** `.lean()` やドライバーで読んだ文書は `Plain<IToken>` のように書く（Mongoose の `Document` を除いた形）。同期が書き込む文書の型（`lib/sync` の `BlockDoc`・`TransactionDoc`・`LogDoc`・`InternalTransactionDoc`）はこの interface の別名なので、項目を足すのは models/index.ts の 1 箇所。API ルートに DB 文書用の interface を書かない
- 2026-11-30 に、どこからも使われていなかった二重の定義を消した: `lib/types/index.ts`（Block や Token などの別の型一式）、`lib/db/base-repository.ts` と `lib/db/connection.ts`（使われないままのリポジトリ層と接続マネージャー）、`lib/db/index.ts`（`@/lib/db` は `lib/db.ts` に解決されるので届かなかったバレル）、`lib/models.ts`（別名）。**リポジトリ層やサービス層を先に作らない。** 共有する処理が 2 箇所に現れてから、既存のファイルへ寄せる
- DB への接続: `connectDB()`（models/index.ts。失敗をログに出すだけで例外にしない）、`dbConnect()`（lib/db.ts。つながっていなければ例外）、接続済みのハンドルは `requireDb()` / `tryGetDb()`（lib/db/get-db.ts）
- 画面が読む応答の型は、まだページごとに書いてある（`TokenDetailClient.tsx` の `TokenData` など）。API の応答を変えたら、それを読むページの型も直す
- 行数の多いファイルは、分ける前に、使われていない処理・二重の処理・偽の値がないかを見る。`app/api/route.ts` は 2,040 → 465 行（`lib/api/blockscout/` へ分割）、`app/api/tokens/[address]/route.ts` は 1,392 → 約 420 行、`tools/tokens.ts` は 1,496 → 約 800 行、`app/api/tokens/route.ts` は 665 → 約 140 行（後の 3 つは分割なし）
- `any` は段階的に減らす（ESLint は `@typescript-eslint/no-explicit-any` を warn で数えている）

### テスト基盤（`tests/`）

- **ランナー**: Vitest 5（`vitest.config.ts`、`resolve.tsconfigPaths: true` で `@/` エイリアス解決）
- **対象**: 副作用のない純粋関数を中心にテスト
  - `lib/security/validation.ts`（アドレス/ハッシュ検証、ページネーション、画像 URL）
  - `lib/services/nft.service.ts`（NFT 所有者計算）
  - `lib/bigint-utils.ts` / `lib/utils/format.ts`（金額・表示整形、旧ドメイン logoUrl 正規化 `normalizeLegacyLogoUrl`）
  - `lib/transaction-utils.ts`（トランザクション種別判定）
  - `lib/logger.ts`（ログレベル判定）
  - `lib/db/get-db.ts`（DB ハンドルガード）
  - `lib/contract/solc-utils.ts`（コンパイラバージョン/メタデータ処理）
  - `lib/address/format.ts` / `lib/address/transfer-classification.ts`（表示整形・mint/burn 判定）
  - `lib/db/indexes.ts` / `models/index.ts`（インデックス作成・重複検出・allowlist。`tests/db/`、mongodb-memory-server 使用）
  - `tools/optimize-indexes.ts`（`tests/tools/`。子プロセスで CLI を起動し exit code を検証）
- **方針**: DB や RPC に依存する処理はサービス/ハンドラに寄せ、純粋ロジックを切り出してテスト可能にする。DB が必要なテストは mongodb-memory-server を使い、本番 DB には向けない

### 構造化ロギング（`lib/logger.ts`）

- 依存ゼロの軽量ロガー。`LOG_LEVEL` 環境変数でレベル制御（既定 `info`、テスト時は `error` のみ）
- サーバー側（API ルート・同期ツール・DB 層）では `console.*` ではなく `logger` を優先

```typescript
import { logger } from '@/lib/logger';
logger.info('MongoDB connected', { db: 'explorerDB' });
logger.error('Sync failed', { error });
```

## コミット署名（GPG）

このリポジトリのコミットは GPG 署名が有効です（`commit.gpgsign`）。AI エージェントは
秘密情報であるパスフレーズを代理入力できないため、gpg-agent のキャッシュが切れていると
`git commit` が署名失敗で中断することがあります。

- 署名が切れているときは、ユーザーがターミナルで一度パスフレーズを入力してください
  （`git commit` の再実行、または `echo test | gpg --clearsign` を一度実行）。一度
  入力すれば gpg-agent がしばらくキャッシュします。
- パスフレーズは秘密情報です。AI エージェントへ渡したりディスクへ保存したりしないで
  ください。
- コミット失敗を未然に防ぎたい場合は、コミット前にキャッシュを温める pre-commit フック
  （署名キャッシュが切れていればパスフレーズ入力を促す）を利用する方法があります。

## 関連リポジトリ

VirBiCoin エコシステムは以下のリポジトリで構成されています:

| リポジトリ | 役割 | ローカルパス | URL |
|-----------|------|-------------|-----|
| **virbicoin.com** | 公式 Web サイト（メインサイト。private） | `../virbicoin.com` | [github.com/virbicoin/virbicoin.com](https://github.com/virbicoin/virbicoin.com) |
| **go-virbicoin** | メインクライアント（Gvbc, Go 実装） | `../go-virbicoin` | [github.com/virbicoin/go-virbicoin](https://github.com/virbicoin/go-virbicoin) |
| **open-virbicoin** | Rust クライアント（Ovbc, OpenEthereum フォーク） | `../open-virbicoin` | [github.com/virbicoin/open-virbicoin](https://github.com/virbicoin/open-virbicoin) |
| **vbc-explorer** ← 本リポジトリ | ブロックチェーンエクスプローラー（DEX・Launchpad・ブリッジ画面を含む） | `../vbc-explorer` | [github.com/virbicoin/vbc-explorer](https://github.com/virbicoin/vbc-explorer) |
| **vbc-stats** | ネットワーク統計ダッシュボード | `../vbc-stats` | [github.com/virbicoin/vbc-stats](https://github.com/virbicoin/vbc-stats) |
| **vbc-stats-api** | VBC Stats 用ノードレポーター（組み込みレポーターのない Ovbc 向け） | `../vbc-stats-api` | [github.com/virbicoin/vbc-stats-api](https://github.com/virbicoin/vbc-stats-api) |
| **vbc-pool** | マイニングプール | `../vbc-pool` | [github.com/virbicoin/vbc-pool](https://github.com/virbicoin/vbc-pool) |
| **vbc-rpc** | RPC ノードステータスページ（公開 RPC・WebSocket の案内） | `../vbc-rpc` | [github.com/virbicoin/vbc-rpc](https://github.com/virbicoin/vbc-rpc) |
| **vbc-hash** | Ethash アルゴリズム実装（C/Go バインディング） | `../vbc-hash` | [github.com/virbicoin/vbc-hash](https://github.com/virbicoin/vbc-hash) |

### 依存関係

- **go-virbicoin** と **open-virbicoin**: 同じ VirBiCoin ネットワーク（chainId 329）の 2 つのクライアント実装（Gvbc は Go、Ovbc は Rust）。報酬・フォークブロックなどコンセンサスに関わる変更は必ず両方に同時に入れる
- **vbc-explorer** → ノードの JSON-RPC（Gvbc / Ovbc）。内部取引の索引はノードのコールトレースを使う: Ovbc の `trace_transaction`（Parity 形式）か、Gvbc の `debug_traceTransaction` + `callTracer`（アーカイブノードと `debug` API が必要）。どちらのクライアントでも動く（本番の explorer は 2026-12 から Gvbc のアーカイブノードを読み、待機系は Ovbc を読む）
- **vbc-stats** ← Gvbc は組み込みの ethstats レポーター（`--ethstats`）で直接報告し、Ovbc は **vbc-stats-api** を介して報告する
- **vbc-pool** → ノードの JSON-RPC（Gvbc / Ovbc。本番は両方）から作業を取得し、ブロックの確定と支払いを行う。シェアの検証は `proxy/miner.go` の純 Go 実装で、vbc-hash には依存しない
- **vbc-rpc** → 各ノードの JSON-RPC（8329）に状態を問い合わせるだけ。公開 RPC（rpc.virbicoin.com）への POST は nginx がノードへ中継し、このアプリを通らない
- **vbc-hash**: このワークスペースのどのリポジトリも import していない（Gvbc は `consensus/ethash`、vbc-pool は `proxy/miner.go` の自前実装）
- **virbicoin.com**: 静的サイト（他リポジトリへのリンクのみ）
- 公開リポジトリなので、private のリポジトリはこの表に載せていない（virbicoin.com は公開 Web サイトのソースとして載せる）。公開 README からは virbicoin.com の GitHub ではなく Web サイト（https://www.virbicoin.com）にリンクする
