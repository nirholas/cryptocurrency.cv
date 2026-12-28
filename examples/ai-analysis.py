#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""Analyse one article with POST /api/ai, then ask a question with GET /api/ask.

Install: pip install requests
Run:     python ai-analysis.py

Anonymous callers get 20 requests an hour on these routes; this script makes 6.
"""

import json
import os

import requests

BASE_URL = os.environ.get("CRYPTO_NEWS_URL", "https://cryptocurrency.cv")
# Optional. Raises the limits; sold at https://cryptocurrency.cv/keys
API_KEY = os.environ.get("CRYPTO_NEWS_API_KEY")
HEADERS = {"X-API-Key": API_KEY} if API_KEY else {}

TITLE = "SEC approves first spot Bitcoin ETFs"
CONTENT = """
The U.S. Securities and Exchange Commission approved the listing of eleven spot Bitcoin
exchange-traded products on January 10, 2024, among them funds from BlackRock and Fidelity.
Chair Gary Gensler said the approval was not an endorsement of Bitcoin.
"""


def analyze(action, **options):
    """action: summarize, sentiment, facts, factcheck, questions, categorize or translate."""
    body = {"action": action, "title": TITLE, "content": CONTENT, "options": options}
    response = requests.post(f"{BASE_URL}/api/ai", json=body, headers=HEADERS, timeout=60)
    if response.status_code == 503:
        raise SystemExit("No AI provider is available right now. Try again later.")
    response.raise_for_status()
    return response.json()["result"]


def ask(question):
    response = requests.get(f"{BASE_URL}/api/ask", params={"q": question}, headers=HEADERS, timeout=60)
    response.raise_for_status()
    return response.json()


def main():
    answer = ask("What is happening with Bitcoin ETFs?")
    print("Question:", answer["question"])
    print(answer["answer"])
    for source in answer["citations"]:
        print(f"  {source['source']}: {source['title']}")

    print("\nSummary:", analyze("summarize", length="short"))

    sentiment = analyze("sentiment")
    print("\nSentiment:", sentiment["sentiment"], "-", sentiment["reasoning"])

    print("\nFacts:", json.dumps(analyze("facts"), indent=2))

    check = analyze("factcheck")
    print("\nCredibility:", check["overallCredibility"])
    for claim in check["claims"]:
        print(f"  {claim['verdict']}: {claim['claim']}")

    print("\nSpanish:", analyze("translate", targetLanguage="Spanish"))


if __name__ == "__main__":
    main()
