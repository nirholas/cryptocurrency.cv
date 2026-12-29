# Deploying cryptocurrency.cv to Cloudflare Workers

> **Ask before you run your own copy.** The code is public to read, with all rights reserved: running it yourself needs written permission from the owner. [Contact us](https://cryptocurrency.cv/contact) first. The hosted API at `https://cryptocurrency.cv` is free to use without asking.

The full site (pages, every API route, crons, ISR, OG images) runs on Cloudflare
Workers through [OpenNext](https://opennext.js.org/cloudflare). It is an extra
target next to the others, not a replacement: the same commit still deploys
unchanged to Vercel, Google Cloud Run (`Dockerfile` / `cloudbuild.yaml`), Railway
and Docker. Nothing in the app was removed or turned off to make it fit.

## How it works

`bun run cf:build` never edits your working tree. It mirrors the repository into
`.cf-build/` (gitignored), applies two Workers-only transforms there, and builds
that copy:

1. **Edge routes move to the Node.js runtime.** OpenNext runs every route in
   workerd with `nodejs_compat` and does not accept `export const runtime = 'edge'`.
   The staging copy rewrites those exports to `'nodejs'`. The repository keeps
   `edge`, so Vercel still serves them from its edge network.
2. **`*.workers.ts` modules replace their siblings.** Where a Node-only library
   cannot run in workerd, a sibling module with the same exports does the job the
   Workers way. A test (`src/lib/workers-overrides.test.ts`) fails if the two ever
   export different names.

The build then runs `next build`, `opennextjs-cloudflare build`, collects the files
route handlers read from disk into `.open-next/fs`, and links `.open-next/` at the
repository root to the staging output.

| Node.js hosts | Cloudflare Workers | Where |
| --- | --- | --- |
| `safeFetch` pins every connection through an undici dispatcher that refuses private addresses | The `global_fetch_strictly_public` compatibility flag refuses them at connect time for every outbound fetch. The up-front DNS and redirect checks are the same code on both. | `src/lib/safe-fetch-dispatcher(.workers).ts` |
| Article HTML is sanitized with DOMPurify on jsdom | sanitize-html with the same tag and attribute allowlist. A test runs the same XSS vectors through both and checks they extract identical text. | `src/lib/article-html(.workers).ts`, `src/lib/article-html-policy.ts` |
| OpenTelemetry NodeSDK exports traces and metrics to `OTEL_EXPORTER_OTLP_ENDPOINT` | Workers Observability records every request (enabled in `wrangler.jsonc`). To ship traces to the same collector, add it as an OTLP destination in the dashboard (Workers & Pages, Observability, Destinations). | `src/lib/telemetry-sdk(.workers).ts` |
| The exchange liquidation WebSocket stays open in the server process | A Worker isolate cannot hold a socket between requests, so a Durable Object holds it, persists events to its SQLite storage every 30 seconds and survives restarts without losing the buffer. It is created in the EU jurisdiction, because the exchange refuses connections from US addresses. Routes read it over RPC. | `cloudflare/liquidation-stream.ts`, `src/lib/liquidations/binance-feed(.workers).ts` |
| `vercel.json` crons (Vercel) or Cloud Scheduler (GCP) | Cron Triggers with the same expressions. `cloudflare/worker.ts` calls each due route with `Authorization: Bearer $CRON_SECRET`. A test keeps `wrangler.jsonc` in step with `vercel.json`. | `cloudflare/cron.ts` |
| Docs, blog posts and `llms.txt` read with `node:fs` | The same files are attached to the Worker as text modules, which workerd exposes under `/bundle`, the Worker's `process.cwd()`. The existing `fs` code reads them unchanged. | `scripts/cloudflare/build.mjs` |
| ISR and the fetch cache on local disk or Vercel's cache | R2 for entries, fronted by the Cache API. Durable Objects deduplicate revalidation and hold `revalidateTag` state. | `open-next.config.ts` |
| `next/image` optimizer | The Cloudflare Images binding | `wrangler.jsonc` |

The separate real-time WebSocket server (`ws-server.js`) is its own process on
Railway and Docker. On Workers, as on Vercel, the Server-Sent Events routes
(`/api/news/stream` and friends) deliver the real-time feed.

## Requirements

- A Cloudflare account on the **Workers Paid** plan. The server bundle is larger
  than the free plan's 3 MB limit, and Durable Objects with SQLite storage, Cron
  Triggers and R2 are all used.
- Node.js 20+, pnpm and Bun, as for every other target.
- About 10 GB of free RAM for the build (`next build` runs with an 8 GB heap).

## One-time setup

```bash
pnpm install
bunx wrangler login

# ISR / fetch cache bucket (name must match wrangler.jsonc)
bunx wrangler r2 bucket create cryptocurrency-cv-opennext-cache
```

### Secrets

Everything the app reads from the environment in production goes in as a Worker
secret. `.env.example` lists every variable. Set at least:

```bash
bunx wrangler secret put CRON_SECRET      # cron routes refuse to run without it
bunx wrangler secret put DATABASE_URL     # and any provider keys you use
```

To upload many at once, put them in a JSON file (`{"NAME": "value", ...}`), run
`bunx wrangler secret bulk secrets.json`, then delete the file.

Plain settings that are not secret, such as `NEXT_PUBLIC_APP_URL`, live under
`vars` in `wrangler.jsonc`. `cf:build` passes those to `next build` too, because
Next.js inlines `NEXT_PUBLIC_*` values at build time. `NEXT_PUBLIC_APP_URL` is the
site's public origin (`https://cryptocurrency.cv`): links, sitemaps and payment
challenges are built from it, and the warm cron fetches its routes from it, since
there is no `localhost` inside a Worker. Change it before building a deployment
that serves another domain.

## Build, preview, deploy

```bash
bun run cf:build     # about 12 minutes; writes .open-next/
bun run cf:preview   # runs the built Worker locally in workerd
bun run cf:deploy    # uploads the cache to R2 and deploys the Worker
```

`bun run cf:upload` uploads a new version without sending it traffic, for a
gradual rollout from the dashboard.

To run a cron locally while `cf:preview` runs, put a `CRON_SECRET=...` line in
`.dev.vars` (gitignored, read like `.env`) and call wrangler's scheduled endpoint
with any expression from `triggers.crons`:

```bash
curl -X POST "http://localhost:8787/cdn-cgi/local/explorer/api/local/scheduled?worker=cryptocurrency-cv" \
  -H 'Content-Type: application/json' -d '{"cron":"* * * * *"}'
```

The Worker logs `[cron] * * * * * /api/cron/warm -> 200 in ...ms` for each route.

Local workerd has no Durable Object jurisdictions, so in `cf:preview` the
liquidation collector runs without the EU restriction and connects from your own
network. Deployed Workers always place it in the EU.

## Custom domain

In the dashboard, open the `cryptocurrency-cv` Worker, then Settings, Domains &
Routes, and add `cryptocurrency.cv` and `www.cryptocurrency.cv` as Custom
Domains. The zone must be on Cloudflare. cryptocurrency.cv currently runs on an
Oracle Cloud server, not on Workers.

## Running costs to expect

- The liquidation Durable Object stays resident (its alarm fires every 30
  seconds), which is one object's duration charge for the whole month.
- Every minute the warm cron makes five requests to the site, which count as
  Worker requests.
- R2 storage holds the prerendered pages (about 34 MB per build).
