# API Endpoints

> The main routes of the API, grouped by area. The complete list, with response examples, is [docs/API.md](../API.md) and the machine-readable [`/api/openapi.json`](https://cryptocurrency.cv/api/openapi.json).

- **Base URL:** `https://cryptocurrency.cv`
- **Limits without a key, per IP:** 120 requests an hour on news, prices, sources, market, coins, archive, articles, exchanges, RSS and Atom, `/api/global`, `/api/defi`, `/api/fear-greed`, `/api/trending` and `/api/unlocks`; 20 an hour (10 for browsers) on the other routes. `/api/news` returns at most 3 articles and `/api/prices` at most 3 coins.
- **Keys:** send `X-API-Key`. Keys are sold at [cryptocurrency.cv/keys](https://cryptocurrency.cv/keys).
- **Paid:** AI answers, sentiment, signals, bulk exports, archive searches older than 30 days and `/api/premium/*` cost from $0.01 per request, with x402 or a key. See [X402.md](../X402.md).

An empty parameter column means the route takes no query parameters or none worth listing.

## News

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `GET /api/news` | Latest news from every source. | `limit`, `page`, `per_page`, `source`, `sources=homepage`, `category`, `quality`, `contentType`, `from`, `to`, `sort=impact`, `lang` |
| `GET /api/search` | Search recent headlines and descriptions. There is no date or source filter: use `/api/archive` for past dates. | `q` (required), `limit` (1-100, default 10), `type` (news\|coins\|all), `lang`, `semantic=true` (rank by meaning) |
| `POST /api/search/semantic` | Ranks articles you send by meaning. JSON body: `query` (required), `articles` (required array of articles), `topK` (default 10). To search this site's news by meaning use `GET /api/search?q=...&semantic=true`. | |
| `GET /api/bitcoin` | Bitcoin-specific news. | `limit` (default 10), `lang` |
| `GET /api/defi` | DeFi news: yield farming, DEXs, lending protocols, hacks. | `limit` (default 10), `lang` |
| `GET /api/breaking` | Articles from the last 2 hours. | `limit` (1-50, default 10), `priority` (high\|critical), `lang` |
| `GET /api/trending` | Trending keywords and topics across all sources. | `limit`, `hours` |
| `GET /api/sources` | All 300+ news sources with status, RSS URL, language. Returns `sources[]`, `totalActive`. | `category`, `status`, `tier`, `search`, `page`, `limit` |
| `GET /api/news/categories` | List of available news categories with article counts. | |
| `GET /api/news/international` | International / non-English news feed. | `language`, `region`, `translate=true`, `limit`, `sources` |
| `GET /api/narratives` | Currently trending market narratives. | `limit`, `emerging=true` |
| `GET /api/tags` | List of tags with article counts. | `category`, `sort`, `slug` |
| `GET /api/tags/[slug]` | News articles for a specific tag. | |

## AI and analysis

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `POST /api/ai` | Analyses an article. JSON body: `action` (summarize, sentiment, facts, factcheck, questions, categorize, translate), `title`, `content`, `options`. | |
| `GET /api/ask` | Natural language Q&A about crypto news. | `q` (required), `stream` |
| `GET /api/ai/research` | Deep multi-source research on a topic. | `topic` (required), `mode`, `compare`, `contrarian` |
| `GET /api/ai/narratives` | Emerging market narratives detected from news patterns. | `predict` |
| `GET /api/ai/brief` | AI-generated short briefing / digest of recent news. | `date` (YYYY-MM-DD), `format` |
| `POST /api/ai/debate` | Bull and bear case for a topic. JSON body: `topic` (string) or `article` (`{title, content}`). GET returns usage. | |
| `POST /api/ai/counter` | Counter-arguments to a claim. JSON body: `claim` (required), `context`. GET returns usage. | |
| `GET /api/ai/digest` | Daily AI digest summary. | `topic`, `coins`, `limit` |
| `GET /api/ai/flash-briefing` | Short AI flash briefing (smart speaker / widget compatible). | `stories` |
| `GET /api/ai/correlation` | News that coincided with price moves. | |
| `GET /api/ai/cross-lingual` | Stories that Asian or European sources published before English ones. | |
| `GET, POST /api/ai/entities` | Named entities in a text. POST takes the same fields as JSON. | `text` (required), `types` |
| `GET /api/ai/explain` | Plain-English explanation of a crypto concept or headline. | `topic` (required), `includePrice=true` |
| `POST /api/ai/social` | Turns an article into a thread and a LinkedIn post. JSON body: `url`, or `title` and `content`. GET returns usage. | |
| `GET, POST /api/ai/synthesize` | Groups articles about the same story into one account. POST body: `articles` (array). | `limit`, `threshold` |
| `GET, POST /api/ai/oracle` | Answers a question from current news. POST body: `query` (required), `history`. | `q` (required) |
| `POST /api/ai/portfolio-news` | News scored against your holdings. JSON body: `holdings` (`[{symbol, name, allocation}]`). GET answers for a demo portfolio. | |
| `POST /api/ai/relationships` | Relationships between the entities in a text. JSON body: `text` (required). | |
| `GET, POST /api/ai/source-quality` | Credibility of sources. POST body: `title`, `source` (required), `description`, `content`. | `source`, `category`, `clickbait` |
| `POST /api/ai/blog-generator` | Drafts blog posts from the past week of news. GET returns usage. | `topics`, `days` |
| `GET, POST /api/ai/summarize` | Summary of a text or URL. POST takes the same fields as JSON. | `text` or `url`, `type` |
| `POST /api/ai/summarize/stream` | Streaming summary (SSE). JSON body: `text` (required), `type`. | |
| `GET /api/ai-anchor` | Read-aloud news script (POST with action "preview"). No video generation. | `action` |
| `GET /api/summarize` | Summaries of the latest articles. | `limit`, `source`, `style` |
| `POST /api/classify` | Classifies an event by type. JSON body: `title` and `content` (both required). GET returns usage. | |
| `GET /api/factcheck` | Fact-checks claims found in the latest headlines. | `limit`, `type`, `confidence` |
| `POST /api/claims` | Extracts the claims an article makes. JSON body: `title` and `content` (both required). GET returns usage. | |
| `GET /api/entities` | Entity extraction across recent news. | `type`, `min_mentions`, `limit` |
| `GET /api/relationships` | Entity relationship graph from news. | `action`, `actor_type`, `sentiment`, `limit` |
| `GET /api/clickbait` | Clickbait detection for news headlines. | `limit`, `threshold` |
| `POST /api/detect/ai-content` | Estimates whether a text is AI-written. JSON body: `text` or `texts` (array), `quick`. GET returns usage. | |
| `GET /api/compare` | Compare two assets or topics by news coverage and sentiment. | `coins` (comma-separated) |
| `GET /api/coverage-gap` | Detect under-covered stories in the crypto news cycle. | `action`, `period`, `severity`, `topic` |
| `POST /api/translate` | Translates text. JSON body: `text` or `texts` (array), `targetLocale` (for example `es`), `context`. GET lists the languages. | |
| `GET, POST /api/i18n/translate` | Translates interface text. POST takes the same fields as JSON. | `text`, `from`, `to`, `locale` |
| `GET /api/extract` | Reads the text and metadata of an article. | `url` (required) |
| `POST /api/news/extract` | Reads the metadata of an article. JSON body: `url` (required). | |
| `GET /api/analyze` | Latest news with topic and sentiment labels. | `limit`, `topic`, `sentiment` |

## Predictions

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `GET /api/predictions` | Predictions recorded by users, with their outcomes. | `view`, `asset`, `q`, `timeframe`, `status`, `limit` |
| `GET /api/predictions/history` | AI predictions and their outcomes. | |

## Questions over the news (RAG)

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `GET, POST /api/rag` | Answers a question from the news archive, as `POST /api/rag/ask`. GET reports status and capabilities. | |
| `POST /api/rag/ask` | Answers a question with cited archive articles. JSON body: `query` (required), `options` (`limit`, `similarityThreshold`, `conversationId`). | |
| `POST /api/rag/search` | Search over archived articles by meaning. JSON body: `query` (required), `topK` (default 10), `similarityThreshold`, `dateRange` (`{startDate, endDate}`), `currencies`. | |
| `POST /api/rag/stream` | Streaming answer (SSE). JSON body: `query` (required), `conversationId`, `options`. | |
| `GET /api/rag/summary/[crypto]` | AI summary for a specific cryptocurrency using RAG over recent news. | `days` |
| `POST /api/rag/timeline` | Timeline of a topic or asset. JSON body: `topic` (required), `startDate`, `endDate`, `granularity` (day\|week\|month), `maxEvents`. | |
| `GET /api/rag/stats` | RAG index statistics (article count, last update, coverage). | |
| `GET /api/rag/metrics` | RAG quality metrics (recall, precision). | `period` |
| `GET /api/rag/similar/[id]` | Articles similar to a given article ID. | `topK` |
| `POST /api/rag/batch` | Several questions in one request. JSON body: `queries` (array of 1-10 questions). | |
| `GET, POST /api/rag/eval` | GET describes the evaluation; POST runs one. | |
| `GET, POST /api/rag/feedback` | POST records feedback on an answer (`queryId` required); GET returns statistics. | `all`, `variant`, `compare`, `includeNegatives`, `limit` |
| `GET, POST, DELETE /api/rag/personalization` | Preferences for answers. GET and DELETE take `userId`; POST updates them. | |

## Market data

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `GET /api/market/coins` | Full coin list with prices, market caps, 24h changes. | `limit` (1-250, default 100), `type` (top\|list) |
| `GET /api/market/history/[coinId]` | Historical OHLCV for a coin. | `days`, `interval` |
| `GET /api/market/ohlc/[coinId]` | OHLC candle data for a coin. | `days` |
| `GET /api/market/snapshot/[coinId]` | Market data for a coin on a past date. | `date` (required) |
| `GET /api/market/tickers/[coinId]` | Exchange tickers for a coin. | `page` |
| `GET /api/market/exchanges` | Exchange list with volume and trust score. | `page`, `per_page` |
| `GET /api/market/exchanges/[id]` | Single exchange details. | |
| `GET /api/market/defi` | DeFi protocol stats: TVL, APY, protocol counts. | |
| `GET /api/market/derivatives` | Futures and perpetual tickers. | |
| `GET /api/market/orderbook` | Aggregated order book data. | `symbol`, `exchanges`, `depth`, `action`, `limit` |
| `GET /api/market/categories` | Market categories (Layer 1, DeFi, NFT, etc.) with metrics. | |
| `GET /api/market/categories/[id]` | Coins in a specific market category. | `page`, `per_page` |
| `GET /api/market/compare` | Side-by-side comparison of multiple coins. | `ids` or `coins` (comma-separated) |
| `GET /api/market/social/[coinId]` | Social stats for a coin (Twitter followers, Reddit subscribers, etc.) | `type` |
| `GET /api/market/search` | Search coins by name/symbol. | `q` (required) |
| `GET /api/sentiment` | Sentiment of recent news, per article and for the market. There is no time window parameter. | `asset` (ticker such as BTC), `limit` (headlines to read) |
| `GET /api/fear-greed` | Crypto Fear & Greed index: `current`, `historical[]`, `trend` and `breakdown`. | `days` of history (1-365, default 30) |
| `GET /api/global` | Total market cap, volume and dominance. | |
| `GET /api/exchange-rates` | Cryptocurrency exchange rates. | |
| `GET /api/ohlc` | OHLC data (generic endpoint). | `coin` (or `coinId`), `days` |
| `GET /api/prices` | Current prices for requested assets. | `coins` (comma-separated ids, for example `bitcoin,ethereum`; without a key at most 3) |
| `GET /api/gas` | Current Ethereum gas prices. | |
| `GET /api/funding` | Futures funding rates. | `symbol`, `exchange`, `minSpread`, `limit`, `history`, `historyExchange` |
| `GET /api/yields` | DeFi yield rates. | `chain`, `limit` |
| `GET /api/derivatives` | Futures and perpetual contract data. | |
| `GET /api/flows` | Exchange flows, with an AI reading of the data. | `coin` |
| `GET /api/unlocks` | Token unlock schedule and upcoming unlocks. | `project`, `days`, `limit`, `calendar`, `minValueUsd` |
| `GET /api/arbitrage` | Cross-exchange arbitrage opportunities. | `symbol`, `exchange`, `minSpread`, `minProfit`, `limit`, `includeTriangular`, `prices` |
| `GET /api/orderbook` | Aggregated order book. | `symbol`, `exchanges`, `depth`, `market`, `view`, `orderSize`, `side` |
| `GET /api/backtest` | Fear & Greed strategy backtest on real price history. `action=strategies` lists the strategies, `action=performance` gives the results over the last year. Strategies without historical data answer 422. | `strategy`, `asset`, `start`, `end`, `capital` |

## More market, DeFi and data routes

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `GET /api/stories` | Articles grouped by story. | `category`, `confidence`, `threshold`, `limit` |
| `GET /api/market/movers` | Biggest gainers and losers. | `timeframe`, `limit` |
| `GET /api/market/dominance` | Share of each coin in the total market cap. | |
| `GET /api/defi/summary` | TVL, top protocols, yields, stablecoins and volumes. | |
| `GET /api/defi/yields` | Yield pools. | `chain`, `project`, `type`, `stable`, `min_apy`, `max_apy`, `min_tvl`, `limit` |
| `GET /api/defi/protocol-health` | Risk score of a protocol, rankings and past incidents. | `action` (health\|ranking\|incidents\|search\|list\|categories), `protocol`, `category`, `chain`, `q`, `limit` |
| `GET /api/stablecoins` | Stablecoin supply. | `chains`, `limit` |
| `GET /api/dex-volumes` | Trading volume of decentralised exchanges. | `chain`, `top` |
| `GET /api/l2` | Layer 2 networks by TVL. | |
| `GET /api/events` | Calendar of crypto events. | `category`, `importance`, `days`, `includePast`, `limit` |
| `GET /api/macro` | Macro-economic indicators. | |
| `GET /api/vector-search` | Search by meaning. | `q`, `topK`, `minScore`, `sources`, `categories`, `dateStart`, `dateEnd` |
| `GET /api/export` | Download of news, market, prediction or social data. | `type`, `format` (json\|csv\|ndjson\|parquet\|sqlite), `from`, `to`, `limit` (at most 10000), `download=true` |
| `GET /api/glossary` | Definitions of crypto terms. | `q`, `category`, `limit` |
| `GET /api/stats` | Articles per source, hour and category. | |
| `GET /api/sources/health` | Last result of every feed. | `category`, `status`, `summary` |
| `GET /api/news/stream`, `/api/prices/stream`, `/api/market/stream` | Event streams. See [Real-time](../REALTIME.md). | `categories`; `symbols` (coin ids) |
| `GET /api/version` | Commit and build time of the running site. | |

## Social and on-chain

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `GET /api/social` | Social mentions aggregation. | `platform`, `symbols`, `view`, `limit`, `format` |
| `GET /api/social/x/sentiment` | X (Twitter) sentiment for crypto assets. | `list`, `tweets` |
| `GET /api/social/x/lists` | Curated X lists for crypto topics. | |
| `GET /api/social/trending-narratives` | Trending narratives across social platforms. | |
| `GET /api/social/influencer-score` | Influencer credibility scoring. | `handle`, `platform`, `min_score` |
| `GET /api/social/monitor` | Real-time social monitoring. | `platform`, `channel`, `coin`, `since`, `limit` |
| `GET /api/social/discord` | Discord community sentiment. | `channel_id` or `guild_id` (required), `ticker`, `keyword`, `limit` |
| `GET /api/influencers` | Top news and social influencers for crypto. | `platform`, `ticker`, `sortBy`, `minCalls`, `limit`, `view` |
| `GET /api/onchain/events` | On-chain events correlated with news. | `chain`, `type`, `min_value`, `limit`, `min_confidence` |
| `GET /api/onchain/correlate` | Unusual on-chain events and the news that matches them. | |
| `GET /api/whale-alerts` | Large Bitcoin and Ethereum transfers, with addresses. | `blockchain` (bitcoin\|ethereum\|all), `minValue` (USD, default 100000), `limit` |
| `GET /api/whale-alerts/context` | AI-generated context for whale transactions. | `coin`, `amount`, `amountUsd`, `type` (all required), `from`, `to` |
| `GET /api/whales` | Large Bitcoin and Ethereum transfers, in a short form. | `coin` (BTC\|ETH), `min_usd` (default 1000000), `limit` (default 10, at most 100) |
| `GET /api/liquidations` | Liquidation data: long/short liquidations by exchange and asset. | |
| `GET /api/nostr` | Relays, feed and NIP-05 data for Nostr. | `action`, `limit` |

## Signals and oracle

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `GET /api/signals` | Trading signals derived from news sentiment and on-chain data. | `ticker`, `min_confidence`, `limit` (headlines read) |
| `GET /api/signals/narrative` | Narrative-based trading signals. | `signals` |
| `POST /api/oracle` | Answers a question from news and market data. JSON body: `query` (required), `sessionId`, `options`. GET returns status. | |
| `GET /api/oracle/chainlink` | Sentiment data in the format of a Chainlink external adapter. | `format` (standard\|packed\|abi) |

## Analytics

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `GET /api/analytics/anomalies` | Anomaly detection in news volume and sentiment. | `hours`, `severity` |
| `GET /api/analytics/causality` | Estimated effect of news events on the market. | `eventId`, `type`, `asset`, `limit` |
| `GET /api/analytics/credibility` | Source credibility scoring at scale. | `source`, `sortBy` |
| `GET /api/analytics/forensics` | News forensics: manipulation detection, astroturfing signals. | `action`, `source`, `article` |
| `GET /api/analytics/headlines` | Headline analysis and pattern detection. | `hours`, `changesOnly` |
| `GET /api/analytics/influencers` | Top news influencers by topic. | `platform`, `category`, `sort`, `min_credibility`, `limit` |
| `GET /api/analytics/news-onchain` | Cross-correlation of news events with on-chain activity. | `hours` |
| `GET /api/analytics/gaps` | Gap analysis in news coverage. | |
| `GET /api/analytics/usage` | API usage analytics. | `days` |

## Portfolio

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `GET /api/portfolio` | Portfolio news feed. | `coins` (required, comma-separated), `limit`, `prices` |
| `POST /api/portfolio/performance` | Performance of a set of holdings. JSON body: `holdings` (required array), `timeframe` (default `30d`). | |
| `GET /api/portfolio/tax` | Tax report for a portfolio. POST generates it. | `portfolio_id`, `jurisdiction`, `method`, `format`, `year` |
| `POST /api/portfolio/tax-report` | Gains and losses from your transactions. JSON body: `transactions` (required array), `year`, `method` (default `fifo`). | |

## Trading

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `GET /api/trading/arbitrage` | Cross-exchange arbitrage opportunities. | `symbol`, `exchange`, `type`, `minSpread`, `minProfit`, `sortBy`, `limit`, `view` |
| `GET /api/trading/options` | Options market data. | `underlying`, `expiry`, `view`, `minPremium`, `limit`, `unusual`, `blocks` |
| `GET /api/trading/orderbook` | Order book data. | `symbol` (required), `exchanges`, `depth`, `market`, `view`, `side`, `size` |

## Archive

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `GET /api/archive` | Historical news, September 2017 onward. A missing date defaults to a 30-day window. `stats=true`, `index=true`, `trending=true` and `market=YYYY-MM` are described in [Historical Archive](archive.md). | `start_date` and `end_date` (YYYY-MM-DD), `ticker`, `q`, `source`, `sentiment` (positive\|negative\|neutral), `tags`, `lang`, `format` (full\|simple\|minimal), `limit` (at most 200), `offset` |
| `GET /api/archive/v2` | Redirects to `/api/archive`. | |
| `GET /api/archive/ipfs` | Articles pinned to IPFS since the last restart. | `action`, `cid`, `storage`, `type`, `limit` |
| `GET /api/archive/status` | Size and health of the archive. | |

## Regulation and research

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `GET /api/regulatory` | Regulatory news and enforcement actions. | `action`, `jurisdiction`, `agency`, `impact`, `days`, `limit`, `offset`, `actionType`, `sector` |
| `GET /api/academic` | Registration of institutions and research projects. Registrations are kept in memory only. | `action` |

## Alerts, digests and lists

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `GET /api/alerts` | Alert rules. POST, PATCH and DELETE change them. See [Real-time](../REALTIME.md). | `action`, `alertId`, `id`, `limit` |
| `GET /api/alerts/[id]` | One alert rule. | |
| `GET /api/digest` | News digest. | `period` (24h\|12h\|6h), `format` |
| `POST /api/newsletter/subscribe` | Subscribes an address to the newsletter. JSON body: `email` (required), `newsletters`. | |
| `GET /api/watchlist` | A watchlist. POST, PUT and DELETE change it. | `check`, `prices=true` |
| `GET /api/origins` | Article origin tracking. | `q`, `source_type`, `limit` |

## Feeds and streams

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `GET /api/rss` | RSS 2.0 feed. | `feed` (a slug from `/api/feeds`, default `all`), `limit` |
| `GET /api/atom` | Atom 1.0 feed. | `feed` (a slug from `/api/feeds`, default `all`), `limit` |
| `GET /api/opml` | OPML export of all RSS sources. | |
| `GET /api/sse` | Server-Sent Events: `new EventSource("/api/sse")`. See [Real-time](../REALTIME.md). | `sources`, `categories`, `breaking=true` |
| `POST /api/alexa` | Endpoint for an Alexa skill. | |

## API metadata and /api/v1

| Endpoint | Description | Query parameters |
| --- | --- | --- |
| `GET /api/openapi.json` | Machine-readable OpenAPI 3.1 specification. | |
| `GET /api/docs` | Interactive documentation. | |
| `GET /api/health` | API health check. Returns `{ "status": "healthy" \| "degraded", "version", "uptime", "checks" }`. `degraded` means the news feeds are stale or failing, or no market data provider is reachable. | |
| `GET /api/v1` | Index of the v1 routes. | |
| `GET /api/v1/coins` | Coin list. | `page`, `per_page`, `order`, `ids`, `sparkline` |
| `GET /api/v1/market-data` | Market data endpoint. | |
| `GET /api/v1/search` | Search endpoint. | `q` (required) |
| `GET /api/v1/trending` | Trending endpoint. | |
| `GET /api/v1/defi` | DeFi endpoint. | `chain`, `category`, `limit` |
| `GET /api/v1/global` | Global market stats. | |
| `GET /api/v1/gas` | Gas prices. | `network` |
| `GET /api/v1/exchanges` | Exchange list. | `page`, `per_page` |
| `GET /api/v1/export` | Data export. | `type`, `format`, `limit` |
| `GET /api/v1/assets` | Asset list. | `id`, `limit` |
| `GET /api/v1/assets/[assetId]/history` | Asset price history. | `interval` |
| `GET /api/v1/coin/[coinId]` | Single coin data. | |
| `GET /api/v1/historical/[coinId]` | Historical coin data. | `days`, `interval` |
| `GET /api/v1/alerts` | Alerts. | |
| `GET /api/v1/usage` | Usage stats. | |

## Premium

These need an API key, or an x402 payment once payments are switched on. Prices and body fields: [PREMIUM.md](../PREMIUM.md).

| Endpoint | Description |
| --- | --- |
| `POST /api/premium/ai/analyze` | Deep AI analysis |
| `GET /api/premium/ai/compare` | Multi-asset AI comparison |
| `GET /api/premium/ai/sentiment` | Premium sentiment with finer granularity |
| `GET /api/premium/ai/signals` | Premium trading signals |
| `GET /api/premium/ai/summary` | Premium AI summaries |
| `POST /api/premium/alerts/custom` | Custom alert rules |
| `GET /api/premium/alerts/whales` | Premium whale alerts |
| `POST /api/premium/analytics/screener` | News-based screener |
| `GET /api/premium/defi/protocols` | Premium DeFi protocol data |
| `GET /api/premium/market/coins` | Premium coin data |
| `GET /api/premium/market/history` | Premium price history |
| `POST /api/premium/portfolio/analytics` | Portfolio analytics |
| `GET /api/premium/screener/advanced` | Advanced screener |
| `GET /api/premium/smart-money` | Smart money tracking |
| `GET /api/premium/streams/prices` | Real-time price streams |
| `GET /api/premium/whales/alerts` | Newest large BTC and ETH transfers, for polling |
| `GET /api/premium/whales/transactions` | Whale transaction details |

## News response

```json
{
  "articles": [
    {
      "title": "Bitcoin rises after ETF inflows",
      "link": "https://...",
      "description": "...",
      "pubDate": "2026-12-01T12:00:00Z",
      "source": "CoinDesk",
      "sourceKey": "coindesk",
      "category": "bitcoin",
      "timeAgo": "2h ago"
    }
  ],
  "totalCount": 150,
  "fetchedAt": "2026-12-01T14:30:00Z"
}
```

News articles carry no sentiment: `/api/sentiment` and `/api/analyze` add it.

## AI examples

The AI routes need at least one AI provider key on the server. When you host your own copy, set one of the keys in [Self-Hosting](self-hosting.md#environment-variables).

```bash
# Summaries of the latest articles
curl "https://cryptocurrency.cv/api/summarize?limit=5&style=bullet"

# Ask a question about the news
curl "https://cryptocurrency.cv/api/ask?q=What%20is%20happening%20with%20Bitcoin"

# Sentiment for one asset
curl "https://cryptocurrency.cv/api/sentiment?asset=BTC"

# Bull and bear case
curl -X POST https://cryptocurrency.cv/api/ai/debate \
  -H "Content-Type: application/json" \
  -d '{"topic": "Bitcoin above 100,000 dollars"}'

# Answer with cited archive articles
curl -X POST https://cryptocurrency.cv/api/rag/ask \
  -H "Content-Type: application/json" \
  -d '{"query": "Why did Bitcoin fall in May 2022?"}'
```

More examples: [AI Features](../AI-FEATURES.md) and the [tutorials](../tutorials/index.md).
