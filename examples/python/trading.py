#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""Trading data: signals, funding, options, order books and large transfers.

Run: python trading.py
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


def get_signals(ticker=None, min_confidence=None, limit=None):
    """Signals read from news. Not financial advice."""
    return request("GET", "/api/signals",
        ticker=ticker, min_confidence=min_confidence, limit=limit)


def get_arbitrage(symbol=None, exchange=None, min_spread=None, min_profit=None, limit=None):
    """Price gaps between exchanges."""
    return request("GET", "/api/arbitrage",
        symbol=symbol, exchange=exchange, minSpread=min_spread, minProfit=min_profit, limit=limit)


def get_funding(symbol=None, exchange=None, min_spread=None, limit=None):
    """Perpetual funding rates."""
    return request("GET", "/api/funding",
        symbol=symbol, exchange=exchange, minSpread=min_spread, limit=limit)


def get_funding_history(symbol, exchange=None, limit=None):
    """Funding history of one pair on one exchange."""
    return request("GET", f"/api/funding/history/{symbol}", exchange=exchange, limit=limit)


def get_funding_dashboard():
    """Funding overview."""
    return request("GET", "/api/funding/dashboard")


def get_open_interest(symbol=None):
    """Open interest across exchanges."""
    return request("GET", "/api/derivatives/aggregated/open-interest", symbol=symbol)


def get_derivatives_opportunities():
    """Funding and basis opportunities."""
    return request("GET", "/api/derivatives/opportunities")


def get_liquidations():
    """Recent forced liquidations."""
    return request("GET", "/api/liquidations")


def get_options(coin=None, view=None, expiry=None, limit=None):
    """Options for BTC or ETH. Views: summary, dashboard, flow, surface, maxpain, gamma."""
    return request("GET", "/api/options", coin=coin, view=view, expiry=expiry, limit=limit)


def get_orderbook(symbol=None, exchanges=None, depth=None, market=None):
    """Order book merged across exchanges."""
    return request("GET", "/api/orderbook",
        symbol=symbol, exchanges=exchanges, depth=depth, market=market)


def get_whale_alerts(blockchain=None, min_value=None, limit=None):
    """Large BTC and ETH transfers. blockchain: bitcoin or ethereum. minValue is in USD."""
    return request("GET", "/api/whale-alerts",
        blockchain=blockchain, minValue=min_value, limit=limit)


def get_unlocks(project=None, days=None, limit=None):
    """Upcoming token unlocks."""
    return request("GET", "/api/unlocks", project=project, days=days, limit=limit)


def run_backtest(strategy=None, asset=None, start=None, end=None, capital=None):
    """Fear and Greed strategy replayed over past prices."""
    return request("GET", "/api/backtest",
        strategy=strategy, asset=asset, start=start, end=end, capital=capital)


def main():
    for s in get_signals(limit=20)["signals"]:
        print(f"{s['ticker']}: {s['signal']} ({s['confidence']}%)")

    for r in get_funding(symbol="BTCUSDT")["data"]["rates"]:
        print(f"{r['exchange']}: {r['fundingRateAnnualized']:.2f}% a year")

    print(f"Liquidated: ${get_liquidations()['totals']['totalUsd']:,.0f}")


if __name__ == "__main__":
    main()
