#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""Several requests at once, and a live news stream, with aiohttp.

Install: pip install aiohttp
Run:     python async_examples.py          one round of requests
         python async_examples.py stream   follow the news stream
"""

import asyncio
import json
import os
import sys

import aiohttp

BASE_URL = os.environ.get("CRYPTO_NEWS_URL", "https://cryptocurrency.cv")
# Optional. Raises the limits; sold at https://cryptocurrency.cv/keys
API_KEY = os.environ.get("CRYPTO_NEWS_API_KEY")
HEADERS = {"X-API-Key": API_KEY} if API_KEY else {}


async def get(session, path, **params):
    async with session.get(BASE_URL + path, params=params) as response:
        response.raise_for_status()
        return await response.json()


async def dashboard():
    """News, prices, mood and gas in one round trip's time."""
    timeout = aiohttp.ClientTimeout(total=60)
    async with aiohttp.ClientSession(headers=HEADERS, timeout=timeout) as session:
        news, prices, mood, gas = await asyncio.gather(
            get(session, "/api/news", limit=3),
            get(session, "/api/prices", coins="bitcoin,ethereum"),
            get(session, "/api/fear-greed", days=1),
            get(session, "/api/gas"),
        )

    for article in news["articles"]:
        print(f"{article['source']}: {article['title']}")
    for coin, price in prices.items():
        print(f"{coin}: ${price['usd']}")
    print(f"Fear and Greed: {mood['current']['value']} ({mood['current']['valueClassification']})")
    print(f"Gas: {gas['medium']['gwei']} gwei")


async def stream_news(category=None):
    """Yield articles as they appear. The server checks for new ones every 60 seconds."""
    params = {"categories": category} if category else {}
    timeout = aiohttp.ClientTimeout(total=None)
    async with aiohttp.ClientSession(headers=HEADERS, timeout=timeout) as session:
        async with session.get(BASE_URL + "/api/sse", params=params) as response:
            response.raise_for_status()
            event = None
            async for raw in response.content:
                line = raw.decode().rstrip("\r\n")
                if line.startswith("event:"):
                    event = line[6:].strip()
                elif line.startswith("data:") and event in ("news", "breaking"):
                    for article in json.loads(line[5:])["articles"]:
                        yield event, article


async def follow():
    async for event, article in stream_news():
        print(f"[{event}] {article['source']}: {article['title']}")


if __name__ == "__main__":
    try:
        asyncio.run(follow() if sys.argv[1:] == ["stream"] else dashboard())
    except KeyboardInterrupt:
        pass
