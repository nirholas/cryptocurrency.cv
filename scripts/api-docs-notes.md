<!--
Hand-written text for docs/API.md. scripts/generate-api-docs.js merges it in, so
edit it here and never in docs/API.md, which is overwritten on every run.

Each section starts with a marker comment: "note: overview" goes under the
Overview heading, "note: /api/..." goes under that endpoint. The generator fails
when a marker names a route that is not documented.
-->

<!-- note: overview -->

### Access model

The `Price` line under each endpoint is its x402 price. An endpoint without one is free. Prices are set in `src/lib/x402/pricing.ts`, anonymous limits in `src/middleware/config.ts`:

| Tier | Who it covers | Cost |
|------|---------------|------|
| **Exempt** | `/api/health`, `/api/version`, `/api/openapi.json`, `/api/mcp`, `/api/mcp/free`, `/api/docs`, `/api/llms.txt`, `/api/llms-full.txt`, `/api/.well-known/*`, `/api/well-known/*`, `/api/sample`, `/api/sse`, `/api/ws`, `/api/register`, `/api/keys/*` | Free, no rate limit |
| **Free tier** | `/api/news*`, `/api/prices*`, `/api/sources*`, `/api/market*`, `/api/global`, `/api/defi`, `/api/coins*`, `/api/archive*`, `/api/article*`, `/api/articles*`, `/api/exchanges*`, `/api/rss*`, `/api/atom*`, `/api/fear-greed`, `/api/trending`, `/api/unlocks` | Free, no key, 120 requests/hour per IP |
| **Paid** | AI answers, sentiment, signals, bulk exports, `/api/premium/*`, and archive searches with dates older than 30 days | x402 payment (`PAYMENT-SIGNATURE`) or API key (`X-API-Key`) |
| **Other** | Everything else | Free, no key, 20 requests/hour per IP (10 for browsers) |

Payments are switched on by setting a receiving wallet (`X402_PAY_TO`). Without one nothing is charged: paid routes are free at the anonymous limits below, and `/api/premium/*` answers `503 PAYMENTS_NOT_CONFIGURED` without an API key.

**No user-agent games required.** cURL, wget, HTTPie, SDK clients, search-engine crawlers and AI agents (GPTBot, ClaudeBot, PerplexityBot, and the rest of the allowlist in `src/middleware/bot-detection.ts`) are all first-class callers. Only vulnerability scanners and named content scrapers are blocked. A plain `curl https://cryptocurrency.cv/api/news` is the intended way to use this API; there is no need to send a browser `User-Agent`.

### Free-tier article cap

Anonymous free-tier requests to `/api/news` are capped at **3 articles**, and the response says so rather than pretending otherwise:

```json
{
  "articles": [ "…at most 3…" ],
  "pagination": { "page": 1, "perPage": 3, "totalPages": 1, "hasMore": true },
  "free_tier": true,
  "total": 3,
  "limited": true,
  "maxResults": 3,
  "upgrade": "https://cryptocurrency.cv/pricing"
}
```

`limited` is `true` only when articles were actually withheld, and `pagination` describes what you received rather than the uncapped result set, so a paginating client is not misled into requesting pages that do not exist. Full article bodies are stripped and summaries truncated to 120 characters at this tier. Send an `X-API-Key` to lift the cap.

The site feeds at `/feed.xml` and `/feed.json` are **not** subject to this cap: each publishes 50 items.

### Rate limits

| Caller | Limit |
|--------|-------|
| Anonymous, free-tier routes | 120 requests/hour per IP |
| Anonymous programmatic client, other routes | 20 requests/hour per IP |
| Anonymous browser, other routes | 10 requests/hour per IP |
| API key registration (`/api/register`) | 5 requests/hour per IP |
| With an API key | Per-tier limits, see [Premium Tiers](PREMIUM.md) |

### Operations endpoints

Two routes exist for checking what is running. Both are exempt: no key, no payment, no rate limit.

#### `GET /api/version`

Returns the git commit, build time and Cloud Run revision serving the response. This is the deploy-verification endpoint: it proves which commit is live instead of leaving you to guess from behaviour.

```bash
curl https://cryptocurrency.cv/api/version
```

