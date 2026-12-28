#!/usr/bin/env bash

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.

# A short tour of the cryptocurrency.cv API with curl and jq.
#
#   bash curl.sh
#
# CRYPTO_NEWS_API_KEY   optional, raises the limits. Keys: https://cryptocurrency.cv/keys
# CRYPTO_NEWS_URL       your own server, for example http://localhost:3000
#
# Without a key each run uses 6 of 120 requests an hour on the free-tier routes and
# 3 of 20 on the others. More routes: curl/all-endpoints.sh

set -euo pipefail

URL="${CRYPTO_NEWS_URL:-https://cryptocurrency.cv}"

get() {
  curl -fsS --max-time 60 ${CRYPTO_NEWS_API_KEY:+-H "X-API-Key: $CRYPTO_NEWS_API_KEY"} "$URL$1"
}

echo "Latest news (at most 3 articles without a key)"
get "/api/news?limit=3" | jq -r '.articles[] | "  \(.source): \(.title)"'

echo "Bitcoin news from January 2024"
get "/api/archive?start_date=2024-01-01&end_date=2024-01-31&ticker=BTC&limit=3" |
  jq -r '.articles[] | "  \(.pub_date): \(.title)"'

echo "Trending topics"
get "/api/trending?limit=5&hours=24" | jq -r '.trending[] | "  \(.topic): \(.count) mentions, \(.sentiment)"'

echo "Prices"
get "/api/prices?coins=bitcoin,ethereum,solana" | jq -r 'to_entries[] | select(.value.usd?) | "  \(.key): $\(.value.usd)"'

echo "Fear & Greed index"
get "/api/fear-greed?days=1" | jq -r '.current | "  \(.value) (\(.valueClassification))"'

echo "Global market"
get "/api/global" | jq '.'

echo "Search for: ethereum etf"
get "/api/search?q=ethereum+etf&limit=3" | jq -r '.articles[] | "  \(.title)\n    \(.link)"'

echo "Gas prices"
get "/api/gas" | jq -r '"  low \(.low.gwei), medium \(.medium.gwei), high \(.high.gwei) gwei"'

echo "An answer from the news"
get "/api/ask?q=What+moved+Bitcoin+today" | jq -r '"  \(.answer)"'
