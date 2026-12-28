# Integrations Overview

Connect Free Crypto News to your tools. You can start with any of these without an API key.

| Category | Integrations |
|----------|--------------|
| **AI assistants** | [MCP Server](mcp.md), [ChatGPT](chatgpt.md), [GitHub Copilot](copilot-extension.md), [more platforms](../examples/ai-platforms.md) |
| **Desktop** | [Raycast](raycast.md), [Alfred](alfred.md) |
| **Terminal** | [CLI](cli.md), [Terminal Dashboard](terminal.md) |
| **Browser** | [Browser Extension](extension.md) |
| **Websites** | [Widgets](widgets.md) |
| **Mobile** | [Mobile App](mobile.md) |
| **API testing** | [Postman](postman.md) |
| **Web3** | [Nostr, IPFS, Farcaster](web3.md), [Smart Contracts](smart-contracts.md) |

Without a key, each IP address gets 120 requests per hour on the free-tier routes (news, prices, market and a few more) and 20 per hour on the others, and `/api/news` returns at most 3 articles per request. An `X-API-Key` raises the limits; see [pricing](https://cryptocurrency.cv/pricing).

## AI assistants

The fastest way in is the hosted MCP server. In Claude Code:

```bash
claude mcp add --transport http crypto-news https://cryptocurrency.cv/api/mcp
```

The same URL works in Claude Desktop, ChatGPT, Cursor, VS Code and other MCP clients. See [MCP Server](mcp.md) for each client's configuration, and for the local npm version.

## SDKs

| Language | Install |
|----------|---------|
| [TypeScript](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/typescript) | `npm install @nirholas/crypto-news` |
| [JavaScript](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/javascript) | Copy `crypto-news.js` |
| [Python](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/python) | Copy `crypto_news.py` |
| [Go](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/go) | `go get github.com/nirholas/cryptocurrency.cv/sdk/go` |
| [PHP](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/php) | Copy `CryptoNews.php` |

These are not in a package registry yet, so use them from a clone of the repository: [React](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/react), [Rust](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/rust), [Ruby](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/ruby), [Java](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/java), [Kotlin](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/kotlin), [C#](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/csharp), [Swift](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/swift) and [R](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/r).

## Widgets

| Loader | What it adds |
|--------|--------------|
| [`embed.js`](widgets.md#iframe-loader-embedjs) | Ticker, news list, coin card, market table, Fear & Greed gauge or chart, in an iframe |
| [`ticker.js`](widgets.md#headline-ticker-tickerjs) | Scrolling headlines, directly in your page |
| [`carousel.js`](widgets.md#news-carousel-carouseljs) | Rotating news cards, directly in your page |

## Bot examples

Source code to copy and run with your own bot tokens:

- [Discord](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/discord-bot.js) (JavaScript)
- [Slack](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/slack-bot.js) (JavaScript)
- [Telegram](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/telegram-bot.py) (Python)
- [AI agents](../examples/agents.md) (Python)

## Other data sources

[Data APIs](data-apis.md) describes the outside providers this project reads from, such as DefiLlama and Glassnode, and their client modules. It is for people who run or change the project itself.
