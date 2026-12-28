#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""
🤖 AI Trading Bot Agent

An intelligent trading signal generator that combines:
- Real-time crypto news sentiment analysis
- Market data from Free Crypto News API
- AI-powered signal generation with reasoning
- Risk management and position sizing

Features:
- Multi-source news aggregation (300+ sources)
- Sentiment scoring with confidence levels
- Bullish/Bearish/Neutral signals with explanations
- Configurable risk parameters

Usage:
    python trading-bot.py                           # BTC, ETH and SOL
    python trading-bot.py --coins BTC,ETH           # Specific coins
    python trading-bot.py --strategy conservative   # Risk level
    python trading-bot.py --scan                    # Every coin in COINS
    python trading-bot.py --json                    # JSON only, for piping

Requirements:
    pip install requests rich
    pip install langchain-openai        # or langchain-anthropic, for AI reasoning

Author: Free Crypto News
"""

import argparse
import json
import os
import sys
from datetime import datetime

import requests

# Rich console for pretty output
try:
    from rich.console import Console
    from rich.table import Table
    from rich.panel import Panel
    console = Console()
    RICH_AVAILABLE = True
except ImportError:
    RICH_AVAILABLE = False
    console = None


# =============================================================================
# CONFIGURATION
# =============================================================================

API_BASE = "https://cryptocurrency.cv"

HEADERS = {"Accept": "application/json"}
if os.environ.get("CRYPTO_NEWS_API_KEY"):
    HEADERS["X-API-Key"] = os.environ["CRYPTO_NEWS_API_KEY"]


def api_get(path: str, **params) -> dict:
    """GET an API route. Returns {} on an error.

    Stops the script when the rate limit is reached, because the API blocks
    an address that keeps calling after a 429.
    """
    try:
        response = requests.get(f"{API_BASE}{path}", params=params, headers=HEADERS, timeout=20)
        if response.status_code == 429:
            wait = response.headers.get("Retry-After", "3600")
            sys.exit(f"Rate limit reached. Try again in {wait} seconds, or set CRYPTO_NEWS_API_KEY.")
        response.raise_for_status()
        return response.json()
    except requests.RequestException as e:
        print(f"{path}: {e}", file=sys.stderr)
        return {}


def create_llm(provider: str):
    """Create the chat model, or return None when its key or package is missing."""
    key = "ANTHROPIC_API_KEY" if provider == "anthropic" else "OPENAI_API_KEY"
    if not os.environ.get(key):
        print(f"{key} is not set, so AI text is off.", file=sys.stderr)
        return None
    try:
        if provider == "anthropic":
            from langchain_anthropic import ChatAnthropic
            return ChatAnthropic(model="claude-sonnet-5-6", max_tokens=4096)
        from langchain_openai import ChatOpenAI
        return ChatOpenAI(model="gpt-6.3-astra")
    except ImportError:
        print(f"langchain-{provider} is not installed, so AI text is off.", file=sys.stderr)
        return None

# Trading strategies with risk parameters
STRATEGIES = {
    "aggressive": {
        "min_confidence": 0.6,
        "position_size": 0.1,  # 10% of portfolio
        "stop_loss": 0.05,     # 5% stop loss
        "take_profit": 0.15,   # 15% take profit
        "news_weight": 0.4,    # How much news affects signal
        "sentiment_threshold": 0.3,
    },
    "moderate": {
        "min_confidence": 0.7,
        "position_size": 0.05,  # 5% of portfolio
        "stop_loss": 0.03,      # 3% stop loss
        "take_profit": 0.10,    # 10% take profit
        "news_weight": 0.3,
        "sentiment_threshold": 0.4,
    },
    "conservative": {
        "min_confidence": 0.8,
        "position_size": 0.02,  # 2% of portfolio
        "stop_loss": 0.02,      # 2% stop loss
        "take_profit": 0.06,    # 6% take profit
        "news_weight": 0.2,
        "sentiment_threshold": 0.5,
    },
}

# Coin mappings
COINS = {
    "BTC": {"name": "Bitcoin", "keywords": ["bitcoin", "btc"]},
    "ETH": {"name": "Ethereum", "keywords": ["ethereum", "eth"]},
    "SOL": {"name": "Solana", "keywords": ["solana", "sol"]},
    "XRP": {"name": "Ripple", "keywords": ["ripple", "xrp"]},
    "ADA": {"name": "Cardano", "keywords": ["cardano", "ada"]},
    "AVAX": {"name": "Avalanche", "keywords": ["avalanche", "avax"]},
    "DOT": {"name": "Polkadot", "keywords": ["polkadot", "dot"]},
    "MATIC": {"name": "Polygon", "keywords": ["polygon", "matic"]},
    "LINK": {"name": "Chainlink", "keywords": ["chainlink", "link"]},
    "ARB": {"name": "Arbitrum", "keywords": ["arbitrum", "arb"]},
}


# =============================================================================
# API FUNCTIONS
# =============================================================================

def fetch_news(coin: str, limit: int = 20) -> list:
    """Fetch news for a specific coin."""
    keywords = COINS.get(coin, {}).get("keywords", [coin.lower()])
    return api_get("/api/search", q=",".join(keywords), limit=limit).get("articles", [])


def fetch_sentiment(coin: str) -> dict:
    """Fetch the API's news sentiment for a coin, with the score scaled to -1..1."""
    market = api_get("/api/sentiment", asset=coin).get("market") or {}
    return {"sentiment": market.get("overall", "neutral"), "score": market.get("score", 0) / 100}


