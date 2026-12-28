#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""Feeds, archive and export: RSS, Atom, OPML, the archive from 2017 and file exports.

Run: python feeds.py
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


def list_feeds():
    """Feed names for get_rss and get_atom."""
    return request("GET", "/api/feeds")


def get_rss(feed=None, limit=None):
    """RSS feed (XML text)."""
    return request("GET", "/api/rss", feed=feed, limit=limit)


def get_atom(feed=None, limit=None):
    """Atom feed (XML text)."""
    return request("GET", "/api/atom", feed=feed, limit=limit)


def get_opml():
    """All feeds as OPML, for a feed reader."""
    return request("GET", "/api/opml")


def get_archive(
        start_date=None, end_date=None, q=None, ticker=None, source=None, sentiment=None,
        limit=None, offset=None):
    """Archived news. Give both dates (YYYY-MM-DD); it runs from September 2017 to December 2025.

    """
    return request("GET", "/api/archive",
        start_date=start_date, end_date=end_date, q=q, ticker=ticker, source=source,
        sentiment=sentiment, limit=limit, offset=offset)


def get_archive_stats():
    """Size and coverage of the archive."""
    return request("GET", "/api/archive?stats=true")


def export_news(format=None, from_=None, to=None, limit=None):
    """News as a file. Formats: json, csv, ndjson."""
    return request("GET", "/api/export?type=news&download=true",
        format=format, to=to, limit=limit, **{"from": from_})


def get_llms_txt():
    """Short API description for language models."""
    return request("GET", "/api/llms.txt")


def main():
    print(get_rss(feed="bitcoin", limit=5)[:200])

    page = get_archive(start_date="2024-01-01", end_date="2024-01-31", ticker="BTC", limit=5)
    print(f"{page['total']} archived BTC articles in January 2024")
    for a in page["articles"]:
        print(a["pub_date"][:10], a["title"])


if __name__ == "__main__":
    main()
