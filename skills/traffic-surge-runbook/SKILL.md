---
name: traffic-surge-runbook
description: Runbook for sudden traffic surges on cryptocurrency.cv (viral events, market crashes, exchange collapses). Gives ordered steps to find the bottleneck and keep the site answering on its Oracle Cloud server. Use during a surge or before an expected high-traffic event.
license: Proprietary. All rights reserved, see LICENSE
metadata:
  category: operations
  difficulty: advanced
  author: free-crypto-news
  tags: [runbook, traffic, surge, incident, scaling, emergency, performance]
---

# Traffic Surge Runbook

The site runs on one server: Caddy (TLS), then nginx (shared cache), then app replicas, then Valkey. [deploy/oracle/README.md](../../deploy/oracle/README.md) describes it and is the source for the commands below. Run them on the server.

Deploying, restarting and changing limits affect every visitor. Get the owner's approval before each of them.

## 1. Look before changing anything

```bash
sudo docker ps                                   # are all replicas up?
sudo docker stats --no-stream                    # CPU and memory of each container
sudo docker logs --tail 200 edge                 # requests with status and cache result
sudo docker logs --tail 100 app-blue-1           # or app-green-1: app errors
journalctl -u 'ccv-*' -n 50                      # crons and the watchdog
curl -s https://cryptocurrency.cv/api/health     # feeds, market data, uptime
```

| What you see | Likely cause | Go to |
|--------------|--------------|-------|
| Many cache misses for one path | A page or parameter that is not cached | 2 |
| One address or user agent dominates | A scraper | 3 |
| CPU of all replicas near 100% | Real load on uncached routes | 4 |
| 429 or 5xx from providers in the app logs | An upstream is overloaded | 5 |
| AI routes slow or 503 | AI quota used up | 6 |

## 2. Let the cache do the work

nginx follows the `Cache-Control` header of each response, sends one request per expired entry to the app, and serves a stale copy for up to a day when the app fails. The best fix for a hot route is a longer `s-maxage` in that route's response.

Shared data in Valkey uses the `CACHE_TTL` presets in `src/lib/distributed-cache.ts`. They are constants: no environment variable changes them, so a change needs a deploy.

Do not empty the nginx cache during a surge. Every request would reach the app at once.

## 3. Rate limits

`src/middleware/config.ts` holds the limits: 120 requests an hour per address on the free-tier routes, 20 (10 for browsers) on the others. Requests answered by nginx do not count. An address that keeps hitting 429 is blocked for an hour. Changing a limit needs a deploy.

## 4. More capacity

- `REPLICAS` and `HEAP_MB` set the number and size of the app containers (one per CPU less one by default). More replicas than CPUs do not help.
- A larger or second server: see "Replacing the server" in the deploy guide. The reserved IP address moves with it, so DNS stays as it is.

## 5. Upstream providers

Market data goes through provider chains with circuit breakers (`src/lib/providers/`). When one provider fails the next is used, and stale data is served when all fail. Leave the breakers to recover. Do not restart the app to reset them: it also empties the in-memory caches.

## 6. AI routes

They are the slowest and use a daily quota. With no provider left, sentiment falls back to a keyword reading and the other AI routes answer 503. The news, price and feed routes do not depend on them.

## 7. Afterwards

1. Undo temporary changes.
2. Run `deploy/oracle/verify.sh` against the site.
3. Write down the peak request rate, the slowest routes, the share of cache hits, which providers failed and how long it lasted.
4. Give each route that missed the cache a proper `Cache-Control` header.

## Before an expected event

- Check the cache headers of the pages that will be shared.
- Build ahead with `BUILD_ONLY=1`, and avoid deploying during the event.
- Make sure the outside monitor in the deploy guide (`WATCHDOG_PING_URL`) is set up.