# =============================================================================
# TRADING SIGNAL GENERATOR
# =============================================================================

class TradingSignalGenerator:
    """AI-powered trading signal generator."""
    
    def __init__(self, strategy: str = "moderate", llm_provider: str = "openai"):
        self.strategy = STRATEGIES.get(strategy, STRATEGIES["moderate"])
        self.strategy_name = strategy
        self.llm_provider = llm_provider
        self.signals_history = []
        
        self.llm = create_llm(llm_provider)
    
    def analyze_news_sentiment(self, articles: list) -> dict:
        """Analyze sentiment from news articles."""
        if not articles:
            return {"sentiment": "neutral", "score": 0, "bullish": 0, "bearish": 0, "neutral": 100}
        
        # Simple keyword-based sentiment (fallback)
        bullish_keywords = ["surge", "rally", "breakout", "bullish", "gain", "rise", "soar", "high", "record", "adoption"]
        bearish_keywords = ["crash", "drop", "bearish", "plunge", "fall", "decline", "low", "sell", "dump", "fear"]
        
        bullish_count = 0
        bearish_count = 0
        neutral_count = 0
        
        for article in articles:
            text = f"{article.get('title') or ''} {article.get('description') or ''}".lower()
            
            has_bullish = any(kw in text for kw in bullish_keywords)
            has_bearish = any(kw in text for kw in bearish_keywords)
            
            if has_bullish and not has_bearish:
                bullish_count += 1
            elif has_bearish and not has_bullish:
                bearish_count += 1
            else:
                neutral_count += 1
        
        total = bullish_count + bearish_count + neutral_count
        bullish_pct = (bullish_count / total) * 100 if total > 0 else 0
        bearish_pct = (bearish_count / total) * 100 if total > 0 else 0
        neutral_pct = (neutral_count / total) * 100 if total > 0 else 100
        
        # Calculate overall sentiment score (-1 to 1)
        score = (bullish_pct - bearish_pct) / 100
        
        if score > 0.2:
            sentiment = "bullish"
        elif score < -0.2:
            sentiment = "bearish"
        else:
            sentiment = "neutral"
        
        return {
            "sentiment": sentiment,
            "score": round(score, 3),
            "bullish": round(bullish_pct, 1),
            "bearish": round(bearish_pct, 1),
            "neutral": round(neutral_pct, 1),
            "article_count": total,
        }
    
    def generate_signal(self, coin: str) -> dict:
        """Generate a trading signal for a coin."""
        # Fetch data
        articles = fetch_news(coin, limit=20)
        api_sentiment = fetch_sentiment(coin)
        
        # Analyze news sentiment
        news_sentiment = self.analyze_news_sentiment(articles)
        
        # Combine sentiments
        combined_score = (
            news_sentiment["score"] * self.strategy["news_weight"] +
            api_sentiment.get("score", 0) * (1 - self.strategy["news_weight"])
        )
        
        # Determine signal
        threshold = self.strategy["sentiment_threshold"]
        if combined_score > threshold:
            signal = "BUY"
            confidence = min(0.5 + abs(combined_score), 1.0)
        elif combined_score < -threshold:
            signal = "SELL"
            confidence = min(0.5 + abs(combined_score), 1.0)
        else:
            signal = "HOLD"
            confidence = 0.5 + (1 - abs(combined_score)) * 0.3
        
        # Check if confidence meets minimum threshold
        if confidence < self.strategy["min_confidence"]:
            signal = "HOLD"
            reasoning = "Confidence below threshold"
        else:
            # Generate AI reasoning if available
            reasoning = self._generate_reasoning(coin, articles, news_sentiment, signal)
        
        result = {
            "coin": coin,
            "signal": signal,
            "confidence": round(confidence, 2),
            "sentiment_score": round(combined_score, 3),
            "news_sentiment": news_sentiment,
            "strategy": self.strategy_name,
            "reasoning": reasoning,
            "position_size": self.strategy["position_size"] if signal == "BUY" else 0,
            "stop_loss": self.strategy["stop_loss"],
            "take_profit": self.strategy["take_profit"],
            "timestamp": datetime.now().isoformat(),
            "articles_analyzed": len(articles),
        }
        
        self.signals_history.append(result)
        return result
    
    def _generate_reasoning(self, coin: str, articles: list, sentiment: dict, signal: str) -> str:
        """Generate AI reasoning for the signal."""
        if not self.llm:
            return f"Based on {sentiment['article_count']} articles: {sentiment['bullish']:.0f}% bullish, {sentiment['bearish']:.0f}% bearish"
        
        # Get top 5 headlines for context
        headlines = [a["title"] for a in articles[:5]]
        headlines_text = "\n".join(f"- {h}" for h in headlines)
        
        prompt = f"""Analyze this crypto trading signal and provide a 2-3 sentence reasoning.

Coin: {coin}
Signal: {signal}
Sentiment: {sentiment['sentiment']} (Score: {sentiment['score']:.2f})
Bullish: {sentiment['bullish']:.0f}%, Bearish: {sentiment['bearish']:.0f}%

Recent Headlines:
{headlines_text}

Provide a brief, actionable reasoning for this {signal} signal. Focus on the key news drivers."""

        try:
            response = self.llm.invoke(prompt)
            return response.text.strip()
        except Exception as e:
            return f"AI reasoning unavailable: {e}"
    
    def scan_market(self, coins: list = None) -> list:
        """Scan multiple coins and generate signals."""
        if coins is None:
            coins = list(COINS.keys())
        
        signals = []
        for coin in coins:
            signal = self.generate_signal(coin)
            signals.append(signal)
        
        # Sort by confidence
        signals.sort(key=lambda x: x["confidence"], reverse=True)
        return signals


