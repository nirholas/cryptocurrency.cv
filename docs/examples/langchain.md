# LangChain

Use cryptocurrency.cv as a tool source for LangChain agents.

The full guide, with custom Python tools, RAG and JavaScript, is in [examples/ai-platforms/langchain.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/ai-platforms/langchain.md).

## Quick start

LangChain connects to the hosted MCP server directly. `langchain.mcp` is in beta and needs `langchain[mcp]` 1.4 or later.

```bash
pip install "langchain[mcp]>=1.4.0" langchain-anthropic
export ANTHROPIC_API_KEY=...
```

```python
import asyncio

from langchain.agents import create_agent
from langchain.mcp import MCPAdapter

WANTED = {"get_crypto_news", "search_crypto_news", "get_crypto_prices", "get_fear_greed_index"}


async def main():
    async with MCPAdapter("https://cryptocurrency.cv/api/mcp") as adapter:
        tools = [tool for tool in await adapter.list_tools() if tool.name in WANTED]
        agent = create_agent("anthropic:claude-sonnet-5-6", tools)
        result = await agent.ainvoke(
            {"messages": [{"role": "user", "content": "What is the latest Bitcoin ETF news?"}]}
        )
        print(result["messages"][-1].text)


asyncio.run(main())
```

Filtering the list matters: the server has many tools, and every one you pass costs tokens on each call.

## A custom tool

If you would rather call the REST API yourself:

```python
import httpx
from langchain.tools import tool

API_BASE = "https://cryptocurrency.cv/api"


@tool
def crypto_news(query: str, limit: int = 5) -> str:
    """Search recent crypto news for a coin, company or topic."""
    response = httpx.get(f"{API_BASE}/search", params={"q": query, "limit": limit}, timeout=30)
    if response.is_error:
        return f"News search failed with HTTP {response.status_code}"
    articles = response.json()["articles"]
    return "\n".join(f"- {a['title']} ({a['source']}, {a['timeAgo']}) {a['link']}" for a in articles) or "No news found."


@tool
def coin_snapshot(coin: str = "bitcoin") -> str:
    """Get price, 24h change, market cap and the Fear & Greed Index. coin is a CoinGecko id."""
    prices = httpx.get(f"{API_BASE}/prices", params={"coins": coin}, timeout=30).json()
    index = httpx.get(f"{API_BASE}/fear-greed", params={"days": 1}, timeout=30).json()["current"]
    if coin not in prices:
        return f"No price found for {coin}"
    p = prices[coin]
    return (
        f"{coin}: ${p['usd']:,.6g} ({p['usd_24h_change']:+.2f}% in 24h), market cap ${p['usd_market_cap']:,.0f}. "
        f"Fear & Greed: {index['value']} ({index['valueClassification']})"
    )
```

Pass them to the agent: `create_agent("anthropic:claude-sonnet-5-6", [crypto_news, coin_snapshot])`.

## Older LangChain code

`AgentExecutor`, `create_openai_tools_agent`, `initialize_agent`, `LLMChain` and `RetrievalQA` are not in LangChain 1.x. Use `create_agent`, as above.

The standalone script [examples/langchain-tool.py](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/langchain-tool.py) wraps about 40 API routes as tools. Run it with `--test` to call a few of them without an OpenAI key.

## Related

- [MCP Server](../integrations/mcp.md)
- [AI Platforms](ai-platforms.md)
- [API Reference](../API.md)
