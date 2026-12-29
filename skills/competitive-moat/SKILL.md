---
name: competitive-moat
description: Strategic analysis skill for benchmarking free-crypto-news against CoinGecko, DefiLlama, CoinMarketCap, and other crypto data platforms. Compares what each offers and where this project differs. Use when planning the roadmap or positioning.
license: Proprietary. All rights reserved, see LICENSE
metadata:
  category: strategy
  difficulty: intermediate
  author: free-crypto-news
  tags: [strategy, competition, growth, coingecko, defillama, moat, differentiation]
---

# Competitive Moat Analysis

## When to use this skill

- Choosing what to build next
- Deciding whether to build or connect a data source
- Describing the project next to its alternatives
- Checking a competitor's new release

## Look facts up, do not recall them

Prices, limits and coverage of these services change often, so this file does not list them. Read the current pages and note the date and link of every figure you report:

| Service | Core offer | Read |
|---------|------------|------|
| CoinGecko | Coin prices and listings | coingecko.com/en/api/pricing |
| CoinMarketCap | Coin prices and listings | coinmarketcap.com/api/pricing |
| DefiLlama | DeFi TVL, yields, stablecoins | defillama.com/docs/api |
| Messari | Research and asset data | messari.io/api |
| The Block | Reporting and research | theblock.co |
| CryptoPanic | News aggregation | cryptopanic.com/developers/api |

For each, record: free tier (key needed, requests, history), paid tiers, news coverage, MCP or other agent support, licence of the data.

## What this project offers

Check each claim against the code before using it.

| Area | Now | Where to check |
|------|-----|----------------|
| News | 300+ crypto and market sources in one feed | `GET /api/sources`, `src/lib/crypto-news.ts` |
| Archive | 662,047 articles from September 2017 | `GET /api/archive?stats=true` |
| Access | Works without a key: 120 requests/hour on news, price and archive routes, 20 on others | `src/middleware/config.ts` |
| Agents | Hosted MCP server (69 tools), local MCP server (59), `llms.txt`, Claude Code plugin | `mcp/README.md` |
| Resilience | Provider chains with fallbacks and circuit breakers | `src/lib/providers/` |
| Payment | Per-request USDC with x402 (off until a receiving wallet is set) | `docs/X402.md` |
| Licence | Source-available, all rights reserved. Not open source | `LICENSE` |

Real limits to state plainly: anonymous answers from `/api/news` stop at 3 articles, AI routes depend on provider quota, and market data comes from the same public providers others use.

## How to judge an idea

1. Does it use what others lack: news linked to prices, a long archive, answers made for agents?
2. Can it run without a paid upstream? If not, what does it cost at ten times the use?
3. Does it hold up when a provider fails?
4. Can a user see that it is right? Prefer sourced data to generated text.

Rank ideas on these four and give the reasons.

## Output

A short table (area, this project, each competitor, source link and date), then the three gaps most worth closing, each with the smallest useful version.

Never publish a claim such as "largest", "first" or "only" without evidence for it.
