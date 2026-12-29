# Self-Hosting

> **Ask before you run your own copy.** The code is public to read, with all rights reserved: running it yourself needs written permission from the owner. [Contact us](https://cryptocurrency.cv/contact) first. The hosted API at `https://cryptocurrency.cv` is free to use without asking.

> Running your own copy: first start, environment variables, Docker, Kubernetes, monitoring and load tests. For a step-by-step guide per platform see [Deploy your own copy](../DEPLOY-BUTTONS.md).

The code is source-available, not open source. Read the [LICENSE](https://github.com/nirholas/cryptocurrency.cv/blob/main/LICENSE) before you run a public copy.

## Start it on your computer

You need Node.js 22.20 or newer in the 22 line, or 24.5 and newer, and pnpm.

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv
pnpm install
pnpm dev
```

Open http://localhost:3000/api/news. A production build needs about 8 GB of memory, and the running site about 1 GB.

## Environment variables

None is required to start. These are the ones most people set; [`.env.example`](https://github.com/nirholas/cryptocurrency.cv/blob/main/.env.example) lists all of them.

| Variable | Use |
| -------- | --- |
| `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | AI routes and translation. One is enough |
| `REDIS_URL` | Cache, rate limits and keys that several processes share. Without it they are kept in memory |
| `DATABASE_URL` | Postgres, optional. See [Database](../DATABASE.md) |
| `CRON_SECRET` | Lets a scheduler call the `/api/cron/*` routes |
| `ARTICLE_STORE_DIR` | Folder where collected articles are saved |
| `ARCHIVE_BASE_URL` | Another copy of the historical archive |
| `COINGECKO_API_KEY` | Higher limits for market data |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Browser notifications |
| `X402_PAY_TO` | Wallet that receives x402 payments. Paid routes start charging when it is set. See [X402.md](../X402.md) |

Never commit a file with real values.

## Docker

```bash
echo "CRON_SECRET=$(openssl rand -hex 32)" > .env
docker compose up -d
```

This starts nginx on port 80, two app containers, Redis, a scheduler and the WebSocket server. Your API is then at `http://localhost/api/news`. `docker-compose.scale.yml` is a larger variant. Details: [Deployment](../DEPLOYMENT.md#docker).

## Kubernetes

[`infra/k8s`](https://github.com/nirholas/cryptocurrency.cv/tree/main/infra/k8s) is a Helm chart with autoscaling (3 to 10 replicas), a disruption budget, ingress, network policies and health checks. No image is published, so build your own first:

```bash
docker build -t registry.example.com/crypto-news .
docker push registry.example.com/crypto-news

helm install crypto-news ./infra/k8s \
  --set image.repository=registry.example.com/crypto-news \
  --set image.tag=latest
```

The public site does not use this chart: it runs on one server, set up by [`deploy/oracle`](https://github.com/nirholas/cryptocurrency.cv/blob/main/deploy/oracle/README.md).

## Monitoring

```bash
echo "GRAFANA_ADMIN_PASSWORD=$(openssl rand -hex 16)" >> .env
docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d
```

Prometheus is at http://localhost:9090 and Grafana at http://localhost:3030, with two dashboards and alert rules for errors, slow answers, failing providers, the cache and memory. The app can also send traces and metrics to an OpenTelemetry collector; see [Architecture](../ARCHITECTURE.md#observability).

## Scheduled jobs

The scheduler calls the routes under `/api/cron/` with `Authorization: Bearer $CRON_SECRET`. When Inngest keys are set, the functions in [`src/lib/inngest/functions`](https://github.com/nirholas/cryptocurrency.cv/tree/main/src/lib/inngest/functions) can run instead, through `/api/inngest`.

## Load and failure tests

Run these against your own copy, never against cryptocurrency.cv. The load tests need [k6](https://k6.io).

```bash
k6 run -e BASE_URL=http://localhost:3000 scripts/load-tests/baseline.js
k6 run -e BASE_URL=http://localhost:3000 scripts/load-tests/breaking-news-spike.js

scripts/chaos/redis-failure.sh
scripts/chaos/upstream-failure.sh
```

[`budgets.json`](https://github.com/nirholas/cryptocurrency.cv/blob/main/scripts/load-tests/budgets.json) holds the target response times.

## Documentation site

```bash
pip install -r docs/requirements.txt
mkdocs serve
```
