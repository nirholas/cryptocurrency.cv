#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""Social data: sentiment, narratives and influencers.

Run: python social.py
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


def get_social_sentiment(coin=None):
    """Social sentiment for a coin symbol."""
    return request("GET", "/api/social/sentiment", coin=coin)


def get_trending_narratives():
    """Narratives gaining attention."""
    return request("GET", "/api/social/trending-narratives")


def get_social_overview(view=None, symbols=None, platform=None, limit=None):
    """Data from every connected social source. Views: full, trends, metrics, messages."""
    return request("GET", "/api/social",
        view=view, symbols=symbols, platform=platform, limit=limit)


def get_social_coin(symbol):
    """Social metrics of one coin symbol."""
    return request("GET", f"/api/social/coins/{symbol}")


def get_xsentiment(list=None):
    """Sentiment of the accounts in an X list."""
    return request("GET", "/api/social/x/sentiment", list=list)


def get_xlists():
    """X lists that can be read."""
    return request("GET", "/api/social/x/lists")


def get_influencers(platform=None, ticker=None, sort_by=None, min_calls=None, limit=None):
    """Influencers with a track record."""
    return request("GET", "/api/influencers",
        platform=platform, ticker=ticker, sortBy=sort_by, minCalls=min_calls, limit=limit)


def get_coin_community(coin_id):
    """Community size of a coin."""
    return request("GET", f"/api/market/coins/{coin_id}/community")


def get_coin_developers(coin_id):
    """Developer activity of a coin."""
    return request("GET", f"/api/market/coins/{coin_id}/developer")


def main():
    coin = get_social_sentiment(coin="btc").get("coin")
    if coin:
        print(f"{coin['symbol']}: {coin['sentimentLabel']}, {coin['mentions']} mentions")

    for n in get_trending_narratives()["narratives"]:
        print(f"{n['label']}: {n['article_count']} articles, {n['momentum']}")


if __name__ == "__main__":
    main()
