/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/** Demo page. One file is shown at a time, because each endpoint has an hourly limit. */

import { useState } from 'react';
import { createRoot } from 'react-dom/client';

import * as basic from './basic.jsx';
import * as blockchain from './blockchain.jsx';
import * as defi from './defi.jsx';
import * as market from './market-data.jsx';
import { Portfolio } from './portfolio.jsx';
import * as streaming from './streaming.jsx';
import * as trading from './trading.jsx';

const PAGES = {
  News: {
    'Latest news': basic.LatestNews,
    Search: basic.NewsSearch,
    Trending: basic.TrendingTopics,
    Sentiment: basic.NewsSentiment,
  },
  Market: {
    Prices: market.Prices,
    Chart: market.PriceChart,
    'Fear and Greed': market.FearAndGreed,
    'Top coins': market.TopCoins,
  },
  Trading: {
    Signals: trading.Signals,
    'Funding rates': trading.FundingRates,
    Liquidations: trading.Liquidations,
    'Order book': trading.OrderBook,
    'Large transfers': trading.WhaleAlerts,
  },
  DeFi: {
    Summary: defi.DefiSummary,
    Yields: defi.Yields,
    Stablecoins: defi.Stablecoins,
    'DEX volumes': defi.DexVolumes,
  },
  Blockchain: {
    Gas: blockchain.GasPrices,
    'Layer 2': blockchain.Layer2,
    'Token unlocks': blockchain.TokenUnlocks,
  },
  Portfolio: { Portfolio },
  Live: { Prices: streaming.LivePrices, News: streaming.LiveNews },
};

function App() {
  const [page, setPage] = useState('News');
  return (
    <main>
      <nav>
        {Object.keys(PAGES).map((name) => (
          <button key={name} onClick={() => setPage(name)} disabled={name === page}>
            {name}
          </button>
        ))}
      </nav>
      {Object.entries(PAGES[page]).map(([title, Example]) => (
        <section key={page + title}>
          <h2>{title}</h2>
          <Example />
        </section>
      ))}
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
