#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""Premium: endpoints under /api/premium.

Run: CRYPTO_NEWS_API_KEY=your-key python premium.py
"""

import os

import requests

BASE_URL = os.environ.get("CRYPTO_NEWS_URL", "https://cryptocurrency.cv")
# Required. Without a key these endpoints answer 503 PAYMENTS_NOT_CONFIGURED while
# payments are switched off. Keys are sold at https://cryptocurrency.cv/keys
API_KEY = os.environ.get("CRYPTO_NEWS_API_KEY")


def request(method, path, **values):
    """Call the API. Returns parsed JSON, or text for feeds and files."""
    values = {name: value for name, value in values.items() if value is not None}
    kwargs = {"json": values} if method == "POST" else {
        "params": {k: str(v).lower() if isinstance(v, bool) else v for k, v in values.items()}
    }
    headers = {"X-API-Key": API_KEY} if API_KEY else {}
    response = requests.request(method, BASE_URL + path, headers=headers, timeout=60, **kwargs)
    response.raise_for_status()
    if "json" in response.headers.get("content-type", ""):
        return response.json()
    return response.text


def list_premium():
    """Premium endpoints with their prices. Works without a key."""
    return request("GET", "/api/premium")


def analyze_coin(coin_id, analysis_type=None, timeframe=None):
    """AI analysis of a coin. analysisType: technical, sentiment, full. timeframe: 1d, 7d, 30d,
    90d.
    """
    return request("POST", "/api/premium/ai/analyze",
        coinId=coin_id, analysisType=analysis_type, timeframe=timeframe)


def get_ai_sentiment(coin=None):
    """AI sentiment for a coin id."""
    return request("GET", "/api/premium/ai/sentiment", coin=coin)


def get_ai_summary(coin=None):
    """AI summary for a coin id."""
    return request("GET", "/api/premium/ai/summary", coin=coin)


def get_ai_signals(coins=None):
    """Signals for coin ids, comma-separated."""
    return request("GET", "/api/premium/ai/signals", coins=coins)


def compare_with_ai(coins):
    """AI comparison. coins is comma-separated."""
    return request("GET", "/api/premium/ai/compare", coins=coins)


def get_coins(limit=None, details=None):
    """Up to 500 coins."""
    return request("GET", "/api/premium/market/coins", limit=limit, details=details)


def get_history(coin_id, range=None, currency=None, ohlc=None):
    """Up to five years of prices."""
    return request("GET", "/api/premium/market/history",
        coinId=coin_id, range=range, currency=currency, ohlc=ohlc)


def get_protocols(category=None, chain=None, chains=None):
    """DeFi protocols."""
    return request("GET", "/api/premium/defi/protocols",
        category=category, chain=chain, chains=chains)


def get_whale_transactions(limit=None, min_amount=None, token=None, chain=None, type_=None):
    """Large BTC and ETH transfers of the last 24 hours."""
    return request("GET", "/api/premium/whales/transactions",
        limit=limit, minAmount=min_amount, token=token, chain=chain, type=type_)


def get_smart_money(token=None):
    """Net flow of large BTC and ETH transfers to and from exchanges. token: BTC or ETH."""
    return request("GET", "/api/premium/smart-money", token=token)


def screen_coins(filters, sort=None, limit=None, offset=None):
    """Coins matching filters: [{"field", "operator", "value"}]. Operators: gt, lt, gte, lte, eq,
    between, contains.
    """
    return request("POST", "/api/premium/analytics/screener",
        filters=filters, sort=sort, limit=limit, offset=offset)


def analyze_portfolio(holdings, currency=None, period=None):
    """Risk figures. holdings: [{"coinId", "amount"}]."""
    return request("POST", "/api/premium/portfolio/analytics",
        holdings=holdings, currency=currency, period=period)


def main():
    if not API_KEY:
        raise SystemExit("Set CRYPTO_NEWS_API_KEY first. Keys: https://cryptocurrency.cv/keys")

    print(get_ai_summary(coin="bitcoin"))

    large = screen_coins(
        [{"field": "market_cap", "operator": "gt", "value": 10_000_000_000}],
        sort={"field": "price_change_percentage_24h", "direction": "desc"},
        limit=5,
    )
    for coin in large["results"]:
        print(f"{coin['symbol']}: {coin['price_change_percentage_24h']:.2f}%")


if __name__ == "__main__":
    main()
