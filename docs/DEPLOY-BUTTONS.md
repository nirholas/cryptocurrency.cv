# One-click deploy

Every button builds the same `Dockerfile` (Vercel and Cloudflare use their own builds). The site needs **8 GB of memory to build** and about **1 GB to run**, so most free plans are too small.

The code is source-available, not open source. Read the [LICENSE](https://github.com/nirholas/cryptocurrency.cv/blob/main/LICENSE) before you run a public copy.

## Buttons

| Platform | Button | Good to know |
| --- | --- | --- |
| Oracle Cloud | [![Deploy to Oracle Cloud](https://oci-resourcemanager-plugin.plugins.oci.oraclecloud.com/latest/deploy-to-oracle-cloud.svg)](https://cloud.oracle.com/resourcemanager/stacks/create?zipUrl=https://github.com/nirholas/cryptocurrency.cv/raw/main/deploy/oracle/stack.zip) | What cryptocurrency.cv runs on. The default server size fits the Always Free allowance, when Oracle has capacity |
| Google Cloud Run | [![Run on Google Cloud](https://deploy.cloud.run/button.svg)](https://deploy.cloud.run/?git_repo=https://github.com/nirholas/cryptocurrency.cv.git) | Builds in your Cloud Shell |
| Microsoft Azure | [![Deploy to Azure](https://aka.ms/deploytoazurebutton)](https://portal.azure.com/#create/Microsoft.Template/uri/https%3A%2F%2Fraw.githubusercontent.com%2Fnirholas%2Fcryptocurrency.cv%2Fmain%2Fdeploy%2Fazure%2Fazuredeploy.json) | One server, with HTTPS |
| DigitalOcean | [![Deploy to DigitalOcean](https://www.deploytodo.com/do-btn-blue.svg)](https://cloud.digitalocean.com/apps/new?repo=https://github.com/nirholas/cryptocurrency.cv/tree/main) | Set `CRON_SECRET` in the form |
| Render | [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/nirholas/cryptocurrency.cv) | Paid web service. The free plan has too little memory |
| Vercel | [![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fcryptocurrency.cv&env=CRON_SECRET,NEXT_PUBLIC_APP_URL) | Needs **Pro**. Hobby refuses cron jobs that run more than once a day: on Hobby, delete `crons` from `vercel.json` in your copy |
| Koyeb | [![Deploy to Koyeb](https://www.koyeb.com/static/images/deploy/button.svg)](https://app.koyeb.com/deploy?type=git&builder=dockerfile&repository=github.com/nirholas/cryptocurrency.cv&branch=main&dockerfile=Dockerfile&name=crypto-news&ports=3000;http;/&instance_type=medium) | No free plan for new accounts |
| GitHub Codespaces | [![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/nirholas/cryptocurrency.cv) | For development, not hosting |

**What we have tested.** The Oracle scripts run cryptocurrency.cv. The Oracle button's package was planned in Oracle Resource Manager, and the AWS template passes Amazon's `cfn-lint`. The other buttons follow each platform's documentation but have not been run from start to finish. If one fails, please [open an issue](https://github.com/nirholas/cryptocurrency.cv/issues).

## Any Ubuntu server, one command

For Hetzner, Vultr, Linode, a DigitalOcean droplet or a machine of your own. Use Ubuntu 24.04 with at least 2 CPUs, 8 GB of memory and 40 GB of disk, and open ports 80 and 443.

```bash
curl -fsSL https://raw.githubusercontent.com/nirholas/cryptocurrency.cv/main/deploy/install.sh | sudo DOMAIN=news.example.com bash
```

Point an A record for `DOMAIN` at the server first. Without `DOMAIN`, the site answers on `https://<ip-with-dashes>.sslip.io`. To install while the server is being created, paste [`deploy/cloud-init.yaml`](https://github.com/nirholas/cryptocurrency.cv/blob/main/deploy/cloud-init.yaml) as its user data.

## Platforms without a working button

**AWS.** Amazon's launch links only accept templates stored in S3, so use the CLI:

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git && cd cryptocurrency.cv
aws cloudformation deploy --stack-name crypto-news --capabilities CAPABILITY_IAM \
  --template-file deploy/aws/cloudformation.yaml \
  --parameter-overrides VpcId=vpc-... SubnetId=subnet-...
```

**Fly.io.** Change the app name in `fly.toml`, then:

```bash
fly launch --copy-config --no-deploy
fly secrets set CRON_SECRET=$(openssl rand -hex 32)
fly deploy --build-arg NEXT_PUBLIC_APP_URL=https://<app>.fly.dev
```

**Railway.** Fork the repository, then choose New Project, Deploy from GitHub repo. Railway finds the `Dockerfile`. Set `CRON_SECRET` and `NEXT_PUBLIC_APP_URL`, and use a plan with at least 2 GB of memory per service.

**Cloudflare Workers.** Needs Workers Paid and a build on your own machine: [DEPLOY-CLOUDFLARE.md](DEPLOY-CLOUDFLARE.md).

**Coolify, Dokploy, CapRover, Portainer.** Point them at the repository and its `Dockerfile` (port 3000) or `docker-compose.yml`.

**CasaOS and Unraid.** The templates in the repository expect a published Docker image, and there is none yet. Build the image yourself with `docker build`.

**Heroku and Netlify.** Not supported. We have not tested either one.

## After any deploy

1. Set `CRON_SECRET` to a long random value (`openssl rand -hex 32`), the same on every copy. Without it, pages can show short lists when more than one copy runs.
2. Set `NEXT_PUBLIC_APP_URL` to your public address, such as `https://news.example.com`. It is built into the pages, so rebuild after changing it.
3. Optional: add `GROQ_API_KEY` to switch on the AI endpoints.
4. On Cloud Run, Render, DigitalOcean, Koyeb, Railway and Fly.io nothing calls the cron jobs. Have any scheduler request `/api/cron/warm` every minute and `/api/cron/archive` every hour, with the header `Authorization: Bearer <CRON_SECRET>`. The site works without them, but first visits are slower.
5. Check it: `curl https://your-site/api/version` and `curl "https://your-site/api/news?limit=3"`.

## If something goes wrong

| You see | Cause and fix |
| --- | --- |
| Build killed, or `heap out of memory` | Less than 8 GB to build. Use a bigger builder, or set the build argument `BUILD_HEAP_MB=6144` on an 8 GB one |
| The app restarts again and again | Less than 2 GB to run |
| Build fails while downloading a font | A dropped connection to Google Fonts. Run the build again |
| `Out of host capacity` on Oracle | No free servers in that zone. Try another availability domain, or the billed `VM.Standard.E5.Flex` |
| Binance or Bybit data is missing | Both refuse US addresses. Choose a region elsewhere if you need them |
