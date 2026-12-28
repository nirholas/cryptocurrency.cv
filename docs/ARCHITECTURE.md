# Architecture

cryptocurrency.cv is a Next.js application built with the App Router, TypeScript and Tailwind CSS. It collects crypto news from 300+ sources and serves it, with market data, as web pages, a JSON API, feeds, event streams and embeddable widgets.

---

## Stack

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 16 (App Router) |
| Language | TypeScript 6 |
| UI | React 19, Tailwind CSS 4, Recharts |
| Validation | Zod |
| Database (optional) | Postgres through Drizzle ORM |
| Cache | In-memory in each process, plus Redis/Valkey or a KV REST store when configured |
| Background jobs | systemd timers calling `/api/cron/*`; Inngest functions when Inngest keys are set |
| Observability | OpenTelemetry (OTLP HTTP), Pino (JSON logs) |
| Internationalization | `next-intl` |
| AI | Groq, Cerebras, OpenRouter, Gemini, NVIDIA and others, tried in turn; OpenAI and Anthropic when their keys are set |
| Payments | x402 (USDC on Arbitrum One) |
| Testing | Vitest (unit), Playwright (end to end) |
| Package manager | pnpm |
| Docs site | MkDocs (Material theme) |

---

## Hosting

The public site runs on one Oracle Cloud server:

```
visitor
   |
   v
Caddy            TLS, HTTP/3
   |
   v
nginx            shared cache for anonymous answers
   |
   v
app replicas     Next.js containers, several per server
   |
   v
Valkey           data the replicas share (rate limits, caches)

systemd timers   run the cron routes and a watchdog
```

`up.sh` builds a commit, starts new replicas next to the live ones, checks them with real requests and only then switches nginx over. A commit that fails its checks never receives a visitor. See [deploy/oracle/README.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/deploy/oracle/README.md).

nginx keeps the site's own answers apart from the shorter anonymous sample, and never stores answers to requests that carry a key or a payment.

---

## Directory layout

```
src/
├── proxy.ts                     # Middleware pipeline (see Request flow)
├── middleware/                  # Its steps: keys, x402, rate limits, CORS, bots
├── app/
│   ├── [locale]/                # User-facing pages
│   ├── embed/                   # Embeddable views
│   ├── api/                     # API routes, one route.ts per path
│   │   ├── news/                # /api/news, /api/news/stream, /international
│   │   ├── search/              # /api/search
│   │   ├── article/ , archive/  # Single articles, historical archive
│   │   ├── market/ , prices/    # Prices, coins, charts
│   │   ├── defi/ , l2/          # DeFi news and summary, layer 2
│   │   ├── trading/ , funding/  # Trading data
│   │   ├── whale-alerts/ , gas/ # On-chain data
│   │   ├── ai/ , ask/ , rag/    # AI answers and retrieval
│   │   ├── sse/                 # Server-Sent Events stream
│   │   ├── rss/ , atom/ , opml/ # Feeds
│   │   ├── mcp/                 # Hosted MCP server (69 tools)
│   │   ├── v1/ , premium/       # Routes for API keys and x402
│   │   └── cron/                # archive, warm, expire-subscriptions
│   └── ...
├── components/                  # React components
├── hooks/                       # React hooks
├── i18n/                        # Locale list and routing
└── lib/
    ├── crypto-news.ts           # Source list, feed fetching, aggregation
    ├── distributed-cache.ts     # Cache with stale-while-revalidate
    ├── article-store.ts         # Saved articles on the server's disk
    ├── archive-v2.ts            # Archive queries
    ├── ai-provider.ts           # AI provider chain
    ├── db/                      # Drizzle schema, queries, migrations
    ├── openapi/                 # OpenAPI document and shared wording
    ├── rag/                     # Retrieval pipeline
    ├── x402/                    # Payment gate and prices
    └── ...

mcp/                             # Local MCP server package (59 tools)
sdk/                             # Client libraries
widget/                          # Embeddable widgets (news, carousel, ticker)
examples/                        # Example programs
messages/                        # UI translations, one JSON file per locale
deploy/oracle/                   # Scripts for the server
scripts/                         # Build, archive and maintenance scripts
ws-server.js                     # Optional WebSocket server for self-hosting
```

