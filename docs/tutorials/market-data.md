# Market data

Prices, candles, exchanges and coin search. These routes start with `/api/prices`, `/api/market` or `/api/fear-greed`, so each address gets 120 requests an hour without a key.

| Route | Returns | Parameters |
|-------|---------|------------|
| `GET /api/prices` | USD prices of the coins you name | `coins` (comma-separated ids; 3 at most without a key) |
| `GET /api/market/coins` | Top coins by market cap | `limit` (1-250, default 100), `type=list` for every id |
| `GET /api/market/gainers`, `/losers` | Biggest movers | `limit`, `timeframe` (`1h`, `24h`, `7d`) |
| `GET /api/market/compare` | Coins side by side | `coins` (comma-separated ids) |
| `GET /api/market/ohlc/[coinId]` | Candles | `days` (1-365, default 30) |
| `GET /api/market/history/[coinId]` | Price and volume over time | `days`, `interval` |
| `GET /api/market/exchanges` | Exchanges with 24-hour volume | `page`, `per_page` (1-250, default 100) |
| `GET /api/market/dominance` | Share of total market cap per coin | none |
| `GET /api/market/categories` | Coin categories with market cap | none |
| `GET /api/market/search` | Find a coin id | `q` (required) |
| `GET /api/fear-greed` | Fear & Greed Index | `days` (1-365, default 30) |

Coins are named by CoinGecko id: `bitcoin`, `ethereum`, `solana`. Use the search route when you only know the ticker.

---

## Current prices

=== "Python"

    ```python
    import requests

    response = requests.get(
        "https://cryptocurrency.cv/api/prices",
        params={"coins": "bitcoin,ethereum,solana"},
        timeout=30,
    )
    response.raise_for_status()

    for coin, quote in response.json().items():
        if isinstance(quote, dict) and "usd" in quote:
            print(f"{coin}: ${quote['usd']:,.2f} ({quote['usd_24h_change']:+.2f}%)")
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/prices?coins=bitcoin,ethereum,solana");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    for (const [coin, quote] of Object.entries(await response.json())) {
      if (quote?.usd) console.log(`${coin}: $${quote.usd} (${quote.usd_24h_change.toFixed(2)}%)`);
    }
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/prices?coins=bitcoin,ethereum" | jq '.bitcoin.usd'
    ```

Each coin has `usd`, `usd_market_cap`, `usd_24h_vol` and `usd_24h_change`. Without a key the response also has `free_tier` and `upgrade`, which is why the samples skip entries with no price.

---

## Top coins

=== "Python"

    ```python
    import requests

    response = requests.get(
        "https://cryptocurrency.cv/api/market/coins", params={"limit": 10}, timeout=30
    )
    response.raise_for_status()

    for coin in response.json()["coins"]:
        change = coin["price_change_percentage_24h"] or 0
        print(
            f"{coin['market_cap_rank']:>3} {coin['symbol'].upper():<6}"
            f" ${coin['current_price']:>12,.2f} {change:+.2f}%"
        )
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/market/coins?limit=10");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const { coins } = await response.json();
    console.table(
      coins.map((coin) => ({
        rank: coin.market_cap_rank,
        symbol: coin.symbol.toUpperCase(),
        price: coin.current_price,
        change24h: coin.price_change_percentage_24h,
      })),
    );
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/market/coins?limit=10" | jq '.coins[] | {name, current_price}'
    ```

Prices are in US dollars. To compare chosen coins, use `/api/market/compare?coins=bitcoin,ethereum,solana`, which returns the same fields in `coins`.

## Biggest movers

```bash
curl -s "https://cryptocurrency.cv/api/market/gainers?limit=5&timeframe=24h" | jq '.gainers[] | {name, price_change_percentage_24h}'
curl -s "https://cryptocurrency.cv/api/market/losers?limit=5&timeframe=7d" | jq '.losers[] | {name, price_change_percentage_7d_in_currency}'
```

---

## Candles

=== "Python"

    ```python
    from datetime import datetime, timezone

    import requests

    response = requests.get(
        "https://cryptocurrency.cv/api/market/ohlc/bitcoin", params={"days": 7}, timeout=30
    )
    response.raise_for_status()
    candles = response.json()

    for candle in candles[-5:]:
        when = datetime.fromtimestamp(candle["timestamp"] / 1000, tz=timezone.utc)
        print(
            f"{when:%Y-%m-%d %H:%M} O {candle['open']:.0f} H {candle['high']:.0f}"
            f" L {candle['low']:.0f} C {candle['close']:.0f}"
        )

    closes = [candle["close"] for candle in candles]
    print(f"7-day change: {(closes[-1] / closes[0] - 1) * 100:+.2f}%")
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/market/ohlc/bitcoin?days=7");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const candles = await response.json();
    for (const { timestamp, open, high, low, close } of candles.slice(-5)) {
      console.log(new Date(timestamp).toISOString(), open, high, low, close);
    }
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/market/ohlc/bitcoin?days=7" | jq '.[-1]'
    ```

The answer is an array of `{timestamp, open, high, low, close}`, oldest first. The candle length follows from `days`: a week gives 4-hour candles.

`/api/market/history/bitcoin?days=30` returns `prices` and `total_volumes` as `[timestamp, value]` pairs.

---

## Exchanges

```python
import requests

response = requests.get(
    "https://cryptocurrency.cv/api/market/exchanges", params={"per_page": 5}, timeout=30
)
response.raise_for_status()

for exchange in response.json():
    print(f"{exchange['name']}: {exchange['trade_volume_24h_btc']:,.0f} BTC in 24 hours")
```

`trust_score` and `trust_score_rank` can be `null`.

---

## Find a coin id

```python
import requests

response = requests.get(
    "https://cryptocurrency.cv/api/market/search", params={"q": "chainlink"}, timeout=30
)
response.raise_for_status()

for coin in response.json()["coins"][:3]:
    print(coin["id"], coin["symbol"], coin["market_cap_rank"])
```

---

## Fear & Greed Index

```bash
curl -s "https://cryptocurrency.cv/api/fear-greed?days=30" | jq '{now: .current.value, label: .current.valueClassification, average30d: .trend.averageValue30d}'
```

A Python sample is in [Sentiment](ai-sentiment.md#fear-greed-index).

---

## Next steps

- [Trading data](trading-signals.md)
- [DeFi and NFT](defi-nft.md)
- [Live prices over SSE](realtime-sse.md#live-prices)
