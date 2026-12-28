# Premium

API keys, premium endpoints and prices for the cryptocurrency.cv API.

## Plans

Defined in `src/lib/x402/pricing.ts` (`API_TIERS`) and `src/middleware/config.ts`.

| | No key | x402 payment | Pro | Enterprise |
|---|---|---|---|---|
| **Price** | Free | From $0.001 per request | $29/month | $99/month |
| **Requests** | 120/hour per IP on free-tier routes, 20/hour (10 for browsers) elsewhere | Billed per request | 50,000/day, 500/minute | 500,000/day, 2,000/minute |
| **`/api/news`** | 3 articles per request | Full | Full | Full |
| **`/api/prices`** | 3 coins per request | 20 coins | 20 coins | 20 coins |
| **`/api/premium/*`** | No | Yes | Yes | Yes |

The free-tier routes are listed in [x402 payments](X402.md#free-tier-no-payment-required).

- API keys: <https://cryptocurrency.cv/keys>. Free keys are no longer issued.
- x402 payments are switched off until a receiving wallet is configured. Until then
  `/api/v1/*` needs no payment, and `/api/premium/*` answers `503 PAYMENTS_NOT_CONFIGURED`
  without a key.

## Using a key

Send it as `X-API-Key`. `Authorization: Bearer <key>` works as well.

```bash
curl -H "X-API-Key: $CRYPTO_NEWS_API_KEY" \
  "https://cryptocurrency.cv/api/premium/ai/summary?coin=bitcoin"
```

Keep the key on your server. Anything in browser or app code is public.

Limited responses carry these headers:

```
X-RateLimit-Limit: 50000
X-RateLimit-Remaining: 49950
X-RateLimit-Reset: 2026-08-28T04:00:00.000Z
X-RateLimit-Tier: pro
```

## Managing keys

| Request | What it does |
|---------|--------------|
| `GET /api/keys/usage` | Usage today, this month and in total, the last 7 days, and the limits |
| `POST /api/keys/rotate` with `{"email": "..."}` | Issues a new key and ends the old one |
| `POST /api/register` with `{"action": "list", "email": "..."}` | Lists the keys of an email address |
| `POST /api/register` with `{"action": "revoke", "email": "...", "keyId": "..."}` | Revokes another key of the same address |
| `GET /api/keys/upgrade` | Plans and prices |
| `POST /api/keys/upgrade` with `{"targetTier": "pro", "months": 1}` | Changes the plan with an x402 payment |

All of them take the key in `X-API-Key`. The email must be the one on the key.

```bash
curl -H "X-API-Key: $CRYPTO_NEWS_API_KEY" "https://cryptocurrency.cv/api/keys/usage"
```

## Endpoints

`GET /api/premium` lists them without a key. The price applies to an x402 payment; with a key a
request counts toward the daily limit.

| Endpoint | Price | Parameters |
|----------|-------|------------|
| `GET /api/premium/ai/summary` | $0.01 | `coin` |
| `GET /api/premium/ai/sentiment` | $0.02 | `coin` |
| `GET /api/premium/ai/signals` | $0.05 | `coins` |
| `GET /api/premium/ai/compare` | $0.03 | `coins` |
| `POST /api/premium/ai/analyze` | $0.05 | `coinId`, `analysisType`, `timeframe` |
| `GET /api/premium/whales/transactions` | $0.05 | `minAmount`, `token`, `chain`, `type`, `limit` |
| `GET /api/premium/whales/alerts` | $0.05 | `minAmount`, `since`, `limit` |
| `GET /api/premium/alerts/whales` | $0.01 | `coins`, `minThreshold`, `concentration` |
| `GET /api/premium/smart-money` | $0.05 | `token` |
| `GET /api/premium/screener/advanced` | $0.02 | see [Screeners](#screeners) |
| `POST /api/premium/analytics/screener` | $0.01 | see [Screeners](#screeners) |
| `POST /api/premium/portfolio/analytics` | $0.01 | `holdings`, `currency`, `period` |
| `GET /api/premium/market/coins` | $0.001 | `limit` (up to 500), `details` |
| `GET /api/premium/market/history` | $0.005 | `coinId`, `range`, `currency`, `ohlc` |
| `GET /api/premium/defi/protocols` | $0.002 | `limit`, `category`, `chain`, `chains`, `minTvl` |
| `POST /api/premium/alerts/custom` | $0.001 | `rules` |
| `GET /api/premium/streams/prices` | $0.05 | `coins` (up to 20), `interval` (milliseconds) |

Coins are CoinGecko ids such as `bitcoin`. Lists are comma-separated.

### AI endpoints

`analyze` takes `analysisType` (`technical`, `sentiment` or `full`) and `timeframe` (`1d`, `7d`,
`30d` or `90d`).

`signals` and `sentiment` are computed from 24-hour and 7-day price changes, trading volume and
the wording of recent headlines. They are not financial advice.

```json
{
  "data": [
    {
      "coin": "bitcoin",
      "action": "hold",
      "strength": "weak",
      "confidence": 0.625,
      "reasoning": "Based on negative momentum of -2.10% in 24h",
      "indicators": { "trend": "down", "momentum": -10.5, "volume": "normal" },
      "entry": 48269,
      "stopLoss": 45855.55
    }
  ],
  "premium": true,
  "timestamp": "2026-12-28T06:45:00.000Z"
}
```

`action` is `buy`, `sell` or `hold`. `strength` is `weak`, `moderate` or `strong`.

### Whale transfers

`/api/premium/whales/transactions` returns the large BTC and ETH transfers of the last 24 hours,
largest first.

| Parameter | Default | Description |
|-----------|---------|-------------|
| `minAmount` | 1000000 | Minimum USD value (nothing below 100000 is kept) |
| `token` | all | `BTC` or `ETH` |
| `chain` | all | `bitcoin` or `ethereum` |
| `type` | all | `transfer`, `exchange_inflow`, `exchange_outflow` |
| `limit` | 50 | 1 to 100 |

The answer holds `transactions`, `aggregates` (volume, exchange inflow, outflow and net flow in
USD), `filters` and `coverage`: the time span and number of blocks read per chain. For Bitcoin, the
ten largest transactions of each block are read and change is not counted.

`/api/premium/whales/alerts` returns the newest transfers, for polling. Keep the `latest` value of
an answer and send it as `since` (milliseconds) to receive only what is new. It takes `minAmount`
and `limit` (1 to 200) as well.

### Smart money

`/api/premium/smart-money` gives the net flow of large BTC and ETH transfers to and from known
exchange wallets: `institutions`, `whaleActivity`, `exchangeFlow`, `signals` and `dataQuality`,
which says how many transfers touched an exchange and the time span covered. The direction is
`neutral` when none did.

### Screeners

`GET /api/premium/screener/advanced` filters the largest coins with query parameters:
`minMarketCap`, `maxMarketCap`, `minVolume`, `maxVolume`, `minChange24h`, `maxChange24h`,
`minChange7d`, `maxChange7d`, `minPrice`, `maxPrice`, `minRank`, `maxRank`, `minAthDistance`,
`maxAthDistance`, `minVolumeToMcap`, `maxVolumeToMcap`.

Instead of filters, `preset` takes `hot-gainers`, `momentum-leaders`, `oversold-bounce`,
`undervalued-gems`, `near-ath`, `large-caps`, `mid-caps`, `small-caps`, `micro-caps` or
`high-volume`. Order with `sort` (a field name, default `market_cap`) and `order` (`asc` or `desc`),
and page with `limit` (up to 500) and `offset`.

`POST /api/premium/analytics/screener` takes the filters as JSON. The operators are `gt`, `lt`,
`gte`, `lte`, `eq`, `between` and `contains`.

```bash
curl -X POST "https://cryptocurrency.cv/api/premium/analytics/screener" \
  -H "X-API-Key: $CRYPTO_NEWS_API_KEY" -H "Content-Type: application/json" \
  -d '{
    "filters": [{"field": "market_cap", "operator": "gt", "value": 10000000000}],
    "sort": {"field": "price_change_percentage_24h", "direction": "desc"},
    "limit": 5
  }'
```

The answer holds `results`, `total` and `filtered`.

### Portfolio analytics

```bash
curl -X POST "https://cryptocurrency.cv/api/premium/portfolio/analytics" \
  -H "X-API-Key: $CRYPTO_NEWS_API_KEY" -H "Content-Type: application/json" \
  -d '{"holdings": [{"coinId": "bitcoin", "amount": 0.5}, {"coinId": "ethereum", "amount": 4}], "period": "90d"}'
```

`period` is `7d`, `30d`, `90d` or `365d`. The answer holds `totalValue`, `totalReturn`, `assets`,
`correlations`, `riskMetrics` (volatility, Sharpe ratio, maximum drawdown, value at risk, beta) and
`rebalancing`. Holdings are not stored.

### Price history

`range` is `1d`, `7d`, `30d`, `90d`, `180d`, `1y`, `2y`, `3y`, `5y` or `max`. `ohlc=true` adds
candles for ranges up to one year.

## Related

- [x402 payments](X402.md)
- [API reference](API.md)
- Python example: `examples/python/premium.py`
