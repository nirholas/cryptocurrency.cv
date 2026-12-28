#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""Regulation: rules, agencies and deadlines.

Run: python regulatory.py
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


def get_events(
        jurisdiction=None, agency=None, impact=None, sector=None, days=None, limit=None,
        offset=None):
    """Regulatory events. Agencies: sec, cftc, esma, fca and others."""
    return request("GET", "/api/regulatory",
        jurisdiction=jurisdiction, agency=agency, impact=impact, sector=sector, days=days,
        limit=limit, offset=offset)


def get_jurisdictions():
    """Profile of every tracked jurisdiction."""
    return request("GET", "/api/regulatory?action=jurisdictions")


def get_agencies():
    """Agencies that are tracked."""
    return request("GET", "/api/regulatory?action=agencies")


def get_deadlines():
    """Upcoming compliance deadlines."""
    return request("GET", "/api/regulatory?action=deadlines")


def get_summary():
    """Overview of recent regulation."""
    return request("GET", "/api/regulatory?action=summary")


def main():
    data = get_events(agency="sec", days=30, limit=5)["data"]
    print(f"{data['pagination']['total']} SEC events in the last 30 days")
    for e in data["events"]:
        print(f"  [{e['impactLevel']}] {e['title']}")


if __name__ == "__main__":
    main()
