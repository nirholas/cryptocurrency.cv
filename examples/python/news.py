#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""News: headlines, search, sources and topics.

Run: python news.py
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


def get_news(
        limit=None, page=None, category=None, source=None, from_=None, to=None, sort=None,
        lang=None):
    """Latest headlines. At most 3 without a key."""
    return request("GET", "/api/news",
        limit=limit, page=page, category=category, source=source, to=to, sort=sort, lang=lang,
        **{"from": from_})


def get_international_news(language=None, region=None, translate=None, limit=None):
    """Headlines in other languages, for example language "ko"."""
    return request("GET", "/api/news/international",
        language=language, region=region, translate=translate, limit=limit)


def get_categories():
    """News categories with their source counts."""
    return request("GET", "/api/news/categories")


def get_bitcoin_news(limit=None, lang=None):
    """Bitcoin headlines."""
    return request("GET", "/api/bitcoin", limit=limit, lang=lang)


def get_defi_news(limit=None, lang=None):
    """DeFi headlines."""
    return request("GET", "/api/defi", limit=limit, lang=lang)


def get_breaking_news(limit=None, priority=None, lang=None):
    """Articles from the last two hours."""
    return request("GET", "/api/breaking", limit=limit, priority=priority, lang=lang)


def search_news(q, limit=None, semantic=None, lang=None):
    """Search recent headlines and descriptions. Past dates are in the archive."""
    return request("GET", "/api/search", q=q, limit=limit, semantic=semantic, lang=lang)


def get_trending(limit=None, hours=None):
    """Topics by number of mentions."""
    return request("GET", "/api/trending", limit=limit, hours=hours)


def get_sources(category=None, tier=None, search=None, page=None, limit=None):
    """News sources. Use a source's key as the source filter."""
    return request("GET", "/api/sources",
        category=category, tier=tier, search=search, page=page, limit=limit)


def get_digest(period=None, format=None):
    """Digest of the last 6h, 12h or 24h."""
    return request("GET", "/api/digest", period=period, format=format)


def get_tags(category=None, sort=None):
    """Topic tags."""
    return request("GET", "/api/tags", category=category, sort=sort)


def get_tag_articles(slug):
    """Articles for one tag."""
    return request("GET", f"/api/tags/{slug}")


def extract_article(url):
    """Title, author and date read from an article page."""
    return request("POST", "/api/news/extract", url=url)


def main():
    for a in get_news(limit=3)["articles"]:
        print(f"{a['source']}: {a['title']}\n  {a['link']}")

    topics = get_trending(limit=5)["trending"]
    print("Trending:", ", ".join(f"{t['topic']} ({t['count']})" for t in topics))

    found = search_news("ethereum etf", limit=3)
    print(f"Search: {found['totalCount']} articles about 'ethereum etf'")


if __name__ == "__main__":
    main()
