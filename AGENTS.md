# cryptocurrency.cv (Free Crypto News) - AI Agent Integration Guide

> Free, real-time cryptocurrency news API aggregating 300+ sources. The anonymous tier needs no API key (fair-use rate limits, see Rate Limits).
> REST JSON, RSS/Atom, WebSocket, AI analysis, MCP server, ChatGPT plugin.
> Source-available (all rights reserved); the hosted API at https://cryptocurrency.cv is free to use. See LICENSE for the code terms. https://cryptocurrency.cv

---

## Quick Start for Agents

```bash
# Latest news (no auth needed)
curl https://cryptocurrency.cv/api/news

# Search
curl "https://cryptocurrency.cv/api/search?q=bitcoin+ETF"

# AI briefing
curl https://cryptocurrency.cv/api/ai/brief

# Sentiment
curl "https://cryptocurrency.cv/api/sentiment?asset=BTC"
```

---

## Discovery Endpoints

| Endpoint | URL | Purpose |
|----------|-----|---------|
| **LLM docs (compact)** | https://cryptocurrency.cv/llms.txt | Concise API reference for LLMs |
| **LLM docs (full)** | https://cryptocurrency.cv/llms-full.txt | Complete inline reference with schemas |
| **OpenAPI 3.1 spec** | https://cryptocurrency.cv/api/openapi.json | Machine-readable API specification |
| **ChatGPT plugin** | https://cryptocurrency.cv/.well-known/ai-plugin.json | OpenAI plugin manifest |
| **Agent card** | https://cryptocurrency.cv/.well-known/agent.json | Standard agent discovery metadata |
| **AI permissions** | https://cryptocurrency.cv/ai.txt | AI crawling/training permissions |
| **x402 discovery** | https://cryptocurrency.cv/.well-known/x402 | Autonomous payment endpoints |
| **Health check** | https://cryptocurrency.cv/api/health | API status and uptime |

---

## MCP Server (Model Context Protocol)

Two ways to use the MCP server (69 tools on the hosted endpoint, 59 in the local stdio server; the local list is in [mcp/README.md](mcp/README.md)):

**Hosted, zero install.** A Streamable-HTTP endpoint runs at `https://cryptocurrency.cv/api/mcp`. Any client that speaks Streamable HTTP can use it. In Claude Desktop add it under Settings, Connectors; in Cursor use `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "crypto-news": {
      "url": "https://cryptocurrency.cv/api/mcp"
    }
  }
}
```

```bash
claude mcp add --transport http crypto-news https://cryptocurrency.cv/api/mcp
```

**Local stdio server** (npm package `@nirholas/free-crypto-news-mcp`, source in [mcp/](mcp/)):

```json
{
  "mcpServers": {
    "crypto-news": {
      "command": "npx",
      "args": ["-y", "@nirholas/free-crypto-news-mcp"]
    }
  }
}
```

From a checkout instead: `git clone https://github.com/nirholas/cryptocurrency.cv.git && cd cryptocurrency.cv/mcp && npm install && npm run build && node dist/index.js`.

Hosted tools include:

| Tool | Description |
|------|-------------|
| `get_crypto_news` | Latest news from 300+ sources (category, limit, ticker) |
| `search_crypto_news` | Search recent news |
| `get_bitcoin_news` | Bitcoin-specific news |
| `get_defi_news` | DeFi protocol news |
| `get_breaking_news` | Articles from last 2 hours |
| `get_crypto_prices` | Prices, market caps, 24h change |
| `get_fear_greed_index` | Crypto Fear & Greed Index |
| `get_gas_prices` | Ethereum gas prices |
| `get_regulatory_news` | Regulatory and legal updates |
| `get_whale_alerts` | Large on-chain transactions |
| `get_funding_rates` | Perpetual futures funding rates |
| `get_liquidations` | Recent liquidation events |
| `get_defi_yields` | DeFi protocol yield rates |
| `get_ai_market_brief` | AI-generated market summary |
| `compare_coins` | Compare multiple coins |
| `get_exchange_flows` | Exchange inflow/outflow data |
| `get_token_unlocks` | Upcoming token unlock schedules |
| `get_social_sentiment` | Social media sentiment for a coin |
| `get_trending_topics` | Trending keywords and topics |

The table lists a selection of the hosted endpoint's tools. All tools are annotated with `readOnlyHint: true`, so no confirmation prompts are needed.

---

## ChatGPT Plugin