```json
{
  "name": "free-crypto-news",
  "version": "1.0.10",
  "commit": "da46f180",
  "builtAt": "2026-08-28T02:40:11Z",
  "revision": "cryptocurrency-cv-00219-abc",
  "service": "cryptocurrency-cv",
  "region": "us-central1",
  "nodeVersion": "v20.19.0",
  "uptimeSeconds": 2588,
  "timestamp": "2026-08-28T03:14:52.656Z"
}
```

`commit`, `builtAt`, `revision`, `service` and `region` come from `src/lib/build-info.ts` and are baked in at image build time. A locally-run dev server reports `"unknown"` and `null` for them, which is expected.

#### `GET /api/health`

Reports overall status plus a per-subsystem breakdown, and the build identity alongside it.

```bash
curl https://cryptocurrency.cv/api/health
```

```json
{
  "status": "healthy",
  "timestamp": "2026-08-28T03:14:52.656Z",
  "version": "1.0.10",
  "build": {
    "commit": "da46f180",
    "builtAt": "2026-08-28T02:40:11Z",
    "revision": "cryptocurrency-cv-00219-abc"
  },
  "uptime": 2588,
  "checks": {
    "api": { "status": "healthy", "responseTime": 74 },
    "cache": {
      "status": "healthy",
      "message": "In-memory cache (no Redis or KV configured)",
      "cacheMode": "memory",
      "redisConfigured": false,
      "responseTime": 0
    },
    "externalAPIs": {
      "status": "healthy",
      "message": "coingecko unavailable; defillama, coinlore reachable",
      "responseTime": 74,
      "providers": {
        "coingecko": { "reachable": false, "httpStatus": 429, "responseTime": 41 },
        "defillama": { "reachable": true, "httpStatus": 200, "responseTime": 74 },
        "coinlore": { "reachable": true, "httpStatus": 200, "responseTime": 68 }
      },
      "checkedAt": "2026-08-28T03:14:52.656Z"
    },
    "feeds": {
      "status": "healthy",
      "state": "fresh",
      "articleCount": 1842,
      "newestPublishedAt": "2026-08-28T03:02:00.000Z",
      "newestAgeMinutes": 12,
      "responseTime": 0
    }
  }
}
```

`status` is `healthy` or `degraded`, and the response is always `200`. Only two checks decide it:

- **`feeds`** is `degraded` when every news feed failed its last fetch (`state: "failing"`) or the newest cached article is more than 3 hours old (`"stale"`). `"fresh"` is the normal state. `"warming"` means this instance holds no articles yet, which the next `/api/news` call fixes, so it counts as healthy.
- **`externalAPIs`** is `degraded` only when no market data provider answers. One throttled provider shows up under `providers` without changing the status. Providers are probed at most once a minute; `checkedAt` says when.

**`cache`** is informational. Running from memory without Redis or KV is a supported mode. A `degraded` cache means a Redis or KV that *is* configured cannot be reached, and requests are being served from memory.

An `x402Facilitator` check is added only when `X402_FACILITATOR_URL` or `X402_PAYMENT_ADDRESS` is configured.

<!-- note: /api/sentiment -->

One AI analysis of the latest news is shared by every caller for five
minutes; `asset` filters that analysis to articles tagged with exactly that
ticker symbol. An `asset` that is not 1-15 letters or digits answers `400`.

When no AI provider can answer (quota spent, billing refusal), the endpoint
serves the last good analysis for up to an hour, then falls back to a keyword
reading of the same headlines instead of failing. Check `meta` to tell them
apart:

| Field | Meaning |
|-------|---------|
| `meta.method` | `ai` for the model's analysis, `keyword` for the headline-lexicon fallback |
| `meta.analyzedAt` | When the analysis being served was produced |
| `meta.degraded` | Present and `true` only on a keyword answer |
| `meta.degradedReason` | `ai_unavailable` or `ai_not_configured` |

A keyword answer caps every confidence at 40 and is cached for 60 seconds, so
AI output returns as soon as a provider recovers.

<!-- note: /api/gaming -->

Games are ranked by daily active users when `FOOTPRINT_API_KEY` is set and by value locked (DefiLlama) otherwise; `rankedBy` says which. Metrics a provider does not report are `null`, not `0`.

<!-- note: /api/gaming/top -->

`sort` is `dau`, `players`, `volume` or `tvl`. It defaults to the provider ranking (`sortBy` in the response). Games missing the metric are listed last. `chain` also accepts `all`.

