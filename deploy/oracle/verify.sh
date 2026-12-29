#!/usr/bin/env bash
#
# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# Check a running copy of the site the way visitors and API clients use it. The
# list is the most requested routes of the last hours on Google Cloud
# (2026-12-10) plus what depends on the host: headers, cache, streams, redirects.
#
#   bash deploy/oracle/verify.sh                              # https://cryptocurrency.cv
#   bash deploy/oracle/verify.sh http://127.0.0.1:8080        # on the server, before DNS moves
#   RESOLVE=<server ip> bash deploy/oracle/verify.sh          # public name, sent to that server
#
# Uses about 40 of the 120 anonymous requests an hour the API allows per address.
# Exits 1 if a check fails. A "warn" is an outside data source, not the host.

set -uo pipefail
BASE="${1:-https://cryptocurrency.cv}"
DOMAIN="${DOMAIN:-cryptocurrency.cv}"
tmp="$(mktemp -d)"; trap 'rm -rf "${tmp}"' EXIT
pass=0 fail=0 warn=0
args=(-s -m 60 -A 'Mozilla/5.0 (X11; Linux x86_64) ccv-verify/1.0')
[[ "${BASE}" == http://* ]] && args+=(-H "Host: ${DOMAIN}" -H 'X-Forwarded-Proto: https' -H 'X-Forwarded-For: 198.51.100.7')
[[ -n "${RESOLVE:-}" ]] && args+=(--resolve "${DOMAIN}:443:${RESOLVE}" --resolve "www.${DOMAIN}:443:${RESOLVE}" --resolve "${DOMAIN}:80:${RESOLVE}")

ok()   { pass=$((pass + 1)); printf '  ok    %s\n' "$*"; }
bad()  { fail=$((fail + 1)); printf '  FAIL  %s\n' "$*"; }
soft() { warn=$((warn + 1)); printf '  warn  %s\n' "$*"; }
req()  { code="$(curl "${args[@]}" -D "${tmp}/h" -o "${tmp}/b" -w '%{http_code} %{time_total}' "$@")"; secs="${code#* }"; code="${code%% *}"; }
page() { # path
  req -L "${BASE}$1"
  if [[ "${code}" == 200 ]] && grep -qi '</html>' "${tmp}/b" && ! grep -q 'Application error' "${tmp}/b"; then ok "$1 (${secs}s)"; else bad "$1 -> ${code}"; fi
}
api() { # level path pattern
  for _ in 1 2 3; do # right after a start the first pass over the feeds can be partial
    req "${BASE}$2"
    [[ "${code}" == 200 ]] && grep -qE "$3" "${tmp}/b" && break
    sleep 5
  done
  if [[ "${code}" == 200 ]] && grep -qE "$3" "${tmp}/b"; then ok "$2 (${secs}s)"; else "$1" "$2 -> ${code} $(head -c 90 "${tmp}/b" | tr -d '\n')"; fi
}

echo "== ${BASE}${RESOLVE:+ via ${RESOLVE}}"
echo "pages"
for p in / /en/markets /en/defi /en/fear-greed /en/heatmap /en/screener /en/gas /en/derivatives /en/stablecoins /en/whales \
  /en/sentiment /en/search /en/tags /en/authors /en/sources /en/learn /en/blog /en/archive /en/podcast /en/widgets /en/developers \
  /en/pricing /en/portfolio /en/watchlist /en/dashboard /en/status /en/coin/bitcoin /en/category/defi /en/tags/ethereum \
  /en/privacy /es /ja /docs /api-reference /embed/ticker; do page "${p}"; done
req -L "${BASE}/en/this-page-does-not-exist-$$"; [[ "${code}" == 404 ]] && ok "unknown page -> 404" || bad "unknown page -> ${code}"
req "${BASE}/en"; asset="$(grep -oE '/_next/static/[^"\\ ]+\.(js|css)' "${tmp}/b" | head -n 1)"
[[ -z "${asset}" ]] && req -L "${BASE}/" && asset="$(grep -oE '/_next/static/[^"\\ ]+\.(js|css)' "${tmp}/b" | head -n 1)"
req "${BASE}${asset}"; [[ -n "${asset}" && "${code}" == 200 ]] && grep -qi 'immutable' "${tmp}/h" && ok "build asset, cached for good" || bad "build asset '${asset}' -> ${code}"

