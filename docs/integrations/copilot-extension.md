# GitHub Copilot Extension

Crypto news, prices, sentiment and gas fees inside **GitHub Copilot Chat** in VS Code.

## Overview

The extension adds a chat participant named `@crypto`. It calls the cryptocurrency.cv API and prints the answer in the chat. Use a slash command for a specific view, or type any text to search the news for it.

## Installation

The extension is **not on the VS Code Marketplace yet**. Build and install the
`.vsix` from a clone:

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/copilot-extension
npm install
npm run package                        # writes crypto-news-copilot-<version>.vsix
code --install-extension crypto-news-copilot-*.vsix
```

Then:

1. Ensure GitHub Copilot Chat is enabled
2. Reload the VS Code window
3. Type `@crypto` in Copilot Chat

`@crypto` is the chat participant handle declared by the extension. It is not an npm package.

## Commands

| Command | What it returns | Endpoint |
|---------|-----------------|----------|
| `@crypto /news` | Latest headlines | `/api/news` |
| `@crypto /breaking` | News from the last two hours | `/api/breaking` |
| `@crypto /price btc, ethereum` | Price, 24h change, market cap and volume for up to 3 coins, by name or ticker | `/api/market/search`, `/api/prices` |
| `@crypto /market` | Top 5 coins, Fear & Greed Index and news sentiment | `/api/market/coins`, `/api/fear-greed`, `/api/sentiment` |
| `@crypto /sentiment BTC` | Overall mood, key drivers and headlines that name the coin | `/api/sentiment` |
| `@crypto /search ethereum ETF` | Articles that match a query | `/api/search` |
| `@crypto /gas` | Ethereum gas prices | `/api/gas` |
| `@crypto /fear-greed` | Fear & Greed Index with trend and breakdown | `/api/fear-greed` |
| `@crypto /explain DeFi` | Why a topic is trending, or its glossary entry | `/api/ai/explain`, `/api/glossary` |
| `@crypto /research Solana` | Research report with bull and bear case | `/api/ai/research` |

## Free Text

Text without a command is used as a news search:

```
@crypto what's happening with Bitcoin?
@crypto Ethereum Layer 2
```

## Configuration

| Setting | Default | Description |
|---------|---------|-------------|
| `crypto.apiUrl` | `https://cryptocurrency.cv` | API origin |
| `crypto.apiKey` | empty | Optional API key, sent in the `X-API-Key` header |
| `crypto.defaultLimit` | `10` | Articles to ask for (1-50) |
| `crypto.showSentiment` | `true` | Mark articles that carry a sentiment |

No key is needed within the anonymous limits: 120 requests per hour per IP address for news, prices, coins and the Fear & Greed Index, 20 per hour for the rest, and up to 3 articles per `/news` answer. The extension reports a reached limit and when to try again. Some endpoints may ask for a key or a payment (HTTP 402).

## Source Code

The source lives in [`copilot-extension/`](https://github.com/nirholas/cryptocurrency.cv/tree/main/copilot-extension) and is built with TypeScript.

```
copilot-extension/
├── media/icon.png
├── src/
│   └── extension.ts  # Chat participant, commands and dashboard
├── package.json
├── tsconfig.json
└── README.md
```

## Related

- [MCP Server](mcp.md): Claude and other AI assistants
- [ChatGPT](chatgpt.md): Custom GPT with Actions
- [AI Features](../AI-FEATURES.md): AI endpoints
