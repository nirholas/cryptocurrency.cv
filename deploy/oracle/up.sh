#!/usr/bin/env bash
#
# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# Build and run cryptocurrency.cv on a server prepared by provision.sh. Run ON
# the server as root:
#
#   sudo bash /opt/cryptocurrency-cv/up.sh                 # newest commit on main
#   sudo CCV_COMMIT=<full hash> bash /opt/cryptocurrency-cv/up.sh
#
#   visitor -> Caddy (TLS, 80/443) -> nginx (shared cache, 127.0.0.1:8080)
#           -> app replicas (127.0.0.1:31xx or 32xx) -> Valkey (cache they share)
#
# This reproduces what the site had on Google Cloud: up to four instances
# behind Cloud CDN. The app sets s-maxage on its API responses and its
# per-visitor limits assume a shared cache answers most repeats, so the cache
# is part of the site, not an optimisation.
#
# Deploys do not interrupt the site. Each commit becomes its own image, built
# while the current one serves. The new replicas start next to the old ones on
# a second set of ports ("blue" and "green"), each must answer real requests
# (see check_replica), and only then does nginx switch. If any check fails the
# new replicas are removed and nothing changes for visitors. Running it for a
# commit that is already built only switches, which is also how you roll back.
#
# In front of nginx, one of:
#   EDGE=caddy  (default) Caddy on ports 80/443 with automatic Let's Encrypt
#               certificates. DNS stays wherever it is: point the A records of
#               DOMAIN and www.DOMAIN at this server.
#   EDGE=tunnel Cloudflare Tunnel (no inbound ports; the zone must be on
#               Cloudflare). Needs ${ROOT}/tunnel.env with TUNNEL_TOKEN=...,
#               and the tunnel's public hostnames pointed at http://localhost:8080.
#   EDGE=none   nginx only, on 127.0.0.1:8080.
#
# systemd timers run the crons of vercel.json and a watchdog (watch.sh), which
# restarts a replica that stopped answering and starts a proxy that exited.
#
# Environment:
#   CCV_COMMIT      commit to deploy (default: head of main)
#   CCV_REPO        git URL (default https://github.com/nirholas/cryptocurrency.cv)
#   ROOT            install directory (default /opt/cryptocurrency-cv)
#   DOMAIN          site host (default cryptocurrency.cv). It is built into the
#                   pages, so changing it builds the image again
#   WWW=0           do not serve and redirect www.DOMAIN
#   ACME_EMAIL      optional contact for Let's Encrypt
#   REPLICAS        app containers (default: one per CPU less one, 1 to 4)
#   HEAP_MB         Node heap per replica (default: RAM left after 9 GB for the
#                   build and system, split evenly, 1024 to 5120)
#   BUILD_ATTEMPTS  tries before a build counts as failed (default 4). The
#                   build downloads Google Fonts, and one dropped connection
#                   fails it; finished steps are cached between tries.
#   BUILD_ONLY=1    build the image and stop
#   Any of CCV_REPO, DOMAIN, WWW, EDGE, ACME_EMAIL, REPLICAS and HEAP_MB can be
#   kept in ${ROOT}/deploy.env (KEY=value lines) instead of given each time.
#   DRAIN_SECONDS   time old replicas get to finish requests (default 35)
#   KEEP_IMAGES     built images kept, current included (default 3)

set -uo pipefail

ROOT="${ROOT:-/opt/cryptocurrency-cv}"
# Saved choices of this server (deploy/install.sh writes them); the environment wins.
if [[ -f "${ROOT}/deploy.env" ]]; then
  while IFS='=' read -r key value; do
    [[ "${key}" =~ ^(CCV_REPO|DOMAIN|WWW|EDGE|ACME_EMAIL|REPLICAS|HEAP_MB)$ && -z "${!key:-}" ]] && printf -v "${key}" '%s' "${value}"
  done < "${ROOT}/deploy.env"
fi
REPO="${CCV_REPO:-https://github.com/nirholas/cryptocurrency.cv}"
EDGE="${EDGE:-caddy}"
DOMAIN="${DOMAIN:-cryptocurrency.cv}"
WWW="${WWW:-1}"
KEEP="${KEEP_IMAGES:-3}"
DRAIN="${DRAIN_SECONDS:-35}"
SRC="${ROOT}/src"