echo "data"
api bad  '/api/news?limit=3' '"title"'
api bad  '/api/breaking?limit=3' '"articles"'
api bad  '/api/search?q=bitcoin' '"title"'
api bad  '/api/archive?limit=2' '"'
api soft '/api/prices?coins=bitcoin' '[0-9]{4,}'
api soft '/api/fear-greed' '"value"'
api soft '/api/trending' '"trending"|"topics"'
api soft '/api/liquidations' '"source":"[^n]'
api soft '/api/ohlc?coinId=bitcoin&days=1' '[0-9]{4,}'
api bad  '/api/rss' '<item>'
api bad  '/feed.json' '"items"'
api bad  '/openapi.json' '"openapi"'
api bad  '/llms.txt' 'crypto'
api bad  '/sitemap.xml' '<(urlset|sitemapindex)'
api bad  '/robots.txt' '[Ss]itemap'
api bad  '/api/health' '"status"'
grep -q '"status":"unhealthy"' "${tmp}/b" && bad "health: unhealthy"
req -X POST -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "${BASE}/api/mcp"
[[ "${code}" == 200 ]] && grep -q '"inputSchema"' "${tmp}/b" && ok "MCP tools/list" || bad "MCP tools/list -> ${code}"
req -X POST -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "${BASE}/api/mcp/free"
if [[ "${code}" != 200 ]] || ! grep -q '"inputSchema"' "${tmp}/b"; then bad "free MCP tools/list -> ${code}"
elif grep -qi 'x402' "${tmp}/b"; then bad "free MCP server lists a paid tool"
else ok "free MCP tools/list"; fi

echo "host"
req "${BASE}/api/version"; echo "        commit $(grep -oE '"commit":"[0-9a-f]+' "${tmp}/b" | cut -d'"' -f4)"
timeout 12 curl "${args[@]}" -N "${BASE}/api/news/stream" > "${tmp}/sse" 2>/dev/null
grep -q '^event: connected' "${tmp}/sse" && ok "event stream delivers at once" || bad "event stream sent nothing in 12 s"
q="/api/prices?coins=ethereum&verify=$$"; req "${BASE}${q}"; req "${BASE}${q}"
grep -qi '^x-cache: *\(HIT\|STALE\|UPDATING\)' "${tmp}/h" && ok "repeat request answered by the shared cache" || bad "repeat request not cached: $(grep -i '^x-cache\|^cache-control' "${tmp}/h" | tr -d '\r\n')"
req "${BASE}/api/cron/warm"; [[ "${code}" == 401 || "${code}" == 403 ]] && ok "cron routes closed to the public" || bad "cron route -> ${code}"

# The site's own pages get full lists, anonymous callers a sample, from one URL.
u="${BASE}/api/news?limit=12&verify=$$"
count() { grep -oE '"link":' "${tmp}/b" | wc -l; }
req "${BASE}/"
cookie="$(sed -nE 's/^set-cookie: fcn_fp=([^;]+).*/\1/Ip' "${tmp}/h" | head -n 1)"
req "${u}"; anon="$(count)"
req -H 'Sec-Fetch-Site: same-origin' -H "Cookie: fcn_fp=${cookie}" "${u}"; own="$(count)"
req "${u}"; anon2="$(count)"
[[ -n "${cookie}" ]] && (( own > anon && anon == anon2 )) && ok "pages get ${own} articles, anonymous callers ${anon}" || bad "page/anonymous split: cookie=${#cookie} own=${own} anonymous=${anon},${anon2}"

if [[ "${BASE}" == https://* ]]; then
  grep -qi '^strict-transport-security' "${tmp}/h" && ok "HSTS" || bad "no HSTS header"
  [[ "$(curl "${args[@]}" -o /dev/null -w '%{http_code} %{redirect_url}' "http://${DOMAIN}/en")" == "308 https://${DOMAIN}/en" ]] && ok "http -> https" || bad "http does not redirect to https"
  [[ "$(curl "${args[@]}" -o /dev/null -w '%{redirect_url}' "https://www.${DOMAIN}/en")" == "https://${DOMAIN}/en" ]] && ok "www -> apex" || bad "www does not redirect"
fi
echo "== ${pass} ok, ${fail} failed, ${warn} warnings"
(( fail == 0 ))