---

## Request flow

Caddy and nginx answer what the shared cache holds. Everything else reaches the app, where `src/proxy.ts` runs these steps in order:

1. Redirects and embed routes
2. Request ID and security headers
3. Trusted-caller checks (signed server requests, the site's own pages)
4. CORS preflight
5. Request validation and bot detection
6. Locale routing for pages
7. API key lookup
8. x402 payment gate
9. Rate limiting

The route handler then reads from memory, the shared cache, the archive or an upstream feed or API.

---

## Caching

`src/lib/distributed-cache.ts` offers one interface with **stale-while-revalidate**: an expired entry is served for a short extra time while a fresh one is fetched. Its presets, in seconds:

| Preset | Fresh | Stale |
|--------|-------|-------|
| `REALTIME` | 60 | 15 |
| `PRICES` | 120 | 30 |
| `NEWS` | 600 | 120 |
| `AI` | 1,800 | 300 |
| `STATIC` | 86,400 | 3,600 |
| `TRANSLATIONS` | 604,800 | 86,400 |

It uses a KV REST store when `KV_REST_API_URL` is set and process memory otherwise. `src/lib/redis.ts` connects to Redis or Valkey when `REDIS_URL` is set; replicas use it to share rate limits and data.

---

## Data pipeline

```
RSS / Atom feeds (300+ sources)
        |
        v
src/lib/crypto-news.ts     fetch, parse, remove duplicates, sort
        |
        +--> memory and shared cache --> /api/news, pages, streams
        |
        +--> /api/cron/archive --> articles/YYYY-MM.jsonl on disk
                                        |
                                        v
                                   /api/archive, article pages
```

Feeds only list their newest items, so `/api/cron/archive` saves each new article to the directory in `ARTICLE_STORE_DIR`. All replicas on the server share it.

The historical archive (from September 2017) is published on the repository's `archive-data` branch as monthly JSONL files with indexes. Set `ARCHIVE_BASE_URL` to read it from a mirror with the same layout. `/api/archive` filters it by `start_date` and `end_date`.

---

## AI and retrieval

```
question
   |
   v
/api/rag/ask  or  /api/rag/stream
   |
   +--> retrieval: matching news articles
   |
   +--> AI provider chain, with those articles as context
   |
   v
answer with sources
```

`/api/rag/search` returns the matching articles without an answer, and `/api/rag/similar/[articleId]` finds related ones. `/api/ask` is the simpler question endpoint.

`src/lib/ai-provider.ts` tries the configured providers in turn, so one provider's outage or used-up quota does not stop the feature. When no provider can answer, AI routes return an error.

---

## Storage

| Store | Holds | Needed? |
|-------|-------|---------|
| Process memory | Caches | Always present |
| Redis or Valkey (`REDIS_URL`) | Rate limits and data shared by replicas | Optional; without it each process counts alone |
| KV REST store (`KV_REST_API_URL`) | API keys, usage counts and cached data | Optional; key features need it |
| Postgres (`DATABASE_URL`) | Accounts, keys, imported archive | Optional; archive and search fall back to files |
| Disk (`ARTICLE_STORE_DIR`) | Articles saved since launch | Optional |

The database schema is `src/lib/db/schema.ts`, with migrations in `src/lib/db/migrations`:

```bash
pnpm run db:generate   # Generate a migration from schema changes
pnpm run db:migrate    # Apply pending migrations
pnpm run db:push       # Push the schema directly (development only)
pnpm run db:studio     # Open Drizzle Studio
```

See [Database](DATABASE.md).

---

## Rate limiting

| Caller | Limit |
|--------|-------|
| No key, free-tier routes (news, prices, sources, market coins, archive, feeds and similar) | 120 requests/hour per IP |
| No key, every other route | 20 requests/hour per IP (10 for browsers) |
| Pro key | 50,000 requests/day, 500/minute |
| Enterprise key | 500,000 requests/day, 2,000/minute |
| x402 payment | Billed per request |

Costly groups of routes (AI, retrieval, export and others) also have limits of 5 to 30 requests a minute. The values are in `src/middleware/config.ts`.

Keys are sold at [cryptocurrency.cv/keys](https://cryptocurrency.cv/keys). Free keys are no longer issued. See [Premium](PREMIUM.md) and [x402](X402.md).

Responses carry:

```
X-RateLimit-Limit: 120
X-RateLimit-Remaining: 87
X-RateLimit-Reset: 2026-03-01T12:00:00.000Z
```

---

## Real-time data

| Stream | Content |
|--------|---------|
| `/api/sse` | New and breaking articles, checked every 60 seconds |
| `/api/news/stream` | New articles |
| `/api/prices/stream` | Prices of chosen coins |
| `/api/market/stream` | Market overview |

These are Server-Sent Events. The public site has no WebSocket endpoint; `ws-server.js` is a separate Node.js process for people who host their own copy. Browser push notifications use VAPID keys and the service worker. See [Real-Time](REALTIME.md).

---

## Errors

Most routes answer errors in this form (`src/lib/api-error.ts`):

```json
{
  "error": "Rate limit exceeded",
  "code": "RATE_LIMIT_EXCEEDED",
  "message": "Additional details",
  "timestamp": "2026-03-01T12:00:00.000Z",
  "retryAfter": 1800
}
```

| Status | Meaning |
|--------|---------|
| 400 | Invalid parameters |
| 401 | Missing or invalid key |
| 402 | Payment required (x402) |
| 404 | Not found |
| 422 | Valid request that cannot be answered |
| 429 | Rate limit exceeded |
| 500 | Internal error |
| 502, 503, 504 | An upstream source or a required service is not available |

The app starts without any external service: no Redis means memory caching, no database means file-based archive reads, and no AI key means AI routes answer with an error while the rest works.

---

## Observability

- **Tracing**: `instrumentation.ts` exports OpenTelemetry data over OTLP HTTP.
- **Logs**: Pino writes JSON logs.
- **`/api/health`**: `status` (`healthy`, `degraded` or `unhealthy`), `version`, `build`, `uptime` and one entry per check under `checks`.
- **`/api/version`**: version, commit and build time.

---

## Security

- Content Security Policy and other security headers set in the middleware
- CORS preflight for GET, POST and OPTIONS
- Request validation in the middleware and Zod schemas in routes
- Sanitizing of HTML from feeds
- Secrets only in environment variables
- CodeQL, Gitleaks and dependency updates on GitHub

See [Security Policy](SECURITY.md) for how to report a problem.

---

## Checks and build

`.github/workflows/ci.yml` runs lint, type check, unit tests and a build on pushes and pull requests to `main`. Deploying is a separate step on the server (see Hosting).

```bash
pnpm install       # Install dependencies
pnpm run build     # Production build
pnpm run start     # Start the production server
```

With `DOCKER_BUILD=1` the build produces a standalone server for the Docker image.

---

## Related docs

- [Scaling](SCALING.md): caching, replicas, load tests
- [Database](DATABASE.md): storage backends, Drizzle ORM, migrations
- [Developer Guide](DEVELOPER-GUIDE.md): components, extending the app
- [API Reference](API.md): endpoint catalogue
- [Deployment](DEPLOYMENT.md): hosting options and configuration
- [Real-Time](REALTIME.md): event streams, WebSocket server, push notifications
- [Security](SECURITY.md): security policy and reporting
