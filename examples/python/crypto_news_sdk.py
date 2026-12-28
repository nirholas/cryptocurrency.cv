#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""A small client for the cryptocurrency.cv API in one file. Copy it into your project.

    from crypto_news_sdk import CryptoNewsAPI

    api = CryptoNewsAPI()
    for article in api.news(limit=3):
        print(article["source"], article["title"])

Every other endpoint is reachable with api.get(path, **params) and api.post(path, **body).
The full list is at https://cryptocurrency.cv/llms-full.txt. An installable client is in
sdk/python.
"""

import os
import time

import requests


class APIError(Exception):
    """The API answered with an error status."""

    def __init__(self, status, message):
        super().__init__(f"{status}: {message}")
        self.status = status


class CryptoNewsAPI:
    def __init__(self, api_key=None, base_url="https://cryptocurrency.cv", timeout=60):
        """api_key is optional. Keys are sold at https://cryptocurrency.cv/keys"""
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.session = requests.Session()
        if api_key:
            self.session.headers["X-API-Key"] = api_key

    def get(self, path, **params):
        values = {}
        for name, value in params.items():
            if value is not None:
                # from_ stands for "from", which is a Python keyword
                values[name.rstrip("_")] = str(value).lower() if isinstance(value, bool) else value
        return self._send("GET", path, params=values)

    def post(self, path, **body):
        return self._send("POST", path, json=body)

    def _send(self, method, path, **kwargs):
        url = self.base_url + path
        response = self.session.request(method, url, timeout=self.timeout, **kwargs)
        # Wait once when the server names a short delay; the hourly limits need a longer one.
        wait = response.headers.get("Retry-After", "")
        if response.status_code in (429, 503) and wait.isdigit() and int(wait) <= 60:
            time.sleep(int(wait))
            response = self.session.request(method, url, timeout=self.timeout, **kwargs)
        if not response.ok:
            raise APIError(response.status_code, response.text[:300])
        if "json" in response.headers.get("content-type", ""):
            return response.json()
        return response.text

    # News

    def news(self, limit=10, category=None, source=None):
        """Latest articles. At most 3 without a key."""
        return self.get("/api/news", limit=limit, category=category, source=source)["articles"]

    def search(self, query, limit=10):
        """Recent articles that mention the query."""
        return self.get("/api/search", q=query, limit=limit)["articles"]

    def breaking(self, limit=10):
        """Articles from the last two hours."""
        return self.get("/api/breaking", limit=limit)["articles"]

    def trending(self, limit=10):
        """Topics by number of mentions."""
        return self.get("/api/trending", limit=limit)["trending"]

    def archive(self, start_date, end_date, ticker=None, query=None, limit=50, offset=0):
        """Archived articles between two dates (YYYY-MM-DD), September 2017 to December 2025."""
        return self.get("/api/archive", start_date=start_date, end_date=end_date,
                        ticker=ticker, q=query, limit=limit, offset=offset)

    def sources(self, category=None):
        """News sources. The key field goes into news(source=...)."""
        return self.get("/api/sources", category=category)["sources"]

    # Market data

    def prices(self, *coins):
        """Prices by CoinGecko id, for example prices("bitcoin"). At most 3 without a key."""
        return self.get("/api/prices", coins=",".join(coins))

    def coins(self, limit=100):
        """Coins by market cap."""
        return self.get("/api/market/coins", limit=limit)["coins"]

    def candles(self, coin, days=30):
        """Open, high, low and close for a coin id."""
        return self.get(f"/api/market/ohlc/{coin}", days=days)

    def fear_greed(self):
        """Current Fear and Greed Index."""
        return self.get("/api/fear-greed", days=1)["current"]

    # Analysis

    def sentiment(self, asset=None):
        """Sentiment of recent news. A ticker filters articles and distribution, not market."""
        return self.get("/api/sentiment", asset=asset)

    def signals(self, ticker=None):
        """Signals read from news. Not financial advice."""
        return self.get("/api/signals", ticker=ticker)["signals"]

    def ask(self, question):
        """Answer to a question, with the articles it used."""
        return self.get("/api/ask", q=question)

    def whale_alerts(self, min_usd=1_000_000, limit=20):
        """Large BTC and ETH transfers."""
        return self.get("/api/whale-alerts", minValue=min_usd, limit=limit)["alerts"]


def main():
    api = CryptoNewsAPI(
        api_key=os.environ.get("CRYPTO_NEWS_API_KEY"),
        base_url=os.environ.get("CRYPTO_NEWS_URL", "https://cryptocurrency.cv"),
    )
    for article in api.news(limit=3):
        print(f"{article['source']}: {article['title']}")
    print("Trending:", ", ".join(t["topic"] for t in api.trending(limit=5)))
    print("BTC:", api.prices("bitcoin")["bitcoin"]["usd"], api.sentiment("BTC")["distribution"])
    print("Archive:", api.archive("2021-11-08", "2021-11-12", ticker="BTC", limit=1)["total"])


if __name__ == "__main__":
    main()
