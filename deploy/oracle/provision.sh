#!/usr/bin/env bash
#
# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# Prepare a fresh Ubuntu server (Oracle Cloud or any other) to run
# cryptocurrency.cv with Docker. Run ON the server as root; safe to run again,
# every step checks before it changes anything.
#
#   ssh ubuntu@<server> 'sudo bash -s' < deploy/oracle/provision.sh
#
# Environment:
#   SWAP_GB   swap file size when the server has none (default 8). `next build`
#             runs with an 8 GB heap, far more than the running site needs.
#   ROOT      install directory (default /opt/cryptocurrency-cv)
#
# Opens TCP 80/443 and UDP 443 in the host firewall: Oracle's Ubuntu images
# ship iptables rules that reject everything but ssh, on top of the VCN
# security list (network.sh opens the same ports there).

set -euo pipefail

SWAP_GB="${SWAP_GB:-8}"
ROOT="${ROOT:-/opt/cryptocurrency-cv}"

log() { printf '[provision] %s\n' "$*"; }

[[ "$(id -u)" -eq 0 ]] || { echo "[provision] run as root" >&2; exit 1; }
# shellcheck source=/dev/null
. /etc/os-release
[[ "${ID}" == "ubuntu" ]] || { echo "[provision] Ubuntu only (found ${PRETTY_NAME})" >&2; exit 1; }
log "host: ${PRETTY_NAME}, $(uname -m), $(nproc) CPUs, $(free -g | awk '/^Mem:/ {print $2}') GB RAM"

# A fresh Oracle image runs apt from cloud-init for its first minutes; wait for
# it, or the installs below fail on the dpkg lock.
if command -v cloud-init >/dev/null; then
  log "waiting for cloud-init to finish"
  cloud-init status --wait >/dev/null 2>&1 || true
fi

export DEBIAN_FRONTEND=noninteractive
# Ubuntu's own update timers can hold the apt locks after cloud-init is done, and
# apt does not wait for the package list lock by itself. stdin is closed because
# this script itself may be arriving on it (ssh ... 'bash -s').
apt_get() {
  local try
  for try in $(seq 1 30); do
    apt-get -o DPkg::Lock::Timeout=300 "$@" </dev/null >/dev/null && return 0
    log "apt-get $1 did not succeed (try ${try} of 30), waiting 10s"
    sleep 10
  done
  return 1
}
if docker compose version >/dev/null 2>&1; then
  log "docker already installed: $(docker --version)"
else
  apt_get update -q
  apt_get install -qy ca-certificates curl gnupg git openssl
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt_get update -q
  apt_get install -qy docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  log "installed $(docker --version)"
fi

# Container log rotation, so logs cannot fill the disk.
if [[ ! -f /etc/docker/daemon.json ]]; then
  printf '{\n  "log-driver": "local",\n  "log-opts": { "max-size": "20m", "max-file": "5" }\n}\n' > /etc/docker/daemon.json
  systemctl restart docker
  log "docker log rotation set"
fi
systemctl enable --now docker >/dev/null 2>&1

if [[ "$(swapon --noheadings | wc -l)" -eq 0 && "${SWAP_GB}" -gt 0 ]]; then
  fallocate -l "${SWAP_GB}G" /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo 'vm.swappiness=10' > /etc/sysctl.d/90-swap.conf
  sysctl -q -p /etc/sysctl.d/90-swap.conf
  log "added a ${SWAP_GB} GB swap file"
else
  log "swap: $(swapon --noheadings --show=NAME,SIZE | tr '\n' ' ')"
fi

# Event streams hold many sockets open, and Caddy wants larger UDP buffers for HTTP/3.
cat > /etc/sysctl.d/91-ccv.conf <<'SYSCTL'
net.core.somaxconn=8192
net.ipv4.ip_local_port_range=10240 65000
net.core.rmem_max=7500000
net.core.wmem_max=7500000
SYSCTL
sysctl -q -p /etc/sysctl.d/91-ccv.conf || true

# Host firewall: admit web traffic ahead of the image's final REJECT rule.
open_port() { # proto port
  iptables -C INPUT -p "$1" --dport "$2" -m conntrack --ctstate NEW -j ACCEPT 2>/dev/null && return 0
  local at
  at="$(iptables -L INPUT --line-numbers -n | awk '$2 == "REJECT" {print $1; exit}')"
  if [[ -n "${at}" ]]; then
    iptables -I INPUT "${at}" -p "$1" --dport "$2" -m conntrack --ctstate NEW -j ACCEPT
  else
    iptables -A INPUT -p "$1" --dport "$2" -m conntrack --ctstate NEW -j ACCEPT
  fi
  log "firewall: opened $1/$2"
}
open_port tcp 80
open_port tcp 443
open_port udp 443
if command -v netfilter-persistent >/dev/null; then
  netfilter-persistent save >/dev/null 2>&1 && log "firewall rules saved"
fi

install -d -m 0700 "${ROOT}"
if [[ ! -f "${ROOT}/app.env" ]]; then
  umask 077
  {
    echo "# cryptocurrency.cv runtime environment (KEY=value). Every key in .env.example is optional."
    echo "CRON_SECRET=$(openssl rand -hex 32)"
    echo "NEXT_PUBLIC_APP_URL=https://${DOMAIN:-cryptocurrency.cv}"
  } > "${ROOT}/app.env"
  log "wrote a minimal ${ROOT}/app.env: no API keys, so AI features are off and market data uses keyless sources"
else
  log "app.env present with $(grep -c '^[A-Z]' "${ROOT}/app.env") settings"
fi
chmod 600 "${ROOT}/app.env"
log "ready: install up.sh in ${ROOT} and run it"