log() { printf '[up] %s\n' "$*"; }
die() { printf '[up] ERROR: %s\n' "$*" >&2; exit 1; }

[[ "$(id -u)" -eq 0 ]] || die "run as root"
[[ -f "${ROOT}/app.env" ]] || die "${ROOT}/app.env is missing (run provision.sh)"
grep -q '^CRON_SECRET=.' "${ROOT}/app.env" || die "app.env has no CRON_SECRET: replicas would reject each other's cookies"
case "${EDGE}" in caddy|tunnel|none) ;; *) die "EDGE must be caddy, tunnel or none" ;; esac

# One deploy at a time.
exec 9>"${ROOT}/up.lock"
flock -n 9 || die "another up.sh is running"

cpus="$(nproc)"
mem_mb="$(awk '/^MemTotal:/ {print int($2 / 1024)}' /proc/meminfo)"
clamp() { local v="$1"; (( v < $2 )) && v="$2"; (( v > $3 )) && v="$3"; echo "${v}"; }
REPLICAS="${REPLICAS:-$(clamp $((cpus - 1)) 1 4)}"
[[ "${REPLICAS}" =~ ^[1-9]$ ]] || die "REPLICAS must be 1 to 9"
HEAP_MB="${HEAP_MB:-$(clamp $(((mem_mb - 9000) / REPLICAS)) 1024 5120)}"

COMMIT="${CCV_COMMIT:-$(git ls-remote "${REPO}" refs/heads/main | cut -f1)}"
[[ "${COMMIT}" =~ ^[0-9a-f]{40}$ ]] || die "CCV_COMMIT must be a full 40-character commit hash (got '${COMMIT}')"
IMAGE="cryptocurrency-cv:${COMMIT}"

# --- build (the running site is untouched meanwhile) ---------------------------
built_for="$(docker image inspect -f '{{index .Config.Labels "ccv.domain"}}' "${IMAGE}" 2>/dev/null)"
if docker image inspect "${IMAGE}" >/dev/null 2>&1 && [[ -z "${built_for}" || "${built_for}" == "${DOMAIN}" ]]; then
  log "${COMMIT} is already built"
else
  log "building ${COMMIT}"
  if [[ ! -d "${SRC}/.git" ]]; then
    rm -rf "${SRC}"
    git init -q "${SRC}"
    git -C "${SRC}" remote add origin "${REPO}"
  fi
  git -C "${SRC}" fetch -q --depth 1 origin "${COMMIT}" && git -C "${SRC}" checkout -q -f FETCH_HEAD \
    && git -C "${SRC}" clean -qfdx || die "could not fetch ${COMMIT} from ${REPO}"
  started=$(date +%s)
  built=0
  build_heap=8192
  (( mem_mb < 12000 )) && build_heap=6144 # peak use is then about 6 GB
  for attempt in $(seq 1 "${BUILD_ATTEMPTS:-4}"); do
    if docker build --progress=plain -t "${IMAGE}" \
      --build-arg GIT_SHA="${COMMIT}" --build-arg BUILD_TIME="$(date -u +%FT%TZ)" \
      --build-arg NEXT_PUBLIC_APP_URL="https://${DOMAIN}" --label "ccv.domain=${DOMAIN}" \
      --build-arg BUILD_HEAP_MB="${build_heap}" \
      "${SRC}" > "${ROOT}/build.log" 2>&1; then
      built=1
      break
    fi
    log "build attempt ${attempt} failed: $(grep -m1 -iE 'timed out|ECONN|Error:|ERROR' "${ROOT}/build.log" | cut -c1-160)"
    sleep 10
  done
  (( built )) || die "build of ${COMMIT} failed; the running site is unchanged (see ${ROOT}/build.log)"
  log "built ${IMAGE} in $(( ($(date +%s) - started) / 60 )) min"
fi
if [[ "${BUILD_ONLY:-0}" == "1" ]]; then
  log "BUILD_ONLY=1: image ready, the live site is unchanged"
  exit 0
fi

