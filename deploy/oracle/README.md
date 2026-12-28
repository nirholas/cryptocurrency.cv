# deploy/oracle/

Scripts that run cryptocurrency.cv on one Oracle Cloud server, ideally an Always Free Ampere A1 (4 OCPU, 24 GB).

```
visitor -> DNS A record -> Caddy (TLS, HTTP/3, 80/443)
                             -> nginx (shared cache, 127.0.0.1:8080)
                                  -> app replicas (3 on an A1, 127.0.0.1:31xx or 32xx)
                                       -> Valkey (ccv-cache: data the replicas share)
systemd timers -> crons on the replicas, and a watchdog every minute
```

| Script | Runs on | What it does |
| --- | --- | --- |
| [network.sh](network.sh) | your machine (OCI CLI) | Creates the VCN, internet gateway, route, security list (22, 80, 443, 443/udp) and public subnet a new account lacks. Prints the subnet ocid. Safe to re-run. |
| [a1-retry.sh](a1-retry.sh) | your machine (OCI CLI) | Requests a server across every availability domain until one has capacity, gives it the account's reserved public IP, then prints the IP. |
| [provision.sh](provision.sh) | the server, as root | Installs Docker, log rotation, swap, kernel limits, opens 80/443 in the host firewall, writes a minimal `app.env` if there is none. Safe to re-run. |
| [up.sh](up.sh) | the server, as root | Builds a commit, starts new replicas next to the live ones, checks them with real requests, switches nginx over, and installs the cron and watchdog timers. |
| [verify.sh](verify.sh) | anywhere | Checks pages, data, streams, cache, TLS and redirects of a running copy. |
| [oci-env.sh](oci-env.sh) | sourced | Makes the OCI scripts use the profile in `OCI_PROFILE` and refuse to run without one, so they never touch another tenancy in `~/.oci/config`. |

## What replaces what

| On Google Cloud | Here |
| --- | --- |
| Cloud Run, 3 to 4 instances busy in practice | `REPLICAS` containers (one per CPU less one), least-connections balancing |
| Cloud CDN: origin headers, request coalescing, stale copies for a day | nginx cache with the same rules. Unlike Cloud CDN it keeps the site's own answers and the anonymous sample apart, and never stores answers to requests with a key or a payment |
| Load balancer and managed certificate | Caddy and Let's Encrypt |
| Gradual revisions | Blue/green replicas: a commit that fails its checks never receives a visitor |
| Cloud Scheduler | systemd timers. `warm` fills the cache of every replica, where the scheduler reached one at random |
| Cloud Run replacing crashed instances | `--restart`, plus `watch.sh` for replicas that run but stopped answering |
| Global static IP | Reserved public IP: survives replacing the server |

The app's per-address limits (120 an hour on the free routes) count only requests that reach the app, so they assume the shared cache. Running the app without it makes ordinary readers hit `429`.

Before the move the origin served 10 to 15 requests a second after the CDN, about 1 TB a month. Oracle includes 10 TB of outbound traffic a month.

## Choosing the region

The home region cannot be changed later. Take one **in Europe**: Binance answers US addresses with `451` and Bybit with `403`, which empties the live liquidation feed and removes fallbacks for prices and derivatives. Frankfurt has three availability domains, which gives `a1-retry.sh` more places to look for free capacity.

## Quick start

```bash
# 0. Oracle account: add an API key (Profile -> API keys), put the config
#    snippet in ~/.oci/config under its own section, e.g. [CCV].
export OCI_PROFILE=CCV

# 1. Network, then the server (retries until the region has A1 capacity).
SUBNET=$(bash deploy/oracle/network.sh | tail -n 1)
ssh-keygen -t ed25519 -N '' -f ~/.ssh/ccv
IP=$(OCI_SUBNET=$SUBNET SSH_PUBKEY=~/.ssh/ccv.pub bash deploy/oracle/a1-retry.sh | tail -n 1)

# 2. Settings (optional, see Settings), then prepare the server and deploy main.
ssh -i ~/.ssh/ccv ubuntu@$IP 'sudo install -D -m 600 /dev/stdin /opt/cryptocurrency-cv/app.env' < app.env
ssh -i ~/.ssh/ccv ubuntu@$IP 'sudo bash -s' < deploy/oracle/provision.sh
ssh -i ~/.ssh/ccv ubuntu@$IP 'sudo install -m 700 /dev/stdin /opt/cryptocurrency-cv/up.sh' < deploy/oracle/up.sh
ssh -i ~/.ssh/ccv ubuntu@$IP 'sudo bash /opt/cryptocurrency-cv/up.sh'

# 3. Check it before any visitor sees it.
ssh -i ~/.ssh/ccv ubuntu@$IP 'bash -s http://127.0.0.1:8080' < deploy/oracle/verify.sh

# 4. DNS: A records for cryptocurrency.cv and www.cryptocurrency.cv -> $IP.
#    Leave the MX and TXT records alone: they carry the domain's email.
#    The certificate follows within minutes of the records resolving here.
bash deploy/oracle/verify.sh
```

