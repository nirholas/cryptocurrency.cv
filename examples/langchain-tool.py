# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""
LangChain Tool Example — Crypto News AI Agent

A LangChain agent with access to comprehensive crypto news, market data,
sentiment analysis, and AI-powered tools.

Setup:
    pip install "langchain>=1.0" langchain-openai requests

    export OPENAI_API_KEY=your_key
    python langchain-tool.py                       # ask the agent a question
    python langchain-tool.py "Why is ETH moving?"  # ask your own
    python langchain-tool.py --test                # call a few tools, no key needed

The agent gets every tool below. For a short list, or to use the MCP server
instead, see examples/ai-platforms/langchain.md.
"""

import json
import os
import sys

import requests
from langchain.agents import create_agent
from langchain.tools import tool

API_BASE = "https://cryptocurrency.cv"

HEADERS = {"Accept": "application/json"}
if os.environ.get("CRYPTO_NEWS_API_KEY"):
    HEADERS["X-API-Key"] = os.environ["CRYPTO_NEWS_API_KEY"]


def _get(endpoint: str, params: dict | None = None) -> dict:
    """Helper to make GET requests."""
    try:
        resp = requests.get(f"{API_BASE}{endpoint}", params=params, headers=HEADERS, timeout=20)
        resp.raise_for_status()
        return resp.json()
    except Exception as e:
        return {"error": str(e)}


def _post(endpoint: str, payload: dict) -> dict:
    """Helper to make POST requests."""
    try:
        resp = requests.post(
            f"{API_BASE}{endpoint}",
            json=payload,
            headers=HEADERS,
            timeout=20,
        )
        resp.raise_for_status()
        return resp.json()
    except Exception as e:
        return {"error": str(e)}


# ── News Tools ────────────────────────────────────

@tool
def get_crypto_news(limit: int = 5) -> str:
    """Get the latest cryptocurrency news from 300+ sources. Returns titles, sources, and timestamps."""
    data = _get("/api/news", {"limit": limit})
    articles = data.get("articles", [])
    if not articles:
        return "No news available."
    return "\n".join(f"• {a['title']} ({a['source']}, {a.get('timeAgo', '')})" for a in articles)


@tool
def search_crypto_news(keywords: str, limit: int = 5) -> str:
    """Search crypto news by keywords. Use comma-separated terms for multiple keywords."""
    data = _get("/api/search", {"q": keywords, "limit": limit})
    articles = data.get("articles", [])
    if not articles:
        return f"No news found for '{keywords}'."
    return "\n".join(f"• {a['title']} ({a['source']})" for a in articles)


@tool
def get_bitcoin_news(limit: int = 5) -> str:
    """Get Bitcoin-specific news about BTC, mining, Lightning Network, halving, etc."""
    data = _get("/api/bitcoin", {"limit": limit})
    articles = data.get("articles", [])
    return "\n".join(f"• {a['title']} ({a['source']})" for a in articles) if articles else "No Bitcoin news."


@tool
def get_defi_news(limit: int = 5) -> str:
    """Get DeFi-specific news about yield farming, DEXs, lending protocols, and TVL."""
    data = _get("/api/defi", {"limit": limit})
    articles = data.get("articles", [])
    return "\n".join(f"• {a['title']} ({a['source']})" for a in articles) if articles else "No DeFi news."


@tool
def get_breaking_news(limit: int = 5) -> str:
    """Get breaking crypto news from the last 2 hours. Urgent and time-sensitive articles."""
    data = _get("/api/breaking", {"limit": limit})
    articles = data.get("articles", [])
    return "\n".join(f"🚨 {a['title']} ({a.get('timeAgo', '')})" for a in articles) if articles else "No breaking news."


@tool
def get_trending_topics(limit: int = 10) -> str:
    """Get trending crypto topics with sentiment analysis and mention counts."""
    data = _get("/api/trending", {"limit": limit, "hours": 24})
    return json.dumps(data, indent=2)[:2000] if data else "No trending data."


# ── Market Tools ──────────────────────────────────

@tool
def get_crypto_prices(coins: str = "bitcoin,ethereum,solana") -> str:
    """Get current prices for specified coins. Provide comma-separated CoinGecko ids."""
    data = _get("/api/prices", {"coins": coins})
    return json.dumps(data, indent=2)[:2000] if data else "No price data."


@tool
def get_fear_greed_index() -> str:
    """Get the Crypto Fear & Greed Index. Values: 0-25 Extreme Fear, 25-45 Fear, 45-55 Neutral, 55-75 Greed, 75-100 Extreme Greed."""
    data = _get("/api/fear-greed")
    if data.get("current"):
        return f"Fear & Greed Index: {data['current']['value']} ({data['current']['valueClassification']})"
    return "Could not fetch Fear & Greed data."


@tool
def get_market_overview() -> str:
    """Get global crypto market overview: total market cap, volume and dominance by coin."""
    data = _get("/api/global")
    return json.dumps(data, indent=2)[:2000] if data else "No market overview available."


@tool
def get_top_coins(limit: int = 10) -> str:
    """Get top cryptocurrencies by market cap with price, volume, and 24h change."""
    data = _get("/api/market/coins", {"limit": limit})
    return json.dumps(data, indent=2)[:3000] if data else "No coin data."


# ── Trading Tools ────────────────────────────────

@tool
def get_whale_alerts() -> str:
    """Get large whale transaction alerts — movements of $1M+ in crypto."""
    data = _get("/api/whale-alerts")
    return json.dumps(data, indent=2)[:2000] if data else "No whale alerts."


@tool
def get_trading_signals() -> str:
    """Get AI-powered trading signals with buy/sell recommendations."""
    data = _get("/api/signals")
    return json.dumps(data, indent=2)[:2000] if data else "No trading signals."


@tool
def get_funding_rates() -> str:
    """Get funding rates across perpetual futures exchanges (Binance, Bybit, OKX)."""
    data = _get("/api/funding")
    return json.dumps(data, indent=2)[:2000] if data else "No funding rate data."


@tool
def get_liquidations() -> str:
    """Get recent liquidation data from leveraged trading positions."""
    data = _get("/api/liquidations")
    return json.dumps(data, indent=2)[:2000] if data else "No liquidation data."


# ── AI / Analysis Tools ──────────────────────────

@tool
def get_sentiment_analysis(asset: str = "BTC") -> str:
    """Get news sentiment for one asset by symbol, for example BTC."""
    data = _get("/api/sentiment", {"asset": asset}).get("market")
    return json.dumps(data, indent=2)[:2000] if data else f"No sentiment data for {asset}."


@tool
def ask_crypto_question(question: str) -> str:
    """Ask a natural language question about crypto and get an AI-powered answer based on recent news."""
    data = _get("/api/ask", {"q": question})
    if data and data.get("answer"):
        return data["answer"][:2000]
    return json.dumps(data, indent=2)[:2000] if data else "Could not get an answer."


@tool
def get_ai_daily_brief() -> str:
    """Get an AI-generated daily crypto news brief with key stories and market context."""
    data = _get("/api/ai/brief")
    return json.dumps(data, indent=2)[:3000] if data else "No daily brief available."


@tool
def get_regulatory_updates() -> str:
    """Get latest crypto regulatory news, SEC actions, ETF updates, and policy changes."""
    data = _get("/api/regulatory")
    return json.dumps(data, indent=2)[:2000] if data else "No regulatory updates."


@tool
def get_gas_prices() -> str:
    """Get current Ethereum gas prices (slow, standard, fast) in Gwei."""
    data = _get("/api/gas")
    return json.dumps(data, indent=2)[:1000] if data else "No gas data."


# ── DeFi Tools ───────────────────────────────────

@tool
def get_defi_summary() -> str:
    """Get DeFi overview: total TVL, protocol count, TVL change, top protocols."""
    data = _get("/api/defi/summary")
    return json.dumps(data, indent=2)[:2000] if data else "No DeFi summary."


@tool
def get_defi_yields(chain: str = "", project: str = "") -> str:
    """Get DeFi yield farming opportunities. Optionally filter by chain or project name."""
    params = {}
    if chain:
        params["chain"] = chain
    if project:
        params["project"] = project
    data = _get("/api/defi/yields", {**params, "limit": 20})
    return json.dumps(data, indent=2)[:3000] if data else "No yield data."


@tool
def get_protocol_health(protocol: str = "") -> str:
    """Get DeFi protocol health metrics: audits, TVL trend, risk scores, hacks history."""
    params = {"protocol": protocol} if protocol else {}
    data = _get("/api/defi/protocol-health", params)
    return json.dumps(data, indent=2)[:2000] if data else "No protocol health data."


@tool
def get_stablecoins() -> str:
    """Get stablecoin market data: USDT, USDC, DAI market caps, prices, and peg status."""
    data = _get("/api/stablecoins")
    return json.dumps(data, indent=2)[:2000] if data else "No stablecoin data."


@tool
def get_stablecoin_depeg_alerts() -> str:
    """Get stablecoins that are currently depegged from their target price."""
    data = _get("/api/stablecoins/depeg")
    return json.dumps(data, indent=2)[:2000] if data else "No depeg alerts."


@tool
def get_dex_volumes() -> str:
    """Get decentralized exchange (DEX) trading volumes across chains."""
    data = _get("/api/dex-volumes")
    return json.dumps(data, indent=2)[:2000] if data else "No DEX volume data."


# ── Blockchain Tools ─────────────────────────────

@tool
def get_bitcoin_stats() -> str:
    """Get Bitcoin network stats: hashrate, difficulty, block height, mempool size."""
    data = _get("/api/bitcoin/stats")
    return json.dumps(data, indent=2)[:2000] if data else "No Bitcoin stats."


@tool
def get_l2_projects() -> str:
    """Get Layer 2 project data: TVL, TPS, type (rollup/sidechain), risk levels."""
    data = _get("/api/l2/projects")
    return json.dumps(data, indent=2)[:3000] if data else "No L2 data."


@tool
def get_solana_tokens() -> str:
    """Get trending and top Solana tokens by volume and market cap."""
    data = _get("/api/solana/tokens")
    return json.dumps(data, indent=2)[:2000] if data else "No Solana token data."


@tool
def get_nft_market() -> str:
    """Get NFT market overview: total volume, sales count, average price, trends."""
    data = _get("/api/nft/market")
    return json.dumps(data, indent=2)[:2000] if data else "No NFT market data."


@tool
def get_nft_trending() -> str:
    """Get trending NFT collections with floor prices and volume changes."""
    data = _get("/api/nft/collections/trending")
    return json.dumps(data, indent=2)[:2000] if data else "No trending NFT data."


@tool
def get_token_unlocks() -> str:
    """Get upcoming token unlock events that may impact prices."""
    data = _get("/api/token-unlocks")
    return json.dumps(data, indent=2)[:2000] if data else "No token unlock data."


# ── Macro & Predictions Tools ────────────────────

@tool
def get_macro_indicators() -> str:
    """Get macro economic indicators relevant to crypto: interest rates, CPI, DXY, etc."""
    data = _get("/api/macro/indicators")
    return json.dumps(data, indent=2)[:2000] if data else "No macro data."


@tool
def get_fed_data() -> str:
    """Get Federal Reserve data: interest rate decisions, FOMC meetings, quantitative tightening."""
    data = _get("/api/macro/fed")
    return json.dumps(data, indent=2)[:2000] if data else "No Fed data."


@tool
def get_dxy_index() -> str:
    """Get DXY (US Dollar Index) data. Strong dollar typically pressures crypto prices."""
    data = _get("/api/macro/dxy")
    return json.dumps(data, indent=2)[:1000] if data else "No DXY data."


@tool
def get_predictions() -> str:
    """Get AI-generated crypto price predictions and forecast models."""
    data = _get("/api/predictions")
    return json.dumps(data, indent=2)[:2000] if data else "No prediction data."


@tool
def get_exchange_rates() -> str:
    """Get fiat exchange rates for crypto-relevant currencies (EUR, JPY, GBP, etc)."""
    data = _get("/api/exchange-rates")
    return json.dumps(data, indent=2)[:2000] if data else "No exchange rate data."


# ── Extended AI Tools ────────────────────────────

@tool
def get_flash_briefing() -> str:
    """Get a quick AI-generated flash briefing of the most important crypto events right now."""
    data = _get("/api/ai/flash-briefing")
    if data and (data.get("briefing") or data.get("summary")):
        return (data.get("briefing") or data.get("summary"))[:2000]
    return json.dumps(data, indent=2)[:2000] if data else "No briefing available."


@tool
def get_ai_oracle(question: str) -> str:
    """Answer a question from live prices, news, gas and DeFi data together."""
    data = _get("/api/ai/oracle", {"q": question})
    return json.dumps(data, indent=2)[:2000] if data else "No answer available."


@tool
def get_counter_arguments(claim: str) -> str:
    """Get AI-generated counter-arguments to a crypto claim or thesis."""
    data = _post("/api/ai/counter", {"claim": claim})
    return json.dumps(data, indent=2)[:2000] if data else "No counter-arguments available."


@tool
def ai_research(topic: str) -> str:
    """Deep AI research on a crypto topic with sourced analysis and key findings."""
    data = _get("/api/ai/research", {"topic": topic})
    return json.dumps(data, indent=2)[:3000] if data else f"No research data for {topic}."


# ── Extended Trading Tools ───────────────────────

@tool
def get_funding_dashboard() -> str:
    """Get funding rate dashboard across all major perpetual futures exchanges."""
    data = _get("/api/funding/dashboard")
    return json.dumps(data, indent=2)[:2000] if data else "No funding dashboard data."


@tool
def get_derivatives_opportunities() -> str:
    """Get derivatives trading opportunities: basis trades, funding arbitrage, etc."""
    data = _get("/api/derivatives/opportunities")
    return json.dumps(data, indent=2)[:2000] if data else "No derivatives opportunities."


# ── Agent Setup ──────────────────────────────────

def create_news_agent():
    """Create a LangChain agent with all crypto news tools."""
    tools = [
        # News
        get_crypto_news,
        search_crypto_news,
        get_bitcoin_news,
        get_defi_news,
        get_breaking_news,
        get_trending_topics,
        # Market
        get_crypto_prices,
        get_fear_greed_index,
        get_market_overview,
        get_top_coins,
        # Trading
        get_whale_alerts,
        get_trading_signals,
        get_funding_rates,
        get_liquidations,
        get_funding_dashboard,
        get_derivatives_opportunities,
        # DeFi
        get_defi_summary,
        get_defi_yields,
        get_protocol_health,
        get_stablecoins,
        get_stablecoin_depeg_alerts,
        get_dex_volumes,
        # Blockchain
        get_bitcoin_stats,
        get_l2_projects,
        get_solana_tokens,
        get_nft_market,
        get_nft_trending,
        get_token_unlocks,
        # Macro & Predictions
        get_macro_indicators,
        get_fed_data,
        get_dxy_index,
        get_predictions,
        get_exchange_rates,
        # AI / Analysis
        get_sentiment_analysis,
        ask_crypto_question,
        get_ai_daily_brief,
        get_regulatory_updates,
        get_gas_prices,
        get_flash_briefing,
        get_ai_oracle,
        get_counter_arguments,
        ai_research,
    ]

    return create_agent(
        "openai:gpt-6.3-astra",
        tools,
        system_prompt=(
            "You are a helpful crypto news and market analysis assistant. "
            "Use the available tools to fetch real-time data from cryptocurrency.cv. "
            "Be concise, cite your sources and mention relevant timestamps. "
            "If a tool returns an error, say so. Do not give financial advice."
        ),
    )


# ── Main ─────────────────────────────────────────

def test_tools():
    """Call a few tools directly. Needs no OpenAI key."""
    for name, test_tool, args in [
        ("Latest News", get_crypto_news, {"limit": 3}),
        ("Bitcoin News", get_bitcoin_news, {"limit": 3}),
        ("Fear & Greed Index", get_fear_greed_index, {}),
        ("Trending Topics", get_trending_topics, {"limit": 5}),
        ("Ask AI", ask_crypto_question, {"question": "What is happening with Bitcoin?"}),
    ]:
        print(f"\n{name}\n{test_tool.invoke(args)}")


if __name__ == "__main__":
    if "--test" in sys.argv:
        test_tools()
    else:
        question = " ".join(sys.argv[1:]) or "What are the top crypto stories right now, and how is the market feeling?"
        result = create_news_agent().invoke({"messages": [{"role": "user", "content": question}]})
        print(result["messages"][-1].text)