# --- start the new replicas next to the live ones --------------------------------
live="$(cat "${ROOT}/live" 2>/dev/null || true)"
if [[ "${live}" == "blue" ]]; then next=green base=3200; else next=blue base=3100; fi
previous="$(cat "${ROOT}/current" 2>/dev/null || true)"

# --- cache shared by the replicas ---------------------------------------------------
# Valkey, a Redis replacement, on a private network with no published port. It
# holds nothing that cannot be fetched again, so it writes nothing to disk. The
# app works from its own memory without it, so a failure here never stops a
# deploy. A REDIS_URL in app.env is used instead when there is one.
CACHE_IMAGE="valkey/valkey:8-alpine"
SHARED_CACHE=0
start_cache() {
  local i
  docker network inspect ccv >/dev/null 2>&1 || docker network create ccv >/dev/null || return 1
  if [[ -n "$(docker ps -aq --filter 'name=^ccv-cache$')" ]]; then
    docker start ccv-cache >/dev/null || return 1
  else
    docker run -d --name ccv-cache --restart unless-stopped --network ccv --memory 400m \
      "${CACHE_IMAGE}" valkey-server --save '' --appendonly no \
      --maxmemory 256mb --maxmemory-policy allkeys-lru >/dev/null || return 1
  fi
  for i in $(seq 1 15); do
    [[ "$(docker exec ccv-cache valkey-cli ping 2>/dev/null)" == PONG ]] && return 0
    sleep 1
  done
  return 1
}
if grep -q '^REDIS_URL=.' "${ROOT}/app.env"; then
  log "shared cache: the REDIS_URL in app.env"
elif start_cache; then
  SHARED_CACHE=1
  log "shared cache: ccv-cache"
else
  log "WARNING: ccv-cache did not start; each replica keeps its own cache"
fi

# Saved articles live outside the containers, so a deploy never touches them.
# 1001 is the user the app runs as in the image.
install -d -o 1001 -g 1001 "${ROOT}/archive" || die "could not create ${ROOT}/archive"
# Alerts, newsletter and push subscriptions: one SQLite file that all replicas open
install -d -o 1001 -g 1001 -m 700 "${ROOT}/db" || die "could not create ${ROOT}/db"

