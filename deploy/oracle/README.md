# deploy/oracle/

Scripts that run cryptocurrency.cv on one Oracle Cloud server, ideally an Always Free Ampere A1 (4 OCPU, 24 GB). The site needs about 4 GB to run and about 10 GB to build, so the build happens on the server itself.

```
visitor -> DNS A record -> Caddy (TLS, Let's Encrypt, ports 80/443) -> app container (next start, 127.0.0.1:3000)
                           \_____________________ one server, Docker _____________________/
systemd timers -> 127.0.0.1:3000/api/cron/{warm, archive, expire-subscriptions}
```

| Script | Runs on | What it does |
| --- | --- | --- |
| [network.sh](network.sh) | your machine (OCI CLI) | Creates the VCN, internet gateway, route, security list (22, 80, 443, 443/udp) and public subnet a new account lacks. Prints the subnet ocid. Safe to re-run. |
| [a1-retry.sh](a1-retry.sh) | your machine (OCI CLI) | Requests an A1 instance across every availability domain until one has capacity, then prints its public IP. |
| [provision.sh](provision.sh) | the server, as root | Waits for cloud-init, installs Docker, log rotation, swap, opens 80/443 in the host firewall, writes `app.env` with a fresh `CRON_SECRET`. Safe to re-run. |
| [up.sh](up.sh) | the server, as root | Builds a commit into the image `cryptocurrency-cv:<commit>` while the current one serves, switches over, rolls back if `/api/health` does not answer 200, starts Caddy (or a Cloudflare Tunnel), installs the cron timers, prunes old images. |
| [oci-env.sh](oci-env.sh) | sourced | Makes the OCI scripts use the profile in `OCI_PROFILE` and refuse to run without one, so they never touch another tenancy in `~/.oci/config`. |

## Quick start

```bash
# 0. Oracle account: add an API key (Profile -> API keys), put the config
#    snippet in ~/.oci/config under its own section, e.g. [CCV].
export OCI_PROFILE=CCV

# 1. Network, then the server (retries until the region has A1 capacity).
SUBNET=$(bash deploy/oracle/network.sh | tail -n 1)
ssh-keygen -t ed25519 -N '' -f ~/.ssh/ccv
IP=$(OCI_SUBNET=$SUBNET SSH_PUBKEY=~/.ssh/ccv.pub bash deploy/oracle/a1-retry.sh | tail -n 1)

# 2. Prepare it and deploy the newest commit on main (first build ~15-25 min).
ssh -i ~/.ssh/ccv ubuntu@$IP 'sudo bash -s' < deploy/oracle/provision.sh
ssh -i ~/.ssh/ccv ubuntu@$IP 'sudo install -m 700 /dev/stdin /opt/cryptocurrency-cv/up.sh' < deploy/oracle/up.sh
ssh -i ~/.ssh/ccv ubuntu@$IP 'sudo bash /opt/cryptocurrency-cv/up.sh'

# 3. DNS: A records for cryptocurrency.cv and www.cryptocurrency.cv -> $IP.
#    Caddy gets the certificates as soon as the records resolve to the server.
```

Before DNS moves you can check the app through ssh: `ssh -i ~/.ssh/ccv ubuntu@$IP curl -s localhost:3000/api/health`.

## Operating

| Task | Command (on the server) |
| --- | --- |
| What is running | `sudo docker ps` and `cat /opt/cryptocurrency-cv/current` |
| App logs | `sudo docker logs --tail 100 app` |
| TLS / proxy logs | `sudo docker logs --tail 50 caddy` |
| Cron runs | `systemctl list-timers 'ccv-cron@*'` and `journalctl -u 'ccv-cron@*' -n 50` |
| Deploy newest main | `sudo bash /opt/cryptocurrency-cv/up.sh` |
| Deploy or roll back to a commit | `sudo CCV_COMMIT=<full hash> bash /opt/cryptocurrency-cv/up.sh` |
| Add a setting | edit `/opt/cryptocurrency-cv/app.env` (mode 600), then re-run `up.sh` |
| Disk use | `df -h /` and `sudo docker system df` |

## Notes

- The app boots with no settings at all (in-memory cache, no AI features). Every key in [.env.example](../../.env.example) is optional; only `CRON_SECRET`, which `provision.sh` generates, is used by default.
- Choose the account's home region with care: it cannot be changed, and Always Free A1 capacity varies by region. Regions with several availability domains give `a1-retry.sh` more places to try.
- `EDGE=tunnel` runs a Cloudflare Tunnel instead of Caddy when the domain's DNS is on Cloudflare: put `TUNNEL_TOKEN=...` in `/opt/cryptocurrency-cv/tunnel.env` and point the tunnel's public hostnames at `http://localhost:3000`. Do not route the whole site through a Workers Free plan Worker: past 100,000 requests a day Cloudflare answers with error 1027.
- Other targets: [docs/DEPLOY-CLOUDFLARE.md](../../docs/DEPLOY-CLOUDFLARE.md) (Workers Paid) and [docs/DEPLOY-GCP.md](../../docs/DEPLOY-GCP.md) (Cloud Run, no longer in use).
