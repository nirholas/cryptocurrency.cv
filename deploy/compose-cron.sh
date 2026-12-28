#!/bin/sh
#
# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# The cron jobs of vercel.json for Docker Compose: keeps the caches warm, sends
# users' alerts and keeps the archive growing. Runs in the `cron` service of docker-compose.yml.

if [ -z "${CRON_SECRET:-}" ]; then
  echo "CRON_SECRET is not set in .env, so no cron jobs run"
  exec sleep 2147483647
fi

call() {
  curl -s -m 280 -o /dev/null -w "$1 %{http_code}\n" \
    -H "Authorization: Bearer ${CRON_SECRET}" "http://app:3000/api/cron/$1"
}

last=""
while :; do
  now="$(date -u +%H%M)"
  if [ "${now}" != "${last}" ]; then
    last="${now}"
    call warm
    call alerts
    case "${now}" in
      *0) call archive ;;
      0315) call expire-subscriptions ;;
    esac
  fi
  sleep 10
done
