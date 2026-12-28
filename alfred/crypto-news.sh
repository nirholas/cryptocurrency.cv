#!/bin/bash

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

# Free Crypto News Alfred Workflow: prints Alfred Script Filter JSON.
#
# Usage: ./crypto-news.sh [command] [args] [limit]
#        ./crypto-news.sh "search bitcoin etf"     (one string, as Alfred sends it)
#
# Environment (workflow variables in Alfred):
#   api_key     optional API key, sent in the X-API-Key header
#   news_limit  results to ask for (default 10)
#   api_base    API base URL (default https://cryptocurrency.cv/api)

cd "$(dirname "$0")" || exit 1

API_BASE="${api_base:-https://cryptocurrency.cv/api}"
LIMIT="${news_limit:-10}"
NEWLINE=$'\n'

# A last separate argument that is a number is the limit.
if [ "$#" -gt 1 ]; then
  LAST="${!#}"
  case "$LAST" in
    '' | *[!0-9]*) ;;
    *)
      LIMIT="$LAST"
      set -- "${@:1:$#-1}"
      ;;
  esac
fi
case "$LIMIT" in '' | *[!0-9]*) LIMIT=10 ;; esac
[ "$LIMIT" -lt 1 ] && LIMIT=1
[ "$LIMIT" -gt 50 ] && LIMIT=50

read -r COMMAND QUERY <<< "$*"
COMMAND="$(printf '%s' "${COMMAND:-news}" | tr '[:upper:]' '[:lower:]')"

# Turns an API answer into Alfred items. osascript is part of macOS; node lets
# the script run elsewhere.
render() {
  if command -v osascript > /dev/null; then
    osascript -l JavaScript render.js "$@"
  else
    node render.js "$@"
  fi
}

# request <kind> <path> [name=value]...
request() {
  local kind="$1" path="$2" response parameter
  shift 2
  local options=(--silent --max-time 20 --get --header 'Accept: application/json' --write-out '\n%{http_code}')
  for parameter in "$@"; do options+=(--data-urlencode "$parameter"); done
  # The key goes through standard input to keep it out of the process list.
  response="$(
    if [ -n "$api_key" ]; then printf 'header = "X-API-Key: %s"\n' "$api_key"; fi |
      curl --config - "${options[@]}" "$API_BASE$path"
  )"
  # The last line is the HTTP status, the rest is the body.
  render "$kind" "${response##*$NEWLINE}" "${response%$NEWLINE*}"
}

case "$COMMAND" in
  news | latest) request news /news "limit=$LIMIT" ;;
  breaking) request breaking /breaking "limit=$LIMIT" ;;
  bitcoin | btc) request news /bitcoin "limit=$LIMIT" ;;
  defi) request news /defi "limit=$LIMIT" ;;
  trending) request trending /trending "limit=$LIMIT" ;;
  search)
    if [ "${#QUERY}" -lt 2 ]; then
      render prompt
    else
      request news /search "q=$QUERY" "limit=$LIMIT"
    fi
    ;;
  # Half-typed commands end up here, so nothing is requested.
  *) render commands "$COMMAND" "$*" ;;
esac
