#!/usr/bin/env bash

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.

# Example requests for the main routes, in groups.
#
#   bash all-endpoints.sh                 list the groups
#   bash all-endpoints.sh market          run one group
#
# CRYPTO_NEWS_API_KEY   optional, raises the limits. Keys: https://cryptocurrency.cv/keys
# CRYPTO_NEWS_URL       your own server, for example http://localhost:3000
#
# Without a key an address gets 20 requests an hour on most routes, so run one group at a
# time. Every route: https://cryptocurrency.cv/llms-full.txt

set -uo pipefail

URL="${CRYPTO_NEWS_URL:-https://cryptocurrency.cv}"

request() {
  curl -sS --max-time 60 -w '\n(HTTP %{http_code})\n' \
    ${CRYPTO_NEWS_API_KEY:+-H "X-API-Key: $CRYPTO_NEWS_API_KEY"} "$@"
}

# Prints the first lines of an answer
get() {
  echo "== GET $1"
  request "$URL$1" | cut -c1-600 | head -n 12
  echo
}

post() {
  echo "== POST $1 $2"
  request -X POST -H 'Content-Type: application/json' -d "$2" "$URL$1" | cut -c1-600 | head -n 12
  echo
}

news() {
  get "/api/news?limit=3&category=bitcoin"
  get "/api/news?limit=3&source=coindesk"
  get "/api/bitcoin?limit=3"
  get "/api/defi?limit=3"
  get "/api/breaking?limit=3"
  get "/api/trending?limit=5&hours=24"
  get "/api/search?q=ethereum+etf&limit=3"
  get "/api/news/international?language=ko&translate=true&limit=3"
  get "/api/sources?tier=tier1"
}

archive() {
  get "/api/archive?stats=true"
  get "/api/archive?start_date=2024-01-01&end_date=2024-01-31&ticker=BTC&limit=3"
  get "/api/archive?start_date=2024-01-01&end_date=2024-01-31&q=etf&limit=3&format=minimal"
}

market() {
  get "/api/prices?coins=bitcoin,ethereum"
  get "/api/market/coins?type=top&limit=5"
  get "/api/market/ohlc/bitcoin?days=7"
  get "/api/market/history/bitcoin?days=7"
  get "/api/market/movers?limit=5"
  get "/api/market/compare?ids=bitcoin,ethereum"
  get "/api/market/search?q=solana"
  get "/api/fear-greed?days=7"
  get "/api/global"
}

defi() {
  get "/api/defi/summary"
  get "/api/defi/yields?chain=Ethereum&stable=true&limit=5"
  get "/api/defi/protocol-health?protocol=aave-v3"
  get "/api/stablecoins?limit=5"
  get "/api/dex-volumes?top=5"
  get "/api/l2"
  get "/api/gas"
  get "/api/unlocks?limit=5"
}

trading() {
  get "/api/signals?limit=20"
  get "/api/funding?symbol=BTCUSDT"
  get "/api/liquidations"
  get "/api/trading/orderbook?symbol=BTCUSDT&depth=5"
  get "/api/arbitrage?minSpread=0.5&limit=5"
  get "/api/whale-alerts?minValue=1000000&limit=5"
  get "/api/backtest?action=performance"
}

ai() {
  get "/api/ask?q=What+moved+Bitcoin+today"
  get "/api/sentiment?asset=BTC"
  get "/api/digest?period=24h"
  get "/api/summarize?limit=3&style=brief"
  get "/api/factcheck?limit=3"
  post "/api/ai" '{"action": "sentiment", "title": "Bitcoin rises", "content": "Bitcoin rose 5% after ETF inflows."}'
  post "/api/ai/debate" '{"topic": "Bitcoin above 100,000 dollars"}'
  post "/api/rag/ask" '{"query": "Why did Bitcoin fall in May 2022?"}'
}

feeds() {
  get "/api/rss?limit=3"
  get "/api/atom?feed=bitcoin&limit=3"
  get "/api/opml"
  get "/api/export?type=news&format=csv&limit=3"
  get "/api/health"
  get "/api/version"
}

case "${1:-}" in
  news | archive | market | defi | trading | ai | feeds) "$1" ;;
  *)
    echo "Usage: $0 news|archive|market|defi|trading|ai|feeds" >&2
    exit 1
    ;;
esac
