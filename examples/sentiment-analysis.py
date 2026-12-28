#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""News sentiment per coin, from the API or measured locally with VADER.

Install: pip install requests            (API method)
         pip install vaderSentiment      (only for --method vader)
Run:     python sentiment-analysis.py --coins BTC ETH
         python sentiment-analysis.py --method vader --output csv > sentiment.csv

The API method makes one request per coin and VADER one search per coin. Anonymous callers
get 20 requests an hour on these routes; a key raises that: https://cryptocurrency.cv/keys
"""

import argparse
import csv
import json
import os
import sys

import requests

BASE_URL = os.environ.get("CRYPTO_NEWS_URL", "https://cryptocurrency.cv")
API_KEY = os.environ.get("CRYPTO_NEWS_API_KEY")
HEADERS = {"X-API-Key": API_KEY} if API_KEY else {}

NAMES = {
    "BTC": "bitcoin", "ETH": "ethereum", "SOL": "solana", "XRP": "xrp", "ADA": "cardano",
    "DOGE": "dogecoin", "LINK": "chainlink", "AVAX": "avalanche", "LTC": "litecoin",
}


def get(path, **params):
    response = requests.get(BASE_URL + path, params=params, headers=HEADERS, timeout=60)
    response.raise_for_status()
    return response.json()


def row(symbol, value, articles, method):
    overall = "bullish" if value >= 0.05 else "bearish" if value <= -0.05 else "neutral"
    return {
        "coin": symbol,
        "overall": overall,
        "score": round(value * 100),
        "articles": articles,
        "method": method,
    }


def from_api(symbol, limit):
    """Balance of the articles that concern the coin. score runs from -100 to 100."""
    data = get("/api/sentiment", asset=symbol, limit=limit)
    # market in this response covers all the news, so count the coin's own articles.
    counts = data["distribution"]
    total = sum(counts.values())
    balance = (
        2 * counts["very_bullish"] + counts["bullish"]
        - counts["bearish"] - 2 * counts["very_bearish"]
    )
    return row(symbol, balance / (2 * total) if total else 0, total, data["meta"]["method"])


def from_vader(symbol, limit):
    """score is the mean VADER compound score times 100."""
    from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer

    articles = get("/api/search", q=NAMES.get(symbol, symbol), limit=limit)["articles"]
    analyzer = SentimentIntensityAnalyzer()
    scores = [
        analyzer.polarity_scores(f"{a['title']}. {a.get('description') or ''}")["compound"]
        for a in articles
    ]
    mean = sum(scores) / len(scores) if scores else 0
    return row(symbol, mean, len(articles), "vader")


def main():
    parser = argparse.ArgumentParser(description="News sentiment per coin")
    parser.add_argument("--coins", nargs="+", default=["BTC", "ETH", "SOL"], help="tickers")
    parser.add_argument("--limit", type=int, default=20, help="headlines per coin")
    parser.add_argument("--method", choices=["api", "vader"], default="api")
    parser.add_argument("--output", choices=["table", "json", "csv"], default="table")
    args = parser.parse_args()

    analyse = from_api if args.method == "api" else from_vader
    rows = [analyse(symbol.upper(), args.limit) for symbol in args.coins]

    if args.output == "json":
        print(json.dumps(rows, indent=2))
    elif args.output == "csv":
        writer = csv.DictWriter(sys.stdout, fieldnames=rows[0].keys())
        writer.writeheader()
        writer.writerows(rows)
    else:
        for r in rows:
            print(f"{r['coin']:<6} {r['overall']:<8} {r['score']:>5}  {r['articles']} articles")


if __name__ == "__main__":
    main()