## Settings

`/opt/cryptocurrency-cv/app.env` (mode 600), one `KEY=value` per line, no quotes. Every key in [.env.example](../../.env.example) is optional except `CRON_SECRET`, which also signs the cookie that lets the site's own pages read the API in full. Re-run `up.sh` after a change.

- `GROQ_API_KEY`, `OPENROUTER_FALLBACK_KEYS`, `GEMINI_API_KEY`: the AI routes use whichever answers. With none, sentiment falls back to a keyword reading and other AI routes answer 503.
- `COINGECKO_API_KEY`: leave it out while its 10,000 monthly calls are used up. A key over quota is refused where a request without one is still answered.
- `NODE_OPTIONS` is ignored: `up.sh` sets the heap from the server's memory (`HEAP_MB`).

## Operating

| Task | Command (on the server) |
| --- | --- |
| What is running | `sudo docker ps` and `sudo cat /opt/cryptocurrency-cv/current` |
| App logs | `sudo docker logs --tail 100 app-blue-1` (or `app-green-1`, see `docker ps`) |
| Requests, with cache result | `sudo docker logs --tail 50 edge` |
| TLS logs | `sudo docker logs --tail 50 caddy` |
| Cron and watchdog runs | `systemctl list-timers 'ccv-*'` and `journalctl -u 'ccv-*' -n 50` |
| Deploy newest main | `sudo bash /opt/cryptocurrency-cv/up.sh` |
| Build now, switch later | `sudo BUILD_ONLY=1 bash /opt/cryptocurrency-cv/up.sh` |
| Deploy or roll back to a commit | `sudo CCV_COMMIT=<full hash> bash /opt/cryptocurrency-cv/up.sh` |
| Empty the shared cache | `sudo docker exec edge sh -c 'rm -rf /var/cache/nginx/ccv/*'` |
| Why a build failed | `sudo tail -n 60 /opt/cryptocurrency-cv/build.log` |

`up.sh` is copied to the server by hand; copy it again when it changes here.

**Outage alarm.** The watchdog runs on the server, so it cannot report that the server is gone. Create a check at an outside monitor that expects a regular ping (for example healthchecks.io, period 1 minute, grace 5) and put `WATCHDOG_PING_URL=<its URL>` in `/opt/cryptocurrency-cv/watch.env`.

**Replacing the server** (for example a billed AMD one with a free A1): launch the new one with a different `NAME`, deploy and verify it, then run `a1-retry.sh` again with that `NAME` and `MOVE_IP=1`. Visitors move with the address and DNS stays as it is. Before moving the address, copy `/opt/cryptocurrency-cv/archive` to the new server (`rsync -a`, owner 1001): it holds every article saved since launch and exists nowhere else.

## Notes

- If A1 capacity does not come, `SHAPE=VM.Standard.E5.Flex OCPUS=2 MEM_GB=24 bash deploy/oracle/a1-retry.sh` usually launches at once. It is billed: first to the trial credit, then to the account.
- Upgrade the account to Pay As You Go and set a budget alert. A trial account's billed resources stop when the trial ends, and idle Always Free servers on trial accounts can be reclaimed.
- `EDGE=tunnel` runs a Cloudflare Tunnel instead of Caddy when the domain's DNS is on Cloudflare: put `TUNNEL_TOKEN=...` in `/opt/cryptocurrency-cv/tunnel.env` and point the tunnel's public hostnames at `http://localhost:8080`. Do not route the whole site through a Workers Free plan Worker: past 100,000 requests a day Cloudflare answers with error 1027, and this site passes that within hours.
- Other targets: [docs/DEPLOY-CLOUDFLARE.md](../../docs/DEPLOY-CLOUDFLARE.md) (Workers Paid). [docs/DEPLOY-GCP.md](../../docs/DEPLOY-GCP.md) records the Cloud Run setup this replaced.
