# React Examples

Components for news, prices and market data, with a demo page. They need React and one small hook, [`use-api.jsx`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/react/use-api.jsx).

## Run

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/examples/react
npm install
npm run dev
```

Set `VITE_CRYPTO_NEWS_URL` to use your own server, for example `http://localhost:3000`.

## Files

| File | Components |
| ---- | ---------- |
| [`basic.jsx`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/react/basic.jsx) | `LatestNews`, `NewsSearch`, `TrendingTopics`, `NewsSentiment` |
| [`market-data.jsx`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/react/market-data.jsx) | `Prices`, `PriceChart`, `FearAndGreed`, `TopCoins` |
| [`trading.jsx`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/react/trading.jsx) | `Signals`, `FundingRates`, `Liquidations`, `OrderBook`, `WhaleAlerts` |
| [`defi.jsx`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/react/defi.jsx) | `DefiSummary`, `Yields`, `Stablecoins`, `DexVolumes` |
| [`blockchain.jsx`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/react/blockchain.jsx) | `GasPrices`, `Layer2`, `TokenUnlocks` |
| [`portfolio.jsx`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/react/portfolio.jsx) | `Portfolio`, with holdings kept in the browser |
| [`streaming.jsx`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/react/streaming.jsx) | `LiveNews`, `LivePrices` |

Copy the files you need together with `use-api.jsx`. Each component has plain HTML and no styles.

```jsx
import { LatestNews } from './basic.jsx';
import { Prices } from './market-data.jsx';

export function Sidebar() {
  return (
    <aside>
      <Prices coins={['bitcoin', 'ethereum']} />
      <LatestNews category="bitcoin" />
    </aside>
  );
}
```

## Load any route

```jsx
import { Result, useApi } from './use-api.jsx';

export function Headlines() {
  const news = useApi('/api/news?limit=3', { refreshMs: 5 * 60_000 });
  return (
    <Result result={news}>
      {(data) => <ul>{data.articles.map((a) => <li key={a.link}>{a.title}</li>)}</ul>}
    </Result>
  );
}
```

`useApi` returns `data`, `error`, `loading` and `reload`. `Result` shows the loading and error states.

## Limits and keys

Without a key a visitor gets 120 requests an hour on news, prices and market routes and 10 an hour on the others, `/api/news` returns at most 3 articles and `/api/prices` at most 3 coins. Keep `refreshMs` at several minutes.

Do not put an API key in browser code, where anyone can read it. Call the API from your own server and point `VITE_CRYPTO_NEWS_URL` at that server.

All routes: [endpoint list](../reference/endpoints.md).

Other languages: [Examples](index.md) and [SDKs](../sdks/index.md).
