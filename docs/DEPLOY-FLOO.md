# Deploying cryptocurrency.cv to Floo

The full site (pages, every API route, crons, ISR, OG images) runs on
[Floo](https://getfloo.com) as a regular Node.js app, with Floo's managed
Postgres, secrets, scheduled jobs and logs alongside it. It is an extra
target next to the others, not a replacement: the same commit still deploys
unchanged to Vercel, Google Cloud Run (`Dockerfile` / `cloudbuild.yaml`),
Cloudflare Workers, Railway and Docker. Nothing in the app was changed to
make it fit.

Floo is managed through its MCP server and API rather than a
provider-specific config file in this repo, so there is no `floo.json` to
keep in step: you connect your agent to Floo once and it creates, deploys
and operates the app from this repository. The build and start commands
below are the same ones the Railway and Render templates use.

## How it works

| Concern | On Floo |
| --- | --- |
| Build | `pnpm install --frozen-lockfile && pnpm run build`, the same commands as `railway.json` and `render.yaml`. The build script already raises the Node heap to 8 GB, so give the build enough memory (about 10 GB, as for the Cloudflare build). |
| Start | `pnpm run start` (`next start`) on the port Floo assigns through `PORT`. Health checks hit `/api/health`, as on Railway and Render. |
| Database | Floo managed Postgres. Set its connection string as `DATABASE_URL` (see [Secrets](#secrets)) and run `pnpm db:migrate` once; without a database the read-only API still works and only user features (API keys, predictions, watchlists) stay off, exactly as on Vercel. |
| Cache | Optional, as everywhere else. Point `KV_REST_API_URL` / `KV_REST_API_TOKEN` (or the `UPSTASH_REDIS_REST_*` pair) at an Upstash Redis for a cache shared across instances; without one the app falls back to in-memory caching. |
| Crons | Floo scheduled jobs calling the same routes `vercel.json` schedules (`/api/cron/warm` every minute, `/api/cron/archive` hourly, `/api/cron/expire-subscriptions` daily at 03:15 UTC), each with `Authorization: Bearer $CRON_SECRET`, the same contract the Cloudflare Cron Triggers use. |
| Secrets and env | Floo secrets / environment variables on the app; `.env.example` lists every variable the app reads. |
| Logs | Floo app logs, instead of the Docker / Cloud Run log stream. |

The separate real-time WebSocket server (`ws-server.js`) is its own process
on Railway and Docker. On Floo, as on Vercel and Cloudflare Workers, the
Server-Sent Events routes (`/api/news/stream` and friends) deliver the
real-time feed.

## Requirements

- A [Floo](https://getfloo.com) account and an agent (or MCP client) that
  can connect to Floo's MCP server.
- About 10 GB of free RAM for the build (`next build` runs with an 8 GB
  heap), the same as the Cloudflare target.

## One-time setup

Connect your agent to the Floo MCP server. It is a remote Streamable HTTP
server at `https://api.getfloo.com/mcp`, authenticated with OAuth or with
an `Authorization: Bearer` header carrying your Floo API key (keep the key
in an environment variable such as `FLOO_KEY`, never in this repo). For
example, with Claude Code:

```bash
claude mcp add --transport http floo https://api.getfloo.com/mcp
```

Other MCP clients take the same URL as a remote (Streamable HTTP) server
entry. Setup details: <https://getfloo.com/docs/guides/mcp>.

Then ask the agent to create and deploy the app from this repository,
with:

- **Build command:** `pnpm install --frozen-lockfile && pnpm run build`
- **Start command:** `pnpm run start`
- **Health check path:** `/api/health`

### Secrets

Everything the app reads from the environment in production goes in as a
Floo secret or environment variable on the app. `.env.example` lists every
variable, and all of them are optional: with none set you get the full
news API. Set at least:

```bash
CRON_SECRET=<redacted>    # cron routes refuse to run without it
DATABASE_URL=<redacted>   # Floo managed Postgres, for user features
```

Set one of `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GROQ_API_KEY`,
`OPENROUTER_API_KEY` or `GEMINI_API_KEY` to switch on the AI endpoints,
plus any upstream provider keys you use (see
[API-KEY-SIGNUP.md](API-KEY-SIGNUP.md)).

`NEXT_PUBLIC_APP_URL` is the site's public origin
(`https://cryptocurrency.cv`): links, sitemaps and payment challenges are
built from it. Next.js inlines `NEXT_PUBLIC_*` values at build time, so
set it before building a deployment that serves another domain.

If you set `DATABASE_URL`, run the migrations once against it before
sending traffic:

```bash
pnpm db:migrate
```

## Deploy

Redeploys are the same operation as the first deploy: ask your agent to
deploy the latest commit of this repository to the Floo app (or trigger
the deploy through the Floo API). The build and start commands, secrets
and scheduled jobs stay as configured; only the code changes. Verify with
the same health endpoint every other target uses:

```bash
curl https://<your-floo-app-domain>/api/health
curl "https://<your-floo-app-domain>/api/news?limit=1"
```

## Custom domain

Add your domain (for example `cryptocurrency.cv` and
`www.cryptocurrency.cv`) to the app in Floo, point DNS at the target Floo
gives you, and set `NEXT_PUBLIC_APP_URL` to the new origin before the
next build. The current deployment keeps serving until DNS points at
Floo, so the switch can be made and rolled back by DNS alone.

## Running costs to expect

- The app runs as a long-lived Node.js process (plus managed Postgres if
  you enable it), so cost tracks instance size and database usage rather
  than per-request invocations.
- Every minute the warm cron makes five requests to the site, the same
  traffic the Vercel and Cloudflare cron setups already generate.
