# AI Platform Integration Examples

How to give an AI assistant, editor or agent framework live crypto news and market data from [cryptocurrency.cv](https://cryptocurrency.cv).

Almost every platform here speaks MCP, so the setup is usually one URL:

```
https://cryptocurrency.cv/api/mcp
```

It is a hosted Streamable HTTP server. There is nothing to install and no key is needed to start.

| Platform | Setup | Guide |
|----------|-------|-------|
| ChatGPT | Custom MCP server | [chatgpt.md](chatgpt.md) |
| Claude (Code, Desktop, claude.ai, API) | MCP | [claude.md](claude.md) |
| Cursor | `.cursor/mcp.json` | [cursor.md](cursor.md) |
| Windsurf (now Devin Desktop) | `.devin/mcp_config.json` | [windsurf.md](windsurf.md) |
| Continue | `.continue/mcpServers/*.yaml` | [continue.md](continue.md) |
| LobeHub | Connector (MCP) | [lobehub.md](lobehub.md) |
| Open WebUI | MCP connection or Python tool | [openwebui.md](openwebui.md) |
| LangChain | MCP adapter or custom tools | [langchain.md](langchain.md) |
| CrewAI | `mcps` field or custom tools | [crewai.md](crewai.md) |
| AutoGPT | MCP Tool block | [autogpt.md](autogpt.md) |

## Local server

For clients that only run local (stdio) servers, use the npm package. It needs Node 22.20+ or 24.5+.

```json
{
  "mcpServers": {
    "crypto-news": {
      "command": "npx",
      "args": ["-y", "@nirholas/free-crypto-news-mcp"]
    }
  }
}
```

Optional environment variables: `CRYPTO_NEWS_API_KEY`, `CRYPTO_NEWS_API_BASE`, `CRYPTO_NEWS_TIMEOUT_MS`.

The hosted server and the package offer nearly the same data under partly different tool names (`get_crypto_news` hosted, `get_latest_news` in the package). The package's tools are listed in [mcp/README.md](../../mcp/README.md#tools); on either server, `list_endpoints` returns the live list.

## Limits

| Caller | Allowance |
|--------|-----------|
| No key: news, prices, `/api/market/*`, fear-greed, trending, signals, archive, exchanges, unlocks, sources, RSS | 120 requests per hour per IP |
| No key: other routes | 20 requests per hour per IP. Send `Accept: application/json`; without it, clients the API does not recognise get 10 |
| `X-API-Key` header | Set by plan, see [pricing](https://cryptocurrency.cv/pricing) |

- `/api/news` returns at most 3 articles per request without a key.
- `/api/premium/*` and `/api/v1/*` need a key or an [x402](../../docs/X402.md) payment. If any other route answers `402`, the response body states the price.
- A `429` carries `Retry-After`. Ten of them within ten minutes blocks the IP for an hour, so back off instead of retrying.

## REST quick reference

For platforms where you call the API yourself. Coin ids are CoinGecko ids (`bitcoin`); `asset` and `ticker` take symbols (`BTC`).

| Request | Fields to read |
|---------|----------------|
| `GET /api/news?limit=10&category=bitcoin&source=coindesk` | `articles[]`: `title`, `link`, `description`, `source`, `pubDate`, `timeAgo` |
| `GET /api/search?q=bitcoin+etf&limit=10` | `articles[]`, same shape |
| `GET /api/breaking?limit=5` | `articles[]`, same shape |
| `GET /api/trending?limit=10&hours=24` | `trending[]`: `topic`, `count`, `sentiment` |
| `GET /api/sentiment?asset=BTC` | `market`: `overall`, `score` (-100 to 100), `confidence` (0 to 100), `summary` |
| `GET /api/fear-greed` | `current`: `value`, `valueClassification` |
| `GET /api/prices?coins=bitcoin,ethereum` | object keyed by coin id: `usd`, `usd_24h_change` |
| `GET /api/market/coins?limit=20` | `coins[]`: `symbol`, `current_price`, `price_change_percentage_24h` |
| `GET /api/ohlc?coinId=bitcoin&days=7` | array of `timestamp`, `open`, `high`, `low`, `close` |
| `GET /api/whales?min_usd=1000000&limit=10` | `alerts[]`: `symbol`, `usd_value`, `from`, `to` |
| `GET /api/trading/arbitrage?minSpread=0.5&limit=10` | `data.opportunities[]`: `symbol`, `buyExchange`, `sellExchange`, `netProfitPercent` |
| `GET /api/gas` | `slow`, `standard`, `fast` (gwei) |
| `GET /api/defi/summary` | `totalTvl`, `topProtocols[]` |
| `GET /api/ask?q=why+did+bitcoin+move+today` | `answer`, `citations[]` |

`category` must be one of: `general`, `bitcoin`, `ethereum`, `solana`, `defi`, `nft`, `etf`, `macro`, `derivatives`, `onchain`, `institutional`, `research`, `quant`, `journalism`, `asia`, `tradfi`, `mainstream`, `mining`, `gaming`, `altl1`, `stablecoin`, `geopolitical`, `security`, `developer`, `layer2`, `trading`. Anything else is a `400`. For other topics such as regulation, use `/api/search`.

`/api/news` ignores parameters it does not know, so `?ticker=BTC` or `?search=etf` returns unfiltered news. Use `category` or `/api/search`.

## Links

- API docs: <https://cryptocurrency.cv/developers>
- OpenAPI: <https://cryptocurrency.cv/api/openapi.json>
- MCP reference: [docs/integrations/mcp.md](../../docs/integrations/mcp.md)
- Repository: <https://github.com/nirholas/cryptocurrency.cv>
