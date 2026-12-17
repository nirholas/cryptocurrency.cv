#!/usr/bin/env bash
#
# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# Install the site on any fresh Ubuntu 24.04 server: Oracle, AWS, Azure, Google
# Compute Engine, Hetzner, a DigitalOcean droplet or a machine of your own.
#
#   curl -fsSL https://raw.githubusercontent.com/nirholas/cryptocurrency.cv/main/deploy/install.sh \
#     | sudo DOMAIN=news.example.com bash
#
# It runs provision.sh (Docker, swap, firewall) and up.sh (build, replicas, shared
# cache, HTTPS, cron timers), the two scripts that run cryptocurrency.cv itself.
# Safe to run again: it updates the site to the newest commit.
#
# Needs 2 CPUs, 8 GB of memory, 40 GB of disk, and ports 80 and 443 open in the
# provider's own firewall.
#
# Environment:
#   DOMAIN      host name of the site, already pointing at this server. Without
#               one the site uses <ip>.sslip.io, a public DNS service that answers
#               with the address in the name, so HTTPS works from the first minute
#   WWW=1       also serve www.DOMAIN and redirect it
#   ACME_EMAIL  optional contact for Let's Encrypt
#   CCV_REPO    git URL to build (default https://github.com/nirholas/cryptocurrency.cv)
#   CCV_REF     branch the scripts come from (default main)
#   Settings such as GROQ_API_KEY go in /opt/cryptocurrency-cv/app.env afterwards.

set -euo pipefail
ROOT=/opt/cryptocurrency-cv
REPO="${CCV_REPO:-https://github.com/nirholas/cryptocurrency.cv}"
REF="${CCV_REF:-main}"
log() { printf '[install] %s\n' "$*"; }
die() { printf '[install] ERROR: %s\n' "$*" >&2; exit 1; }

main() {
  [[ "$(id -u)" -eq 0 ]] || die "run as root (sudo)"
  [[ "${REPO}" == https://github.com/* ]] || die "CCV_REPO must be a https://github.com/ address"
  local mem_mb raw ip
  mem_mb="$(awk '/^MemTotal:/ {print int($2 / 1024)}' /proc/meminfo)"
  (( mem_mb >= 7000 )) || die "this server has ${mem_mb} MB of memory; the build needs 8 GB"
  command -v curl >/dev/null || { apt-get update -q </dev/null >/dev/null; apt-get install -qy curl </dev/null >/dev/null; }

  install -d -m 0755 "${ROOT}"
  if [[ -z "${DOMAIN:-}" && -f "${ROOT}/deploy.env" ]]; then
    DOMAIN="$(sed -n 's/^DOMAIN=//p' "${ROOT}/deploy.env")"
    WWW="${WWW:-$(sed -n 's/^WWW=//p' "${ROOT}/deploy.env")}"
  fi
  if [[ -z "${DOMAIN:-}" ]]; then
    ip="$(curl -4 -fsS -m 15 --retry 5 --retry-all-errors https://checkip.amazonaws.com | tr -d '[:space:]')"
    [[ "${ip}" =~ ^[0-9.]+$ ]] || die "could not find the public address; set DOMAIN"
    DOMAIN="${ip//./-}.sslip.io"
  fi
  [[ "${DOMAIN}" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])$ && "${DOMAIN}" == *.* ]] || die "DOMAIN must be a bare host name, got '${DOMAIN}'"
  export DOMAIN WWW="${WWW:-0}"
  local kept="" # choices added by hand, such as EDGE=tunnel
  [[ ! -f "${ROOT}/deploy.env" ]] || kept="$(grep -vE '^(CCV_REPO|DOMAIN|WWW)=|^$' "${ROOT}/deploy.env" || true)"
  {
    [[ -z "${kept}" ]] || echo "${kept}"
    echo "CCV_REPO=${REPO}"
    echo "DOMAIN=${DOMAIN}"
    echo "WWW=${WWW}"
    [[ -z "${ACME_EMAIL:-}" ]] || echo "ACME_EMAIL=${ACME_EMAIL}"
  } > "${ROOT}/deploy.env"
  if [[ -f "${ROOT}/app.env" ]]; then
    sed -i "s#^NEXT_PUBLIC_APP_URL=.*#NEXT_PUBLIC_APP_URL=https://${DOMAIN}#" "${ROOT}/app.env"
  fi

  raw="https://raw.githubusercontent.com/${REPO#https://github.com/}"
  raw="${raw%.git}/${REF}/deploy/oracle"
  for script in provision.sh up.sh verify.sh; do
    curl -fsSL --retry 5 --retry-all-errors "${raw}/${script}" -o "${ROOT}/${script}.new" || die "could not fetch ${raw}/${script}"
    chmod 700 "${ROOT}/${script}.new"
    mv "${ROOT}/${script}.new" "${ROOT}/${script}"
  done

  bash "${ROOT}/provision.sh" </dev/null
  log "building; the first time takes 10 to 60 minutes"
  bash "${ROOT}/up.sh" </dev/null
  log "done: https://${DOMAIN}"
  log "settings: ${ROOT}/app.env, then run: sudo bash ${ROOT}/up.sh"
}

# In a function, so a download cut off halfway runs nothing.
main "$@"