# =============================================================================
# OUTPUT FORMATTING
# =============================================================================

def print_signal(signal: dict):
    """Print a trading signal."""
    if RICH_AVAILABLE:
        # Color based on signal
        color_map = {"BUY": "green", "SELL": "red", "HOLD": "yellow"}
        color = color_map.get(signal["signal"], "white")
        
        table = Table(title=f"📊 {signal['coin']} Trading Signal", show_header=False)
        table.add_column("Field", style="cyan")
        table.add_column("Value", style="white")
        
        table.add_row("Signal", f"[bold {color}]{signal['signal']}[/]")
        table.add_row("Confidence", f"{signal['confidence']:.0%}")
        table.add_row("Sentiment", f"{signal['sentiment_score']:+.2f}")
        table.add_row("Strategy", signal["strategy"].title())
        
        if signal["signal"] == "BUY":
            table.add_row("Position Size", f"{signal['position_size']:.0%}")
            table.add_row("Stop Loss", f"{signal['stop_loss']:.0%}")
            table.add_row("Take Profit", f"{signal['take_profit']:.0%}")
        
        console.print(table)
        
        if signal.get("reasoning"):
            console.print(Panel(signal["reasoning"], title="💡 Reasoning", border_style="blue"))
    else:
        print(f"\n{'='*50}")
        print(f"📊 {signal['coin']} Trading Signal")
        print(f"{'='*50}")
        print(f"Signal: {signal['signal']}")
        print(f"Confidence: {signal['confidence']:.0%}")
        print(f"Sentiment Score: {signal['sentiment_score']:+.2f}")
        print(f"Strategy: {signal['strategy'].title()}")
        if signal["signal"] == "BUY":
            print(f"Position Size: {signal['position_size']:.0%}")
            print(f"Stop Loss: {signal['stop_loss']:.0%}")
            print(f"Take Profit: {signal['take_profit']:.0%}")
        if signal.get("reasoning"):
            print(f"\n💡 Reasoning: {signal['reasoning']}")
        print()


