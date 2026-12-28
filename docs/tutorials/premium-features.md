# API keys and premium routes

How to use a key, check what you have used, and call the premium routes.

## Plans

| Plan | Price | Limit |
|------|-------|-------|
| No key | Free | 120 requests an hour per IP on news, prices, market and archive routes; 20 on the others |
| Pro | $29 a month | 50,000 requests a day, 500 a minute |
| Enterprise | $99 a month | 500,000 requests a day, 2,000 a minute |

Keys are sold at [cryptocurrency.cv/keys](https://cryptocurrency.cv/keys). Free keys are no longer issued. The full list of anonymous limits is in [Limits and keys](index.md#limits-and-keys).

---

## Send your key

Put the key in the `X-API-Key` header. Keep it on your server: a key in a web page can be copied by anyone.

=== "Python"

    ```python
    import os

    import requests

    session = requests.Session()
    session.headers["X-API-Key"] = os.environ["CRYPTO_NEWS_API_KEY"]

    response = session.get(
        "https://cryptocurrency.cv/api/news", params={"limit": 20}, timeout=30
    )
    response.raise_for_status()
    for article in response.json()["articles"]:
        print(article["title"])
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/news?limit=20", {
      headers: { "X-API-Key": process.env.CRYPTO_NEWS_API_KEY },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const { articles } = await response.json();
    for (const { title } of articles) console.log(title);
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/news?limit=20" \
      -H "X-API-Key: $CRYPTO_NEWS_API_KEY" | jq -r '.articles[].title'
    ```

---

## Check your usage

```python
import os

import requests

response = requests.get(
    "https://cryptocurrency.cv/api/keys/usage",
    headers={"X-API-Key": os.environ["CRYPTO_NEWS_API_KEY"]},
    timeout=30,
)
if response.status_code == 401:
    raise SystemExit("The key is missing or not valid")
response.raise_for_status()
data = response.json()

print("Plan:", data["tier"]["name"])
print("Today:", data["usage"]["today"], "This month:", data["usage"]["month"])
print("Left:", data["rateLimit"]["remaining"], "of", data["rateLimit"]["limit"])
```

Every response also carries `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`.

---

## Premium routes

`/api/premium/*` needs a key. Without one the answer is `503` with the code `PAYMENTS_NOT_CONFIGURED`.

| Route | Returns | Parameters |
|-------|---------|------------|
| `GET /api/premium/market/coins` | Coin list with more detail | `limit`, `details` |
| `GET /api/premium/market/history` | Long price history | `coinId`, `range`, `currency`, `ohlc` |
| `GET /api/premium/defi/protocols` | DeFi protocols | `category`, `chain`, `chains` |
| `GET /api/premium/streams/prices` | Price stream | `coins` |
| `GET /api/premium/alerts/whales` | Large transfers | `coins`, `concentration` |

```bash
curl -s "https://cryptocurrency.cv/api/premium/market/history?coinId=bitcoin&range=1y" \
  -H "X-API-Key: $CRYPTO_NEWS_API_KEY"
```

The [API reference](../API.md) lists the other premium routes.

---

## Versioned routes

`/api/v1/*` is currently free and works without a key, with 20 requests an hour per IP.

```bash
curl -s "https://cryptocurrency.cv/api/v1/coins?per_page=5" | jq '.data[] | {name, current_price}'
curl -s "https://cryptocurrency.cv/api/v1/global" | jq '.data | {totalMarketCapFormatted, btcDominance}'
curl -s "https://cryptocurrency.cv/api/v1/news?per_page=5" | jq
```

`GET /api/v1/usage` needs a key and shows the same counters as `/api/keys/usage`.

---

## Handle the limit

A `429` answer says in `Retry-After` how many seconds to wait.

```python
import time

import requests


def get(url, **kwargs):
    for _ in range(3):
        response = requests.get(url, timeout=30, **kwargs)
        if response.status_code != 429:
            response.raise_for_status()
            return response.json()
        time.sleep(int(response.headers.get("Retry-After", 60)))
    raise RuntimeError("Still rate limited after 3 tries")


print(get("https://cryptocurrency.cv/api/market/dominance"))
```

---

## Next steps

- [Limits and keys](index.md#limits-and-keys)
- [Utility endpoints](utility-endpoints.md)
- [API reference](../API.md)
