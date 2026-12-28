#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""Macro: rates, currencies, global figures and predictions.

Run: python macro.py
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


def get_macro():
    """Headline indicators with a risk-appetite reading."""
    return request("GET", "/api/macro")


def get_indicators(indicators=None, period=None):
    """Selected indicators, comma-separated."""
    return request("GET", "/api/macro/indicators", indicators=indicators, period=period)


def get_fed_data():
    """Federal Reserve data."""
    return request("GET", "/api/macro/fed")


def get_dxy(days=None):
    """US dollar index."""
    return request("GET", "/api/macro/dxy", days=days)


def get_macro_correlations():
    """How crypto moves with other markets."""
    return request("GET", "/api/macro/correlations")


def get_risk_appetite():
    """Risk-on or risk-off reading."""
    return request("GET", "/api/macro/risk-appetite")


def get_exchange_rates():
    """Exchange rates against BTC."""
    return request("GET", "/api/exchange-rates")


def convert_currency(from_, to, amount=None):
    """Convert an amount."""
    return request("GET", "/api/exchange-rates/convert", to=to, amount=amount, **{"from": from_})


def get_events(days=None, category=None, importance=None, limit=None):
    """Upcoming events. Categories: conference, upgrade, macro, halving, unlock."""
    return request("GET", "/api/events",
        days=days, category=category, importance=importance, limit=limit)


def get_predictions(coin=None, timeframe=None):
    """Prediction market questions about a coin."""
    return request("GET", "/api/predictions", coin=coin, timeframe=timeframe)


def get_forecast(asset, horizon=None):
    """Forecast for a coin. Horizons: 1h, 4h, 1d, 3d, 1w, 2w, 1m."""
    return request("GET", "/api/forecast", asset=asset, horizon=horizon)


def main():
    macro = get_macro()
    for i in macro["indicators"]:
        print(f"{i['name']}: {i['value']} {i['unit']}")
    print(f"Risk appetite: {macro['riskAppetite']['label']} ({macro['riskAppetite']['score']})")

    for e in get_events(days=60, limit=5)["events"]:
        print(e["date"][:10], e["title"])


if __name__ == "__main__":
    main()
