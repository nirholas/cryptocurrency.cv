#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""DeFi: value locked, yields, stablecoins and DEX volume.

Run: python defi.py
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


def get_defi_summary():
    """Total value locked, top protocols and yields."""
    return request("GET", "/api/defi/summary")


def get_protocol_health(protocol=None, category=None, chain=None):
    """Health score of a protocol."""
    return request("GET", "/api/defi/protocol-health",
        protocol=protocol, category=category, chain=chain)


def get_yields(chain=None, project=None, stable=None, limit=None):
    """Yield pools."""
    return request("GET", "/api/defi/yields",
        chain=chain, project=project, stable=stable, limit=limit)


def search_yields(q):
    """Yield pools matching a word."""
    return request("GET", "/api/defi/yields/search", q=q)


def get_yield_stats():
    """Summary of all pools."""
    return request("GET", "/api/defi/yields/stats")


def get_median_yields():
    """Median yields."""
    return request("GET", "/api/defi/yields/median")


def get_pool_chart(pool_id):
    """History of one pool. Ids come from get_yields."""
    return request("GET", f"/api/defi/yields/{pool_id}/chart")


def get_stablecoins(limit=None):
    """Stablecoins by supply."""
    return request("GET", "/api/stablecoins", limit=limit)


def get_stablecoin(symbol):
    """One stablecoin."""
    return request("GET", f"/api/stablecoins/{symbol}")


def get_stablecoin_depegs():
    """Stablecoins away from their peg."""
    return request("GET", "/api/stablecoins/depeg")


def get_stablecoin_dominance():
    """Share of supply per stablecoin."""
    return request("GET", "/api/stablecoins/dominance")


def get_stablecoin_flows():
    """Changes in stablecoin supply."""
    return request("GET", "/api/stablecoins/flows")


def get_dex_volumes(chain=None, top=None):
    """DEX volume by protocol."""
    return request("GET", "/api/dex-volumes", chain=chain, top=top)


def get_bridges(bridge_id=None):
    """Bridges and their volume."""
    return request("GET", "/api/bridges", bridgeId=bridge_id)


def main():
    summary = get_defi_summary()
    print(f"Value locked: ${summary['totalTvl'] / 1e9:.1f}B")
    for p in summary["topProtocols"][:5]:
        print(f"  {p['name']}: ${p['tvl'] / 1e9:.1f}B")

    for p in get_yields(stable=True, limit=5):
        print(f"{p['project']} {p['symbol']} on {p['chain']}: {p['apy']:.2f}%")


if __name__ == "__main__":
    main()