Manifest: `https://cryptocurrency.cv/.well-known/ai-plugin.json`
OpenAPI: `https://cryptocurrency.cv/api/openapi.json`

ChatGPT itself connects through the MCP server: see [docs/integrations/chatgpt.md](docs/integrations/chatgpt.md).

### Available Actions

| Action | Endpoint | Description |
|--------|----------|-------------|
| `getLatestNews` | `GET /api/news` | Latest crypto news |
| `searchNews` | `GET /api/search` | Search by keywords |
| `getDefiNews` | `GET /api/defi` | DeFi-specific news |
| `getBitcoinNews` | `GET /api/bitcoin` | Bitcoin-specific news |
| `getBreakingNews` | `GET /api/breaking` | Last 2 hours |
| `getSources` | `GET /api/sources` | All 300+ sources |

---

## Core API Endpoints

### News

| Endpoint | Description |
|----------|-------------|
| `GET /api/news` | Latest articles (limit, source, page, category, lang) |
| `GET /api/search?q={query}` | Full-text search |
| `GET /api/search?q={query}&semantic=true` | Search by meaning |
| `GET /api/bitcoin` | Bitcoin news |
| `GET /api/defi` | DeFi news |
| `GET /api/breaking` | Last 2 hours |
| `GET /api/trending` | Trending keywords |
| `GET /api/sources` | All sources with status |
| `GET /api/rss` | RSS 2.0 feed |
| `GET /api/atom` | Atom 1.0 feed |

### AI & Intelligence

| Endpoint | Description |
|----------|-------------|
| `POST /api/ai` | Summarize, sentiment, facts, factcheck, translate |
| `GET /api/ask?q={question}` | Natural language Q&A |
| `GET /api/ai/brief` | AI market briefing |
| `GET /api/ai/research?topic={topic}` | Deep research mode |
| `GET /api/ai/narratives` | Emerging market narratives |
| `GET /api/ai/synthesize` | Multi-article synthesis |
| `GET /api/ai/explain?topic={topic}` | Plain-English explainer |
| `GET /api/ai/correlation` | News-price correlation |
| `POST /api/rag/ask` | RAG-powered Q&A, body `{"query": "..."}` |
| `POST /api/rag/search` | Archive search by meaning, body `{"query": "...", "topK": 10}` |
| `POST /api/rag/stream` | Streaming RAG (SSE), body `{"query": "..."}` |

### Market Data

| Endpoint | Description |
|----------|-------------|
| `GET /api/market/coins` | Full coin list with prices |
| `GET /api/sentiment?asset={ticker}` | AI sentiment analysis |
| `GET /api/fear-greed` | Fear & Greed Index |
| `GET /api/prices?coins={list}` | Current prices |
| `GET /api/gas` | Ethereum gas prices |
| `GET /api/whale-alerts` | Large transactions |
| `GET /api/liquidations` | Liquidation data |
| `GET /api/funding` | Futures funding rates |
| `GET /api/yields` | DeFi yield rates |

### Archive & Historical

| Endpoint | Description |
|----------|-------------|
| `GET /api/archive?start_date={YYYY-MM-DD}&end_date={YYYY-MM-DD}` | Historical news by date (from September 2017) |
| `GET /api/archive/v2` | Enhanced archive with filtering |
| `GET /api/predictions` | AI market predictions |
| `GET /api/predictions/history` | Historical predictions with outcomes |

---

## SDKs

```typescript
// TypeScript / JavaScript: npm install @nirholas/crypto-news
import { CryptoNews } from '@nirholas/crypto-news';
const client = new CryptoNews();
const news = await client.getLatest(10);
```

```python
# Python: copy sdk/python/crypto_news.py into your project (no PyPI package)
from crypto_news import CryptoNews
client = CryptoNews()
news = client.get_latest(limit=10)
```

```tsx
// React hook: copy sdk/react/src/index.tsx into your project as crypto-news.tsx (no npm package)
import { useCryptoNews } from './crypto-news';
const { articles, loading } = useCryptoNews({ limit: 10 });
```

---

## LangChain Integration

```python
from langchain.tools import Tool
import requests

API = "https://cryptocurrency.cv"

tools = [
    Tool(name="CryptoNews", description="Latest crypto headlines",
         func=lambda _: requests.get(f"{API}/api/news").json()),
    Tool(name="SearchCryptoNews", description="Search crypto news by keyword",
         func=lambda q: requests.get(f"{API}/api/search", params={"q": q}).json()),
    Tool(name="FearGreedIndex", description="Crypto Fear & Greed Index",
         func=lambda _: requests.get(f"{API}/api/fear-greed").json()),
]
```

