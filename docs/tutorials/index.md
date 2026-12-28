# API tutorials

Short guides to the Free Crypto News API, one per topic. Every route, parameter and field in them comes from the current code, and the samples run as they are.

**Base URL:** `https://cryptocurrency.cv`

---

## Quick start

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/news?limit=3" | jq -r '.articles[].title'
    ```

=== "Python"

    ```python
    import requests

    response = requests.get(
        "https://cryptocurrency.cv/api/news", params={"limit": 3}, timeout=30
    )
    response.raise_for_status()

    for article in response.json()["articles"]:
        print(f"{article['title']} ({article['source']})")
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/news?limit=3");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const { articles } = await response.json();
    for (const article of articles) {
      console.log(`${article.title} (${article.source})`);
    }
    ```

JavaScript samples use `fetch` and top-level `await`: save them as `.mjs` and run them with Node.js 18 or newer.

---

## Limits and keys

| Caller | Limit |
|--------|-------|
| No key: `/api/news*`, `/api/prices*`, `/api/sources*`, `/api/market*`, `/api/archive*`, `/api/article*`, `/api/signals*`, `/api/exchanges*`, `/api/rss*`, `/api/atom*`, `/api/fear-greed`, `/api/trending`, `/api/unlocks` | 120 requests an hour per IP |
| No key: every other route | 20 requests an hour per IP (10 from a browser) |
| Pro key | 50,000 requests a day |
| Enterprise key | 500,000 requests a day |

- Without a key, `/api/news` returns at most 3 articles and `/api/prices` at most 3 coins, whatever `limit` you ask for.
- Send a key in the `X-API-Key` header. Keys are sold at [cryptocurrency.cv/keys](https://cryptocurrency.cv/keys). Free keys are no longer issued.
- Responses carry `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`. A `429` carries `Retry-After` in seconds. Wait that long: ten `429` answers within ten minutes block your address for an hour.
- AI, search and export routes also have a per-minute limit of 5 to 30 requests, for every caller.

---

## Tutorials

### News

| Tutorial | Routes |
|----------|--------|
| [News basics](news-basics.md) | `/api/news`, `/api/bitcoin`, `/api/defi`, `/api/breaking`, `/api/sources`, `/api/news/categories` |
| [Search and filtering](search-filtering.md) | `/api/search`, `/api/trending`, `/api/tags` |
| [Archive and export](archive-export.md) | `/api/archive`, `/api/export` |
| [International news](international-news.md) | `/api/news/international` |
| [Article text and AI detection](article-extraction.md) | `/api/article`, `/api/extract`, `/api/detect/ai-content` |

### AI

| Tutorial | Routes |
|----------|--------|
| [Sentiment](ai-sentiment.md) | `/api/sentiment`, `/api/fear-greed`, `/api/social/sentiment` |
| [AI features](ai-features.md) | `/api/digest`, `/api/summarize`, `/api/ask`, `/api/ai`, `/api/ai/brief`, `/api/ai/debate`, `/api/ai/counter` |

### Markets

| Tutorial | Routes |
|----------|--------|
| [Market data](market-data.md) | `/api/prices`, `/api/market/coins`, `/api/market/ohlc/[coinId]`, `/api/market/exchanges` |
| [Trading data](trading-signals.md) | `/api/signals`, `/api/arbitrage`, `/api/funding`, `/api/options`, `/api/liquidations`, `/api/whale-alerts`, `/api/orderbook` |
| [DeFi and NFT](defi-nft.md) | `/api/defi/summary`, `/api/defi/yields`, `/api/nft`, `/api/nft/collections/trending` |

### Research

| Tutorial | Routes |
|----------|--------|
| [Analytics and research](analytics-research.md) | `/api/narratives`, `/api/regulatory`, `/api/analytics/anomalies`, `/api/analytics/credibility` |
| [Social data](social-intelligence.md) | `/api/social/sentiment`, `/api/social/coins`, `/api/social/topics/trending` |

### Your coins and alerts

| Tutorial | Routes |
|----------|--------|
| [Portfolio and watchlist](portfolio-watchlist.md) | `/api/portfolio`, `/api/portfolio/performance`, `/api/watchlist` |
| [Alert rules](user-alerts.md) | `/api/alerts`, `/api/alerts/[id]` |
| [Webhook alerts](webhook-alerts.md) | `/api/alerts` with a delivery channel |
| [Real-time streams](realtime-sse.md) | `/api/sse`, `/api/news/stream`, `/api/prices/stream` |

### Running it

| Tutorial | Routes |
|----------|--------|
| [API keys and premium routes](premium-features.md) | `/api/keys/usage`, `/api/premium/*`, `/api/v1/*` |
| [Utility endpoints](utility-endpoints.md) | `/api/health`, `/api/version`, `/api/stats`, `/api/feeds`, `/api/openapi.json` |
| [Deploy on Oracle and Cloudflare](deploy-oracle-cloudflare.md) | Host your own copy |

---

## Example code

| File | What it is |
|------|------------|
| [crypto_news_sdk.py](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/python/crypto_news_sdk.py) | Python client in one file |
| [crypto-news-sdk.ts](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/typescript/crypto-news-sdk.ts) | TypeScript client in one file |
| [langchain-tool.py](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/langchain-tool.py) | LangChain tools |
| [realtime-stream.js](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/realtime-stream.js) | Server-Sent Events client |

More are listed in [examples/README.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/README.md).

---

## See also

- [API examples](../EXAMPLES.md): one short sample for each main route
- [API reference](../API.md)
- [Changelog](../CHANGELOG.md)
