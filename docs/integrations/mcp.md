# MCP Server

The [Model Context Protocol](https://modelcontextprotocol.io) server gives Claude, Cursor, ChatGPT, Windsurf and any other MCP client live crypto news, prices, DeFi, derivatives and on-chain data from cryptocurrency.cv.

You can start without an account or an API key. There are two ways to run it, and the hosted one needs nothing installed.

!!! info "Source of truth"
    The tool tables in [`mcp/README.md`](https://github.com/nirholas/cryptocurrency.cv/blob/main/mcp/README.md) are generated from the tool registry itself (`npm run docs:tools`). If a tool name here ever disagrees with that file, that file is right for the local server. For the hosted server, ask `list_endpoints` or your client's tool list.

---

## Option 1: hosted endpoint (zero install)

The server runs on our infrastructure at `https://cryptocurrency.cv/api/mcp` over **Streamable HTTP**. It is stateless (one server instance per request), so it scales horizontally and stays up to date on its own.

**Claude Code**

```bash
claude mcp add --transport http crypto-news https://cryptocurrency.cv/api/mcp
```

**Claude Desktop and claude.ai**

Open **Settings > Connectors**, add a custom connector, and enter `https://cryptocurrency.cv/api/mcp`. `claude_desktop_config.json` only takes local servers, so a `url` entry there does not work.

**Cursor** (`.cursor/mcp.json`) and **Windsurf**, now Devin Desktop (`.devin/mcp_config.json`)

```json
{
  "mcpServers": {
    "crypto-news": {
      "url": "https://cryptocurrency.cv/api/mcp"
    }
  }
}
```

**ChatGPT**: add it as a [custom MCP server](chatgpt.md) with no authentication.

**VS Code** (`.vscode/mcp.json`)

```json
{
  "servers": {
    "crypto-news": {
      "type": "http",
      "url": "https://cryptocurrency.cv/api/mcp"
    }
  }
}
```

For any other Streamable HTTP client, use the same URL with no authentication. Setup for more platforms is in [AI Platforms](../examples/ai-platforms.md).

If you have an API key, send it as an `X-API-Key` header:

```bash
claude mcp add --transport http crypto-news https://cryptocurrency.cv/api/mcp \
  --header "X-API-Key: your-key"
```

### Free tools only

`https://cryptocurrency.cv/api/mcp/free` is the same server without the tools that can cost money. It never quotes a price or asks for a payment, and `get_archive` there covers the last 30 days. Use it for directories and clients that should not see paid tools.

The routes are `src/app/api/mcp/route.ts` and `src/app/api/mcp/free/route.ts` in the main Next.js app. Both use `src/lib/mcp/endpoint.ts`, and their tools are in `src/lib/mcp/tools.ts`.

---

## Option 2: local server (stdio)

Runs on your machine and talks to the same public API. Useful behind a proxy, or when you want to point it at your own deployment. The published package is **`@nirholas/free-crypto-news-mcp`** and needs Node 22.20+ or 24.5+. For Claude Desktop, put this in `claude_desktop_config.json`; other clients use the same shape:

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

### Hosted and local tool names differ

Both servers cover the same data, but some tools have different names and arguments. The ones you are most likely to meet:

| Data | Hosted | Local |
| --- | --- | --- |
| Latest headlines | `get_crypto_news` | `get_latest_news` |
| Search | `search_crypto_news` (`keywords`) | `search_news` (`query`) |
| Prices | `get_crypto_prices` | `get_coin_prices` |
| Top coins | `get_market_coins` | `get_top_coins` |
| Fear and Greed | `get_fear_greed_index` | `get_fear_greed` |
| Sentiment | `get_ai_sentiment` | `get_sentiment` |
| Question answering | `ask_crypto_question` | `ask_crypto` |

`get_breaking_news`, `get_trending_topics`, `get_defi_yields`, `get_whale_alerts`, `list_endpoints` and many others are the same on both.

### From source

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/mcp
npm install
npm run build
```

The build compiles TypeScript from `src/` into `dist/`, and the entry point is `dist/index.js`:

```json
{
  "mcpServers": {
    "crypto-news": {
      "command": "node",
      "args": ["/absolute/path/to/cryptocurrency.cv/mcp/dist/index.js"]
    }
  }
}
```

Restart your client after editing its config, then ask it something like *"what is the latest Bitcoin ETF news?"* or *"compare SOL and ETH over the last 30 days"*.

---

## Configuration

These apply to the local server. Every setting is optional.

| Variable | Default | What it does |
| --- | --- | --- |
| `CRYPTO_NEWS_API_KEY` | none | Sent as `X-API-Key`. Raises rate limits and opens paid endpoints |
| `CRYPTO_NEWS_API_BASE` | `https://cryptocurrency.cv` | Point the server at another deployment, for example `http://localhost:3000` |
| `CRYPTO_NEWS_TIMEOUT_MS` | `10000` | Per-request timeout in milliseconds |
| `PORT`, `HOST` | `3333`, `0.0.0.0` | Streamable HTTP mode only (`npm run start:http`) |

```json
{
  "mcpServers": {
    "crypto-news": {
      "command": "npx",
      "args": ["-y", "@nirholas/free-crypto-news-mcp"],
      "env": { "CRYPTO_NEWS_API_KEY": "your-key" }
    }
  }
}
```

---

## Transports

| Transport | Command | Use for |
| --- | --- | --- |
| stdio | `npx -y @nirholas/free-crypto-news-mcp`, or `npm start` in a clone | Local MCP clients |
| Streamable HTTP | `npm run start:http` in a clone | Hosting the HTTP endpoint yourself |

Self-hosted HTTP mode serves the MCP endpoint at `POST /mcp` and a liveness probe at `GET /health` (also `GET /healthz`) on `PORT`. There is no separate SSE transport; Streamable HTTP replaced it in the MCP spec.

---

## Tools

Every tool is read-only, is annotated as such, and calls the public REST API, so anything a tool returns can also be fetched with `curl`. The local server groups them like this:

| Group | Covers |
| --- | --- |
| News | latest headlines, search, breaking, archive, regulation, digests |
| Analysis | sentiment, trending topics, narratives, news-based signals |
| Market | prices, charts, comparisons, global market data, Fear and Greed |
| DeFi | TVL, yields, stablecoins, DEX volumes, layer 2, gas |
| Derivatives | funding rates, liquidations, options, order books, arbitrage |
| On-chain | whale transfers, exchange flows, token unlocks, events, airdrops |
| Reference | sources and their health, exchanges, macro data, glossary |
| AI | summaries, question answering, daily brief |
| Feeds & Discovery | `get_rss_feeds`, `list_endpoints` |
| Provenance | stories grouped by event, who published first, feed health |

`list_endpoints` is the one to reach for when you want the live inventory: it returns the OpenAPI path list plus the REST route behind every MCP tool, so a model can discover the API without a docs round trip.

The full per-tool table, with the REST route each tool calls, lives in [`mcp/README.md`](https://github.com/nirholas/cryptocurrency.cv/blob/main/mcp/README.md#tools).

---

## Resources

The local server has these:

| URI | Contents |
| --- | --- |
| `news://latest` | Latest headlines |
| `news://breaking` | Last two hours |
| `news://trending` | Trending topics |
| `market://overview` | Global market snapshot |
| `market://fear-greed` | Fear and Greed index |
| `defi://overview` | DeFi TVL and protocol summary |

The hosted server has `cryptocurrency.cv://llms.txt` (a guide to the API for models) and `cryptocurrency.cv://openapi` (the OpenAPI spec).

## Prompts

Both servers have the same three:

| Prompt | Produces |
| --- | --- |
| `daily_brief` | A market brief from today's news, prices and sentiment |
| `coin_deep_dive` | A full workup on one asset: news, price action, on-chain |
| `defi_yield_scan` | Current yields with the risk context around them |

---

## Limits and paid tools

Without a key, the hosted server allows 600 tool calls per hour for each IP address. The local server calls the REST API, which allows 120 requests per hour on the free-tier routes (news, prices, market, fear and greed, trending, archive and a few more) and 20 per hour on the others. The latest-headlines tool returns at most 3 articles per call; search is not capped that way.

If the route behind a tool needs payment ([x402](../X402.md)), the tool returns a readable `Payment required` message with the endpoint and its price instead of a raw HTTP error. An API key covers those too. See [pricing](https://cryptocurrency.cv/pricing).

---

## Example prompts

- "Get me the latest crypto news"
- "Search for news about the Ethereum ETF"
- "What's happening in DeFi right now?"
- "Any breaking crypto news in the last two hours?"
- "Analyze recent news for bullish signals"
- "Get news for my portfolio: BTC, ETH, SOL, with prices"

If the model answers from memory, name the tool: "Call `get_trending_topics` and tell me what is trending in crypto right now."

---

## Troubleshooting

**The client does not list any tools.** Confirm the endpoint answers a protocol handshake:

```bash
curl -X POST https://cryptocurrency.cv/api/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

The `Accept` header matters: Streamable HTTP requires the client to accept both JSON and SSE, and a request without it is rejected by the transport.

**The local server will not start.** Check `node --version`: 22.20+ or 24.5+ is required. From source, `dist/index.js` only exists after `npm run build`. Run the command from your config in a terminal to see the error.

**Requests time out.** Check the API itself, then raise `CRYPTO_NEWS_TIMEOUT_MS` if it is only slow.

```bash
curl https://cryptocurrency.cv/api/health
```

**Rate limited (HTTP 429).** Wait for the time in the message. Repeated `429` answers within ten minutes block the IP for an hour, so do not let an agent retry in a loop. An API key raises the limit.

---

## Source code

| File | Role |
| --- | --- |
| [`mcp/src/tools.ts`](https://github.com/nirholas/cryptocurrency.cv/blob/main/mcp/src/tools.ts) | The local tool registry, one entry per tool |
| [`mcp/src/resources.ts`](https://github.com/nirholas/cryptocurrency.cv/blob/main/mcp/src/resources.ts) | MCP resources |
| [`mcp/src/prompts.ts`](https://github.com/nirholas/cryptocurrency.cv/blob/main/mcp/src/prompts.ts) | MCP prompts |
| [`mcp/src/index.ts`](https://github.com/nirholas/cryptocurrency.cv/blob/main/mcp/src/index.ts) | stdio entry point |
| [`mcp/src/http.ts`](https://github.com/nirholas/cryptocurrency.cv/blob/main/mcp/src/http.ts) | Streamable HTTP entry point |
| [`mcp/README.md`](https://github.com/nirholas/cryptocurrency.cv/blob/main/mcp/README.md) | Full tool tables, generated from the registry |

## Related

- [Agents & Skills](../AGENTS.md)
- [ChatGPT](chatgpt.md)
- [API Reference](../API.md)
- [x402 Payments](../X402.md)

## License

Source-available: all rights reserved, see [LICENSE](https://github.com/nirholas/cryptocurrency.cv/blob/main/LICENSE). The hosted API and MCP endpoint can be used without a key within the limits above.