---

## Agent-to-Agent (A2A) Compatibility

Compatible with Google A2A protocol, OpenAI function calling, Anthropic tool use,
LangChain agents, AutoGPT, CrewAI, and Swarm multi-agent orchestration.

```json
{
  "agent": {
    "name": "Free Crypto News",
    "description": "Real-time crypto news from 300+ sources",
    "capabilities": ["news", "search", "market_data", "sentiment", "ai_analysis", "rag"],
    "endpoints": {
      "discovery": "/.well-known/agent.json",
      "openapi": "/api/openapi.json",
      "llms_txt": "/llms.txt",
      "mcp": "https://cryptocurrency.cv/api/mcp"
    }
  }
}
```

---

## Common Agent Workflows

1. **Market briefing** → `GET /api/ai/brief` + `GET /api/fear-greed`
2. **Topic research** → `GET /api/search?q={topic}` + `GET /api/ai/research?topic={topic}`
3. **Portfolio check** → `GET /api/portfolio?coins=BTC,ETH,SOL` + `GET /api/sentiment`
4. **Breaking alerts** → `GET /api/breaking` + `GET /api/whale-alerts`
5. **Historical analysis** → `GET /api/archive?start_date=2025-01-01&end_date=2025-01-31` + `POST /api/rag/ask`
6. **Sentiment trading** → `GET /api/sentiment?asset=BTC` + `GET /api/signals`

---

## Response Format

All news endpoints return:

```json
{
  "articles": [{
    "title": "Bitcoin Hits New ATH",
    "link": "https://coindesk.com/...",
    "description": "Bitcoin surged past...",
    "pubDate": "2026-03-27T10:30:00Z",
    "source": "CoinDesk",
    "sourceKey": "coindesk",
    "category": "bitcoin",
    "timeAgo": "2h ago"
  }],
  "totalCount": 1,
  "fetchedAt": "2026-03-27T12:00:00Z"
}
```

---

## Authentication

**None required for the anonymous tier.** Free-tier routes are public and CORS-enabled (`Access-Control-Allow-Origin: *`). Anonymous `/api/news` returns at most 3 articles and `/api/prices` at most 3 coins; the response carries `free_tier`, `limited`, `maxResults` and `upgrade` fields.

Paid routes (`/api/v1/*`, `/api/premium/*`) use an x402 USDC payment or an `X-API-Key` header. Free API keys are no longer issued.

---

## Rate Limits

Per IP, anonymous (source of truth: `src/middleware/config.ts`):

| Routes | Limit |
|--------|-------|
| Free tier: `/api/news*`, `/api/prices*`, `/api/sources*`, `/api/market*`, `/api/global`, `/api/defi`, `/api/coins*`, `/api/archive*`, `/api/article*`, `/api/articles*`, `/api/signals*`, `/api/exchanges*`, `/api/rss*`, `/api/atom*`, `/api/fear-greed`, `/api/trending`, `/api/unlocks` | 120 requests/hour |
| Every other route, including the AI routes | 20 requests/hour (10 for browsers) |
| `/api/health`, `/api/version`, `/api/openapi.json`, `/api/mcp`, `/api/sse` | Exempt |

API-key tiers (Pro 50,000 requests/day, Enterprise 500,000/day) are described in [docs/PREMIUM.md](docs/PREMIUM.md).

## Working on this repository

```bash
pnpm install
pnpm dev          # http://localhost:3000
pnpm typecheck    # tsc --noEmit
pnpm lint         # eslint src/
pnpm test:run     # vitest run
pnpm build        # next build
cd mcp && npm install && npm run build && npm test   # local MCP server and its smoke test
```

Requires Node 22.20+ or 24.5+ (`engines` in package.json).

---

## Project

- **Live site:** https://cryptocurrency.cv
- **GitHub:** https://github.com/nirholas/cryptocurrency.cv
- **License:** Source-available (all rights reserved); the hosted API at https://cryptocurrency.cv is free to use. See LICENSE for the code terms.
- **Author:** [nirholas](https://github.com/nirholas)
- **Skills catalog:** [SKILLS.md](SKILLS.md)
- **Full LLM docs:** [llms-full.txt](https://cryptocurrency.cv/llms-full.txt)
- **Detailed agent guide:** [docs/AGENTS.md](docs/AGENTS.md)
