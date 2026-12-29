---
name: add-data-source
description: Step-by-step guide for adding a new data source provider to the free-crypto-news platform. Covers the full lifecycle from API evaluation to adapter implementation, testing, and registration. Use when integrating a new market data, on-chain, social, or news source.
license: Proprietary. All rights reserved, see LICENSE
metadata:
  category: development
  difficulty: intermediate
  author: free-crypto-news
  tags: [data-source, provider, adapter, api, integration, rss, on-chain, defi]
---

# Add Data Source

## When to use this skill

Use when:
- Adding a new API as a data provider (market prices, DeFi, on-chain, etc.)
- Adding a new RSS/Atom feed for news aggregation
- Evaluating whether a data source is worth integrating
- Migrating from ad-hoc API calls to the provider framework
- Troubleshooting a broken data source

## Data Source Categories

Directories are under `src/lib/providers/adapters/`. Look at an existing adapter for the category's data type.

| Category | Directory | Adapters |
|----------|-----------|----------|
| Market prices | `market-price/` | binance, coinbase, coincap, coingecko, coinlore, coinmarketcap, coinpaprika, cryptocompare, gate-io, gemini, kraken, kucoin, messari, mexc |
| Funding rates | `funding-rate/` | binance-futures, bybit, coinglass-funding, dydx, hyperliquid, okx |
| Derivatives, open interest | `derivatives/` | binance-liquidations, bybit-oi, coinglass, dydx-oi, hyperliquid, hyperliquid-liquidations, okx-oi |
| Liquidations | `liquidations/` | coinglass-liquidations |
| Order books | `order-book/` | binance-orderbook, bybit-orderbook, coinbase-orderbook, kraken-orderbook, okx-orderbook |
| Candles | `ohlcv/` | binance-ohlcv, coingecko-ohlcv, cryptocompare-ohlcv |
| TVL | `tvl/` | defillama, l2beat |
| DeFi yields | `defi-yields/` | defillama-yields |
| DeFi protocols | `defi/` | aave, apy-vision, defi-pulse, defillama-tvl, defillama-yields, eigenlayer, l2beat, lido, thegraph, tokenterminal |
| DEX pairs | `dex/` | dexscreener, geckoterminal |
| On-chain metrics, whale alerts | `on-chain/` | arkham, arkham-whales, blockchain, cryptoquant, dune, etherscan, etherscan-whales, glassnode, mempool-space, santiment, whale-alert |
| Gas fees | `gas/` | etherscan, fee-history, owlracle |
| Social | `social/` | cryptopanic, cryptopanic-sentiment, farcaster, lunarcrush, reddit, santiment |
| Fear & Greed | `fear-greed/` | alternative-me, coinstats, composite-fng |
| Stablecoins | `stablecoin-flows/` | artemis, cryptoquant-stables, defillama-stablecoins, dune, glassnode |
| NFTs | `nft-market/` | opensea, reservoir, simplehash |
| Gaming | `gaming-data/` | defillama, footprint |
| Macro | `macro-data/` | alpha-vantage, fred, yahoo-finance |
| Solana | `solana-ecosystem/` | birdeye, helius, jupiter |
| Prediction markets | `prediction-markets/` | metaculus, polymarket |
| Governance | `governance/` | snapshot, tally |
| Protocol revenue | `protocol-revenue/` | defillama-fees |
| Layer 2 | `l2-data/` | defillama-chains, l2beat |
| MEV | `mev/` | flashbots |
| Bridges | `bridges/` | defillama-bridges |
| Bitcoin ETFs | `btc-etf/` | coinglass-etf, sosovalue |
| Mining | `mining/` | blockchain-mining, mempool-mining |
| Token unlocks | `token-unlocks/` | defillama-unlocks |
| Staking | `staking-data/` | stakingrewards |
| DePIN | `depin-data/` | depinscan |
| News APIs | `news/` | cryptopanic-news, newsdata |

News feeds are not adapters: they are entries of `RSS_SOURCES` in `src/lib/crypto-news.ts` (300+).

## Step 1: Evaluate the Source

Before integrating, verify:

1. **Is it free?** Check rate limits on free tier. Minimum: 30 req/min or 10K req/month
2. **Is the API stable?** Check changelog, version history, deprecation warnings
3. **Is there documentation?** OpenAPI spec strongly preferred
4. **Does it overlap?** Check if we already cover this data via another provider
5. **What's the data quality?** Compare outputs against 2-3 known values
6. **Auth requirements?** No-auth > API key > OAuth. API key is acceptable

### Evaluation Scorecard

| Criteria | Weight | Score (1-5) |
|----------|--------|-------------|
| Free tier availability | 25% | |
| Data quality/accuracy | 25% | |
| Rate limit generosity | 15% | |
| Documentation quality | 15% | |
| Unique data (not duplication) | 10% | |
| Community/stability | 10% | |

