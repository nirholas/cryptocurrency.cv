# Portfolio and watchlist

News, performance and tax figures for the coins you hold, and a saved list of coins to follow.

| Route | Does | Input |
|-------|------|-------|
| `GET /api/portfolio` | News and prices for your coins | `coins` (up to 10, comma-separated), `limit`, `prices=false` |
| `POST /api/portfolio/performance` | Value over time, best and worst holdings | `timeframe`, `holdings` |
| `GET /api/portfolio/correlation` | How closely coins move together | `coins`, `days` (7-365, default 90) |
| `GET /api/portfolio/benchmark` | A mix of coins against Bitcoin and Ethereum | `coins`, `weights`, `days` |
| `POST /api/portfolio/tax-report` | Realized gains for one year | `year`, `method`, `transactions` |
| `/api/watchlist` | Your saved coins | `GET`, `POST`, `PUT`, `DELETE`; needs an API key |

The portfolio routes store nothing: you send your holdings with each request. Without a key they allow 20 requests an hour per IP (10 from a browser). See [Limits and keys](index.md#limits-and-keys).

---

## News for your coins

=== "Python"

    ```python
    import requests

    response = requests.get(
        "https://cryptocurrency.cv/api/portfolio",
        params={"coins": "btc,eth,sol", "limit": 3},
        timeout=60,
    )
    response.raise_for_status()

    for holding in response.json()["portfolio"]:
        token = holding["token"]
        if token:
            print(f"{token['name']}: ${token['priceUsd']:,.2f} ({token['priceChange24h']:+.2f}%)")
        for article in holding["articles"]:
            print(f"  {article['title']}")
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/portfolio?coins=btc,eth,sol&limit=3");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const { portfolio } = await response.json();
    for (const { query, newsCount, articles } of portfolio) {
      console.log(`${query}: ${newsCount} articles`);
      for (const { title } of articles) console.log(`  ${title}`);
    }
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/portfolio?coins=btc,eth&limit=3" | jq '.portfolio[] | {query, newsCount}'
    ```

`combinedFeed` holds the articles of all coins in one list. A coin can also be a contract address.

---

## Performance

=== "Python"

    ```python
    import requests

    holdings = [
        {"coinId": "bitcoin", "symbol": "BTC", "amount": 0.5, "buyPrice": 42000, "buyDate": "2024-01-15"},
        {"coinId": "ethereum", "symbol": "ETH", "amount": 4, "buyPrice": 2500, "buyDate": "2024-02-01"},
    ]
    response = requests.post(
        "https://cryptocurrency.cv/api/portfolio/performance",
        json={"timeframe": "30d", "holdings": holdings},
        timeout=60,
    )
    response.raise_for_status()
    data = response.json()

    print(f"Value: ${data['endValue']:,.0f} ({data['totalChangePercent']:+.2f}% in {data['timeframe']})")
    print(f"High ${data['highValue']:,.0f}, low ${data['lowValue']:,.0f}")
    for part in data["allocation"]:
        print(f"  {part['symbol']}: {part['percentage']:.1f}%")
    ```

=== "cURL"

    ```bash
    curl -s -X POST "https://cryptocurrency.cv/api/portfolio/performance" \
      -H "Content-Type: application/json" \
      -d '{"timeframe": "30d", "holdings": [{"coinId": "bitcoin", "symbol": "BTC", "amount": 0.5, "buyPrice": 42000, "buyDate": "2024-01-15"}]}' \
      | jq '{startValue, endValue, totalChangePercent}'
    ```

`points` holds the value over time, for a chart.

---

## Correlation and benchmark

```python
import requests

BASE = "https://cryptocurrency.cv/api/portfolio"

correlation = requests.get(
    f"{BASE}/correlation", params={"coins": "bitcoin,ethereum,solana", "days": 90}, timeout=60
)
correlation.raise_for_status()
for pair in correlation.json()["stronglyCorrelated"]:
    print(f"{pair['a']} and {pair['b']}: {pair['correlation']:.2f}")

benchmark = requests.get(
    f"{BASE}/benchmark",
    params={"coins": "bitcoin,ethereum", "weights": "0.6,0.4", "days": 90},
    timeout=60,
)
benchmark.raise_for_status()
data = benchmark.json()
print(f"Your mix: {data['portfolio']['performance']}%")
print(f"Bitcoin: {data['benchmarks']['bitcoin']['performance']}%")
```

Coins are CoinGecko ids here. `weights` are fractions that add up to 1.

---

## Tax report

```python
import requests

transactions = [
    {"date": "2024-01-10", "type": "buy", "asset": "BTC", "amount": 1, "price": 45000, "fee": 20},
    {"date": "2025-03-01", "type": "sell", "asset": "BTC", "amount": 0.5, "price": 85000, "fee": 20},
]
response = requests.post(
    "https://cryptocurrency.cv/api/portfolio/tax-report",
    json={"year": 2025, "method": "fifo", "transactions": transactions},
    timeout=60,
)
response.raise_for_status()
report = response.json()

print("Net gain:", report["summary"]["total_net"])
for event in report["events"]:
    print(f"  {event['date']} {event['asset']}: {event['gain_loss']} ({event['holding_period']})")
print(report["disclaimer"])
```

`method` is `fifo` or `lifo`. The report is an estimate, not tax advice.

---

## Watchlist

The list is saved per API key, so send yours in every request. Requests without a key all share one public list.

=== "Python"

    ```python
    import os

    import requests

    URL = "https://cryptocurrency.cv/api/watchlist"
    session = requests.Session()
    session.headers["X-API-Key"] = os.environ["CRYPTO_NEWS_API_KEY"]

    session.post(
        URL,
        json={"coinId": "bitcoin", "symbol": "BTC", "name": "Bitcoin", "priceAtAdd": 60000},
        timeout=30,
    ).raise_for_status()

    response = session.get(URL, params={"prices": "true"}, timeout=30)
    response.raise_for_status()
    for item in response.json()["watchlist"]["items"]:
        print(item["name"], item.get("currentPrice"), item.get("performance"))

    session.put(URL, json={"coinId": "bitcoin", "notes": "Long term"}, timeout=30).raise_for_status()
    session.delete(URL, params={"coinId": "bitcoin"}, timeout=30).raise_for_status()
    ```

=== "cURL"

    ```bash
    curl -s -X POST "https://cryptocurrency.cv/api/watchlist" \
      -H "X-API-Key: $CRYPTO_NEWS_API_KEY" -H "Content-Type: application/json" \
      -d '{"coinId": "solana", "symbol": "SOL", "name": "Solana"}'

    curl -s "https://cryptocurrency.cv/api/watchlist?prices=true" \
      -H "X-API-Key: $CRYPTO_NEWS_API_KEY" | jq '.watchlist.items'
    ```

With `prices=true`, items saved with `priceAtAdd` also show the change since then. Send `{"bulk": [...]}` to add several coins at once, and `DELETE /api/watchlist?clear=true` to empty the list.

---

## Next steps

- [Market data](market-data.md)
- [Alert rules](user-alerts.md)