def print_market_scan(signals: list):
    """Print market scan results."""
    if RICH_AVAILABLE:
        table = Table(title="🔍 Market Scan Results")
        table.add_column("Coin", style="cyan", justify="center")
        table.add_column("Signal", justify="center")
        table.add_column("Confidence", justify="center")
        table.add_column("Sentiment", justify="center")
        table.add_column("Articles", justify="center")
        
        for signal in signals:
            color_map = {"BUY": "green", "SELL": "red", "HOLD": "yellow"}
            color = color_map.get(signal["signal"], "white")
            
            table.add_row(
                signal["coin"],
                f"[bold {color}]{signal['signal']}[/]",
                f"{signal['confidence']:.0%}",
                f"{signal['sentiment_score']:+.2f}",
                str(signal["articles_analyzed"])
            )
        
        console.print(table)
    else:
        print("\n🔍 Market Scan Results")
        print("-" * 60)
        print(f"{'Coin':<8} {'Signal':<8} {'Confidence':<12} {'Sentiment':<12} {'Articles'}")
        print("-" * 60)
        for signal in signals:
            print(f"{signal['coin']:<8} {signal['signal']:<8} {signal['confidence']:.0%}{'':>8} {signal['sentiment_score']:+.2f}{'':>8} {signal['articles_analyzed']}")


# =============================================================================
# MAIN
# =============================================================================

def main():
    parser = argparse.ArgumentParser(description="AI Trading Bot Agent")
    parser.add_argument("--coins", type=str, default="BTC,ETH,SOL",
                        help="Comma-separated list of coins to analyze")
    parser.add_argument("--strategy", type=str, default="moderate",
                        choices=["aggressive", "moderate", "conservative"],
                        help="Trading strategy")
    parser.add_argument("--provider", type=str, default="openai",
                        choices=["openai", "anthropic"],
                        help="LLM provider")
    parser.add_argument("--scan", action="store_true",
                        help="Scan every coin in COINS (ignores --coins)")
    parser.add_argument("--json", action="store_true",
                        help="Print only a JSON array")
    
    args = parser.parse_args()
    
    # Parse coins
    coins = [c.strip().upper() for c in args.coins.split(",")]
    
    # Create generator
    generator = TradingSignalGenerator(strategy=args.strategy, llm_provider=args.provider)
    
    if args.json:
        signals = generator.scan_market(None if args.scan else coins)
        print(json.dumps(signals, indent=2))
        return
    
    if RICH_AVAILABLE:
        console.print(f"\n[bold cyan]🤖 AI Trading Bot[/] - Strategy: [bold]{args.strategy.title()}[/]\n")
    else:
        print(f"\n🤖 AI Trading Bot - Strategy: {args.strategy.title()}\n")
    
    if args.scan:
        print_market_scan(generator.scan_market())
    else:
        for coin in coins:
            print_signal(generator.generate_signal(coin))


if __name__ == "__main__":
    main()
