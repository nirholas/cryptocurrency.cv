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
# Each commit becomes its own image, cryptocurrency-cv:<commit>, built with the
# repo's Dockerfile while the current container keeps serving. Only after the
# build succeeds is the app container switched, and if the new one does not
# answer /api/health with HTTP 200 within three minutes the previous image is
# started again. Running it for a commit that is already built only switches to
# it, which is also how you roll back.
#
# In front of the app, one of:
#   EDGE=caddy  (default) Caddy on ports 80/443 with automatic Let's Encrypt
#               certificates. DNS stays wherever it is: point the A records of
#               DOMAIN and www.DOMAIN at this server.
#   EDGE=tunnel Cloudflare Tunnel (no inbound ports; the zone must be on
#               Cloudflare). Needs ${ROOT}/tunnel.env with TUNNEL_TOKEN=...,
#               and the tunnel's public hostnames pointed at http://localhost:3000.
#   EDGE=none   app only, on 127.0.0.1:3000.
#
# The crons Cloud Scheduler and Vercel used to call (vercel.json) run as
# systemd timers that call the app on 127.0.0.1 with CRON_SECRET from app.env.
#
# Environment:
#   CCV_COMMIT      commit to deploy (default: head of main)
#   CCV_REPO        git URL (default https://github.com/nirholas/cryptocurrency.cv)
#   ROOT            install directory (default /opt/cryptocurrency-cv)
#   DOMAIN          site host for Caddy (default cryptocurrency.cv)
#   ACME_EMAIL      optional contact for Let's Encrypt expiry notices
#   KEEP_IMAGES     built images kept, current included (default 3)
#
# Every container uses --restart unless-stopped and Docker starts on boot, so a
# reboot needs no action.

set -uo pipefail

ROOT="${ROOT:-/opt/cryptocurrency-cv}"
REPO="${CCV_REPO:-https://github.com/nirholas/cryptocurrency.cv}"
EDGE="${EDGE:-caddy}"
DOMAIN="${DOMAIN:-cryptocurrency.cv}"
KEEP="${KEEP_IMAGES:-3}"
SRC="${ROOT}/src"

log() { printf '[up] %s\n' "$*"; }
die() { printf '[up] ERROR: %s\n' "$*" >&2; exit 1; }

[[ "$(id -u)" -eq 0 ]] || die "run as root"
[[ -f "${ROOT}/app.env" ]] || die "${ROOT}/app.env is missing (run provision.sh)"
case "${EDGE}" in caddy|tunnel|none) ;; *) die "EDGE must be caddy, tunnel or none" ;; esac

COMMIT="${CCV_COMMIT:-$(git ls-remote "${REPO}" refs/heads/main | cut -f1)}"
[[ "${COMMIT}" =~ ^[0-9a-f]{40}$ ]] || die "CCV_COMMIT must be a full 40-character commit hash (got '${COMMIT}')"
IMAGE="cryptocurrency-cv:${COMMIT}"

# --- build (the running site is untouched meanwhile) ---------------------------
if docker image inspect "${IMAGE}" >/dev/null 2>&1; then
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
  docker build -q -t "${IMAGE}" \
    --build-arg GIT_SHA="${COMMIT}" --build-arg BUILD_TIME="$(date -u +%FT%TZ)" \
    "${SRC}" >/dev/null || die "build of ${COMMIT} failed; the running site is unchanged"
  log "built ${IMAGE} in $(( ($(date +%s) - started) / 60 )) min"
fi

# --- switch the app container, with automatic rollback -------------------------
start_app() {
  docker rm -f app >/dev/null 2>&1
  docker run -d --name app --restart unless-stopped --init \
    --env-file "${ROOT}/app.env" -p 127.0.0.1:3000:3000 "$1" >/dev/null
}
healthy() {
  local code
  for _ in $(seq 1 90); do
    code="$(curl -s -o /dev/null -w '%{http_code}' -m 10 http://127.0.0.1:3000/api/health || true)"
    [[ "${code}" == "200" ]] && return 0
    sleep 2
  done
  return 1
}

previous="$(docker inspect -f '{{.Config.Image}}' app 2>/dev/null || true)"
start_app "${IMAGE}"
if healthy; then
  log "app is serving ${COMMIT}"
  echo "${COMMIT}" > "${ROOT}/current"
