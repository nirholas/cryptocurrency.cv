#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""Blockchain data: fees, Bitcoin, layer 2, Solana, NFTs and airdrops.

Run: python blockchain.py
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


def get_gas():
    """Ethereum gas prices."""
    return request("GET", "/api/gas")


def get_gas_estimate(network=None):
    """Cost of common transactions."""
    return request("GET", "/api/gas/estimate", network=network)


def get_gas_history(network=None):
    """Past gas prices."""
    return request("GET", "/api/gas/history", network=network)


def get_bitcoin_stats():
    """Bitcoin network statistics."""
    return request("GET", "/api/bitcoin/stats")


def get_bitcoin_blocks(start_height=None):
    """Recent blocks, or those before a height."""
    return request("GET", "/api/bitcoin/blocks", start_height=start_height)


def get_bitcoin_fees():
    """Recommended fees."""
    return request("GET", "/api/bitcoin/mempool/fees")


def get_mempool_info():
    """State of the mempool."""
    return request("GET", "/api/bitcoin/mempool/info")


def get_difficulty():
    """Mining difficulty and next adjustment."""
    return request("GET", "/api/bitcoin/difficulty")


def get_exchange_flows(coin=None):
    """Coins moving in and out of exchanges, for btc or eth."""
    return request("GET", "/api/onchain/exchange-flows", coin=coin)


def get_whales(coin=None, min_usd=None, limit=None):
    """Large BTC and ETH transfers. min_usd is in USD."""
    return request("GET", "/api/whales", coin=coin, min_usd=min_usd, limit=limit)


def get_layer2():
    """Layer 2 totals."""
    return request("GET", "/api/l2")


def get_layer2_projects(limit=None):
    """Layer 2 projects."""
    return request("GET", "/api/l2/projects", limit=limit)


def get_layer2_risk(sort=None):
    """Layer 2 risk ratings."""
    return request("GET", "/api/l2/risk", sort=sort)


def get_solana_tokens(owner):
    """Tokens held by a Solana address."""
    return request("GET", "/api/solana/tokens", owner=owner)


def get_solana_nfts(address):
    """NFTs held by a Solana address."""
    return request("GET", "/api/solana/nfts", address=address)


def get_nft_market():
    """NFT market totals."""
    return request("GET", "/api/nft/market")


def get_nft_trending():
    """Trending NFT collections."""
    return request("GET", "/api/nft/collections/trending")


def get_nft_collection(slug):
    """One NFT collection."""
    return request("GET", f"/api/nft/collections/{slug}")


def get_nft_sales():
    """Recent NFT sales."""
    return request("GET", "/api/nft/sales/recent")


def get_airdrops(status=None, limit=None):
    """Airdrops. Status: upcoming, active, ended."""
    return request("GET", "/api/airdrops", status=status, limit=limit)


def get_validators(view=None):
    """Validator statistics."""
    return request("GET", "/api/validators", view=view)


def main():
    gas = get_gas()
    print(f"Gas: {gas['low']['gwei']} / {gas['medium']['gwei']} / {gas['high']['gwei']} gwei")

    for p in get_layer2()["topProjects"][:5]:
        print(f"{p['name']}: ${p['tvl'] / 1e9:.1f}B")

    print("BTC exchange net flow:", get_exchange_flows(coin="btc")["exchangeNetflow"])


if __name__ == "__main__":
    main()