**Minimum score to integrate: 3.0 weighted average**

## Step 2: Create the Adapter

### For API data sources

Create a new file: `src/lib/providers/adapters/{category}/{name}.adapter.ts`

```typescript
/**
 * {Name} Adapter — {Brief description}
 *
 * {One paragraph about the source, coverage, free tier details}
 * - Rate limit: {X} req/min
 * - API key: {required|optional|not needed}
 * - Docs: {URL}
 *
 * @module providers/adapters/{category}/{name}
 */

import type { DataProvider, FetchParams, RateLimitConfig } from '../../types';
// the category's data type: see which import an existing adapter there uses
import type { MarketPrice } from './coingecko.adapter';

const API_BASE = 'https://api.example.com/v1';
const API_KEY = process.env.EXAMPLE_API_KEY ?? '';

const RATE_LIMIT: RateLimitConfig = {
  maxRequests: 60,
  windowMs: 60_000,
};

export const exampleAdapter: DataProvider<MarketPrice[]> = {
  name: 'example',
  description: 'Example API — {coverage description}',
  priority: 3, // lower = tried first
  weight: 0.2, // 0-1, higher = more trusted
  rateLimit: RATE_LIMIT,
  capabilities: ['market-price'], // match DataCategory

  async fetch(params: FetchParams): Promise<MarketPrice[]> {
    // 1. Build URL from params
    // 2. Call API with proper headers
    // 3. Validate response status
    // 4. Parse and normalize into shared type
    throw new Error('Not implemented');
  },

  async healthCheck(): Promise<boolean> {
    try {
      const response = await fetch(`${API_BASE}/ping`, {
        signal: AbortSignal.timeout(5000),
      });
      return response.ok;
    } catch {
      return false;
    }
  },

  validate(data: MarketPrice[]): boolean {
    if (!Array.isArray(data) || data.length === 0) return false;
    return data.every(item => typeof item.currentPrice === 'number' && item.currentPrice > 0);
  },
};
```

### For RSS news sources

Add entry to `RSS_SOURCES` in `src/lib/crypto-news.ts`:

```typescript
example_source: {
  name: 'Example News',
  url: 'https://example.com/feed/',
  category: 'general', // an id from GET /api/news/categories
},
```

And its tier in `SOURCE_TIERS` in `src/lib/source-tiers.ts` (the header there gives the credibility and reputation range of each tier):

```typescript
example_source: { tier: 'tier3', displayName: 'Example News', credibility: 0.7, reputation: 60 }, // same key as in RSS_SOURCES
```

## Step 3: Register in the Chain

Update `src/lib/providers/adapters/{category}/index.ts`:

```typescript
import { exampleAdapter } from './example.adapter';

// In the factory function:
chain.addProvider(exampleAdapter);
```

A new category also needs its name in `DataCategory` (`src/lib/providers/types.ts`) and an entry in `src/lib/providers/registry-init.ts`.

## Step 4: Test

Create test: `src/lib/providers/__tests__/{name}.test.ts`

```typescript
import { afterEach, describe, it, expect, vi } from 'vitest';
import { exampleAdapter } from '../adapters/{category}/{name}.adapter';

afterEach(() => vi.restoreAllMocks());

describe('exampleAdapter', () => {
  it('should have correct metadata', () => {
    expect(exampleAdapter.name).toBe('example');
    expect(exampleAdapter.priority).toBeGreaterThan(0);
    expect(exampleAdapter.weight).toBeGreaterThan(0);
    expect(exampleAdapter.weight).toBeLessThanOrEqual(1);
  });

  it('normalizes a response', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(fixture)); // a saved real response
    const data = await exampleAdapter.fetch({ limit: 5 });
    expect(exampleAdapter.validate?.(data)).toBe(true);
    expect(data[0].currentPrice).toBe(fixture[0].price);
  });

  it('fails on an upstream error, so that the chain moves on', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 500 }));
    await expect(exampleAdapter.fetch({ limit: 5 })).rejects.toThrow();
  });
});
```

Tests must not call the real API: they run offline and in parallel. Try the live source once by hand instead.

## Step 5: Document

Add the new source to:
1. `docs/SOURCES.md` — human-readable source list
2. `README.md` — if it's a major addition
3. `CHANGELOG.md` — under the next version

## Finding Candidates

[docs/DATA-SOURCES-RUNBOOK.md](../../docs/DATA-SOURCES-RUNBOOK.md) lists the services in use with their keys and limits. Categories with a single adapter in the table above have no fallback, so they gain most from a second source. Check free-tier limits on the provider's own site before relying on them.

## Notes for Agent Use

- Always normalize data into the shared type for that category
- Set priority number relative to existing adapters (don't reuse numbers)
- Weight should reflect data quality and coverage breadth
- Include graceful handling for missing API keys
- All adapters should have a 5s timeout on health checks
- Use AbortSignal.timeout() for all external fetches
