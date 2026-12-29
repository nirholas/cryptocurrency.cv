# Tutorial: deploy the site the way we do

> **Ask before you run your own copy.** The code is public to read, with all rights reserved: running it yourself needs written permission from the owner. [Contact us](https://cryptocurrency.cv/contact) first. The hosted API at `https://cryptocurrency.cv` is free to use without asking.

cryptocurrency.cv runs on one Oracle Cloud server. This is the path we took on 2026-12-17, from an empty account to a live site, with the problems we hit. The last part covers Cloudflare.

Want the short version? Use the Oracle button in [Deploy your own copy](../DEPLOY-BUTTONS.md).

## What you get

```
visitor -> your domain -> Caddy (HTTPS) -> nginx (shared cache) -> 3 copies of the site
```

New versions start next to the old ones and take over only after they answer real requests, so updates do not interrupt visitors.

## 1. Create the Oracle account

Sign up at [cloud.oracle.com](https://cloud.oracle.com). The **home region cannot be changed later**. Ours is Chicago, where Binance answers `451` and Bybit `403`, because both refuse US addresses. If you need their data, choose a region outside the US.

## 2. Give the scripts access

Install the [OCI CLI](https://docs.oracle.com/iaas/Content/API/SDKDocs/cliinstall.htm) on your computer, then make two keys:

```bash
mkdir -p ~/.oci
openssl genrsa -out ~/.oci/news.pem 2048 && chmod 600 ~/.oci/news.pem
openssl rsa -pubout -in ~/.oci/news.pem -out ~/.oci/news_public.pem
ssh-keygen -t ed25519 -N '' -f ~/.ssh/news
```

In the Oracle console open your profile, then API keys, Add API key, Paste a public key, and paste `news_public.pem`. Oracle shows a configuration preview. Put it in `~/.oci/config` with the heading `[NEWS]` and set `key_file=~/.oci/news.pem`.

## 3. Create the network and the server

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git && cd cryptocurrency.cv
export OCI_PROFILE=NEWS
SUBNET=$(bash deploy/oracle/network.sh | tail -n 1)
IP=$(OCI_SUBNET=$SUBNET SSH_PUBKEY=~/.ssh/news.pub bash deploy/oracle/a1-retry.sh | tail -n 1)
echo $IP
```

The second script asks for the free Arm server (4 CPUs, 24 GB) until Oracle has one. **We got `Out of host capacity` in all three Chicago zones, 12 times in 45 minutes**, so we took a billed AMD server, which started on the first try:

```bash
IP=$(SHAPE=VM.Standard.E5.Flex OCPUS=2 MEM_GB=24 OCI_SUBNET=$SUBNET SSH_PUBKEY=~/.ssh/news.pub \
  bash deploy/oracle/a1-retry.sh | tail -n 1)
```

At December 2026 list prices that is $0.108 an hour, about $79 a month. The address is reserved, so you can replace the server later without touching DNS.

## 4. Point your domain at it

At your DNS provider, create two A records with the value of `$IP`: one for `@` and one for `www`. Leave MX and TXT records alone, because they carry your email.

## 5. Install the site

```bash
ssh -i ~/.ssh/news ubuntu@$IP \
  'curl -fsSL https://raw.githubusercontent.com/nirholas/cryptocurrency.cv/main/deploy/install.sh | sudo DOMAIN=news.example.com WWW=1 bash'
```

This installs Docker, builds the site, starts it, gets the HTTPS certificate and sets up the scheduled jobs. Our first build took about 10 minutes. If your connection drops, run the same command again.

## 6. Add your keys and check

Every key is optional. Put them in `/opt/cryptocurrency-cv/app.env`, one `NAME=value` per line, then apply them:

```bash
ssh -i ~/.ssh/news ubuntu@$IP
sudo nano /opt/cryptocurrency-cv/app.env
sudo bash /opt/cryptocurrency-cv/up.sh
```

Then check the live site. Ours passed with 60 checks:

```bash
DOMAIN=news.example.com bash deploy/oracle/verify.sh https://news.example.com
```

## Day to day

| Task | On the server |
| --- | --- |
| Update to the newest version | `sudo bash /opt/cryptocurrency-cv/up.sh` |
| Go back to an older version | `sudo CCV_COMMIT=<full hash> bash /opt/cryptocurrency-cv/up.sh` |
| See what is running | `sudo docker ps` |
| Read the logs | `sudo docker logs --tail 100 app-blue-1` (or `app-green-1`) |

More commands: [deploy/oracle](https://github.com/nirholas/cryptocurrency.cv/tree/main/deploy/oracle).

## Using Cloudflare

cryptocurrency.cv does not use Cloudflare today. The repository supports it in two ways.

**Cloudflare in front of your server.** Move the domain's DNS to Cloudflare, create a Tunnel, and point its public hostname at `http://localhost:8080`. Then, on the server:

```bash
echo 'TUNNEL_TOKEN=<token from Cloudflare>' | sudo tee /opt/cryptocurrency-cv/tunnel.env >/dev/null
sudo chmod 600 /opt/cryptocurrency-cv/tunnel.env
echo 'EDGE=tunnel' | sudo tee -a /opt/cryptocurrency-cv/deploy.env
sudo bash /opt/cryptocurrency-cv/up.sh
```

Use the tunnel rather than switching an A record to the orange cloud. Without the tunnel, the site sees Cloudflare's addresses instead of your visitors' and limits them all as if they were a few people.

**The whole site on Cloudflare Workers, with no server.** This needs the Workers Paid plan: [DEPLOY-CLOUDFLARE.md](../DEPLOY-CLOUDFLARE.md).
