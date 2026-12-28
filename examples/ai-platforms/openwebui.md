# Open WebUI

Two ways to give [Open WebUI](https://openwebui.com) models live crypto news.

## MCP connection

An administrator adds the server once:

1. Open **Settings > Integrations** in the admin section.
2. Under **Tools**, next to **Connectors**, click **+** and choose **MCP**.
3. Enter the URL `https://cryptocurrency.cv/api/mcp`, set **Auth** to none, and set the **Connection ID** to `crypto_news`.
4. Click **Verify Connection**, then **Save**.

In a chat, open **+ > Tools** and switch it on. Reference: [Open WebUI MCP docs](https://docs.openwebui.com/features/tools/mcp/).

The server offers many tools, which can overwhelm a small local model. For those, use the short tool below.

## Workspace tool

Go to **Workspace > Tools**, create a tool, and paste:

```python
"""
title: Crypto News
description: Crypto headlines, prices and sentiment from cryptocurrency.cv
version: 2.0.0
"""

import httpx
from pydantic import BaseModel, Field


class Tools:
    class Valves(BaseModel):
        base_url: str = Field(default="https://cryptocurrency.cv", description="API base URL")
        api_key: str = Field(default="", description="Optional API key for higher limits")

    def __init__(self):
        self.valves = self.Valves()

    async def _get(self, path: str, **params) -> dict:
        headers = {"Accept": "application/json"}
        if self.valves.api_key:
            headers["X-API-Key"] = self.valves.api_key
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.get(f"{self.valves.base_url}{path}", params=params, headers=headers)
        if response.is_success:
            return response.json()
        return {"error": f"{path} returned HTTP {response.status_code}"}

    async def _articles(self, path: str, **params) -> str:
        data = await self._get(path, **params)
        if "error" in data:
            return data["error"]
        lines = [f"- {a['title']} ({a['source']}, {a['timeAgo']}) {a['link']}" for a in data["articles"]]
        return "\n".join(lines) or "No articles found."

    async def latest_crypto_news(self, limit: int = 10) -> str:
        """
        Get the latest crypto headlines.
        :param limit: Number of articles, 1 to 50
        """
        return await self._articles("/api/news", limit=limit)

    async def search_crypto_news(self, query: str, limit: int = 10) -> str:
        """
        Search crypto news for a coin, company or topic.
        :param query: Keywords, for example "ethereum etf"
        :param limit: Number of articles, 1 to 50
        """
        return await self._articles("/api/search", q=query, limit=limit)

    async def crypto_prices(self, coins: str = "bitcoin,ethereum") -> str:
        """
        Get USD prices with the 24 hour change.
        :param coins: Comma-separated CoinGecko ids, for example "bitcoin,solana"
        """
        data = await self._get("/api/prices", coins=coins)
        if "error" in data:
            return data["error"]
        return "\n".join(
            f"{coin}: ${p['usd']:,.6g} ({p.get('usd_24h_change') or 0:+.2f}% in 24h)" for coin, p in data.items()
        ) or "No prices found."

    async def crypto_mood(self, asset: str = "BTC") -> str:
        """
        Get the Fear & Greed Index and the news sentiment for one asset.
        :param asset: Symbol, for example BTC or ETH
        """
        index = await self._get("/api/fear-greed", days=1)
        news = await self._get("/api/sentiment", asset=asset.upper())
        lines = []
        if "current" in index:
            lines.append(f"Fear & Greed: {index['current']['value']}/100 ({index['current']['valueClassification']})")
        if "market" in news:
            m = news["market"]
            lines.append(f"{asset.upper()} news: {m['overall']}, score {m['score']} (-100 to 100). {m['summary']}")
        return "\n".join(lines) or "Sentiment is unavailable right now."
```

If an administrator has turned on the Tool Sandbox, `httpx` is not available there; use the MCP connection instead.

## Try it

- "What are the latest crypto headlines?"
- "Search for Bitcoin ETF news and summarise it."
- "What are BTC and SOL trading at?"
- "How does the market feel about Ethereum?"

## Troubleshooting

- **The model answers without calling a tool:** switch the tool on under **+ > Tools**, and pick a model that supports function calling.
- **HTTP 429 or 402:** see [Limits](README.md#limits). Everyone on one Open WebUI server shares its IP allowance, so set an API key.
