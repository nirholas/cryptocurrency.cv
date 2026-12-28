#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""Market data: prices, coins, candles and exchanges.

Run: python market.py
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


def get_prices(coins):
    """Prices by CoinGecko id, comma-separated. At most 3 coins without a key."""
    return request("GET", "/api/prices", coins=coins)


def get_coins(limit=None, type_=None):
    """Coins by market cap."""
    return request("GET", "/api/market/coins", limit=limit, type=type_)


def get_ohlc(coin_id, days=None):
    """Candles for a coin over 1 to 365 days."""
    return request("GET", f"/api/market/ohlc/{coin_id}", days=days)


def get_price_history(coin_id, days=None, interval=None):
    """Price, market cap and volume series."""
    return request("GET", f"/api/market/history/{coin_id}", days=days, interval=interval)


def get_coin_snapshot(coin_id, date):
    """A coin on a past date, given as DD-MM-YYYY."""
    return request("GET", f"/api/market/snapshot/{coin_id}", date=date)


def get_coin_tickers(coin_id, page=None):
    """Exchange tickers for a coin."""
    return request("GET", f"/api/market/tickers/{coin_id}", page=page)


def get_social_stats(coin_id):
    """Followers, subscribers and developer activity of a coin."""
    return request("GET", f"/api/market/social/{coin_id}")


def compare_coins(ids):
    """Coins side by side. ids is comma-separated."""
    return request("GET", "/api/market/compare", ids=ids)


def search_coins(q):
    """Coin ids for a name or ticker."""
    return request("GET", "/api/market/search", q=q)


def get_gainers(timeframe=None, limit=None):
    """Best performers over 1h, 24h or 7d."""
    return request("GET", "/api/market/gainers", timeframe=timeframe, limit=limit)


def get_losers(timeframe=None, limit=None):
    """Worst performers over 1h, 24h or 7d."""
    return request("GET", "/api/market/losers", timeframe=timeframe, limit=limit)


def get_dominance():
    """Share of total market cap per coin."""
    return request("GET", "/api/market/dominance")


def get_categories():
    """Coin categories."""
    return request("GET", "/api/market/categories")


def get_category_coins(id, page=None, per_page=None):
    """Coins in one category."""
    return request("GET", f"/api/market/categories/{id}", page=page, per_page=per_page)


def get_exchanges(page=None, per_page=None):
    """Exchanges by volume and trust score."""
    return request("GET", "/api/market/exchanges", page=page, per_page=per_page)


def get_exchange(id):
    """One exchange."""
    return request("GET", f"/api/market/exchanges/{id}")


def get_global():
    """Total market cap, volume and dominance."""
    return request("GET", "/api/global")


def get_fear_greed(days=None):
    """Fear and Greed Index with history."""
    return request("GET", "/api/fear-greed", days=days)


def main():
    for coin, p in get_prices("bitcoin,ethereum").items():
        print(f"{coin}: ${p['usd']} ({p['usd_24h_change']:.2f}% in 24h)")

    current = get_fear_greed(days=7)["current"]
    print(f"Fear and Greed: {current['value']} ({current['valueClassification']})")

    print("Last candle:", get_ohlc("bitcoin", days=7)[-1])


if __name__ == "__main__":
    main()
