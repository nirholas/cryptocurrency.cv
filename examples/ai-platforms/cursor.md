# Cursor

Give Cursor's agent live crypto news and market data. Cursor's documentation now lives at docs.grok.com, where the product is called Grok Build; the config files below keep their names.

## MCP server

Create `.cursor/mcp.json` in your project, or `~/.cursor/mcp.json` for every project:

```json
{
  "mcpServers": {
    "crypto-news": {
      "url": "https://cryptocurrency.cv/api/mcp"
    }
  }
}
```

With an API key, add `"headers": { "X-API-Key": "${env:CRYPTO_NEWS_API_KEY}" }` next to `url`.

To run the server on your machine instead:

```json
{
  "mcpServers": {
    "crypto-news": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@nirholas/free-crypto-news-mcp"]
    }
  }
}
```

Then ask the agent: "Use crypto-news to get the latest Bitcoin news." Format reference: [MCP configuration](https://docs.grok.com/build/agents-window/mcp).

## Project rule

If you are writing code against the REST API, save this as `.cursor/rules/crypto-news.mdc` so the agent uses real endpoints and fields:

```markdown
---
description: Crypto news and market data from cryptocurrency.cv
alwaysApply: false
---

- Base URL: https://cryptocurrency.cv. Full spec: /api/openapi.json
- GET /api/news?limit=10&category=bitcoin -> articles[].title, link, source, pubDate
- GET /api/search?q=bitcoin+etf -> articles[], same shape
- GET /api/sentiment?asset=BTC -> market.overall, market.score (-100..100)
- GET /api/fear-greed -> current.value, current.valueClassification
- GET /api/market/coins?limit=10 -> coins[].symbol, current_price, price_change_percentage_24h
- GET /api/trending -> trending[].topic, count, sentiment
- Without a key: 120 requests/hour per IP on news, prices, market, fear-greed and
  trending; 20/hour on other routes; /api/news returns at most 3 articles.
- Send Accept: application/json. On 429, wait for Retry-After. Fetch on the server and cache.
- Dates are ISO 8601.
```

## Example: a market panel

A React component that uses only the 120 per hour routes. It refreshes every five minutes, which is 48 requests an hour.

```tsx
import { useEffect, useState } from 'react';

const API = 'https://cryptocurrency.cv';

interface Article { title: string; link: string; source: string; timeAgo: string }
interface Coin { id: string; symbol: string; current_price: number; price_change_percentage_24h: number }
interface Topic { topic: string; count: number; sentiment: 'bullish' | 'bearish' | 'neutral' }
interface Panel {
  news: Article[];
  fearGreed: { value: number; valueClassification: string };
  coins: Coin[];
  topics: Topic[];
}

async function get<T>(path: string): Promise<T> {
  const response = await fetch(`${API}${path}`, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`${path} returned ${response.status}`);
  return response.json() as Promise<T>;
}

async function loadPanel(): Promise<Panel> {
  const [news, fearGreed, market, trending] = await Promise.all([
    get<{ articles: Article[] }>('/api/news?limit=3'),
    get<{ current: Panel['fearGreed'] }>('/api/fear-greed?days=1'),
    get<{ coins: Coin[] }>('/api/market/coins?limit=10'),
    get<{ trending: Topic[] }>('/api/trending?limit=10'),
  ]);
  return { news: news.articles, fearGreed: fearGreed.current, coins: market.coins, topics: trending.trending };
}

export function MarketPanel() {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const refresh = () =>
      loadPanel().then(
        (next) => { setPanel(next); setError(''); },
        (cause: Error) => setError(cause.message),
      );
    void refresh();
    const timer = setInterval(refresh, 5 * 60_000);
    return () => clearInterval(timer);
  }, []);

  if (!panel) return <p>{error || 'Loading...'}</p>;

  return (
    <section>
      <h2>Fear & Greed: {panel.fearGreed.value} ({panel.fearGreed.valueClassification})</h2>
      <ul>
        {panel.coins.map((coin) => (
          <li key={coin.id}>
            {coin.symbol.toUpperCase()} ${coin.current_price.toLocaleString()} ({coin.price_change_percentage_24h.toFixed(2)}%)
          </li>
        ))}
      </ul>
      <ul>
        {panel.news.map((article) => (
          <li key={article.link}>
            <a href={article.link} target="_blank" rel="noopener noreferrer">{article.title}</a> {article.source}, {article.timeAgo}
          </li>
        ))}
      </ul>
      <p>{panel.topics.map((t) => `${t.topic} (${t.count}, ${t.sentiment})`).join(' · ')}</p>
      {error && <p>Last refresh failed: {error}</p>}
    </section>
  );
}
```

## Troubleshooting

- **No tools listed:** check the server's status on the **Customize** page, and that `mcp.json` is valid JSON.
- **HTTP 429 or "Payment required":** see [Limits](README.md#limits).
