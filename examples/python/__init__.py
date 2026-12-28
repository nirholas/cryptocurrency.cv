# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""Python examples, one module per topic.

    from python import market, news   # with examples/ on the path
    news.get_news(limit=3)

For an installable client see sdk/python.
"""

from . import (
    ai,
    analytics,
    blockchain,
    defi,
    feeds,
    macro,
    market,
    news,
    portfolio,
    regulatory,
    social,
    trading,
)

__all__ = [
    "ai",
    "analytics",
    "blockchain",
    "defi",
    "feeds",
    "macro",
    "market",
    "news",
    "portfolio",
    "regulatory",
    "social",
    "trading",
]
