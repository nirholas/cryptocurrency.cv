# LangChain

Give a LangChain agent live crypto news and market data. Python and JavaScript.

The examples use `create_agent` / `createAgent` from LangChain 1.x. `AgentExecutor`, `initialize_agent`, `RetrievalQA` and `LLMChain` from older tutorials are no longer in the `langchain` package. Any model LangChain supports works; change the model string and install its provider package.

## Python: MCP tools

`langchain.mcp` is in beta and needs `langchain[mcp]` 1.4 or later.

```bash
pip install "langchain[mcp]>=1.4.0" langchain-anthropic
export ANTHROPIC_API_KEY=...
```

```python
import asyncio

from langchain.agents import create_agent
from langchain.mcp import MCPAdapter

# The server has many tools. A short list costs fewer tokens and is easier to choose from.
WANTED = {"get_crypto_news", "search_crypto_news", "get_crypto_prices", "get_fear_greed_index", "get_ai_sentiment"}


async def main():
    async with MCPAdapter("https://cryptocurrency.cv/api/mcp") as adapter:
        tools = [tool for tool in await adapter.list_tools() if tool.name in WANTED]
        agent = create_agent(
            "anthropic:claude-sonnet-5-6",
            tools,
            system_prompt="You are a crypto news analyst. Cite links. Do not give financial advice.",
        )
        result = await agent.ainvoke(
            {"messages": [{"role": "user", "content": "How is the market feeling about Bitcoin, and why?"}]}
        )
        print(result["messages"][-1].text)


asyncio.run(main())
```

## Python: your own tools

Use this when you want to control exactly what the model sees. Save it as `crypto_tools.py`:

```python
import requests
from langchain.tools import tool

API_BASE = "https://cryptocurrency.cv"


def fetch(path: str, **params) -> dict:
    response = requests.get(f"{API_BASE}{path}", params=params, timeout=30)
    if response.ok:
        return response.json()
    return {"error": f"{path} returned HTTP {response.status_code}"}


def format_articles(data: dict) -> str:
    if "error" in data:
        return data["error"]
    lines = [f"- {a['title']} ({a['source']}, {a['timeAgo']}) {a['link']}" for a in data["articles"]]
    return "\n".join(lines) or "No articles found."


@tool
def latest_crypto_news(limit: int = 10) -> str:
    """Get the latest crypto headlines."""
    return format_articles(fetch("/api/news", limit=limit))


@tool
def search_crypto_news(query: str, limit: int = 10) -> str:
    """Search crypto news for a coin, company or topic, for example "ethereum etf"."""
    return format_articles(fetch("/api/search", q=query, limit=limit))


@tool
def crypto_prices(coins: str = "bitcoin,ethereum") -> str:
    """Get USD prices and 24h change. coins is a comma-separated list of CoinGecko ids."""
    data = fetch("/api/prices", coins=coins)
    if "error" in data:
        return data["error"]
    return "\n".join(f"{c}: ${p['usd']:,.6g} ({p.get('usd_24h_change') or 0:+.2f}%)" for c, p in data.items())


@tool
def fear_greed_index() -> str:
    """Get the Crypto Fear & Greed Index, from 0 (extreme fear) to 100 (extreme greed)."""
    data = fetch("/api/fear-greed", days=1)
    if "error" in data:
        return data["error"]
    return f"{data['current']['value']}/100 ({data['current']['valueClassification']})"


@tool
def crypto_sentiment(asset: str) -> str:
    """Get news sentiment for one asset by symbol, for example BTC."""
    data = fetch("/api/sentiment", asset=asset.upper())
    if "error" in data:
        return data["error"]
    m = data["market"]
    return f"{asset.upper()}: {m['overall']}, score {m['score']} (-100 to 100), confidence {m['confidence']}%. {m['summary']}"


CRYPTO_TOOLS = [latest_crypto_news, search_crypto_news, crypto_prices, fear_greed_index, crypto_sentiment]
```

```python
from langchain.agents import create_agent

from crypto_tools import CRYPTO_TOOLS

agent = create_agent("anthropic:claude-sonnet-5-6", CRYPTO_TOOLS)
result = agent.invoke({"messages": [{"role": "user", "content": "Any Ethereum ETF news today?"}]})
print(result["messages"][-1].text)
```

## Python: news as documents for RAG

`/api/search` returns up to 100 articles without a key. `/api/news` returns 3.

```bash
pip install langchain langchain-openai requests
```

```python
import requests
from langchain_core.documents import Document
from langchain_core.vectorstores import InMemoryVectorStore
from langchain_openai import OpenAIEmbeddings


def load_news(query: str, limit: int = 50) -> list[Document]:
    response = requests.get(
        "https://cryptocurrency.cv/api/search", params={"q": query, "limit": limit}, timeout=30
    )
    response.raise_for_status()
    return [
        Document(
            page_content=f"{a['title']}\n\n{a.get('description') or ''}",
            metadata={"source": a["source"], "url": a["link"], "published": a["pubDate"]},
        )
        for a in response.json()["articles"]
    ]


store = InMemoryVectorStore(OpenAIEmbeddings(model="text-embedding-3-small"))
store.add_documents(load_news("ethereum"))

for doc in store.similarity_search("What is changing in Ethereum staking?", k=5):
    print(doc.metadata["published"], doc.page_content.splitlines()[0], doc.metadata["url"])
```

If you do not need your own index, `GET /api/ask?q=...` answers a question from current articles and returns `citations`.

## JavaScript

```bash
npm install langchain @langchain/core @langchain/langgraph @langchain/anthropic "@langchain/mcp-adapters@^2.0.0"
```

```typescript
import { MCPAdapter } from "@langchain/mcp-adapters";
import { createAgent } from "langchain";

const adapter = new MCPAdapter({
  servers: { crypto: { url: "https://cryptocurrency.cv/api/mcp" } },
});

// The adapter prefixes tool names with the server name.
const wanted = new Set(["crypto_get_crypto_news", "crypto_search_crypto_news", "crypto_get_fear_greed_index"]);

try {
  const tools = (await adapter.listTools()).filter((tool) => wanted.has(tool.name));
  const agent = createAgent({ model: "anthropic:claude-sonnet-5-6", tools });
  const result = await agent.invoke({
    messages: [{ role: "user", content: "What is the latest crypto news?" }],
  });
  console.log(result.messages.at(-1)?.text);
} finally {
  await adapter.close();
}
```

## Links

- [LangChain MCP docs](https://docs.langchain.com/oss/python/langchain/mcp)
- [Limits and REST fields](README.md#limits)
