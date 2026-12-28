#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""AI: analysis of news text. Answers 503 when no AI provider is available.

Run: python ai.py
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


def analyze_article(action, title, content, options=None):
    """One analysis of an article. Actions: summarize, sentiment, facts, factcheck, questions,
    categorize, translate.
    """
    return request("POST", "/api/ai", action=action, title=title, content=content, options=options)


def get_sentiment(asset=None, limit=None):
    """Sentiment of recent news. asset (a ticker) filters articles and distribution; market always
    covers all the news.
    """
    return request("GET", "/api/sentiment", asset=asset, limit=limit)


def summarize_news(limit=None, source=None, style=None):
    """Summaries of the latest articles. Styles: brief, detailed, bullet."""
    return request("GET", "/api/summarize", limit=limit, source=source, style=style)


def summarize_text(text=None, url=None, type_=None):
    """Summary of a text or a page. Types: sentence, paragraph, bullets."""
    return request("POST", "/api/ai/summarize", text=text, url=url, type=type_)


def ask_question(q):
    """Answer to a question about crypto news."""
    return request("GET", "/api/ask", q=q)


def get_market_brief(date=None, format=None):
    """Briefing for a day (YYYY-MM-DD)."""
    return request("GET", "/api/ai/brief", date=date, format=format)


def debate(topic):
    """Bull and bear case for a topic."""
    return request("POST", "/api/ai/debate", topic=topic)


def get_counter_arguments(claim, context=None):
    """Counter-arguments to a claim."""
    return request("POST", "/api/ai/counter", claim=claim, context=context)


def explain_topic(topic, include_price=None):
    """Plain explanation of a crypto topic."""
    return request("GET", "/api/ai/explain", topic=topic, includePrice=include_price)


def research_topic(topic, mode=None):
    """Longer research on a topic."""
    return request("GET", "/api/ai/research", topic=topic, mode=mode)


def extract_entities(text, types=None):
    """People, companies and coins named in a text."""
    return request("POST", "/api/ai/entities", text=text, types=types)


def get_entities(type_=None, min_mentions=None, limit=None):
    """Entities mentioned most in recent news."""
    return request("GET", "/api/entities", type=type_, min_mentions=min_mentions, limit=limit)


def get_relationships(action=None, actor_type=None, sentiment=None, limit=None):
    """Who did what to whom, read from recent news."""
    return request("GET", "/api/relationships",
        action=action, actor_type=actor_type, sentiment=sentiment, limit=limit)


def get_narratives(limit=None, emerging=None):
    """Market narratives in recent coverage."""
    return request("GET", "/api/narratives", limit=limit, emerging=emerging)


def extract_claims(title, content):
    """Claims an article makes."""
    return request("POST", "/api/claims", title=title, content=content)


def classify_event(title, content):
    """Kind of event an article reports."""
    return request("POST", "/api/classify", title=title, content=content)


def detect_clickbait(limit=None, threshold=None):
    """Clickbait scores for recent headlines."""
    return request("GET", "/api/clickbait", limit=limit, threshold=threshold)


def get_fact_checks(limit=None, type_=None, confidence=None):
    """Claims found in recent headlines, with a confidence level."""
    return request("GET", "/api/factcheck", limit=limit, type=type_, confidence=confidence)


def detect_ai_content(text, quick=None):
    """Whether a text looks AI-written."""
    return request("POST", "/api/detect/ai-content", text=text, quick=quick)


def translate_text(text, target_locale):
    """Translation of a text."""
    return request("POST", "/api/translate", text=text, targetLocale=target_locale)


def get_origins(q=None, source_type=None, limit=None):
    """Where recent stories came from."""
    return request("GET", "/api/origins", q=q, source_type=source_type, limit=limit)


def main():
    sentiment = get_sentiment(asset="BTC")
    counts = sentiment["distribution"]
    print(f"Market: {sentiment['market']['overall']}. {sentiment['market']['summary']}")
    print(f"BTC articles: {counts['bullish']} bullish, {counts['bearish']} bearish")

    result = ask_question("What happened to Bitcoin this week?")
    print(result["answer"])
    for c in result["citations"]:
        print(f"  {c['source']}: {c['title']}")


if __name__ == "__main__":
    main()
