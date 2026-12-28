# Scaling

How the site handles load, what you can adjust, and how to test it.

For the overall design see [Architecture](ARCHITECTURE.md). For the server itself see [deploy/oracle/README.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/deploy/oracle/README.md).

---

## What absorbs traffic

```
visitor -> Caddy (TLS) -> nginx shared cache -> app replicas -> Valkey
                                                     |
                                                     +-> feeds, price APIs, AI providers
```

1. **nginx cache.** Anonymous answers are stored for the time their `Cache-Control` header allows. Several requests for the same missing item cause one request to the app. When the app fails, nginx serves the old copy.
2. **App replicas.** nginx sends each request to the replica with the fewest open connections. `up.sh` starts one replica per CPU less one, from one to four.
3. **Caches in the app.** Each replica keeps hot data in memory; Valkey holds what they share.
4. **Upstream protection.** `resilient-fetch.ts` adds timeouts, retries and stale copies. `circuit-breaker.ts` stops calling a service that keeps failing.

Most requests never reach the app. The limits per IP address count only those that do, so an app that runs without a shared cache in front gives ordinary readers `429` answers much sooner.

---

## Caching

### Cache-Control

Routes send `s-maxage` (how long a shared cache may keep the answer) and `stale-while-revalidate` (how long it may serve the old one while fetching a new one), for example:

| Route | `s-maxage` | `stale-while-revalidate` |
|-------|-----------|--------------------------|
| `/api/prices` | 120 s | 300 s |
| `/api/trending` | 600 s | 1,200 s |
| `/api/whales` | 60 s | 120 s |
| `/api/sources` | 300 s | 600 s |

Answers to requests with an API key or a payment are never stored in the shared cache.

### Cache in the code

`src/lib/distributed-cache.ts` has presets in `CACHE_TTL`, in seconds:

| Preset | Fresh | Stale |
|--------|-------|-------|
| `REALTIME` | 60 | 15 |
| `PRICES` | 120 | 30 |
| `NEWS` | 600 | 120 |
| `AI` | 1,800 | 300 |
| `STATIC` | 86,400 | 3,600 |
| `TRANSLATIONS` | 604,800 | 86,400 |

```typescript
import { newsCache, CACHE_TTL } from '@/lib/distributed-cache';

const data = await newsCache.getOrSet('latest-news', () => fetchNews(), CACHE_TTL.NEWS);
```

### Warm cache

A timer calls `/api/cron/warm` on every replica, so visitors rarely wait for a cold cache.

---

## Rate limits

The middleware applies the limits in `src/middleware/config.ts`:

| Caller | Limit |
|--------|-------|
| No key, free-tier routes | 120 requests/hour per IP |
| No key, every other route | 20 requests/hour per IP (10 for browsers) |
| Pro key | 50,000 requests/day, 500/minute |
| Enterprise key | 500,000 requests/day, 2,000/minute |

Costly groups of routes also have limits of 5 to 30 requests a minute. Counters are shared through Redis when it is configured; otherwise each replica counts alone.

---

## Adding capacity

In order of effort:

1. **Look at the cache first.** `docker logs --tail 50 edge` on the server shows the cache result of each request. A route that always misses may lack `s-maxage` or have a parameter that changes on every request.
2. **More replicas.** Set `REPLICAS` and run `up.sh` again. More replicas than CPUs do not help.
3. **A larger server.** `deploy/oracle/README.md` explains how to replace the server and move its address.
4. **Several servers.** Every replica needs the same Redis (`REDIS_URL`) and the same `ARTICLE_STORE_DIR`, or one server that does the saving. Put a load balancer in front.

### Other ways to run several replicas

- `docker-compose.scale.yml`: nginx, several app containers, Redis and the WebSocket server.
- `infra/k8s/`: a Helm chart with autoscaling for the app and the WebSocket server.

```bash
docker compose -f docker-compose.scale.yml up -d --scale app=4
```

The public site uses neither of them, so test them before you rely on them.

### WebSocket server

`ws-server.js` is optional and only for people who host their own copy. With `REDIS_URL` set, several instances share their messages; without it, run only one. See [Real-Time](REALTIME.md).

---

## Settings

```bash
REDIS_URL=              # Redis or Valkey: shared rate limits and data
REDIS_QUEUE_MAX=2000    # Commands that may wait when Redis is slow
KV_REST_API_URL=        # KV REST store: API keys, shared cache
KV_REST_API_TOKEN=
DATABASE_URL=           # Postgres (optional)
SENTRY_DSN=             # Error reports (optional)
LOG_LEVEL=info
```

---

## Watching it

| Where | What |
|-------|------|
| `/api/health` | Overall status and one entry per check |
| `/api/sources/health` | State of each news feed |
| `systemctl list-timers 'ccv-*'` | Cron and watchdog runs |
| `docker-compose.observability.yml` | Prometheus and Grafana for your own server |

---

## Load tests

The scripts use [k6](https://k6.io). Run them only against a copy you operate, never against the public site.

```bash
# Baseline
BASE_URL=http://localhost:3000 k6 run scripts/load-tests/baseline.js

# Sudden rise, as when news breaks
BASE_URL=http://localhost:3000 k6 run scripts/load-tests/breaking-news-spike.js

# Long run
BASE_URL=http://localhost:3000 k6 run scripts/load-tests/soak.js
```

Requests from one address hit the rate limits quickly, so expect `429` answers unless you raise the limits on the test copy.

---

## Related docs

- [Architecture](ARCHITECTURE.md): system design
- [Database](DATABASE.md): storage backends and migrations
- [Deployment](DEPLOYMENT.md): hosting options
