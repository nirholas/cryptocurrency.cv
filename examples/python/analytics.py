#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""News analytics: volume, sources, headline changes and anomalies.

Run: python analytics.py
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


def get_stats():
    """Articles per source, category and hour."""
    return request("GET", "/api/stats")


def get_headline_changes(hours=None, changes_only=None):
    """Headlines that were rewritten after publication."""
    return request("GET", "/api/analytics/headlines", hours=hours, changesOnly=changes_only)


def get_anomalies(hours=None, severity=None):
    """Unusual patterns in the news flow."""
    return request("GET", "/api/analytics/anomalies", hours=hours, severity=severity)


def get_credibility(source=None, sort_by=None):
    """Credibility of sources. sortBy: score, accuracy, timeliness."""
    return request("GET", "/api/analytics/credibility", source=source, sortBy=sort_by)


def get_news_onchain(hours=None):
    """News next to on-chain events."""
    return request("GET", "/api/analytics/news-onchain", hours=hours)


def get_causality(asset=None, type_=None, limit=None):
    """Effect of news events on prices."""
    return request("GET", "/api/analytics/causality", asset=asset, type=type_, limit=limit)


def get_coverage_gaps(period=None, severity=None, topic=None):
    """Topics with little coverage. Periods: 24h, 7d, 30d."""
    return request("GET", "/api/coverage-gap", period=period, severity=severity, topic=topic)


def get_stories(limit=None, category=None):
    """Articles grouped into events, with the outlet that was first."""
    return request("GET", "/api/stories", limit=limit, category=category)


def get_source_leaderboard(limit=None, category=None):
    """Outlets ranked by how often they were first."""
    return request("GET", "/api/sources/leaderboard", limit=limit, category=category)


def get_source_health(status=None, category=None):
    """Which feeds are answering."""
    return request("GET", "/api/sources/health", status=status, category=category)


def main():
    stats = get_stats()
    print(f"{stats['summary']['totalArticles']} articles from "
          f"{stats['summary']['activeSources']} sources")
    for s in stats["bySource"][:5]:
        print(f"  {s['source']}: {s['articleCount']}")

    for s in get_stories(limit=5)["stories"]:
        first = s["originator"]["source"] if s["originator"] else "unknown"
        print(f"{s['title']}\n  first: {first}, outlets: {s['outletCount']}")


if __name__ == "__main__":
    main()
