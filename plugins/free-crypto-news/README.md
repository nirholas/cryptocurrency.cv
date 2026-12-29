# Free Crypto News plugin

Crypto news, search, sentiment, prices, DeFi and on-chain data from [cryptocurrency.cv](https://cryptocurrency.cv) for Grok, Claude Code and Cursor. It adds one MCP server and six skills. Everything is read-only: it cannot trade, sign or move funds.

## Install

**Grok Build**

```bash
grok plugin marketplace add nirholas/cryptocurrency.cv
grok plugin install free-crypto-news --trust
```

**Claude Code**

```
/plugin marketplace add nirholas/cryptocurrency.cv
/plugin install free-crypto-news@cryptocurrency-cv
```

## Try it

- "Give me today's crypto news briefing."
- "What is the market sentiment right now?"
- "Research Solana: news, price and upcoming unlocks."
- "Has this project been linked to a scam or a hack?"

## Skills

| Skill | What it does |
|-------|--------------|
| `crypto-news-briefing` | Turns the latest news into a structured market briefing |
| `market-sentiment` | Reads the market from Fear & Greed, narratives and whale activity |
| `coin-research` | Writes a research brief on one coin from news and market data |
| `rug-pull-news-check` | Checks what the news says about a project's credibility |
| `historical-trend-analysis` | Searches the archive for patterns and parallels |
| `crypto-news-api` | Reference for the tools and the REST API |

## What it connects to

| Client | MCP server | Config |
|--------|------------|--------|
| Grok, Cursor | Hosted, `https://cryptocurrency.cv/api/mcp` (69 tools). Nothing is downloaded or run on your machine | `mcp.json` |
| Claude Code | Local, `npx -y @nirholas/free-crypto-news-mcp` (59 tools), which calls the same API | `.mcp.json` |

`https://cryptocurrency.cv` is the only host the plugin's skills and servers call; the local server is also downloaded from npm. There are no hooks and no scripts.

## Credentials

None needed. Without a key, each IP address gets 120 requests an hour on the news, price, market and archive routes and 20 on the others. The local server reads an optional [key](https://cryptocurrency.cv/keys) from `CRYPTO_NEWS_API_KEY` to raise those limits. The hosted configuration sends no key.

## License

You may install and use this plugin free of charge. All other rights reserved: see [LICENSE](LICENSE).
