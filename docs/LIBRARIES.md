# Library Modules

The main modules in `src/lib/`, for people working on the code. The [API Reference](./API.md) describes the HTTP API.

Types are next to the code; this page names the exports to start from.

---

## News

| Module | Purpose | Main exports |
|--------|---------|--------------|
| `crypto-news.ts` | Source list, feed fetching, merging | `getLatestNews`, `searchNews`, `getBreakingNews`, `getSourceCatalog` |
| `international-sources.ts` | Sources in other languages | `getInternationalNews`, `getInternationalSources` |
| `translate.ts` | Translation for the `lang` parameter | `translateArticles`, `isLanguageSupported`, `SUPPORTED_LANGUAGES` |
| `source-translator.ts` | English text for international news | `translateInternationalNewsResponse` |
| `article-store.ts` | Articles saved on the server's disk | `storeArticles`, `readStoredMonth`, `findStoredBySlug` |
| `archive-v2.ts` | Archive queries | `getArchiveRange`, `getArchiveV2Stats`, `getArchiveV2Index` |

```typescript
import { getLatestNews } from '@/lib/crypto-news';

// limit, source key, options
const { articles, totalCount } = await getLatestNews(20, undefined, { category: 'defi' });
```

Each article has `title`, `link`, `pubDate`, `source`, `sourceKey`, `category` and `timeAgo`. `description`, `imageUrl`, `author` and others are optional.

---

## Market data

| Module | Purpose | Main exports |
|--------|---------|--------------|
| `market-data.ts` | Prices, coins, global data | `getPricesForCoins`, `getTopCoins`, `getTrending`, `getGlobalMarketData`, `getFearGreedIndex` |
| `funding-rates.ts` | Funding rates of perpetual futures | `getFundingRates`, `getFundingHistory`, `getFundingDashboard` |
| `derivatives.ts` | Tickers and open interest by exchange | `getAggregatedFundingRates`, `getAggregatedOpenInterest` |
| `options-flow.ts` | Options data from Deribit | `getOptionsFlow`, `getMaxPain`, `getVolatilitySurface` |
| `order-book.ts` | Order books | `fetchOrderBook`, `aggregateOrderBooks`, `getDepthChartData` |
| `arbitrage-scanner.ts` | Price differences between exchanges | `scanArbitrageOpportunities` |

```typescript
import { getTopCoins } from '@/lib/market-data';
import { getFundingRates } from '@/lib/funding-rates';

const coins = await getTopCoins(10);
const rates = await getFundingRates({ symbol: 'BTC' });
```

---

## Blockchain data

| Module | Purpose | Main exports |
|--------|---------|--------------|
| `bitcoin-onchain.ts` | Bitcoin fees, blocks, addresses | `getRecommendedFees`, `getRecentBlocks`, `getNetworkStats`, `getAddress` |
| `whale-transfers.ts` | Large Bitcoin and Ethereum transfers | `getWhaleTransfers`, `toWhaleAlert` |
| `protocol-health.ts` | Risk scores for DeFi protocols | `fetchProtocolHealth`, `getProtocolRanking` |

---

## AI

| Module | Purpose | Main exports |
|--------|---------|--------------|
| `ai-provider.ts` | Provider list, order and errors | `buildProviderChain`, `AIProviderUnavailableError` |
| `groq.ts` | Calls the model: Groq first, then the other providers | `callGroq`, `callGroqStream`, `promptGroqJson`, `isGroqConfigured` |
| `ai-enhanced.ts` | Actions behind `/api/ai` | `summarizeArticle`, `analyzeSentiment`, `extractFacts`, `factCheck` |
| `claim-extractor.ts` | Claims made in an article | `extractClaims`, `extractClaimsBatch` |
| `rag/` | Answers drawn from news articles | See [RAG](./RAG.md) |

```typescript
import { callGroq } from '@/lib/groq';

const { content } = await callGroq(
  [{ role: 'user', content: 'Summarize: ...' }],
  { temperature: 0.3, maxTokens: 300 },
);
```

---

## Analysis

| Module | Purpose | Main exports |
|--------|---------|--------------|
| `anomaly-detector.ts` | Unusual news volume and sentiment | `runAnomalyDetection`, `getAnomalyReport` |
| `coverage-gap.ts` | Topics with little coverage | `generateCoverageReport`, `getCoverageGaps` |
| `causal-inference.ts` | Price movement around an event | `registerEvent`, `analyzeCausality` |
| `regulatory-intelligence.ts` | Regulatory news by country and agency | `createRegulatoryEvent`, `getJurisdictionProfile` |
| `social-intelligence.ts` | Social metrics; most sources need a key | `getSocialTrends`, `getSocialIntelligence` |
| `influencer-tracker.ts` | Records of public trading calls | `rankInfluencers`, `getInfluencerStats` |
| `predictions.ts` | User predictions and their results | `createPrediction`, `getLeaderboard` |

---

## Infrastructure

### cache.ts and distributed-cache.ts

`cache.ts` caches in the memory of one process. `distributed-cache.ts` uses a KV store when `KV_REST_API_URL` is set and memory otherwise, and serves an expired value for a short time while it fetches a new one.

```typescript
import { cache, withCache } from '@/lib/cache';
import { marketCache, CACHE_TTL } from '@/lib/distributed-cache';

// Memory, 60 seconds
const a = await withCache(cache, 'my-key', 60, () => fetchData());

// Shared store
const b = await marketCache.getOrSet('my-key', () => fetchData(), CACHE_TTL.PRICES);
```

### resilient-fetch.ts and circuit-breaker.ts

Use these for upstream APIs. `resilientFetch` adds a timeout, retries and a stale copy as a last resort. A circuit breaker stops calling a service that keeps failing.

```typescript
import { resilientFetch } from '@/lib/resilient-fetch';

const { data, stale } = await resilientFetch<MyType>('https://api.example.com/data');
```

### Helpers for routes

| Module | Purpose | Main exports |
|--------|---------|--------------|
| `query-params.ts` | Numbers and dates from the query string, within bounds | `intParam`, `numParam`, `parseDate` |
| `json-body.ts` | JSON request bodies | `readJsonBody` |
| `api-error.ts` | Error answers in one form | `ApiError`, `createApiError`, `withErrorHandler` |
| `api-utils.ts` | JSON answers with cache headers and ETag | `jsonResponse`, `errorResponse` |
| `logger.ts` | JSON logs | `logger`, `createRequestLogger` |

```typescript
import { type NextRequest, NextResponse } from 'next/server';
import { intParam } from '@/lib/query-params';

export async function GET(request: NextRequest) {
  const limit = intParam(request.nextUrl.searchParams, 'limit', { fallback: 20, min: 1, max: 100 });
  return NextResponse.json({ limit });
}
```

### x402/

The payment gate. Prices are in `src/lib/x402/pricing.ts`; a route is protected by wrapping its handler with the path it is priced under:

```typescript
import { withX402 } from '@/lib/x402';

export const GET = withX402('/api/premium/smart-money', handler);
```

See [x402](./X402.md).

---

## Tests

Tests sit next to the module or in `src/__tests__/`:

```bash
npx vitest run src/lib/query-params.test.ts
```

---

## Related Documentation

- [API Reference](./API.md) - HTTP API endpoints
- [Hooks](./HOOKS.md) - React hooks
- [Components](./COMPONENTS.md) - React components
- [Architecture](./ARCHITECTURE.md) - System design
