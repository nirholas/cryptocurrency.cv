# Trading data

Signals from news, price gaps between exchanges, funding rates, options, liquidations, large transfers and order books.

!!! warning "Not financial advice"
    Signals are read from news headlines. They are not tested trading advice.

| Route | Returns | Parameters |
|-------|---------|------------|
| `GET /api/signals` | Signals per coin, from news | `ticker`, `min_confidence` (0-100), `limit` (headlines to read, 1-50) |
| `GET /api/arbitrage` | Price gaps between exchanges | `symbol`, `exchange`, `minSpread`, `minProfit`, `limit` |
| `GET /api/funding` | Perpetual funding rates | `symbol`, `exchange`, `minSpread`, `limit` |
| `GET /api/options` | Bitcoin and Ethereum options | `underlying`, `view`, `expiry`, `limit` |
| `GET /api/liquidations` | Recent forced liquidations | none |
| `GET /api/whale-alerts` | Large on-chain transfers | `symbol`, `blockchain`, `minValue` (USD), `limit` |
| `GET /api/orderbook` | Combined order book | `symbol`, `exchanges`, `depth`, `market` (`spot`, `futures`) |

Without a key, `/api/signals` allows 120 requests an hour per IP. The others allow 20 (10 from a browser).

---

## Signals from news

=== "Python"

    ```python
    import requests

    response = requests.get(
        "https://cryptocurrency.cv/api/signals", params={"limit": 30}, timeout=60
    )
    response.raise_for_status()
    data = response.json()

    for signal in data["signals"]:
        print(f"{signal['ticker']}: {signal['signal']} ({signal['confidence']}%, {signal['timeframe']})")
        print(f"  {signal['reasoning']}")
    print(data["disclaimer"])
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/signals?ticker=BTC");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const { signals } = await response.json();
    for (const { ticker, signal, confidence, newsEvents } of signals) {
      console.log(`${ticker}: ${signal} (${confidence}%)`);
      for (const event of newsEvents) console.log(`  ${event}`);
    }
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/signals?ticker=BTC" | jq '.signals'
    ```

`signal` is `strong_buy`, `buy`, `hold`, `sell` or `strong_sell`. When no AI model was available the response has `degradedReason`, and confidence rarely passes 50, so a high `min_confidence` returns nothing.

---

## Price gaps between exchanges

```python
import requests

response = requests.get(
    "https://cryptocurrency.cv/api/arbitrage",
    params={"minSpread": 0.3, "limit": 5},
    timeout=60,
)
response.raise_for_status()

for gap in response.json()["data"]["opportunities"]:
    print(
        f"{gap['symbol']}: buy on {gap['buyExchange']} at {gap['buyPrice']},"
        f" sell on {gap['sellExchange']} at {gap['sellPrice']}"
        f" ({gap['spreadPercent']:.2f}%, about {gap['netProfitPercent']:.2f}% after fees)"
    )
```

`minSpread` and `minProfit` are percentages. A very wide gap usually means that withdrawals are closed on one side or that two different tokens share a ticker. Check `liquidityScore` and `maxTradeSize`.

---

## Funding rates

```python
import requests

response = requests.get(
    "https://cryptocurrency.cv/api/funding", params={"symbol": "BTCUSDT"}, timeout=60
)
response.raise_for_status()

for rate in response.json()["data"]["rates"]:
    print(
        f"{rate['exchange']}: {rate['fundingRate8h']:.4f}% per 8h,"
        f" {rate['fundingRateAnnualized']:.1f}% a year"
    )
```

A positive rate means longs pay shorts. `rates` is present when you filter by `symbol` or `exchange`. Without a filter you get `topPositive`, `topNegative`, `crossExchange` and `arbitrageOpportunities` across all venues.

---

## Options

`underlying` is `BTC` (default) or `ETH`. `view` selects the data:

| `view` | Contents of `data` |
|--------|--------------------|
| `summary` (default) | Spot price, flow totals and the latest trades |
| `flow` | Recent trades with premium and implied volatility |
| `surface` | Implied volatility by strike and expiry |
| `maxpain` | `maxPainPrice`, open interest by strike. Add `expiry=YYYY-MM-DD` |
| `gamma` | `netGamma`, `gammaFlipPrice`, gamma by strike |
| `dashboard` | `flow`, `surface`, `maxPain` and `gamma` in one response |

```bash
curl -s "https://cryptocurrency.cv/api/options?underlying=ETH&view=maxpain" \
  | jq '.data | {expiry, maxPainPrice, currentPrice, putCallOIRatio}'
```

The data comes from Deribit.

---

## Liquidations

```python
import requests

response = requests.get("https://cryptocurrency.cv/api/liquidations", timeout=60)
response.raise_for_status()
data = response.json()

totals = data["totals"]
print(f"Longs: ${totals['totalLongs']:,.0f}  Shorts: ${totals['totalShorts']:,.0f}")
for coin in data["bySymbol"][:5]:
    print(f"  {coin['symbol']}: ${coin['totalLiquidationUsd']:,.0f}")
```

`window` gives the start and end of the period covered, and `recentEvents` lists single liquidations. There are no filters.

---

## Large transfers

```python
import requests

response = requests.get(
    "https://cryptocurrency.cv/api/whale-alerts",
    params={"minValue": 1_000_000, "limit": 10},
    timeout=60,
)
response.raise_for_status()

for alert in response.json()["alerts"]:
    print(
        f"{alert['symbol']} ${alert['amountUsd']:,.0f} on {alert['blockchain']}:"
        f" {alert['from']['ownerType']} -> {alert['to']['ownerType']}"
        f" ({alert['transactionType']})"
    )
```

The route covers the last few minutes on Ethereum and Bitcoin, so an empty list is normal when `minValue` is high.

---

## Order book

=== "Python"

    ```python
    import requests

    response = requests.get(
        "https://cryptocurrency.cv/api/orderbook",
        params={"symbol": "BTCUSDT", "depth": 5},
        timeout=60,
    )
    response.raise_for_status()
    book = response.json()

    print(f"Mid price {book['midPrice']}, imbalance {book['imbalance']}")
    print(f"Best bid {book['bestBid']['price']} on {book['bestBid']['exchange']}")
    print(f"Best ask {book['bestAsk']['price']} on {book['bestAsk']['exchange']}")
    for venue in book["exchangeBreakdown"]:
        print(f"  {venue['exchange']}: bids ${venue['bidDepthUsd']:,.0f}, asks ${venue['askDepthUsd']:,.0f}")
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/orderbook?symbol=ETHUSDT&exchanges=coinbase,kraken&depth=10" \
      | jq '{bestBid, bestAsk, midPrice}'
    ```

The best bid and ask can come from different exchanges, so the combined spread may be negative.

---

## Next steps

- [Market data](market-data.md)
- [Alert rules](user-alerts.md)
- [Real-time streams](realtime-sse.md)
