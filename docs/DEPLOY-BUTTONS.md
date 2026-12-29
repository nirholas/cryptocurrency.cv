# Deploy your own copy

> **Ask before you run your own copy.** The code is public to read, with all rights reserved: running it yourself needs written permission from the owner. [Contact us](https://cryptocurrency.cv/contact) first. The hosted API at `https://cryptocurrency.cv` is free to use without asking.

Pick a platform. Each section has the one-click way, where there is one, and the manual way.

| Platform | One click | Manual | Choose it if |
| --- | --- | --- | --- |
| [Oracle Cloud](#oracle-cloud) | Yes | Yes | You want what cryptocurrency.cv runs on, with a chance of a free server |
| [Google Cloud Run](#google-cloud-run) | Yes | Yes | You already use Google Cloud |
| [Microsoft Azure](#microsoft-azure) | Yes | Yes | You already use Azure |
| [DigitalOcean](#digitalocean) | Yes | Yes | You want a simple managed app |
| [Render](#render) | Yes | Yes | You want a simple managed app with a Redis cache included |
| [Vercel](#vercel) | Yes | Yes | You have a Pro plan |
| [Koyeb](#koyeb) | Yes | Yes | You already have a paid account |
| [Any Ubuntu server](#any-ubuntu-server) | One command | Yes | You have a server, or rent one from Hetzner, Vultr or Linode |
| [AWS](#aws) | No | Yes | You already use AWS |
| [Railway](#railway) | No | Yes | You already use Railway |
| [Fly.io](#flyio) | No | Yes | You already use Fly.io |
| [Cloudflare Workers](#cloudflare-workers) | No | Yes | You want no server at all |
| [Docker](#docker) | No | Yes | You want to run it at home or try it out |

## Before you start

- **Size.** The site needs 8 GB of memory to build and about 1 GB to run. Most free plans are too small.
- **License.** The code is source-available, not open source. Read the [LICENSE](https://github.com/nirholas/cryptocurrency.cv/blob/main/LICENSE) before you run a public copy.
- **What is tested.** The Oracle scripts run cryptocurrency.cv, and the Oracle button's package passed a dry run. The other platforms follow their official documentation but have not been run from start to finish. If one fails, [open an issue](https://github.com/nirholas/cryptocurrency.cv/issues).

When it is running, do the short list in [After you deploy](#after-you-deploy).

## Oracle Cloud

You get one server with HTTPS, a shared cache, automatic restarts and scheduled jobs. The default size fits Oracle's Always Free allowance, when Oracle has capacity.

### One click

[![Deploy to Oracle Cloud](https://oci-resourcemanager-plugin.plugins.oci.oraclecloud.com/latest/deploy-to-oracle-cloud.svg)](https://cloud.oracle.com/resourcemanager/stacks/create?zipUrl=https://github.com/nirholas/cryptocurrency.cv/raw/main/deploy/oracle/stack.zip)

1. Click the button, sign in and accept the terms.
2. Choose an availability domain and paste your SSH public key. Leave the host name empty to get a working address.
3. Tick **Run apply** and create the stack.
4. The address is under **Outputs**. The site answers when the build on the server is done, in 10 to 60 minutes.

If it says `Out of host capacity`, edit the stack and choose another availability domain, or the billed shape `VM.Standard.E5.Flex`.

### Manual

Follow the [step-by-step tutorial](tutorials/deploy-oracle-cloudflare.md). It is how we deployed cryptocurrency.cv.

## Google Cloud Run

You get a managed service that adds copies as traffic grows.

### One click

[![Run on Google Cloud](https://deploy.cloud.run/button.svg)](https://deploy.cloud.run/?git_repo=https://github.com/nirholas/cryptocurrency.cv.git)

1. Click the button. It opens Google Cloud Shell.
2. Choose a project with billing on, and a region.
3. Wait for the build. The address is printed at the end.

### Manual

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git && cd cryptocurrency.cv
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com
gcloud artifacts repositories create crypto-news --repository-format=docker --location=us-central1
gcloud builds submit --config cloudbuild.yaml \
  --substitutions=_APP_URL=https://news.example.com,_GIT_SHA=$(git rev-parse HEAD)
gcloud run services update crypto-news --region us-central1 \
  --update-env-vars CRON_SECRET=$(openssl rand -hex 32)
```

If the deploy step is refused, give the Cloud Build service account the roles **Cloud Run Admin** and **Service Account User**.

## Microsoft Azure

You get one server with a fixed address and HTTPS.

### One click

[![Deploy to Azure](https://aka.ms/deploytoazurebutton)](https://portal.azure.com/#create/Microsoft.Template/uri/https%3A%2F%2Fraw.githubusercontent.com%2Fnirholas%2Fcryptocurrency.cv%2Fmain%2Fdeploy%2Fazure%2Fazuredeploy.json)

1. Click the button and sign in.
2. Create a resource group and paste your SSH public key. Leave the domain empty to get a working address.
3. Choose **Review + create**. The address is under **Outputs**.

### Manual

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git && cd cryptocurrency.cv
az group create --name crypto-news --location westeurope
az deployment group create --resource-group crypto-news \
  --template-file deploy/azure/azuredeploy.json \
  --parameters sshPublicKey="$(cat ~/.ssh/id_ed25519.pub)"
```

## DigitalOcean

You get a managed app with HTTPS.

### One click

[![Deploy to DigitalOcean](https://www.deploytodo.com/do-btn-blue.svg)](https://cloud.digitalocean.com/apps/new?repo=https://github.com/nirholas/cryptocurrency.cv/tree/main)

1. Click the button and sign in.
2. Set `CRON_SECRET` to a long random value.
3. Choose **Create**.

### Manual

Fork the repository, put your GitHub name in `.do/app.yaml`, then run:

```bash
doctl apps create --spec .do/app.yaml
```

You can also use a droplet: see [Any Ubuntu server](#any-ubuntu-server).

## Render

You get a managed app with HTTPS and a Redis cache. It needs a paid web service, because the free plan has too little memory.

### One click

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/nirholas/cryptocurrency.cv)

1. Click the button and sign in.
2. Set `NEXT_PUBLIC_APP_URL` to your address. `GROQ_API_KEY` is optional.
3. Choose **Apply**.

### Manual

Fork the repository. In Render, choose **New**, then **Blueprint**, and select your fork. It reads `render.yaml`.

## Vercel

You get a managed site on Vercel's network. It needs the **Pro** plan, because Hobby refuses scheduled jobs that run more than once a day.

### One click

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fcryptocurrency.cv&env=CRON_SECRET,NEXT_PUBLIC_APP_URL)

1. Click the button. Vercel copies the repository to your account.
2. Set `CRON_SECRET` to a long random value and `NEXT_PUBLIC_APP_URL` to your address.
3. Choose **Deploy**.

### Manual

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git && cd cryptocurrency.cv
npx vercel link
npx vercel env add CRON_SECRET production
npx vercel env add NEXT_PUBLIC_APP_URL production
npx vercel --prod
```

To use Hobby, delete `crons` from `vercel.json` in your copy.

## Koyeb

You get a managed app with HTTPS. New accounts have no free plan.

### One click

[![Deploy to Koyeb](https://www.koyeb.com/static/images/deploy/button.svg)](https://app.koyeb.com/deploy?type=git&builder=dockerfile&repository=github.com/nirholas/cryptocurrency.cv&branch=main&dockerfile=Dockerfile&name=crypto-news&ports=3000;http;/&instance_type=medium)

1. Click the button and sign in.
2. Add `CRON_SECRET` and `NEXT_PUBLIC_APP_URL`, and check that the instance has at least 2 GB of memory.
3. Choose **Deploy**.

### Manual

Fork the repository. In Koyeb, create a web service from GitHub, select your fork, choose the **Dockerfile** builder and set the port to 3000.

## Any Ubuntu server

You get the same setup as cryptocurrency.cv on any provider. Use Ubuntu 24.04 with at least 2 CPUs, 8 GB of memory and 40 GB of disk, and open ports 80 and 443.

### One command

Point an A record for your host name at the server, then run this on it:

```bash
curl -fsSL https://raw.githubusercontent.com/nirholas/cryptocurrency.cv/main/deploy/install.sh | sudo DOMAIN=news.example.com bash
```

No host name? Leave out `DOMAIN=news.example.com`, and the site answers on `https://<ip-with-dashes>.sslip.io`.

To install while the server is being created, paste [`deploy/cloud-init.yaml`](https://github.com/nirholas/cryptocurrency.cv/blob/main/deploy/cloud-init.yaml) into the provider's **user data** field.

### Manual

Run the two scripts behind it yourself, `provision.sh` and then `up.sh`: [deploy/oracle](https://github.com/nirholas/cryptocurrency.cv/tree/main/deploy/oracle).

## AWS

You get one server with a fixed address and HTTPS. There is no button, because Amazon's launch links only accept templates stored in S3.

### Manual

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git && cd cryptocurrency.cv
aws cloudformation deploy --stack-name crypto-news --capabilities CAPABILITY_IAM \
  --template-file deploy/aws/cloudformation.yaml \
  --parameter-overrides VpcId=vpc-... SubnetId=subnet-...
aws cloudformation describe-stacks --stack-name crypto-news --query 'Stacks[0].Outputs'
```

Your default VPC and one of its public subnets are fine.

## Railway

You get a managed app with HTTPS.

### Manual

1. Fork the repository.
2. In Railway, choose **New Project**, then **Deploy from GitHub repo**, and select your fork. Railway finds the `Dockerfile`.
3. Set `CRON_SECRET` and `NEXT_PUBLIC_APP_URL`.
4. Use a plan that allows at least 2 GB of memory per service.

## Fly.io

You get a small virtual machine with HTTPS.

### Manual

Change the app name in `fly.toml`, then run:

```bash
fly launch --copy-config --no-deploy
fly secrets set CRON_SECRET=$(openssl rand -hex 32)
fly deploy --build-arg NEXT_PUBLIC_APP_URL=https://<app>.fly.dev
```

## Cloudflare Workers

You get the whole site on Cloudflare's network with no server. It needs the Workers Paid plan and a build on your own computer.

### Manual

Follow [Deploying to Cloudflare Workers](DEPLOY-CLOUDFLARE.md). To put Cloudflare in front of your own server instead, see [Using Cloudflare](tutorials/deploy-oracle-cloudflare.md#using-cloudflare).

## Docker

You get two copies of the site, a cache and a WebSocket server on your own machine.

### Manual

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git && cd cryptocurrency.cv
echo "CRON_SECRET=$(openssl rand -hex 32)" > .env
docker compose up -d
```

The site is then at `http://localhost`. Coolify, Dokploy, CapRover and Portainer can use the same `docker-compose.yml`, or the `Dockerfile` with port 3000.

The CasaOS and Unraid templates in the repository do not work yet, because no Docker image is published.

## After you deploy

1. Set `CRON_SECRET` to a long random value (`openssl rand -hex 32`). The server installs do this for you.
2. Set `NEXT_PUBLIC_APP_URL` to your public address, such as `https://news.example.com`. It is built into the pages, so rebuild after changing it.
3. Optional: add `GROQ_API_KEY` to switch on the AI endpoints.
4. On Cloud Run, DigitalOcean, Render, Koyeb, Railway and Fly.io, set up a scheduler that requests `/api/cron/warm` every minute and `/api/cron/archive` every hour, with the header `Authorization: Bearer <CRON_SECRET>`. The site works without it, but first visits are slower.
5. Check it:

```bash
curl https://news.example.com/api/version
curl "https://news.example.com/api/news?limit=3"
```

## If something goes wrong

| You see | What to do |
| --- | --- |
| Build killed, or `heap out of memory` | Build with at least 8 GB. With exactly 8 GB, set the build argument `BUILD_HEAP_MB=6144` |
| The app keeps restarting | Give it at least 2 GB of memory |
| The build fails while downloading a font | Run it again. The connection to Google Fonts dropped |
| `Out of host capacity` on Oracle | Try another availability domain, or the billed `VM.Standard.E5.Flex` |
| Binance or Bybit data is missing | Use a region outside the US. Both refuse US addresses |
