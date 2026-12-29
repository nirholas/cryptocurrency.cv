---
name: Free Crypto News API
type: api
category: cryptocurrency
auth: none (anonymous free tier, fair-use limits)
pricing: free anonymous tier, pay-per-call x402 for premium routes
endpoints: 450+
sources: 300+
llms_txt: https://cryptocurrency.cv/llms.txt
openapi: https://cryptocurrency.cv/api/openapi.json
mcp_server: https://cryptocurrency.cv/api/mcp (hosted) or npx -y @nirholas/free-crypto-news-mcp (local)
license: source-available (all rights reserved), hosted API free to use
---

🌐 **Languages (42):** English | [العربية](locales/README.ar.md) | [Български](locales/README.bg.md) | [বাংলা](locales/README.bn.md) | [Čeština](locales/README.cs.md) | [Dansk](locales/README.da.md) | [Deutsch](locales/README.de.md) | [Ελληνικά](locales/README.el.md) | [Español](locales/README.es.md) | [فارسی](locales/README.fa.md) | [Suomi](locales/README.fi.md) | [Français](locales/README.fr.md) | [עברית](locales/README.he.md) | [हिन्दी](locales/README.hi.md) | [Hrvatski](locales/README.hr.md) | [Magyar](locales/README.hu.md) | [Indonesia](locales/README.id.md) | [Italiano](locales/README.it.md) | [日本語](locales/README.ja.md) | [한국어](locales/README.ko.md) | [Melayu](locales/README.ms.md) | [Nederlands](locales/README.nl.md) | [Norsk](locales/README.no.md) | [Polski](locales/README.pl.md) | [Português](locales/README.pt.md) | [Română](locales/README.ro.md) | [Русский](locales/README.ru.md) | [Slovenčina](locales/README.sk.md) | [Slovenščina](locales/README.sl.md) | [Српски](locales/README.sr.md) | [Svenska](locales/README.sv.md) | [Kiswahili](locales/README.sw.md) | [தமிழ்](locales/README.ta.md) | [తెలుగు](locales/README.te.md) | [ไทย](locales/README.th.md) | [Filipino](locales/README.tl.md) | [Türkçe](locales/README.tr.md) | [Українська](locales/README.uk.md) | [اردو](locales/README.ur.md) | [Tiếng Việt](locales/README.vi.md) | [简体中文](locales/README.zh-CN.md) | [繁體中文](locales/README.zh-TW.md) · [all translations](locales/README.md)

