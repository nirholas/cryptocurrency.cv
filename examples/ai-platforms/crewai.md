# CrewAI

Give [CrewAI](https://docs.crewai.com) agents live crypto news and market data.

```bash
pip install "crewai[anthropic]" requests
export ANTHROPIC_API_KEY=...
```

The examples use a Claude model. To use another provider, change the `llm` string and install that provider's extra.

## MCP tools

The `mcps` field connects an agent to the server. Add `#tool_name` to load one tool, which keeps the prompt small.

```python
from crewai import Agent, Crew, Process, Task

MCP = "https://cryptocurrency.cv/api/mcp"
LLM = "anthropic/claude-sonnet-5-6"


def tools(*names):
    return [f"{MCP}#{name}" for name in names]


news_analyst = Agent(
    role="Crypto news analyst",
    goal="Find the stories that matter and cite them",
    backstory="You read crypto news all day and separate signal from noise.",
    mcps=tools("get_crypto_news", "search_crypto_news", "get_trending_topics"),
    llm=LLM,
)

market_analyst = Agent(
    role="Market analyst",
    goal="Describe market conditions with exact numbers",
    backstory="You trust data over opinion.",
    mcps=tools("get_crypto_prices", "get_fear_greed_index", "get_ai_sentiment"),
    llm=LLM,
)

editor = Agent(
    role="Editor",
    goal="Turn research into a short, accurate brief",
    backstory="You cut anything the sources do not support.",
    llm=LLM,
)

news_task = Task(
    description="Find the most important recent stories about {topic}. Include links.",
    expected_output="Five bullet points, each with a source link",
    agent=news_analyst,
)

market_task = Task(
    description="Report prices for BTC and ETH, the Fear & Greed Index, and news sentiment for BTC.",
    expected_output="A short list of numbers with one line of context each",
    agent=market_analyst,
)

brief_task = Task(
    description="Write a brief on {topic} from the research. Do not give financial advice.",
    expected_output="A brief of at most 300 words with links",
    agent=editor,
    context=[news_task, market_task],
)

crew = Crew(
    agents=[news_analyst, market_analyst, editor],
    tasks=[news_task, market_task, brief_task],
    process=Process.sequential,
)

if __name__ == "__main__":
    print(crew.kickoff(inputs={"topic": "Bitcoin ETFs"}))
```

For an API key or other transport settings, use the structured form:

```python
from crewai.mcp import MCPServerHTTP
from crewai.mcp.filters import create_static_tool_filter

crypto_news = MCPServerHTTP(
    url="https://cryptocurrency.cv/api/mcp",
    headers={"X-API-Key": "your-key"},
    tool_filter=create_static_tool_filter(allowed_tool_names=["get_crypto_news", "search_crypto_news"]),
    cache_tools_list=True,
)
# Agent(..., mcps=[crypto_news])
```

## Your own tools

Use this when you want to control exactly what the model sees. The `tool` decorator is in `crewai.tools`.

```python
import requests
from crewai.tools import tool

API_BASE = "https://cryptocurrency.cv"


def fetch(path: str, **params) -> dict:
    response = requests.get(f"{API_BASE}{path}", params=params, timeout=30)
    if response.ok:
        return response.json()
    return {"error": f"{path} returned HTTP {response.status_code}"}


@tool("Search crypto news")
def search_crypto_news(query: str) -> str:
    """Search crypto news for a coin, company or topic."""
    data = fetch("/api/search", q=query, limit=10)
    if "error" in data:
        return data["error"]
    lines = [f"- {a['title']} ({a['source']}, {a['timeAgo']}) {a['link']}" for a in data["articles"]]
    return "\n".join(lines) or f"No articles found for {query}."


@tool("Whale transfers")
def whale_transfers(min_usd: int = 1_000_000) -> str:
    """List recent large on-chain transfers above min_usd."""
    data = fetch("/api/whales", min_usd=min_usd, limit=10)
    if "error" in data:
        return data["error"]
    lines = [f"- {a['symbol']} ${a['usd_value']:,.0f} from {a['from']} to {a['to']}" for a in data["alerts"]]
    return "\n".join(lines) or "No transfers of that size right now."


@tool("Exchange price gaps")
def exchange_price_gaps(min_spread: float = 0.5) -> str:
    """List price gaps between exchanges, in percent after estimated fees."""
    data = fetch("/api/trading/arbitrage", minSpread=min_spread, limit=10)
    if "error" in data:
        return data["error"]
    lines = [
        f"- {o['symbol']}: buy on {o['buyExchange']}, sell on {o['sellExchange']}, {o['netProfitPercent']:.2f}% net"
        for o in data["data"]["opportunities"]
    ]
    return "\n".join(lines) or "No gaps of that size right now."
```

Very wide gaps usually mean the two exchanges list different tokens under the same symbol, or have withdrawals closed. The API's `notes` field says so when it suspects it.

More endpoints and their fields: [REST quick reference](README.md#rest-quick-reference). Request limits: [Limits](README.md#limits).