remove_color() {
  docker ps -aq --filter "label=ccv.color=$1" | xargs -r docker rm -f >/dev/null 2>&1
}
start_replica() { # number
  # host-gateway: the site's own public name resolves to this server's edge
  # inside the container, so self-requests never depend on public DNS.
  local name="app-${next}-$1" cache=()
  (( SHARED_CACHE )) && cache=(-e REDIS_URL=redis://ccv-cache:6379)
  docker create --name "${name}" --label "ccv.color=${next}" --label ccv.role=app \
    --restart unless-stopped --init --memory "$((HEAP_MB + 3072))m" \
    --add-host "${DOMAIN}:host-gateway" \
    --env-file "${ROOT}/app.env" \
    -v "${ROOT}/archive:/data/archive" -e ARTICLE_STORE_DIR=/data/archive \
    -v "${ROOT}/db:/data/db" -e DATABASE_FILE=/data/db/site.db \
    -e NODE_OPTIONS="--max-old-space-size=${HEAP_MB}" -e WARM_LOOPBACK=1 "${cache[@]}" \
    --health-cmd 'wget -q -T 8 -O /dev/null http://127.0.0.1:3000/api/version' \
    --health-interval 20s --health-timeout 10s --health-retries 4 --health-start-period 60s \
    -p "127.0.0.1:$((base + $1)):3000" "${IMAGE}" >/dev/null || return 1
  # Joined as a second network, so everything else about the container's
  # networking (published port, host-gateway) stays on the default one.
  if (( SHARED_CACHE )); then docker network connect ccv "${name}" || return 1; fi
  docker start "${name}" >/dev/null
}
get() { curl -s -m "${3:-25}" -o "$2" -w '%{http_code}' -H 'X-Forwarded-Proto: https' -H "Host: ${DOMAIN}" "$1" || true; }
check_replica() { # port; succeeds once the replica really serves the site
  local url="http://127.0.0.1:$1" out code i
  out="$(mktemp)"
  for i in $(seq 1 60); do
    code="$(get "${url}/api/version" "${out}" 10)"
    [[ "${code}" == 200 ]] && grep -q "${COMMIT}" "${out}" && break
    (( i == 60 )) && { rm -f "${out}"; log "port $1: /api/version answered '${code}'"; return 1; }
    sleep 2
  done
  code="$(get "${url}/" "${out}")"
  if [[ "${code}" != 200 ]] || ! grep -qi '</html>' "${out}"; then
    rm -f "${out}"; log "port $1: / answered '${code}'"; return 1
  fi
  # Fills the news aggregate; feeds can be slow on the first pass.
  "${ROOT}/cron.sh" warm "$1" >/dev/null 2>&1
  for i in 1 2 3 4 5 6; do
    code="$(get "${url}/api/news?limit=3" "${out}" 40)"
    [[ "${code}" == 200 ]] && grep -q '"title"' "${out}" && { rm -f "${out}"; return 0; }
    sleep 5
  done
  rm -f "${out}"; log "port $1: /api/news answered '${code}' without articles"
  return 1
}

# --- cron runner (also used by check_replica) --------------------------------------
cat > "${ROOT}/cron.sh" <<'CRON'
#!/usr/bin/env bash
# cron.sh <name> [port]: call /api/cron/<name> on the live app replicas.
# `warm` runs on every replica, because each keeps its own in-memory cache;
# any other job runs once. With a port, only that replica is called.
set -uo pipefail
root="$(cd "$(dirname "$0")" && pwd)"
secret="$(sed -n 's/^CRON_SECRET=//p' "${root}/app.env" | head -n 1)"
if [[ -n "${2:-}" ]]; then
  ports=("$2")
else
  mapfile -t ports < <(sed -nE 's/.*server 127\.0\.0\.1:([0-9]+).*/\1/p' "${root}/edge/upstream.conf")
  [[ "$1" == "warm" ]] || ports=("${ports[0]}")
fi
call() {
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' -m 280 -H @- "http://127.0.0.1:$2/api/cron/$1" <<< "Authorization: Bearer ${secret}")"
  echo "/api/cron/$1 on $2 -> ${code}"
  [[ "${code}" == 2* ]]
}
pids=() rc=0
for port in "${ports[@]}"; do call "$1" "${port}" & pids+=($!); done
for pid in "${pids[@]}"; do wait "${pid}" || rc=1; done
exit "${rc}"
CRON
chmod 700 "${ROOT}/cron.sh"

remove_color "${next}"
log "starting ${REPLICAS} ${next} replicas (${HEAP_MB} MB heap each)"
ok=1
for n in $(seq 1 "${REPLICAS}"); do start_replica "${n}" || ok=0; done
if (( ok )); then
  for n in $(seq 1 "${REPLICAS}"); do
    check_replica "$((base + n))" || { ok=0; docker logs --tail 40 "app-${next}-${n}" 2>&1 | sed 's/^/[app] /'; break; }
  done
fi
if (( ! ok )); then
  remove_color "${next}"
  [[ -n "${live}" ]] && die "${COMMIT} did not pass its checks; the site still serves ${previous}"
  die "${COMMIT} did not pass its checks"
fi
log "${REPLICAS} replicas answer with ${COMMIT}"

# --- nginx: shared cache and load balancer ------------------------------------------
# Directories, not single files, are mounted into the proxies: replacing a
# bind-mounted file leaves the container looking at the old one.
install -d -m 0755 "${ROOT}/edge" "${ROOT}/caddy"
cp -f "${ROOT}/edge/upstream.conf" "${ROOT}/upstream.previous" 2>/dev/null || true
{
  echo "# Written by up.sh: ${next}, ${COMMIT}"
  echo "upstream ccv_app {"
  echo "    least_conn;"
  for n in $(seq 1 "${REPLICAS}"); do echo "    server 127.0.0.1:$((base + n)) max_fails=3 fail_timeout=10s;"; done
  echo "    keepalive 64;"
  echo "}"
} > "${ROOT}/edge/upstream.conf"

domain_re="${DOMAIN//./\\.}"
if [[ "${EDGE}" == "tunnel" ]]; then client_ip='$http_cf_connecting_ip'; else client_ip='$http_x_forwarded_for'; fi
cat > "${ROOT}/edge/nginx.conf" <<'NGINX'
worker_processes auto;
worker_rlimit_nofile 65535;
worker_shutdown_timeout 320s;
error_log /dev/stderr warn;
pid /run/nginx.pid;
events { worker_connections 8192; }

http {
include /etc/nginx/mime.types;
default_type application/octet-stream;
sendfile on;
keepalive_timeout 75s;
map_hash_bucket_size 256;
include /etc/nginx/ccv/upstream.conf;

# Written by up.sh. Honours the Cache-Control the app sends, as Cloud CDN did:
# s-maxage, stale-while-revalidate, one upstream request per expired entry, and
# a stale copy for up to a day when the app fails.
proxy_cache_path /var/cache/nginx/ccv levels=1:2 keys_zone=ccv:64m max_size=8g inactive=24h use_temp_path=off;

log_format ccv '$time_iso8601 "$request_method $uri" $status $body_bytes_sent '
               '$request_time $upstream_cache_status $upstream_addr';

# The API answers the site's own pages in full and anonymous callers with a
# sample, at the same URL. Each kind of caller gets its own cache entry.
map "$cookie_fcn_fp|$http_sec_fetch_site|$http_origin|$http_referer" $ccv_caller {
    default anon;
    "~^[^|]+\|same-(origin|site)\|" own;
    "~^[^|]+\|[^|]*\|https://(www\.)?__DOMAIN_RE__\|" own;
    "~^[^|]+\|[^|]*\|\|https://(www\.)?__DOMAIN_RE__/" own;
    "~\|https://([a-z0-9-]+\.)*(sperax\.(io|chat)|x402scan\.com)(/|\||$)" partner;
}
# The app marks full answers with X-SperaxOS. A caller with a forged or expired
# cookie gets the sample, which must not be stored as the site's own copy.
map "$ccv_caller:$upstream_http_x_speraxos" $ccv_wrong_caller {
    default 0;
    "~^anon:." 1;
    "~^(own|partner):$" 1;
}
# Never store or reuse answers to requests that carry a credential or payment.
map "$http_authorization$http_x_api_key$http_x_payment$http_payment_signature$http_x_fcn_internal$http_x_speraxos_signature$http_x_speraxos_token$http_x_batch_auth$arg_api_key" $ccv_private {
    default 1;
    "" 0;
}
map $upstream_status $ccv_not_storable { default 1; "~(200|204|301|308|404|410)$" 0; }

proxy_http_version 1.1;
proxy_set_header Connection "";
proxy_set_header Host $http_host;
proxy_set_header X-Real-IP __CLIENT_IP__;
proxy_set_header X-Forwarded-For __CLIENT_IP__;
proxy_set_header X-Forwarded-Proto https;
proxy_connect_timeout 3s;
proxy_send_timeout 60s;
proxy_read_timeout 300s;
proxy_next_upstream error;
proxy_next_upstream_tries 2;
proxy_buffer_size 32k;
proxy_buffers 16 32k;
proxy_busy_buffers_size 64k;

server {
    listen 127.0.0.1:8080 default_server;
    server_name _;
    server_tokens off;
    access_log /dev/stdout ccv;
    client_max_body_size 11m;
    large_client_header_buffers 4 32k;

    proxy_cache_lock on;
    proxy_cache_lock_timeout 10s;
    proxy_cache_lock_age 25s;
    proxy_cache_background_update on;
    proxy_cache_revalidate on;
    proxy_cache_use_stale error timeout http_500 http_502 http_503 http_504;

    location = /_edge/health { access_log off; return 200 "ok\n"; }

    # Timers on this server call the replicas directly; nobody else needs these.
    location ^~ /api/cron/ { return 403; }

    # Event streams and MCP: pass every byte on as it arrives.
    location ~ ^/api/(mcp$|sse|.*stream) {
        proxy_pass http://ccv_app;
        proxy_buffering off;
        proxy_cache off;
    }

    location /api/ {
        proxy_pass http://ccv_app;
        proxy_cache ccv;
        proxy_cache_key "$ccv_caller|$host$request_uri";
        proxy_cache_bypass $ccv_private;
        proxy_no_cache $ccv_private $ccv_wrong_caller $ccv_not_storable;
        add_header X-Cache $upstream_cache_status always;
    }

    # Build assets, optimised images and plain files: the same for everyone.
    # Cached copies of old chunks also keep pages opened before a deploy working.
    location ~ ^/_next/(static|image) {
        proxy_pass http://ccv_app;
        proxy_cache ccv;
        proxy_cache_key "$host$request_uri";
        proxy_no_cache $ccv_not_storable;
        add_header X-Cache $upstream_cache_status always;
    }
    location ~* \.(ico|png|jpe?g|gif|svg|webp|avif|woff2?|css|js|map|xml|json|txt|mp3|mp4|webmanifest)$ {
        proxy_pass http://ccv_app;
        proxy_cache ccv;
        proxy_cache_key "$host$request_uri";
        proxy_cache_bypass $ccv_private;
        proxy_no_cache $ccv_private $ccv_not_storable;
        add_header X-Cache $upstream_cache_status always;
    }

    # Pages carry a per-visitor cookie and a CSP nonce, so they are never shared.
    location / {
        proxy_pass http://ccv_app;
        proxy_buffering off;
    }
}
}
NGINX
sed -i -e "s/__DOMAIN_RE__/${domain_re//\\/\\\\}/g" -e "s/__CLIENT_IP__/${client_ip}/g" "${ROOT}/edge/nginx.conf"

nginx_run=(docker run -d --name edge --restart unless-stopped --network host
  -v "${ROOT}/edge":/etc/nginx/ccv:ro -v ccv_cache:/var/cache/nginx nginx:1.29-alpine
  nginx -c /etc/nginx/ccv/nginx.conf -g 'daemon off;')
if ! docker run --rm --network host -v "${ROOT}/edge":/etc/nginx/ccv:ro nginx:1.29-alpine nginx -t -c /etc/nginx/ccv/nginx.conf >/dev/null 2>"${ROOT}/nginx-test.log"; then
  cp -f "${ROOT}/upstream.previous" "${ROOT}/edge/upstream.conf" 2>/dev/null
  remove_color "${next}"
  die "nginx rejected its configuration; nothing was switched: $(grep -m1 emerg "${ROOT}/nginx-test.log")"
fi
if [[ -n "$(docker ps -q --filter name='^edge$')" ]]; then
  docker exec edge nginx -s reload >/dev/null 2>&1 || die "nginx reload failed: docker logs edge"
else
  docker rm -f edge >/dev/null 2>&1
  "${nginx_run[@]}" >/dev/null || die "could not start nginx"
fi
for i in $(seq 1 30); do
  served="$(curl -s -m 10 -H "Host: ${DOMAIN}" -H 'X-Forwarded-For: 127.0.0.1' http://127.0.0.1:8080/api/version | grep -c "${COMMIT}")"
  [[ "${served}" == 1 ]] && break
  sleep 1
done
if [[ "${served}" != 1 ]]; then
  if [[ -n "${live}" ]]; then
    cp -f "${ROOT}/upstream.previous" "${ROOT}/edge/upstream.conf"
    docker exec edge nginx -s reload >/dev/null 2>&1
    remove_color "${next}"
    die "nginx did not reach the new replicas; switched back to ${previous}"
  fi
  die "nginx does not answer with ${COMMIT}: docker logs edge"
fi
echo "${next}" > "${ROOT}/live"
echo "${COMMIT}" > "${ROOT}/current"
log "site is serving ${COMMIT} (${next})"

if [[ -n "${live}" && "${live}" != "${next}" ]]; then
  log "letting ${live} finish its requests for ${DRAIN}s"
  sleep "${DRAIN}"
  remove_color "${live}"
fi
docker rm -f app >/dev/null 2>&1 # single container of earlier versions of this script

# --- public edge -----------------------------------------------------------------------
if [[ "${EDGE}" == "caddy" ]]; then
  docker rm -f cloudflared >/dev/null 2>&1
  {
    [[ -n "${ACME_EMAIL:-}" ]] && printf '{\n\temail %s\n}\n\n' "${ACME_EMAIL}"
    # Caddy compresses, so nginx keeps one uncompressed copy instead of one per
    # Accept-Encoding. Caddy also replaces any X-Forwarded-For a visitor sends.
    printf '%s {\n\tencode zstd gzip\n\treverse_proxy 127.0.0.1:8080 {\n\t\theader_up -Accept-Encoding\n\t\tflush_interval -1\n\t}\n}\n\n' "${DOMAIN}"
    # Listing http:// and https:// explicitly sends http://www straight to the apex in one
    # hop; a bare www address made Caddy go http://www -> https://www -> apex.
    [[ "${WWW}" == 0 ]] || printf 'http://www.%s, https://www.%s {\n\tredir https://%s{uri} 308\n}\n' "${DOMAIN}" "${DOMAIN}" "${DOMAIN}"
  } > "${ROOT}/caddy/Caddyfile.new"
  changed=1
  cmp -s "${ROOT}/caddy/Caddyfile.new" "${ROOT}/caddy/Caddyfile" && changed=0
  mv "${ROOT}/caddy/Caddyfile.new" "${ROOT}/caddy/Caddyfile"
  if [[ -n "$(docker ps -q --filter name='^caddy$')" ]]; then
    (( changed )) && { docker exec caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 && log "caddy reloaded" || die "caddy rejected its configuration"; }
  else
    docker rm -f caddy >/dev/null 2>&1
    docker run -d --name caddy --restart unless-stopped --network host \
      -v "${ROOT}/caddy":/etc/caddy:ro -v caddy_data:/data -v caddy_config:/config \
      caddy:2 >/dev/null || die "could not start caddy"
    log "caddy started for ${DOMAIN}$([[ "${WWW}" == 0 ]] || echo " and www.${DOMAIN}")"
  fi
elif [[ "${EDGE}" == "tunnel" ]]; then
  docker rm -f caddy >/dev/null 2>&1
  if [[ -z "$(docker ps -q --filter name='^cloudflared$')" ]]; then
    [[ -f "${ROOT}/tunnel.env" ]] || die "${ROOT}/tunnel.env is missing"
    docker rm -f cloudflared >/dev/null 2>&1
    docker run -d --name cloudflared --restart unless-stopped --network host \
      --env-file "${ROOT}/tunnel.env" cloudflare/cloudflared:latest tunnel --no-autoupdate run >/dev/null
    sleep 15
    log "tunnel connections registered: $(docker logs cloudflared 2>&1 | grep -c 'Registered tunnel connection')"
  else
    log "tunnel connector already running"
  fi
fi

# --- watchdog ------------------------------------------------------------------------------
# Optional ${ROOT}/watch.env: WATCHDOG_PING_URL=<https URL> is requested each
# minute the public site answers. Pointed at an outside monitor that expects
# the ping, it raises an alarm when this whole server is gone.
cat > "${ROOT}/watch.sh" <<'WATCH'
#!/usr/bin/env bash
set -uo pipefail
root="$(cd "$(dirname "$0")" && pwd)"
domain=__DOMAIN__ edge=__EDGE__
exec 9>"${root}/up.lock"; flock -n 9 || exit 0 # a deploy is running
# One replica per run, so a shared cause (a dead upstream, say) never takes all down at once.
bad="$(docker ps --filter label=ccv.role=app --filter health=unhealthy --format '{{.Names}}' | head -n 1)"
[[ -n "${bad}" ]] && { echo "restarting ${bad}: it stopped answering"; docker restart "${bad}" >/dev/null; }
for name in $([[ -n "$(docker ps -aq --filter 'name=^ccv-cache$')" ]] && echo ccv-cache) edge $([[ "${edge}" == caddy ]] && echo caddy) $([[ "${edge}" == tunnel ]] && echo cloudflared); do
  [[ -n "$(docker ps -q --filter "name=^${name}$")" ]] || { echo "starting ${name}"; docker start "${name}" >/dev/null; }
done
used="$(df --output=pcent / | tail -n 1 | tr -dc 0-9)"
(( used > 85 )) && { echo "disk ${used}% full: clearing the build cache"; docker builder prune -af >/dev/null 2>&1; }
[[ "${edge}" == none ]] && exit 0
if [[ "${edge}" == caddy ]] && ! curl -s -o /dev/null -m 10 --resolve "${domain}:443:127.0.0.1" "https://${domain}/_edge/health"; then
  # No certificate yet. Caddy waits longer after each failed try, so once DNS
  # points here, start its clock again (at most every 10 minutes).
  ip="$(curl -s -m 10 https://checkip.amazonaws.com)"
  seen="$(getent ahostsv4 "${domain}" | awk '{print $1; exit}')"
  stamp="${root}/caddy.retry"
  if [[ -n "${ip}" && "${ip}" == "${seen}" && -z "$(find "${stamp}" -mmin -10 2>/dev/null)" ]]; then
    echo "DNS points here: asking caddy for the certificate again"
    touch "${stamp}"; docker restart caddy >/dev/null
  fi
  exit 0
fi
# shellcheck source=/dev/null
[[ -f "${root}/watch.env" ]] && . "${root}/watch.env"
if [[ -n "${WATCHDOG_PING_URL:-}" ]]; then
  code="$(curl -s -o /dev/null -m 20 -w '%{http_code}' "https://${domain}/api/version")"
  [[ "${code}" == 200 ]] && curl -s -o /dev/null -m 10 "${WATCHDOG_PING_URL}"
fi
exit 0
WATCH
sed -i -e "s/__DOMAIN__/${DOMAIN}/" -e "s/__EDGE__/${EDGE}/" "${ROOT}/watch.sh"
chmod 700 "${ROOT}/watch.sh"

# --- timers (cron schedules of vercel.json) --------------------------------------------------
unit() { # name description command
  printf '[Unit]\nDescription=%s\nAfter=docker.service\n\n[Service]\nType=oneshot\nExecStart=%s\n' "$2" "$3" \
    > "/etc/systemd/system/$1.service"
}
timer() { # name description OnCalendar
  printf '[Unit]\nDescription=%s\n\n[Timer]\nOnCalendar=%s\nAccuracySec=1s\n\n[Install]\nWantedBy=timers.target\n' "$2" "$3" \
    > "/etc/systemd/system/$1.timer"
}
unit 'ccv-cron@' 'cryptocurrency.cv cron /api/cron/%i' "${ROOT}/cron.sh %i"
unit ccv-watch 'cryptocurrency.cv watchdog' "${ROOT}/watch.sh"
timer ccv-cron@warm 'cryptocurrency.cv warm' '*-*-* *:*:00'
# Busy feeds list an article for less than an hour, so this runs more often than vercel.json
timer ccv-cron@archive 'cryptocurrency.cv archive' '*-*-* *:05/10:00'
timer ccv-cron@expire-subscriptions 'cryptocurrency.cv expire-subscriptions' '*-*-* 03:15:00'
# Sends users' price, keyword and rule alerts
timer ccv-cron@alerts 'cryptocurrency.cv alerts' '*-*-* *:*:20'
timer ccv-watch 'cryptocurrency.cv watchdog' '*-*-* *:*:30'
systemctl daemon-reload
systemctl enable --now ccv-cron@warm.timer ccv-cron@alerts.timer ccv-cron@archive.timer ccv-cron@expire-subscriptions.timer ccv-watch.timer >/dev/null 2>&1
log "timers: $(systemctl list-timers 'ccv-*' --no-legend | wc -l) of 5 active"

# --- keep the newest images, never the current or previous one --------------------------------
kept=0
while read -r ref; do
  if [[ "${ref}" == "${IMAGE}" || "${ref}" == "cryptocurrency-cv:${previous}" ]] || (( kept < KEEP )); then
    kept=$((kept + 1))
    continue
  fi
  docker rmi "${ref}" >/dev/null 2>&1 && log "removed old image ${ref}"
done < <(docker images cryptocurrency-cv --format '{{.Repository}}:{{.Tag}}')
docker builder prune -f --filter until=168h >/dev/null 2>&1
log "done: ${DOMAIN} -> ${IMAGE}"