# 🆓 Free Crypto News API 

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-nirholas-cryptocurrency-cv-6bbf3216/badge.svg)](https://www.tensorblock.co/mcp/servers/github-nirholas-cryptocurrency-cv-6bbf3216)

Free Crypto News API is a REST API, RSS and Atom feed set, and MCP server that aggregates crypto news from 300+ sources and adds search, sentiment, a historical archive and market data, hosted at [cryptocurrency.cv](https://cryptocurrency.cv).

<p align="center">
  <a href="https://github.com/nirholas/cryptocurrency.cv/stargazers"><img src="https://img.shields.io/github/stars/nirholas/cryptocurrency.cv?style=for-the-badge&logo=github&color=yellow" alt="GitHub Stars"></a>
  <a href="https://github.com/nirholas/cryptocurrency.cv/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-source--available-blue?style=for-the-badge" alt="License: source-available"></a>
  <a href="https://github.com/nirholas/cryptocurrency.cv/issues"><img src="https://img.shields.io/github/issues/nirholas/cryptocurrency.cv?style=for-the-badge&color=orange" alt="Issues"></a>
</p>

<p align="center">
  <a href="https://github.com/nirholas/cryptocurrency.cv/commits/main"><img src="https://img.shields.io/github/last-commit/nirholas/cryptocurrency.cv?style=flat-square" alt="Last Commit"></a>
  <a href="https://github.com/nirholas/cryptocurrency.cv/graphs/contributors"><img src="https://img.shields.io/github/contributors/nirholas/cryptocurrency.cv?style=flat-square" alt="Contributors"></a>
  <a href="https://www.npmjs.com/package/@nirholas/crypto-news"><img src="https://img.shields.io/npm/v/@nirholas/crypto-news?style=flat-square&label=%40nirholas%2Fcrypto-news" alt="npm"></a>
  <a href="https://cryptocurrency.cv/api/mcp"><img src="https://img.shields.io/badge/MCP-hosted%20endpoint-5B4EFF?style=flat-square" alt="MCP Server"></a>
  <a href="https://cryptocurrency.cv/api/openapi.json"><img src="https://img.shields.io/badge/OpenAPI-3.1-6BA539?style=flat-square" alt="OpenAPI"></a>
</p>

<p align="center">
  <a href="#-quick-start">Quick Start</a> •
  <a href="#-what-you-get">What You Get</a> •
  <a href="#-endpoints">Endpoints</a> •
  <a href="#-mcp-server">MCP</a> •
  <a href="#-self-hosting">Self-Host</a> •
  <a href="https://cryptocurrency.cv/developers">Docs</a>
</p>

<p align="center">
  <img src=".github/demo.svg" alt="Free Crypto News API Demo" width="700">
</p>

Real-time crypto news from **300+ sources** with one HTTP call. The anonymous tier needs no API key and no signup, and is capped by fair-use [rate limits](#rate-limits-and-access). Live at **[cryptocurrency.cv](https://cryptocurrency.cv)**.

**For AI agents:** `curl https://cryptocurrency.cv/api/news` • [llms.txt](https://cryptocurrency.cv/llms.txt) • [llms-full.txt](https://cryptocurrency.cv/llms-full.txt) • [OpenAPI](https://cryptocurrency.cv/api/openapi.json) • MCP: `https://cryptocurrency.cv/api/mcp` • [AGENTS.md](AGENTS.md) • [SKILLS.md](SKILLS.md)

> ⭐ If this saves you time, star the repo. It helps others find it.

---

## ⚡ Quick Start

Thirty seconds, no key required for the anonymous tier. cURL works as-is:

```bash
# Latest headlines from every source
curl https://cryptocurrency.cv/api/news

# Only the last two hours
curl https://cryptocurrency.cv/api/breaking

# Full-text search
curl "https://cryptocurrency.cv/api/search?q=bitcoin%20etf"

# Filter by category (anonymous calls return at most 3 articles, see rate limits below)
curl "https://cryptocurrency.cv/api/news?category=defi&limit=20"

# Ask a question, answered from today's news (AI, needs a configured AI provider)
curl "https://cryptocurrency.cv/api/ask?q=why%20is%20ETH%20up%20today"
```

Every endpoint returns JSON, is CORS-enabled, and works from a browser, a script, or an agent tool call. Response shape:

```json
{
  "articles": [
    {
      "title": "Bitcoin Hits New ATH",
      "link": "https://coindesk.com/...",
      "description": "Bitcoin surpassed...",
      "pubDate": "2026-01-02T12:00:00Z",
      "source": "CoinDesk",
      "timeAgo": "2h ago"
    }
  ],
  "totalCount": 150,
  "fetchedAt": "2026-01-02T14:30:00Z"
}
```

Anonymous `/api/news` calls return at most 3 articles and add `free_tier`, `limited`, `maxResults` and `upgrade` fields so a client can tell the list was capped. Details in [Rate limits and access](#rate-limits-and-access).

From code, `npm install @nirholas/crypto-news`:

```ts
import { CryptoNews } from '@nirholas/crypto-news';
const news = await new CryptoNews().getLatest(10);
```

Python, Go, PHP, Rust, Ruby, Swift, Kotlin, Java, C#, and R clients live in [`sdk/`](sdk/) as copy-in source; runnable samples for bots, agents, and 12 languages live in [`examples/`](examples/).

---

## 🎁 What You Get

| Capability | Details |
| --- | --- |
| **Sources** | 300+ sources, including 77 international outlets in 18 languages (KO, ZH, JA, ES and more) with on-the-fly translation. Tiered by credibility. [Details](docs/reference/international-sources.md) |
| **Endpoints** | 450+ routes: news, search, categories, market data, DeFi, whales, regulatory, portfolio, trading signals, feeds. [Main routes](docs/reference/endpoints.md) |
| **Historical archive** | 662,047 articles from September 2017 onward, searchable by date, ticker, sentiment and full text. [Archive](docs/reference/archive.md) |
| **AI endpoints** | Summaries, sentiment, fact-checks, narratives, research mode, RAG over the archive, daily briefs. Run on a configurable provider (OpenAI, Anthropic, Groq, OpenRouter or Gemini); anonymous callers share the 20 requests/hour limit. [AI docs](docs/AI-FEATURES.md) |
| **MCP server** | Hosted Streamable-HTTP endpoint (69 tools) plus a local stdio server (59 tools). [Below](#-mcp-server) |
| **Feeds and streaming** | RSS 2.0, Atom, OPML, Server-Sent Events, WebSocket. [Realtime](docs/REALTIME.md) |
| **Widgets** | Drop-in HTML/JS news ticker and carousel. [`widget/`](widget/) |
| **Web app** | 100+ pages: dashboards, portfolio, watchlists, alerts, charts, installable PWA. [Pages](docs/reference/pages.md) |
| **SDK examples** | Clients in [`sdk/`](sdk/), samples in [`examples/`](examples/), guides in [`docs/sdks/`](docs/sdks/index.md) |
| **Agent-ready** | `llms.txt`, OpenAPI 3.1, `/.well-known/agent.json`, `/.well-known/ai-plugin.json`, x402 micropayments for premium routes. [AGENTS.md](AGENTS.md) |

### Rate limits and access

Limits come from `src/middleware/config.ts`; the narrative version is in [docs/API.md](docs/API.md) and [docs/X402.md](docs/X402.md).

| Caller | Routes | Limit |
| --- | --- | --- |
| Anonymous | Free-tier routes: `/api/news*`, `/api/prices*`, `/api/sources*`, `/api/market*`, `/api/global`, `/api/defi`, `/api/coins*`, `/api/archive*`, `/api/article*`, `/api/exchanges*`, `/api/rss*`, `/api/atom*`, `/api/fear-greed`, `/api/trending`, `/api/unlocks` | 120 requests/hour per IP, no key |
| Anonymous | Every other free route | 20 requests/hour per IP for scripts, 10 for browsers |
| Anonymous | `/api/health`, `/api/version`, `/api/openapi.json`, `/api/mcp`, `/api/sse` | Exempt |
| Paid | AI answers, sentiment, signals, bulk exports, archive searches older than 30 days, `/api/premium/*` | x402 payment in USDC on Base, from $0.01 per call, no account and no request limit ([x402 docs](docs/X402.md)) |

Anonymous `/api/news` returns at most 3 articles and `/api/prices` at most 3 coins; the paid routes return full results. Cache on your side and identify your client with a `User-Agent`; abusive traffic gets throttled.

### How it compares

Pricing and limits of other providers change, so compare against their own pages. What this project offers, all verifiable in this repo:

- One call aggregates 300+ sources, with 77 international outlets and optional translation.
- A 662,047-article historical archive from 2017, queryable by date, ticker, sentiment and full text.
- An anonymous tier with no key, plus pay-per-call x402 instead of a subscription for premium routes.
- Hosted and local MCP servers, an OpenAPI 3.1 spec, `llms.txt` and `/.well-known` manifests for agents.
- Runs on any Ubuntu server, with Docker or on Cloudflare Workers. Your own copy needs [written permission](LICENSE).

---

## 🔌 Endpoints

A compact map of the API, grouped by area. The interactive explorer is at **[cryptocurrency.cv/developers](https://cryptocurrency.cv/developers)**, the main routes are in [docs/reference/endpoints.md](docs/reference/endpoints.md), and the complete reference is [docs/API.md](docs/API.md).

| Area | Endpoints | Notes |
| --- | --- | --- |
| **News** | `/api/news`, `/api/breaking`, `/api/search?q=`, `/api/news?category=` | `limit`, `source`, `page`, `category` params |
| **Categories** | `/api/bitcoin`, `/api/defi`, `/api/news?category=institutional` | 26 `category` values, listed in `availableCategories` of each `/api/news` response |
| **International** | `/api/news/international?language=ko`, `&translate=true` | 77 outlets, 18 translation targets |
| **AI** | `/api/ask`, `/api/ai` (summarize, sentiment, fact-check), `/api/ai/summarize`, `/api/ai/narratives`, `/api/ai/research`, `/api/ai/brief`, `/api/rag`, `/api/predictions` | 20 requests/hour anonymous; paid variants under `/api/premium/ai/` |
| **Sentiment and social** | `/api/sentiment`, `/api/fear-greed`, `/api/trending`, `/api/social` | News sentiment plus social routes under `/api/social/*` |
| **Market data** | `/api/market/coins`, `/api/prices`, `/api/defi`, `/api/gas`, `/api/yields`, `/api/hyperliquid` | Prices, DeFi, gas, derivatives |
| **On-chain** | `/api/whales`, `/api/whale-alerts`, `/api/flows`, `/api/liquidations`, `/api/unlocks` | Whale alerts, exchange flows, unlock calendar |
| **Portfolio and signals** | `/api/portfolio`, `/api/signals`, `/api/alerts` | Portfolio-aware news, trading signals |
| **Archive** | `/api/archive?start_date=2024-01-01&end_date=2024-01-31`, `?ticker=BTC`, `?q=`, `?stats=true` | 662k articles, see [archive](docs/reference/archive.md) |
| **Feeds** | `/api/rss`, `/api/atom`, `/api/opml`, `/api/sse`, WebSocket | Streaming and syndication |
| **Meta** | `/api/sources`, `/api/health`, `/api/openapi.json`, `/api/stats` | Source list, uptime, spec |
| **Premium (x402)** | `/api/premium/*`, `/.well-known/x402` | Pay per call with USDC, no account. [x402 docs](docs/X402.md) |
| **x402 conformance** | `/api/x402/conformance` | Audit any x402 API's discovery contract against the challenges it actually returns. [docs](docs/x402-conformance.md), [page](https://cryptocurrency.cv/x402/conformance) |
| **Versioned** | `/api/v1/*` | Stable aliases for everything above |

### AI endpoint examples

The AI routes need no key but sit outside the free tier (20 requests/hour per IP) and depend on the host having an AI provider configured, so they can return an error when that provider is out of quota:

```bash
# Natural-language question over today's news
curl "https://cryptocurrency.cv/api/ask?q=what%20happened%20with%20the%20SEC%20this%20week"

# Summaries of the latest articles
curl "https://cryptocurrency.cv/api/summarize?limit=5"

# Emerging narratives, ranked by momentum
curl "https://cryptocurrency.cv/api/narratives?emerging=true"

# Daily brief for a given date
curl "https://cryptocurrency.cv/api/ai/brief?date=2026-08-26&format=summary"

# Retrieval-augmented answer over the 662k-article archive
curl -X POST "https://cryptocurrency.cv/api/rag/ask" \
  -H "Content-Type: application/json" \
  -d '{"query": "bitcoin etf approval timeline"}'
```

### Historical archive

662,047 articles (CryptoPanic English coverage from September 2017 plus Odaily Chinese coverage), enriched with tickers, named entities, sentiment and the BTC/ETH price and Fear & Greed reading at capture time.

```bash
curl "https://cryptocurrency.cv/api/archive?start_date=2024-01-01&end_date=2024-01-31"   # one month
curl "https://cryptocurrency.cv/api/archive?ticker=BTC&limit=100"          # by ticker
curl "https://cryptocurrency.cv/api/archive?q=bitcoin%20etf"               # full text
curl "https://cryptocurrency.cv/api/archive?start_date=2025-01-01&end_date=2025-01-07"
curl "https://cryptocurrency.cv/api/archive?stats=true"                    # counts and coverage
```

Schema, directory layout and every query parameter: [docs/reference/archive.md](docs/reference/archive.md).

---

## 🔮 MCP Server

Use the whole API from Claude Desktop, Claude Code, Cursor, or any Model Context Protocol client. The hosted endpoint lists 69 tools and the local stdio server 59 (news, search, archive, sentiment, market data, portfolio); the full local tool list is in [mcp/README.md](mcp/README.md).

**Hosted endpoint, zero install.** A Streamable-HTTP server runs at `https://cryptocurrency.cv/api/mcp`:

```json
{
  "mcpServers": {
    "crypto-news": {
      "url": "https://cryptocurrency.cv/api/mcp"
    }
  }
}
```

Claude Code, one line:

```bash
claude mcp add --transport http crypto-news https://cryptocurrency.cv/api/mcp
```

In Claude Desktop add the same address under Settings, Connectors, Add custom connector.

**Claude Code plugin.** The local server plus skills for news briefings, coin research, market sentiment, historical trends and rug-pull checks:

```
/plugin marketplace add nirholas/cryptocurrency.cv
/plugin install free-crypto-news@cryptocurrency-cv
```

**Grok Build plugin.** The same skills with the hosted server, so nothing runs on your machine ([details](plugins/free-crypto-news/README.md)):

```bash
grok plugin marketplace add nirholas/cryptocurrency.cv
grok plugin install free-crypto-news --trust
```

**Local stdio server.** The same tools on your machine, published as [`@nirholas/free-crypto-news-mcp`](https://www.npmjs.com/package/@nirholas/free-crypto-news-mcp) (source in [`mcp/`](mcp/)):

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

Or run it from a checkout: `git clone https://github.com/nirholas/cryptocurrency.cv.git && cd cryptocurrency.cv/mcp && npm install && npm run build && node dist/index.js`.

Other agent surfaces: [ChatGPT](docs/integrations/chatgpt.md) through the hosted endpoint, an OpenAI plugin manifest (`/.well-known/ai-plugin.json`), Google A2A agent card (`/.well-known/agent.json`), LangChain and CrewAI samples in [`examples/agents/`](examples/agents/), and copy-paste integrations for Discord, Telegram, Slack and LangChain in [docs/reference/integrations.md](docs/reference/integrations.md).

---

## 🧩 Widgets

Embed a live news feed in any page with one script tag. Source and examples in [`widget/`](widget/).

```html
<div id="crypto-ticker" data-limit="20" data-category="all" data-theme="dark"></div>
<script src="https://cryptocurrency.cv/widget/ticker.js"></script>
```

`ticker.js` scrolls headlines, `carousel.js` renders cards, `embed.js` drops a full feed into a container. All three read `data-*` attributes for limit, category, speed and theme.

---

## 🐳 Self-Hosting

> **Ask before you run your own copy.** The code is public to read, with all rights reserved: running it yourself needs written permission from the owner. [Contact us](https://cryptocurrency.cv/contact) first. The hosted API at `https://cryptocurrency.cv` is free to use without asking.

Everything runs from one Next.js app. All environment variables are optional; without any, you get the full news API. Set one of `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GROQ_API_KEY` (free tier at [console.groq.com](https://console.groq.com/keys)), `OPENROUTER_API_KEY` or `GEMINI_API_KEY` to switch on the AI endpoints. The complete variable list, Kubernetes manifests and observability stack are in [docs/reference/self-hosting.md](docs/reference/self-hosting.md).

### One-click deploy

Building needs 8 GB of memory and running about 1 GB, so most free plans are too small.

#### Oracle Cloud

What cryptocurrency.cv runs on: one server with HTTPS, caching and automatic restarts.

[![Deploy to Oracle Cloud](https://oci-resourcemanager-plugin.plugins.oci.oraclecloud.com/latest/deploy-to-oracle-cloud.svg)](https://cloud.oracle.com/resourcemanager/stacks/create?zipUrl=https://github.com/nirholas/cryptocurrency.cv/raw/main/deploy/oracle/stack.zip)

[One-click steps](docs/DEPLOY-BUTTONS.md#oracle-cloud) · [Manual tutorial](docs/tutorials/deploy-oracle-cloudflare.md)

#### Google Cloud Run

A managed service that adds copies as traffic grows.

[![Run on Google Cloud](https://deploy.cloud.run/button.svg)](https://deploy.cloud.run/?git_repo=https://github.com/nirholas/cryptocurrency.cv.git)

[One-click and manual steps](docs/DEPLOY-BUTTONS.md#google-cloud-run)

#### Microsoft Azure

One server with a fixed address and HTTPS.

[![Deploy to Azure](https://aka.ms/deploytoazurebutton)](https://portal.azure.com/#create/Microsoft.Template/uri/https%3A%2F%2Fraw.githubusercontent.com%2Fnirholas%2Fcryptocurrency.cv%2Fmain%2Fdeploy%2Fazure%2Fazuredeploy.json)

[One-click and manual steps](docs/DEPLOY-BUTTONS.md#microsoft-azure)

#### DigitalOcean

A managed app with HTTPS.

[![Deploy to DigitalOcean](https://www.deploytodo.com/do-btn-blue.svg)](https://cloud.digitalocean.com/apps/new?repo=https://github.com/nirholas/cryptocurrency.cv/tree/main)

[One-click and manual steps](docs/DEPLOY-BUTTONS.md#digitalocean)

#### Render

A managed app with a Redis cache. Needs a paid web service.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/nirholas/cryptocurrency.cv)

[One-click and manual steps](docs/DEPLOY-BUTTONS.md#render)

#### Vercel

A managed site on Vercel's network. Needs the Pro plan.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fcryptocurrency.cv&env=CRON_SECRET,NEXT_PUBLIC_APP_URL)

[One-click and manual steps](docs/DEPLOY-BUTTONS.md#vercel)

#### Koyeb

A managed app. New accounts have no free plan.

[![Deploy to Koyeb](https://www.koyeb.com/static/images/deploy/button.svg)](https://app.koyeb.com/deploy?type=git&builder=dockerfile&repository=github.com/nirholas/cryptocurrency.cv&branch=main&dockerfile=Dockerfile&name=crypto-news&ports=3000;http;/&instance_type=medium)

[One-click and manual steps](docs/DEPLOY-BUTTONS.md#koyeb)

### Any Ubuntu server, one command

The same setup as cryptocurrency.cv, on a server from any provider. [Requirements and details](docs/DEPLOY-BUTTONS.md#any-ubuntu-server).

```bash
curl -fsSL https://raw.githubusercontent.com/nirholas/cryptocurrency.cv/main/deploy/install.sh | sudo DOMAIN=news.example.com bash
```

### Manual deploy

| Platform | Guide |
| --- | --- |
| Oracle Cloud | [Step-by-step tutorial](docs/tutorials/deploy-oracle-cloudflare.md) |
| Cloudflare Workers | [Workers guide](docs/DEPLOY-CLOUDFLARE.md) |
| AWS | [CloudFormation steps](docs/DEPLOY-BUTTONS.md#aws) |
| Railway | [Steps](docs/DEPLOY-BUTTONS.md#railway) |
| Fly.io | [Steps](docs/DEPLOY-BUTTONS.md#flyio) |
| Kubernetes | [Self-hosting reference](docs/reference/self-hosting.md) |

### Docker

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv
echo "CRON_SECRET=$(openssl rand -hex 32)" > .env
docker compose up -d
# API on http://localhost/api/news
```

The [`Dockerfile`](Dockerfile) builds a standalone image; [`docker-compose.yml`](docker-compose.yml) puts NGINX on port 80 in front of two app replicas and adds Redis for caching and a WebSocket server. Scale-out and observability variants: [`docker-compose.scale.yml`](docker-compose.scale.yml), [`docker-compose.observability.yml`](docker-compose.observability.yml).

### From source

```bash
pnpm install
pnpm dev        # http://localhost:3000
pnpm build && pnpm start
```

To work on the code in your browser: [![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/nirholas/cryptocurrency.cv)

More options and the production checklist: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## 🏗️ Architecture

1. **Next.js 16 App Router** on the Edge and Node runtimes; [`src/app/api/`](src/app/api/) holds every route handler.
2. **Source registry** in [`src/lib/crypto-news.ts`](src/lib/crypto-news.ts) (RSS feeds by category) and [`src/lib/international-sources.ts`](src/lib/international-sources.ts); credibility tiers in [`src/lib/source-tiers.ts`](src/lib/source-tiers.ts).
3. **Fetch layer** pulls feeds in parallel with per-source timeouts, dedupes by content hash, and normalises to the article schema above.
4. **Caching** at three levels: in-memory, Redis (optional), and CDN `s-maxage` headers, so a cold fetch is rare.
5. **AI layer** calls the first configured provider (OpenAI, Anthropic, Groq, OpenRouter or Gemini, see [`src/lib/ai-provider.ts`](src/lib/ai-provider.ts)) for summaries, sentiment, fact-checks and briefs; RAG indexes the archive into pgvector ([docs/RAG.md](docs/RAG.md)).
6. **Archive** is append-only JSONL by month, enriched with tickers, entities, sentiment and market context, exposed through `/api/archive`.
7. **Realtime** via SSE and a WebSocket server ([`ws-server.js`](ws-server.js)) fed by the same fetch layer.
8. **Payments**: premium routes are gated by x402; the facilitator lives in [`x402-facilitator/`](x402-facilitator/). The discovery contract those routes publish is audited by [`sdk/x402-conformance/`](sdk/x402-conformance/), which is built as the standalone package `@nirholas/x402-conformance` (not yet published to npm, so run it from that directory).
9. **Agents**: MCP (hosted at `/api/mcp`, local in [`mcp/`](mcp/)), OpenAPI, `llms.txt`, and `/.well-known/*` manifests are generated from the same route metadata.
10. **Web app**: 100+ pages of React server and client components, installable as a PWA, with UI translations for 98 locales in [`messages/`](messages/).

Deeper reading: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/reference/architecture.md](docs/reference/architecture.md), [docs/SCALABILITY.md](docs/SCALABILITY.md).

---

## ❓ FAQ

**What is Free Crypto News API?**
A REST API, set of RSS and Atom feeds, and MCP server that aggregates crypto news from 300+ sources, with search, sentiment, a 662,047-article archive from 2017, market data and AI summaries. It is hosted at [cryptocurrency.cv](https://cryptocurrency.cv) and the source is in this repository.

**Is it free?**
The anonymous tier is free: news, prices, sources, market data, the archive and feeds need no payment. AI answers, sentiment, signals, bulk exports, archive searches older than 30 days and `/api/premium/*` are pay-per-call with USDC through x402, from $0.01 per call. See [Rate limits and access](#rate-limits-and-access) and [docs/X402.md](docs/X402.md).

**Do I need an API key?**
No for the anonymous tier: a plain `curl https://cryptocurrency.cv/api/news` works. Anonymous `/api/news` returns at most 3 articles, and free API keys are no longer issued. Paid tiers use an `X-API-Key` header or an x402 payment ([docs/PREMIUM.md](docs/PREMIUM.md)).

**What are the rate limits?**
120 requests/hour per IP on the free-tier routes, and 20 requests/hour per IP (10 for browsers) on other routes such as the AI endpoints. The exact route lists are in `src/middleware/config.ts`.

**How do I use it from Claude, Cursor or another MCP client?**
Claude Code: `claude mcp add --transport http crypto-news https://cryptocurrency.cv/api/mcp`. Claude Desktop: add the hosted address as a custom connector. Cursor: put the hosted `url` entry shown in [MCP Server](#-mcp-server) in `.cursor/mcp.json`. The local `npx -y @nirholas/free-crypto-news-mcp` entry works in both.

**How does it compare with other crypto news APIs?**
See [How it compares](#how-it-compares). Other providers change their pricing and limits, so check their own pages for current numbers.

**Can I self-host it?**
With written permission: all rights are reserved, see [LICENSE](LICENSE). It is one Next.js app (Node 22.20+ or 24.5+) with one-click, Docker and Cloudflare Workers paths in [Self-Hosting](#-self-hosting). All environment variables are optional, and an AI provider key switches on the AI endpoints.

**What is the license?**
Source-available, all rights reserved. The hosted API is free to use; running, redistributing or building a competing hosted service from the code needs permission. See [LICENSE](LICENSE).

---

## 📚 Documentation

| Document | What it covers |
| --- | --- |
| [Developer portal](https://cryptocurrency.cv/developers) | Interactive endpoint explorer |
| [docs/API.md](docs/API.md) | API reference with parameters and examples |
| [docs/QUICKSTART.md](docs/QUICKSTART.md) | Five-minute integration guide |
| [docs/AI-FEATURES.md](docs/AI-FEATURES.md) | AI endpoints and RAG |
| [docs/sdks/](docs/sdks/index.md) | Per-language client guides |
| [docs/reference/](docs/reference/README.md) | Everything that used to live in this README: full endpoint catalog, pages, sources, archive, PWA, integrations, deployment, roadmap |
| [docs/USER-GUIDE.md](docs/USER-GUIDE.md) | Web app features and keyboard shortcuts |
| [AGENTS.md](AGENTS.md) / [SKILLS.md](SKILLS.md) | Agent integration guide and skill catalog |
| [CHANGELOG.md](CHANGELOG.md) | Version history |

---

## 🤝 Contributing

Bug fixes, new sources, translations and docs are all welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow, [SUPPORT.md](SUPPORT.md) for where to ask questions, and [SECURITY.md](SECURITY.md) to report a vulnerability. Contributions are accepted under the repository license below.

- Add a news source: open an issue with the [new source template](.github/ISSUE_TEMPLATE/new_source.md) or edit `src/lib/crypto-news.ts`.
- Improve a translation: edit the file under [`locales/`](locales/README.md).

---

## 🙏 Contributors

<!-- contributors:start (generated from src/data/contributors.json by `npm run contributors:generate`) -->
<table>
  <tr>
    <td align="center" valign="top" width="14%"><a href="https://github.com/speraxos"><img src="https://github.com/speraxos.png?size=100" width="64" height="64" alt="speraxos"/><br/><sub><b>Sperax</b></sub></a><br/><sub>Code, Triage</sub></td>
    <td align="center" valign="top" width="14%"><a href="https://github.com/cemitos"><img src="https://github.com/cemitos.png?size=100" width="64" height="64" alt="cemitos"/><br/><sub><b>cemitos</b></sub></a><br/><sub>Code</sub></td>
    <td align="center" valign="top" width="14%"><a href="https://github.com/notmynamepls"><img src="https://github.com/notmynamepls.png?size=100" width="64" height="64" alt="notmynamepls"/><br/><sub><b>notmynamepls</b></sub></a><br/><sub>Code</sub></td>
    <td align="center" valign="top" width="14%"><a href="https://github.com/yassais"><img src="https://github.com/yassais.png?size=100" width="64" height="64" alt="yassais"/><br/><sub><b>yassais</b></sub></a><br/><sub>Code, Docs</sub></td>
    <td align="center" valign="top" width="14%"><a href="https://github.com/superchain"><img src="https://github.com/superchain.png?size=100" width="64" height="64" alt="superchain"/><br/><sub><b>superchain</b></sub></a><br/><sub>Docs</sub></td>
    <td align="center" valign="top" width="14%"><a href="https://github.com/nirholas/cryptocurrency.cv/commit/96bc0fdd"><img src="https://github.com/ghost.png?size=100" width="64" height="64" alt="clankered"/><br/><sub><b>clankered</b></sub></a><br/><sub>Docs</sub></td>
    <td align="center" valign="top" width="14%"><a href="https://github.com/chenshj73"><img src="https://github.com/chenshj73.png?size=100" width="64" height="64" alt="chenshj73"/><br/><sub><b>chenshj73</b></sub></a><br/><sub>Security report</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top" width="14%"><a href="https://github.com/volumevigilante"><img src="https://github.com/volumevigilante.png?size=100" width="64" height="64" alt="volumevigilante"/><br/><sub><b>volumevigilante</b></sub></a><br/><sub>Bug report</sub></td>
    <td align="center" valign="top" width="14%"><a href="https://github.com/cmdenney"><img src="https://github.com/cmdenney.png?size=100" width="64" height="64" alt="cmdenney"/><br/><sub><b>cmdenney</b></sub></a><br/><sub>Bug report</sub></td>
    <td align="center" valign="top" width="14%"><a href="https://github.com/bomzj"><img src="https://github.com/bomzj.png?size=100" width="64" height="64" alt="bomzj"/><br/><sub><b>bomzj</b></sub></a><br/><sub>Bug report</sub></td>
    <td align="center" valign="top" width="14%"><a href="https://github.com/RaoHammas"><img src="https://github.com/RaoHammas.png?size=100" width="64" height="64" alt="RaoHammas"/><br/><sub><b>RaoHammas</b></sub></a><br/><sub>Bug report</sub></td>
    <td align="center" valign="top" width="14%"><a href="https://github.com/zhiqihuang"><img src="https://github.com/zhiqihuang.png?size=100" width="64" height="64" alt="zhiqihuang"/><br/><sub><b>zhiqihuang</b></sub></a><br/><sub>Bug report</sub></td>
    <td align="center" valign="top" width="14%"><a href="https://github.com/3lang3"><img src="https://github.com/3lang3.png?size=100" width="64" height="64" alt="3lang3"/><br/><sub><b>3lang3</b></sub></a><br/><sub>Bug report</sub></td>
    <td align="center" valign="top" width="14%"><a href="https://github.com/webparadoxer"><img src="https://github.com/webparadoxer.png?size=100" width="64" height="64" alt="webparadoxer"/><br/><sub><b>webparadoxer</b></sub></a><br/><sub>Bug report</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top" width="14%"><a href="https://github.com/AlestackOverglow"><img src="https://github.com/AlestackOverglow.png?size=100" width="64" height="64" alt="AlestackOverglow"/><br/><sub><b>AlestackOverglow</b></sub></a><br/><sub>Triage</sub></td>
    <td align="center" valign="top" width="14%"><a href="https://github.com/lui62233"><img src="https://github.com/lui62233.png?size=100" width="64" height="64" alt="lui62233"/><br/><sub><b>lui62233</b></sub></a><br/><sub>Triage</sub></td>
    <td align="center" valign="top" width="14%"><a href="https://github.com/niqv"><img src="https://github.com/niqv.png?size=100" width="64" height="64" alt="niqv"/><br/><sub><b>niqv</b></sub></a><br/><sub>Maintenance</sub></td>
    <td align="center" valign="top" width="14%"><a href="https://github.com/Yash2341"><img src="https://github.com/Yash2341.png?size=100" width="64" height="64" alt="Yash2341"/><br/><sub><b>Yash2341</b></sub></a><br/><sub>Feedback</sub></td>
  </tr>
</table>

Thank you to everyone who has written code, reported bugs and security issues, or helped other users. What each person did is in [CONTRIBUTORS.md](CONTRIBUTORS.md); the same list appears on [cryptocurrency.cv/team](https://cryptocurrency.cv/team).
<!-- contributors:end -->

---

## 📄 License

Source-available, all rights reserved. See [LICENSE](LICENSE) for the code terms.

The hosted API at [cryptocurrency.cv](https://cryptocurrency.cv) is free to use, with or without attribution. Running the code yourself, redistributing it, or building a competing hosted service requires permission under the terms in LICENSE.

---

## ⭐ Star History

<a href="https://star-history.com/#nirholas/cryptocurrency.cv&Date">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=nirholas/cryptocurrency.cv&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=nirholas/cryptocurrency.cv&type=Date" />
   <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=nirholas/cryptocurrency.cv&type=Date" />
 </picture>
</a>

<!-- three.ws:growth -->
## Support the project

If cryptocurrency.cv saves you time, **[star it on GitHub](https://github.com/nirholas/cryptocurrency.cv)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=cryptocurrency.cv%3A%20Free%20crypto%20news%20API%20-%20real-time%20aggregator%20for%20Bitcoin%2C%20Ethereum%2C%20DeFi%2C%20Solana%20%26%20altcoins&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fcryptocurrency.cv) · [Share on Bluesky](https://bsky.app/intent/compose?text=cryptocurrency.cv%3A%20Free%20crypto%20news%20API%20-%20real-time%20aggregator%20for%20Bitcoin%2C%20Ethereum%2C%20DeFi%2C%20Solana%20%26%20altcoins%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fcryptocurrency.cv) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fcryptocurrency.cv) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fcryptocurrency.cv&t=cryptocurrency.cv%3A%20Free%20crypto%20news%20API%20-%20real-time%20aggregator%20for%20Bitcoin%2C%20Ethereum%2C%20DeFi%2C%20Solana%20%26%20altcoins) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fcryptocurrency.cv&title=cryptocurrency.cv%3A%20Free%20crypto%20news%20API%20-%20real-time%20aggregator%20for%20Bitcoin%2C%20Ethereum%2C%20DeFi%2C%20Solana%20%26%20altcoins)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/cryptocurrency.cv` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/cryptocurrency.cv/issues) or [start a discussion](https://github.com/nirholas/cryptocurrency.cv/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/cryptocurrency.cv)](https://github.com/nirholas/cryptocurrency.cv/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
