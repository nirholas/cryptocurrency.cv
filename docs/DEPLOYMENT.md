# Deployment

> **Ask before you run your own copy.** The code is public to read, with all rights reserved: running it yourself needs written permission from the owner. [Contact us](https://cryptocurrency.cv/contact) first. The hosted API at `https://cryptocurrency.cv` is free to use without asking.

cryptocurrency.cv runs on one Oracle Cloud server. The same commit also builds for the platforms below with no code changes.

- **[Deploy your own copy](DEPLOY-BUTTONS.md)**: buttons for Oracle, Google Cloud, Azure, DigitalOcean, Render, Vercel and Koyeb, plus AWS, Fly.io, Railway and any Ubuntu server
- **[Tutorial: deploy the site the way we do](tutorials/deploy-oracle-cloudflare.md)**: Oracle step by step, and how to add Cloudflare

Building needs 8 GB of memory. Each running copy uses about 1 GB.

---

## Prerequisites

Before deploying, ensure you have:

- **Node.js 22.20+ or 24.5+**
- **pnpm** — `npm install -g pnpm` (package manager)
- **Bun** — `curl -fsSL https://bun.sh/install | bash` (script runner)

---

## Vercel

Use the button in [Deploy your own copy](DEPLOY-BUTTONS.md). `vercel.json` schedules four cron jobs, which need the **Pro** plan because Hobby only allows daily ones:

| Path | Schedule | Purpose |
|------|----------|---------|
| `/api/cron/warm` | Every minute | Keeps the caches warm |
| `/api/cron/archive` | Every hour | Saves new articles. On Vercel this needs KV; elsewhere set `ARTICLE_STORE_DIR` |
| `/api/cron/alerts` | Every minute | Checks price alerts, keyword alerts and alert rules, and delivers those that fire |
| `/api/cron/expire-subscriptions` | Daily at 03:15 UTC | Ends expired subscriptions |

### Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `KV_REST_API_URL` | Optional | Upstash Redis URL for distributed caching |
| `KV_REST_API_TOKEN` | Optional | Upstash Redis token |
| `DATABASE_FILE` | Optional | SQLite file for alerts, watchlists, newsletter and push subscriptions when there is no KV. Without either they are lost on restart |
| `UPSTASH_REDIS_REST_URL` | Optional | Alternative Redis URL (Upstash direct) |
| `UPSTASH_REDIS_REST_TOKEN` | Optional | Alternative Redis token |
| `DATABASE_URL` | Optional | Neon Postgres connection string (for Drizzle ORM) |
| `OPENAI_API_KEY` | Optional | Enables AI summaries and RAG chat (OpenAI) |
| `ANTHROPIC_API_KEY` | Optional | Alternative LLM for AI features (Claude) |
| `GROQ_API_KEY` | Optional | Fast, free AI provider (recommended for getting started) |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Optional | Google Gemini AI provider |
| `INNGEST_EVENT_KEY` | Optional | Inngest background job orchestration |
| `INNGEST_SIGNING_KEY` | Optional | Inngest event signing |
| `VAPID_PUBLIC_KEY` | Optional | Web push notification public key |
| `VAPID_PRIVATE_KEY` | Optional | Web push notification private key |
| `SENTRY_DSN` | Optional | Sentry error monitoring |

> **Tip:** Without Redis the app falls back to in-memory caching — fully functional but not shared across serverless instances. Without a database, features like API keys, predictions, and watchlists are disabled but all read-only API endpoints work.

---

## Docker

### Quick start

```bash
echo "CRON_SECRET=$(openssl rand -hex 32)" > .env
docker compose up -d
```

This builds the app image and starts NGINX on host port `80` in front of two app replicas, a Redis cache and the WebSocket server. The API is at `http://localhost/api/news`. The app's own port `3000` and Redis on `6379` are reachable only inside the Compose network.

### Manual build

```bash
docker build -t free-crypto-news .
docker run -p 3000:3000 free-crypto-news
```

### docker-compose.yml overview

```yaml
services:
  nginx:         # Load balancer, published on host port 80
  app:           # Next.js app, port 3000 inside the network (2 replicas)
  redis:         # Redis cache, port 6379 inside the network
  websocket:     # WebSocket server, port 8080 inside the network (2 replicas)
```

Put `CRON_SECRET` and any optional keys in `.env`; Compose passes them to the app.

### Production Docker configuration

For production deployments, consider using the scaled configuration:

```bash
# Production with Nginx reverse proxy and multiple app instances
docker compose -f docker-compose.scale.yml up -d
```

The `docker-compose.scale.yml` adds:
- **Nginx reverse proxy** — load balancing, SSL termination, static file serving
- **Multiple app replicas** — horizontal scaling
- **Health checks** — automatic container restart on failure

### Observability stack

For monitoring and tracing:

```bash
# Add observability services (Jaeger, Prometheus, Grafana)
docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d
```

### Health check

The container exposes a health endpoint at `/api/health`. Docker Compose polls it every 30 s with a 40 s start grace period.

```bash
# Check health manually (Docker Compose, through NGINX)
curl http://localhost/api/health

# Manual build started with `docker run -p 3000:3000`
curl http://localhost:3000/api/health
```

### Nginx configuration

The `nginx.conf` file provides a production-ready reverse proxy configuration:
- Gzip compression
- Static file caching
- WebSocket proxy support
- Rate limiting at the proxy level
- SSL-ready configuration

---

## Cloudflare Workers

The whole site runs on Workers through OpenNext, including the API, crons (as Cron Triggers), ISR (R2 and Durable Objects) and the liquidation stream (in a Durable Object). `wrangler.jsonc` and `open-next.config.ts` hold the configuration; other targets ignore both.

```bash
bunx wrangler login
bunx wrangler r2 bucket create cryptocurrency-cv-opennext-cache
bunx wrangler secret put CRON_SECRET
bun run cf:build && bun run cf:deploy
```

Needs the Workers Paid plan. Secrets, local preview, custom domains and how each Node-only dependency is handled: [DEPLOY-CLOUDFLARE.md](DEPLOY-CLOUDFLARE.md).

---

## WebSocket server

The real-time feed (`ws-server.js`) runs as a separate process alongside the Next.js app. Docker Compose starts it for you. On Vercel and Cloudflare Workers, Server-Sent Events (SSE) routes replace WebSockets.

```bash
# Start WebSocket server manually
node ws-server.js
```

The server supports:
- Topic-based rooms (bitcoin, ethereum, defi, etc.)
- Auto-reconnection
- Heartbeat/ping-pong for connection health
- Configurable via `server.json`

---

## Building locally

```bash
# Install dependencies
pnpm install

# Build for production
bun run build

# Start production server
bun run start          # production server on port 3000
```

### Environment file

Copy the example environment file and configure:

```bash
cp .env.example .env.local
```

Edit `.env.local` with your settings. See the [Environment variables](#environment-variables) table above.

---

## Database setup (optional)

If you want user features (API keys, watchlists, predictions):

```bash
# Set DATABASE_URL in .env.local
# Then run migrations:
bun run db:migrate

# Or push schema directly (development):
bun run db:push
```

---

## Production hardening checklist

Before going to production, verify:

- [ ] **HTTPS enabled** — TLS certificate configured (automatic on Vercel/Railway)
- [ ] **Environment variables secured** — No secrets in code or logs
- [ ] **Redis configured** — Distributed caching for multi-instance deployments
- [ ] **Rate limiting active** — Verify rate limit headers in responses
- [ ] **Health checks passing** — `/api/health` returns 200
- [ ] **Error monitoring** — Sentry DSN configured (optional but recommended)
- [ ] **Logging level** — Set appropriate log level for production
- [ ] **CORS origins** — Restrict to known frontend domains if needed
- [ ] **Cron jobs scheduled** — Archive sync and sentiment refresh running

---

## Monitoring

### Key endpoints to monitor

| Endpoint | Expected | Frequency |
|----------|----------|-----------|
| `/api/health` | 200 OK | Every 30s |
| `/api/news?limit=1` | 200 + articles | Every 5 min |
| `/api/prices` | 200 + price data | Every 1 min |

### Recommended tools

- **Uptime monitoring**: UptimeRobot, Pingdom, or Better Stack
- **Error tracking**: Sentry (configure `SENTRY_DSN`)
- **Tracing**: OpenTelemetry → Jaeger / Grafana Tempo
- **Metrics**: Prometheus + Grafana (via observability docker-compose)

---

## Related docs

- [Architecture](ARCHITECTURE.md) — system design and data flow
- [Scaling](SCALING.md) — caching, edge runtime, load handling
- [Security](SECURITY.md) — security policy, headers, and rate limiting
- [Real-Time](REALTIME.md) — SSE, WebSocket, and push notifications
- [Database](DATABASE.md) — storage backends and Drizzle ORM