else
  docker logs --tail 40 app 2>&1 | sed 's/^/[app] /'
  if [[ -n "${previous}" && "${previous}" != "${IMAGE}" ]]; then
    log "new release did not answer 200; starting the previous one again (${previous})"
    start_app "${previous}"
    healthy && die "rolled back to ${previous}; ${COMMIT} needs fixing"
    die "previous release is not healthy either: docker logs app"
  fi
  die "the app did not answer 200: docker logs app"
fi

# --- edge --------------------------------------------------------------------------
if [[ "${EDGE}" == "caddy" ]]; then
  docker rm -f cloudflared >/dev/null 2>&1
  {
    [[ -n "${ACME_EMAIL:-}" ]] && printf '{\n\temail %s\n}\n\n' "${ACME_EMAIL}"
    printf '%s {\n\tencode zstd gzip\n\treverse_proxy 127.0.0.1:3000\n}\n\n' "${DOMAIN}"
    printf 'www.%s {\n\tredir https://%s{uri} permanent\n}\n' "${DOMAIN}" "${DOMAIN}"
  } > "${ROOT}/Caddyfile.new"
  if [[ -n "$(docker ps -q --filter name='^caddy$')" ]] && cmp -s "${ROOT}/Caddyfile.new" "${ROOT}/Caddyfile"; then
    rm -f "${ROOT}/Caddyfile.new"
    log "caddy already running"
  else
    mv "${ROOT}/Caddyfile.new" "${ROOT}/Caddyfile"
    if [[ -n "$(docker ps -q --filter name='^caddy$')" ]]; then
      docker exec caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null && log "caddy reloaded"
    else
      docker rm -f caddy >/dev/null 2>&1
      # Host network: Caddy binds 80/443 directly and reaches the app on
      # 127.0.0.1, so only the host firewall (provision.sh) is involved.
      docker run -d --name caddy --restart unless-stopped --network host \
        -v "${ROOT}/Caddyfile":/etc/caddy/Caddyfile:ro -v caddy_data:/data -v caddy_config:/config \
        caddy:2 >/dev/null
      log "caddy started for ${DOMAIN} and www.${DOMAIN}"
    fi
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

# --- crons (same schedules as vercel.json and wrangler.jsonc) ----------------------
cat > "${ROOT}/cron.sh" <<'CRON'
#!/usr/bin/env bash
# Call one cron route of the local app: cron.sh <name>  (route /api/cron/<name>)
set -uo pipefail
secret="$(sed -n 's/^CRON_SECRET=//p' "$(dirname "$0")/app.env" | head -n 1)"
code="$(curl -s -o /dev/null -w '%{http_code}' -m 280 -H "Authorization: Bearer ${secret}" \
  "http://127.0.0.1:3000/api/cron/$1")"
echo "/api/cron/$1 -> ${code}"
[[ "${code}" == 2* ]]
CRON
chmod 700 "${ROOT}/cron.sh"
cat > /etc/systemd/system/ccv-cron@.service <<UNIT
[Unit]
Description=cryptocurrency.cv cron /api/cron/%i
After=docker.service

[Service]
Type=oneshot
ExecStart=${ROOT}/cron.sh %i
UNIT
timer() { # name OnCalendar
  cat > "/etc/systemd/system/ccv-cron@$1.timer" <<UNIT
[Unit]
Description=cryptocurrency.cv cron /api/cron/$1

[Timer]
OnCalendar=$2
AccuracySec=1s
Persistent=false

[Install]
WantedBy=timers.target
UNIT
}
timer warm '*-*-* *:*:00'
timer archive '*-*-* *:00:00'
timer expire-subscriptions '*-*-* 03:15:00'
systemctl daemon-reload
systemctl enable --now ccv-cron@warm.timer ccv-cron@archive.timer ccv-cron@expire-subscriptions.timer >/dev/null 2>&1
log "cron timers: $(systemctl list-timers 'ccv-cron@*' --no-legend | wc -l) active"

# --- keep the newest images, never the current or previous one ---------------------
kept=0
while read -r ref; do
  if [[ "${ref}" == "${IMAGE}" || "${ref}" == "${previous}" ]] || (( kept < KEEP )); then
    kept=$((kept + 1))
    continue
  fi
  docker rmi "${ref}" >/dev/null 2>&1 && log "removed old image ${ref}"
done < <(docker images cryptocurrency-cv --format '{{.Repository}}:{{.Tag}}')
docker builder prune -f --filter until=168h >/dev/null 2>&1
log "done: ${DOMAIN} -> ${IMAGE}"
