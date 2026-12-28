# API examples

One short sample for each main route of the Free Crypto News API. The [tutorials](./tutorials/index.md) explain each topic in more detail, and the [API reference](./API.md) lists every route.

**Base URL:** `https://cryptocurrency.cv`. No key is needed to start.

| I want to... | Jump to |
|--------------|---------|
| Make my first call | [Quick start](#quick-start) |
| Read and search news | [News](#news) |
| Use AI features | [AI](#ai) |
| Get prices and trading data | [Market data](#market-data), [Trading data](#trading-data) |
| Follow DeFi, NFT and token events | [DeFi, NFT and events](#defi-nft-and-events) |
| Stream updates | [Real-time streams](#real-time-streams) |
| Use an SDK | [SDKs](#sdks) |
| Build a bot or an app | [Platform examples](#platform-examples) |

**Limits without a key:** 120 requests an hour per IP on news, prices, market and archive routes, and 20 on the others (10 from a browser). `/api/news` then returns at most 3 articles and `/api/prices` at most 3 coins. Keys are sold at [cryptocurrency.cv/keys](https://cryptocurrency.cv/keys) and sent as `X-API-Key`. See [Limits and keys](./tutorials/index.md#limits-and-keys).

---

## Quick start

### Python

```python
import requests

response = requests.get("https://cryptocurrency.cv/api/news", params={"limit": 3}, timeout=30)
response.raise_for_status()

for article in response.json()["articles"]:
    print(f"{article['title']} ({article['source']})")
    print(f"  {article['link']}")
```

### JavaScript

Node.js 18 or later, saved as an `.mjs` file:

```javascript
const response = await fetch("https://cryptocurrency.cv/api/news?limit=3");
if (!response.ok) throw new Error(`HTTP ${response.status}`);

const { articles } = await response.json();
for (const { title, source } of articles) console.log(`${title} (${source})`);
```

### Go

```go
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
)

func main() {
	resp, err := http.Get("https://cryptocurrency.cv/api/news?limit=3")
	if err != nil {
		log.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		log.Fatal(resp.Status)
	}

	var news struct {
		Articles []struct {
			Title  string `json:"title"`
			Source string `json:"source"`
		} `json:"articles"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&news); err != nil {
		log.Fatal(err)
	}
	for _, article := range news.Articles {
		fmt.Printf("%s (%s)\n", article.Title, article.Source)
	}
}
```

### cURL

```bash
curl -s "https://cryptocurrency.cv/api/news?limit=3" | jq -r '.articles[].title'
```

The Python samples below use this helper:

```python
import requests


def get(path, **params):
    response = requests.get(f"https://cryptocurrency.cv{path}", params=params, timeout=90)
    response.raise_for_status()
    return response.json()
```

---

## News

```python
# Latest news, by category or by source
bitcoin = get("/api/news", category="bitcoin", limit=3)["articles"]
coindesk = get("/api/news", source="coindesk", limit=3)["articles"]

# Topic feeds
btc_news = get("/api/bitcoin", limit=10)["articles"]
defi_news = get("/api/defi", limit=10)["articles"]
breaking = get("/api/breaking", limit=5)["articles"]

# Search, and the topics in the headlines
results = get("/api/search", q="ethereum etf", limit=10)["articles"]
for topic in get("/api/trending", limit=10)["trending"]:
    print(topic["topic"], topic["count"], topic["sentiment"])

# News from other languages, with English translations
for article in get("/api/news/international", language="ko", translate="true", limit=5)["articles"]:
    print(article.get("titleEnglish") or article["title"])

# The archive: September 2017 to December 2025
archive = get("/api/archive", q="etf", start_date="2024-01-01", end_date="2024-01-31", limit=10)
for article in archive["articles"]:
    print(article["title"])
```

Tutorials: [News basics](./tutorials/news-basics.md), [Search](./tutorials/search-filtering.md), [Archive](./tutorials/archive-export.md), [International](./tutorials/international-news.md), [Article text](./tutorials/article-extraction.md).

### RSS and Atom

```bash
curl -s "https://cryptocurrency.cv/api/rss?feed=bitcoin&limit=20"
curl -s "https://cryptocurrency.cv/api/atom?feed=defi&limit=20"
curl -s "https://cryptocurrency.cv/api/feeds" | jq -r '.feeds[].rss'
```

---

## AI

```python
# Market sentiment, or that of one coin
sentiment = get("/api/sentiment", asset="BTC")

# Daily digest
digest = get("/api/digest", period="24h")["digest"]
print(digest["headline"], digest["tldr"], sep="\n")

# Summaries of the latest articles
for item in get("/api/summarize", limit=3, style="brief")["summaries"]:
    print(item["title"], "-", item["summary"])

# A question, answered from recent news
answer = get("/api/ask", q="What is moving Bitcoin today?")
print(answer["answer"])
for source in answer["citations"]:
    print(" ", source["title"], source["link"])

# Market brief
print(get("/api/ai/brief", format="summary")["brief"]["executiveSummary"])
```

```bash
# Bull and bear case for a claim
curl -s -X POST "https://cryptocurrency.cv/api/ai/debate" \
  -H "Content-Type: application/json" \
  -d '{"topic": "Bitcoin will reach a new high in 2027"}' \
  | jq '.debate | {bull: .bullCase.thesis, bear: .bearCase.thesis}'

# Is this text written by AI?
curl -s -X POST "https://cryptocurrency.cv/api/detect/ai-content" \
  -H "Content-Type: application/json" \
  -d '{"text": "Bitcoin rose on Monday as investors returned to the market after a quiet weekend of trading. Analysts said that demand from funds was the main driver of the move."}' | jq
```

Without a working AI model, some routes return a simpler answer with `degradedReason`, and others answer `503`. Tutorials: [Sentiment](./tutorials/ai-sentiment.md), [AI features](./tutorials/ai-features.md).

---

## Market data

```python
# Prices (3 coins at most without a key)
prices = get("/api/prices", coins="bitcoin,ethereum")
print(prices["bitcoin"]["usd"])

# Top coins, biggest movers
for coin in get("/api/market/coins", limit=10)["coins"]:
    print(coin["name"], coin["current_price"])
gainers = get("/api/market/gainers", limit=5)["gainers"]

# Coins side by side
compared = get("/api/market/compare", coins="bitcoin,ethereum,solana")["coins"]

# Candles: a list of {timestamp, open, high, low, close}
candles = get("/api/market/ohlc/bitcoin", days=30)
print(candles[-1]["close"])

# Price history: [timestamp, price] pairs
history = get("/api/market/history/ethereum", days=90)["prices"]

# Exchanges with their 24-hour volume
for exchange in get("/api/market/exchanges", per_page=5):
    print(exchange["name"], exchange["trade_volume_24h_btc"])

# Fear & Greed Index
now = get("/api/fear-greed")["current"]
print(now["value"], now["valueClassification"])
```

Tutorial: [Market data](./tutorials/market-data.md).

---

## Trading data

```python
# Signals read from the news
for signal in get("/api/signals", ticker="BTC")["signals"]:
    print(signal["ticker"], signal["signal"], signal["confidence"])

# Price gaps between exchanges
for gap in get("/api/arbitrage", minSpread=0.5, limit=5)["data"]["opportunities"]:
    print(gap["symbol"], gap["buyExchange"], "->", gap["sellExchange"], gap["spreadPercent"])

# Funding rates of one contract
for rate in get("/api/funding", symbol="BTCUSDT")["data"]["rates"]:
    print(rate["exchange"], rate["fundingRateAnnualized"])

# Max pain of the next Bitcoin options expiry
print(get("/api/options", underlying="BTC", view="maxpain")["data"]["maxPainPrice"])

# Liquidations and large transfers
print(get("/api/liquidations")["totals"])
for alert in get("/api/whale-alerts", minValue=1_000_000, limit=5)["alerts"]:
    print(alert["symbol"], alert["amountUsd"], alert["transactionType"])

# Combined order book
book = get("/api/orderbook", symbol="BTCUSDT", depth=10)
print(book["bestBid"], book["bestAsk"])
```

Tutorial: [Trading data](./tutorials/trading-signals.md). None of this is financial advice.

---

## DeFi, NFT and events

```python
# DeFi totals, yields, layer 2 networks
print(get("/api/defi/summary")["totalTvl"])
for pool in get("/api/defi/yields", stable="true", min_tvl=10_000_000, limit=5):
    print(pool["project"], pool["symbol"], pool["chain"], pool["apy"])
for project in get("/api/l2")["topProjects"][:5]:
    print(project["name"], project["category"])

# NFT collections
for item in get("/api/nft/collections/trending", limit=5):
    print(item["collection"]["name"], item["volume24h"])

# Ethereum gas
gas = get("/api/gas")
print(gas["medium"]["gwei"], "gwei,", gas["medium"]["usd"], "USD")

# Token unlocks, airdrops, conferences and upgrades
for unlock in get("/api/unlocks", limit=5)["unlocks"]:
    print(unlock["name"], unlock["nextUnlock"]["date"], unlock["nextUnlock"]["valueUsd"])
for airdrop in get("/api/airdrops", status="active")["airdrops"]:
    print(airdrop["name"], airdrop["claimDeadline"])
for event in get("/api/events", category="conference", limit=5)["events"]:
    print(event["date"], event["title"])
```

Tutorial: [DeFi and NFT](./tutorials/defi-nft.md).

---

## Analytics, regulation and social

```python
# Themes in the headlines
for narrative in get("/api/narratives", limit=50)["narratives"]:
    print(narrative["name"], narrative["strength"], narrative["sentiment"])

# Regulation news
events = get("/api/regulatory", action="events", jurisdiction="us", days=14, limit=5)
for event in events["data"]["events"]:
    print(event["agency"], event["title"])

# Source reliability
for source in get("/api/analytics/credibility", sortBy="score")["sources"][:5]:
    print(source["source"], source["overallScore"])

# Social mentions per coin
for coin in get("/api/social/coins")[:5]:
    print(coin["symbol"], coin["mentions"], coin["sentimentLabel"])
```

Tutorials: [Analytics and research](./tutorials/analytics-research.md), [Social data](./tutorials/social-intelligence.md).

---

## Export

```bash
curl -s "https://cryptocurrency.cv/api/export?type=news&format=csv&limit=100" -o news.csv
curl -s "https://cryptocurrency.cv/api/export?type=news&format=json&limit=100" -o news.json
```

Details and limits: [Archive and export](./tutorials/archive-export.md).

---

## Portfolio, watchlist and alerts

```bash
# News and prices for your coins. Nothing is stored
curl -s "https://cryptocurrency.cv/api/portfolio?coins=btc,eth&limit=3" | jq '.portfolio[] | {query, newsCount}'

# Save a coin to your watchlist (needs a key)
curl -s -X POST "https://cryptocurrency.cv/api/watchlist" \
  -H "X-API-Key: $CRYPTO_NEWS_API_KEY" -H "Content-Type: application/json" \
  -d '{"coinId": "solana", "symbol": "SOL", "name": "Solana"}'

# Create an alert rule, then list the rules
curl -s -X POST "https://cryptocurrency.cv/api/alerts" \
  -H "Content-Type: application/json" \
  -d '{"type": "rule", "name": "BTC above 100k", "condition": {"type": "price_above", "coin": "bitcoin", "threshold": 100000}, "channels": ["websocket"]}'
curl -s "https://cryptocurrency.cv/api/alerts?action=rules" | jq '.alerts'
```

Read [Alert rules](./tutorials/user-alerts.md) before you rely on alerts: rules are public and are checked only on request. Also: [Portfolio and watchlist](./tutorials/portfolio-watchlist.md), [Webhook alerts](./tutorials/webhook-alerts.md).

---

## Real-time streams

The API streams over Server-Sent Events. In the browser:

```javascript
const news = new EventSource("https://cryptocurrency.cv/api/sse?categories=bitcoin");
news.addEventListener("news", (event) => {
  for (const { title } of JSON.parse(event.data).articles) console.log(title);
});

const prices = new EventSource(
  "https://cryptocurrency.cv/api/prices/stream?symbols=bitcoin,ethereum",
);
prices.addEventListener("price", (event) => {
  for (const { symbol, price } of JSON.parse(event.data)) console.log(symbol, price);
});
```

For Python and Node.js, see [Real-time streams](./tutorials/realtime-sse.md).

---

## Example files

Runnable files are in the repository:

| Language | Directory | Start with |
|----------|-----------|------------|
| Python | [`examples/python/`](https://github.com/nirholas/cryptocurrency.cv/tree/main/examples/python) | `news.py`, `market.py`, `ai.py` |
| JavaScript | [`examples/javascript/`](https://github.com/nirholas/cryptocurrency.cv/tree/main/examples/javascript) | `news.js`, `market.js`, `streaming.js` |
| TypeScript | [`examples/typescript/`](https://github.com/nirholas/cryptocurrency.cv/tree/main/examples/typescript) | `crypto-news-sdk.ts` |
| Go | [`examples/go/`](https://github.com/nirholas/cryptocurrency.cv/tree/main/examples/go) | `client.go` |
| cURL | [`examples/curl/`](https://github.com/nirholas/cryptocurrency.cv/tree/main/examples/curl) | `all-endpoints.sh` |

```bash
git clone https://github.com/nirholas/cryptocurrency.cv
cd cryptocurrency.cv/examples/python
pip install -r requirements.txt
python news.py
```

---

## SDKs

Only the TypeScript/JavaScript SDK is published to a package registry. The rest
install from a clone of the repository.

| SDK | Install | Docs |
|-----|---------|------|
| **TypeScript / JavaScript** | `npm install @nirholas/crypto-news` | [TS SDK](./sdks/typescript.md), [JS SDK](./sdks/javascript.md) |
| **Go** | `go get github.com/nirholas/cryptocurrency.cv/sdk/go` | [Go SDK](./sdks/go.md) |
| **Python** | `pip install ./sdk/python` from a clone (not on PyPI yet) | [Python SDK](./sdks/python.md) |
| **React** | build and `npm link` `sdk/react` from a clone (not on npm yet) | [React SDK](./sdks/react.md) |
| **PHP** | `composer install` in `sdk/php` from a clone (not on Packagist yet) | [PHP SDK](./sdks/php.md) |
| **Ruby** | `gem build fcn-sdk.gemspec` in `sdk/ruby` from a clone (not on RubyGems yet) | [Ruby SDK](./sdks/ruby.md) |
| **Rust** | git dependency on the repo (not on crates.io yet) | [Rust SDK](./sdks/rust.md) |

---

## Platform examples

| Platform | Guide |
|----------|-------|
| Discord Bot | [Build a Discord news bot →](./examples/discord.md) |
| Slack Bot | [Build a Slack news bot →](./examples/slack.md) |
| Telegram Bot | [Build a Telegram news bot →](./examples/telegram.md) |
| LangChain | [Use with LangChain agents →](./examples/langchain.md) |
| React App | [Build a React news app →](./examples/react.md) |
| Rust | [Rust integration →](./examples/rust.md) |
| C# | [C# integration →](./examples/csharp.md) |
| Kotlin | [Kotlin integration →](./examples/kotlin.md) |
| Swift | [Swift integration →](./examples/swift.md) |
| AI Platforms | [AI platform integrations →](./examples/ai-platforms.md) |

---

## Errors and limits

- `429`: you reached a limit. `Retry-After` says how many seconds to wait.
- `503`: a data or AI provider did not answer, or the route needs a key. The body's `error` says which.

### Python

```python
import time

import requests


def fetch_news(tries=3):
    for attempt in range(tries):
        try:
            response = requests.get(
                "https://cryptocurrency.cv/api/news", params={"limit": 3}, timeout=30
            )
        except requests.ConnectionError:
            time.sleep(2**attempt)
            continue
        if response.status_code == 429:
            time.sleep(int(response.headers.get("Retry-After", 60)))
            continue
        response.raise_for_status()
        return response.json()["articles"]
    raise RuntimeError("No answer after several tries")


print(len(fetch_news()), "articles")
```

### JavaScript

```javascript
async function fetchNews(tries = 3) {
  for (let attempt = 0; attempt < tries; attempt++) {
    const response = await fetch("https://cryptocurrency.cv/api/news?limit=3");
    if (response.status === 429) {
      const seconds = Number(response.headers.get("Retry-After") ?? 60);
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      continue;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()).articles;
  }
  throw new Error("Still rate limited");
}

console.log((await fetchNews()).length, "articles");
```

---

## Help

- [API reference](./API.md)
- [Tutorials](./tutorials/index.md)
- [GitHub Discussions](https://github.com/nirholas/cryptocurrency.cv/discussions)
- [Report an issue](https://github.com/nirholas/cryptocurrency.cv/issues)
