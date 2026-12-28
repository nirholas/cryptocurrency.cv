#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""Portfolio: news and figures for your coins, watchlist and alerts.

Run: python portfolio.py
"""

import os

import requests

BASE_URL = os.environ.get("CRYPTO_NEWS_URL", "https://cryptocurrency.cv")
# Optional. Raises the limits; sold at https://cryptocurrency.cv/keys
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


def get_portfolio_news(coins, limit=None, prices=None):
    """News for a set of coins, comma-separated."""
    return request("GET", "/api/portfolio", coins=coins, limit=limit, prices=prices)


def get_performance(holdings, timeframe=None):
    """Value over time. holdings: [{coinId, symbol, amount, buyPrice, buyDate}]."""
    return request("POST", "/api/portfolio/performance", holdings=holdings, timeframe=timeframe)


def get_benchmark(coins, weights, days=None):
    """Your mix against BTC and ETH. weights add up to 1."""
    return request("GET", "/api/portfolio/benchmark", coins=coins, weights=weights, days=days)


def get_correlation(coins, days=None):
    """How your coins move together."""
    return request("GET", "/api/portfolio/correlation", coins=coins, days=days)


def get_tax_report(transactions, year=None, method=None):
    """Gains and losses. transactions: [{date, type, asset, amount, price, fee}]."""
    return request("POST", "/api/portfolio/tax-report",
        transactions=transactions, year=year, method=method)


def get_watchlist(prices=None):
    """Your watchlist. Needs a key."""
    return request("GET", "/api/watchlist", prices=prices)


def add_to_watchlist(coin_id, symbol, name):
    """Add a coin."""
    return request("POST", "/api/watchlist", coinId=coin_id, symbol=symbol, name=name)


def remove_from_watchlist(coin_id):
    """Remove a coin."""
    return request("DELETE", "/api/watchlist", coinId=coin_id)


def get_alerts(user_id=None):
    """Current price moves and breaking news, or your rules."""
    return request("GET", "/api/alerts", userId=user_id)


def create_price_alert(user_id, coin_id, condition, threshold):
    """Alert on a price. condition: above, below, percent_up, percent_down."""
    return request("POST", "/api/alerts",
        type="price", userId=user_id, coinId=coin_id, condition=condition, threshold=threshold)


def create_keyword_alert(user_id, keywords):
    """Alert on words in the news."""
    return request("POST", "/api/alerts", type="keyword", userId=user_id, keywords=keywords)


def delete_alert(alert_id):
    """Delete an alert."""
    return request("DELETE", "/api/alerts", alertId=alert_id)


def main():
    for coin in get_portfolio_news("btc,eth", limit=5)["portfolio"]:
        if coin["token"]:
            print(f"{coin['token']['symbol']}: ${coin['token']['priceUsd']}, "
                  f"{coin['newsCount']} articles")

    for a in get_alerts()["alerts"][:5]:
        print(a.get("title") or a.get("name"))


if __name__ == "__main__":
    main()