<!-- note: /api/l2/projects/{projectId} -->

`projectId` is case-insensitive (`arbitrum`, `optimism` or `op-mainnet`).

Each factor (`stateValidation`, `dataAvailability`, `exitWindow`, `sequencerFailure`, `proposerFailure`) is `{ value, sentiment, description }` as L2Beat reports it, or `null` when L2Beat does not report it. `sentiment` is `good`, `warning`, `bad` or `neutral`. `overallRiskScore` runs 0–100, higher is riskier: bad counts 2, warning 1, scaled by the factors reported. Unknown projects return 404; 503 means L2Beat is unreachable and no earlier copy is cached.

```json
{
  "projectId": "arbitrum",
  "projectName": "Arbitrum One",
  "stage": "Stage 1",
  "stateValidation": { "value": "Fraud proofs (INT)", "sentiment": "good", "description": "Fraud proofs allow actors watching the chain to prove that the state is incorrect. ..." },
  "exitWindow": { "value": "None", "sentiment": "bad", "description": "..." },
  "overallRiskScore": 20
}
```

<!-- note: /api/archive/ipfs -->

`GET` is public. `POST` writes to the owner's Pinata / nft.storage account, so it requires the admin key (`Authorization: Bearer $ADMIN_API_KEY` or `X-Admin-Key`). It returns 401 without a valid key and 503 when no admin key is configured.

| `POST` body field | Type | Description |
|-------------------|------|-------------|
| `action` | string | `archive`, `snapshot` or `pin` |
| `url`, `title`, `content`, `source` | string | `archive`: `content` or `url` is required |
| `date` | string | `snapshot`: `YYYY-MM-DD`, defaults to today (UTC) |
| `cid` | string | `pin`: a CIDv0 (`Qm…`) or base32 CIDv1 (`b…`) |

`POST` errors: 400 for invalid JSON or fields, 502 when the storage provider fails, 503 when storage is not configured.

<!-- note: /api/news/stream -->

Each connection lasts 270 seconds, then the server sends `event: close` (with
`reason: "max_duration_reached"`) and ends the response cleanly, ahead of the
hosting platform's 300-second request limit. The first frame is
`retry: 3000`, so a browser `EventSource` reconnects on its own three seconds
later. Every `news` event carries an `id:`; on reconnect, `EventSource` sends
it back as `Last-Event-ID` and the stream skips the batch you already have.
Non-browser clients should do the same: reconnect on `close` and pass the last
`id` in a `Last-Event-ID` header.

<!-- note: /api/whales -->

`min_usd` is the smallest transfer, in USD, to include; the response echoes
the value applied as `min_usd`. `limit` is clamped to 1-100. Results are cached
for 60 seconds, and the last good alerts keep serving while the upstream
chain sources are down. If they fail with nothing cached, the endpoint answers
`502` with `Retry-After: 60`.

<!-- note: /api/chart-analysis -->

`POST` takes a JSON body `{ image, mimeType, symbol?, timeframe? }`. `image` is base64 or a `data:` URL, at most 10 MB, and must be PNG, JPEG, WebP or GIF. `GET` analyzes CoinGecko OHLC candles, using the parameters above.

Errors: `400` invalid input, `404` no candle data, `413` image too large, `502` market data unavailable or malformed model output, `503` no AI provider available.

<!-- note: /api/version -->

Use it to verify that a deploy landed. Exempt from rate limiting and from x402 payment. See [Operations endpoints](#operations-endpoints) above for the full response shape.

<!-- note: /api/sources -->

The full source catalog: every RSS feed the aggregator knows, with the status each feed had when this server last fetched it. Without `page` or `limit` the whole list is returned.

```bash
curl "https://cryptocurrency.cv/api/sources?status=active&limit=20"
```

| Filter | Values |
|--------|--------|
| `category` | One category, for example `defi` |
| `tier` | `tier1` or `1`, and so on |
| `search` | Text in the key, name, category or URL |
| `status` | `active`, `unavailable`, `unknown`, `quarantined` or `disabled` (paused, not fetched) |

`count` is the number of sources in this response and `total` the number that match. `status=true` probes every feed at once and is kept for the site's own pages: it needs an HMAC `token` and answers `403` without one. For per-feed availability use `GET /api/sources/health`.
