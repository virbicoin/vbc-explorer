# VirBiCoin DEX - CoinMarketCap API

CoinMarketCap DEX Integration API for VirBiCoin DEX V2.

## Base URL

```
https://explorer.virbicoin.com/api/dex/cmc
```

## Endpoints

### 1. Summary
Returns summary information for all trading pairs.

**Endpoint:** `GET /api/dex/cmc/summary`

**Response Example:**
```json
{
  "VBC_VBCG": {
    "trading_pairs": "VBC_VBCG",
    "base_currency": "VBC",
    "quote_currency": "VBCG",
    "last_price": 0.5770285349887774,
    "lowest_ask": 0.578764829477209,
    "highest_bid": 0.575297449383811,
    "base_volume": 0,
    "quote_volume": 0,
    "price_change_percent_24h": 0,
    "highest_price_24h": 0.5770285349887774,
    "lowest_price_24h": 0.5770285349887774
  }
}
```

### 2. Assets
Returns information about all supported tokens.

**Endpoint:** `GET /api/dex/cmc/assets`

**Response Example:**
```json
{
  "VBC": {
    "name": "VirBiCoin",
    "symbol": "VBC",
    "id": "VBC",
    "maker_fee": "0.3",
    "taker_fee": "0.3",
    "can_withdraw": "true",
    "can_deposit": "true",
    "min_withdraw": "0.001",
    "max_withdraw": "1000000000"
  }
}
```

### 3. Ticker
Returns 24-hour pricing and volume information for all pairs.

**Endpoint:** `GET /api/dex/cmc/ticker`

**Response Example:**
```json
{
  "VBC_VBCG": {
    "base_id": "0x52cb9f0d65d9d4de08cf103153c7a1a97567bb9b",
    "base_name": "VirBiCoin",
    "base_symbol": "VBC",
    "quote_id": "0xac7f60af25c5c4e23d1008c46511e265a8c9b6cf",
    "quote_name": "VBC-Gold",
    "quote_symbol": "VBCG",
    "last_price": "0.5770285349887774",
    "base_volume": "0",
    "quote_volume": "0",
    "isFrozen": "0"
  }
}
```

### 4. Orderbook
Returns an order book worked out from the AMM curve (the pool's reserves and its 0.3% fee): each
bid is what selling that much of the base into the pool brings, each ask what buying it costs.

**Endpoint:** `GET /api/dex/cmc/orderbook/{pair}`

**Parameters:**
- `pair` - Trading pair (e.g., `VBC_VBCG`, `VBC_USDT`)

**Response Example:**
```json
{
  "timestamp": 1766160445,
  "bids": [
    ["0.000806216123372512", "1543.15102881"],
    ["0.000803008617003391", "7715.75514406"]
  ],
  "asks": [
    ["0.000812695216476716", "1536.97710416"],
    ["0.000815934094208401", "7653.08337813"]
  ]
}
```

### 5. Trades
Returns the latest 100 trades of a pair, newest first, from the pair's Swap events. The pair may be
named either way round (`VBC_USDT` or `USDT_VBC`); `type` says whether the trader bought the base.

**Endpoint:** `GET /api/dex/cmc/trades/{pair}`

**Parameters:**
- `pair` - Trading pair (e.g., `VBC_VBCG`, `VBC_USDT`)

**Response Example:**
```json
[
  {
    "trade_id": "0xddca3aeb318ad37a8bf9e24fd5e88860801b631e697da39ddcd2ebffa47c9f5f-4",
    "price": "61.65",
    "base_volume": "100",
    "quote_volume": "6165",
    "timestamp": 1766160445,
    "type": "buy"
  }
]
```

## Trading Pairs

| Pair | Base | Quote | LP Token Address |
|------|------|-------|------------------|
| VBC_VBCG | VBC | VBCG | 0x3095069E8725402B43E6Ff127750E1246563e48a |
| VBC_USDT | VBC | USDT | 0xA67D40496Bd61F9c30efdb040cFCFe6701653d55 |

## Smart Contracts

- **Factory:** 0x663B1b42B79077AaC918515D3f57FED6820Dad63
- **Router:** 0xdD1Ae4345252FFEA67fE844296fbd6C973B98c18
- **WVBC:** 0x52CB9F0d65D9d4De08CF103153C7A1A97567Bb9b

## Chain Information

- **Chain Name:** VirBiCoin
- **Chain ID:** 329
- **RPC URL:** https://rpc.virbicoin.com
- **Explorer:** https://explorer.virbicoin.com

## Notes

1. This DEX uses an Automated Market Maker (AMM) model similar to Uniswap V2.
2. The orderbook endpoint provides simulated orderbook data based on the AMM price curve.
3. The pairs are those of `dex.lpTokens` in config.json, less the pairs of `blacklist.lpPairs`.
4. The 24-hour volumes, change, high and low come from the pair's trades and reserves of the last
   24 hours (lib/dex/market.ts).
3. Trading fee is 0.3% per swap.
4. All prices are expressed as quote/base (amount of quote token for 1 base token).
