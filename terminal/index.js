#!/usr/bin/env node

/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */


/**
 * 🆓 Free Crypto News - Terminal Dashboard
 * 
 * Crypto news, prices, sentiment and trending topics in your terminal.
 *
 * Usage:
 *   node index.js
 *   node index.js --watch
 *   node index.js --ticker BTC
 *
 * CRYPTO_NEWS_API_KEY (optional) is sent as X-API-Key.
 */

import blessed from 'blessed';
import contrib from 'blessed-contrib';
import chalk from 'chalk';
import gradient from 'gradient-string';
import figlet from 'figlet';
import { program } from 'commander';
import EventSource from 'eventsource';

const API_BASE = 'https://cryptocurrency.cv/api';

// Parse CLI arguments
program
  .name('crypto-news')
  .description('Real-time crypto news dashboard in your terminal')
  .version('1.0.0')
  .option('-w, --watch', 'Enable real-time updates via SSE')
  .option('-t, --ticker <symbol>', 'Only news and sentiment about one coin (BTC, ETH, etc.)')
  .option('-l, --limit <number>', 'Number of articles', '20')
  .option('-s, --source <source>', 'Filter by source')
  .option('--minimal', 'Minimal mode - just headlines')
  .parse();

const options = program.opts();

// Colors
const colors = {
  bullish: chalk.green,
  bearish: chalk.red,
  neutral: chalk.gray,
  source: chalk.cyan,
  time: chalk.dim,
  title: chalk.white.bold,
};

const headers = process.env.CRYPTO_NEWS_API_KEY ? { 'X-API-Key': process.env.CRYPTO_NEWS_API_KEY } : {};

// Fetch data from API
async function get(path) {
  const response = await fetch(`${API_BASE}${path}`, { headers });
  if (response.status === 429) throw new Error('Rate limit reached, try again later');
  if (!response.ok) throw new Error(`${path.split('?')[0]} answered ${response.status}`);
  return response.json();
}

async function fetchNews() {
  if (options.ticker) {
    const params = new URLSearchParams({ q: options.ticker, type: 'news', limit: options.limit });
    return get(`/search?${params}`);
  }
  const params = new URLSearchParams({ limit: options.limit });
  if (options.source) params.set('source', options.source);
  return get(`/news?${params}`);
}

const fetchSentiment = () =>
  get(options.ticker ? `/sentiment?asset=${encodeURIComponent(options.ticker)}` : '/sentiment');
const fetchFearGreed = async () => (await get('/fear-greed?days=1')).current;
const fetchTrending = async () => (await get('/trending?limit=5')).trending;
const fetchPrices = async () => (await get('/market/coins?limit=5')).coins;

// Minimal mode - just print headlines
async function runMinimal() {
  console.log(gradient.pastel.multiline(figlet.textSync('Crypto News', { horizontalLayout: 'full' })));
  console.log();
  
  const { articles } = await fetchNews();
  
  articles.forEach((article, i) => {
    console.log(chalk.dim(`${String(i + 1).padStart(2, '0')}.`) + ` ${colors.title(article.title)}`);
    console.log(`    ${colors.source(article.source)} • ${colors.time(article.timeAgo)}`);
    console.log();
  });
  
  process.exit(0);
}

// Full dashboard mode
async function runDashboard() {
  // Create screen
  const screen = blessed.screen({
    smartCSR: true,
    title: 'Free Crypto News Dashboard',
  });

  // Create grid layout
  const grid = new contrib.grid({ rows: 12, cols: 12, screen });

  // Header
  grid.set(0, 0, 1, 12, blessed.box, {
    content: gradient.cristal(' 🆓 FREE CRYPTO NEWS ') + chalk.dim(' | Press q to quit | r to refresh'),
    style: { fg: 'white' },
  });

  // News list (main area)
  const newsList = grid.set(1, 0, 8, 8, contrib.log, {
    label: ' 📰 Latest News ',
    border: { type: 'line', fg: 'cyan' },
    style: { border: { fg: 'cyan' } },
    scrollable: true,
    scrollbar: { ch: ' ', track: { bg: 'gray' }, style: { inverse: true } },
  });

  // Fear & Greed Gauge
  const fearGreedGauge = grid.set(1, 8, 2, 4, contrib.gauge, {
    label: ' 😱 Fear & Greed ',
    border: { type: 'line', fg: 'yellow' },
    style: { border: { fg: 'yellow' } },
    stroke: 'green',
    fill: 'white',
  });

  // Trending topics
  const trendingBox = grid.set(3, 8, 3, 4, blessed.list, {
    label: ' 🔥 Trending ',
    border: { type: 'line', fg: 'magenta' },
    style: { 
      border: { fg: 'magenta' },
      selected: { bg: 'magenta' },
    },
    items: ['Loading...'],
  });

  // Prices sparkline
  const pricesTable = grid.set(6, 8, 3, 4, contrib.table, {
    label: ' 💰 Prices ',
    border: { type: 'line', fg: 'green' },
    style: { border: { fg: 'green' } },
    columnWidth: [8, 12, 8],
    columnSpacing: 1,
  });

  // Sentiment donut
  const sentimentDonut = grid.set(9, 0, 3, 4, contrib.donut, {
    label: ' 📊 Market Sentiment ',
    border: { type: 'line', fg: 'blue' },
    style: { border: { fg: 'blue' } },
    radius: 8,
    arcWidth: 3,
  });

  // Sources breakdown
  const sourcesBar = grid.set(9, 4, 3, 4, contrib.bar, {
    label: ' 📡 Sources ',
    border: { type: 'line', fg: 'cyan' },
    style: { border: { fg: 'cyan' } },
    barWidth: 6,
    barSpacing: 2,
    xOffset: 0,
    maxHeight: 9,
  });

  // Status/footer
  const statusBox = grid.set(9, 8, 3, 4, blessed.box, {
    label: ' ℹ️ Status ',
    border: { type: 'line', fg: 'gray' },
    style: { border: { fg: 'gray' } },
    content: 'Initializing...',
  });

  // Update functions
  async function updateNews() {
    try {
      const { articles } = await fetchNews();
      newsList.logLines = [];
      articles.forEach((article) => {
        newsList.log(chalk.white.bold(article.title));
        newsList.log(`  ${chalk.cyan(article.source)} • ${chalk.dim(article.timeAgo)}`);
        newsList.log('');
      });
      showSources(articles);
    } catch (e) {
      newsList.log(chalk.red(`Error: ${e.message}`));
    }
  }

  async function updateFearGreed() {
    try {
      const { value, valueClassification } = await fetchFearGreed();
      fearGreedGauge.setLabel(` 😱 Fear & Greed: ${value} (${valueClassification}) `);
      const stroke = value < 25 ? 'red' : value < 50 ? 'yellow' : value < 75 ? 'green' : 'cyan';
      fearGreedGauge.setOptions({ stroke });
      fearGreedGauge.setPercent(value);
    } catch {
      fearGreedGauge.setLabel(' 😱 Fear & Greed: no data ');
    }
  }

  async function updateTrending() {
    try {
      const topics = await fetchTrending();
      trendingBox.setItems(topics.length ? topics.map((t) => `${t.topic} (${t.count})`) : ['No data']);
    } catch {
      trendingBox.setItems(['Error loading']);
    }
  }

  async function updatePrices() {
    try {
      const coins = await fetchPrices();
      pricesTable.setData({
        headers: ['Coin', 'Price', '24h'],
        data: coins.map((coin) => [
          coin.symbol.toUpperCase(),
          `$${coin.current_price.toLocaleString()}`,
          `${(coin.price_change_percentage_24h ?? 0).toFixed(1)}%`,
        ]),
      });
    } catch {
      pricesTable.setLabel(' 💰 Prices: no data ');
    }
  }

  async function updateSentiment() {
    try {
      const { distribution: d } = await fetchSentiment();
      const counts = [
        ['Bullish', d.very_bullish + d.bullish, 'green'],
        ['Neutral', d.neutral, 'yellow'],
        ['Bearish', d.very_bearish + d.bearish, 'red'],
      ];
      const total = counts.reduce((sum, [, count]) => sum + count, 0) || 1;
      sentimentDonut.setData(
        counts.map(([label, count, color]) => ({ label, percent: Math.round((count / total) * 100), color })),
      );
    } catch {
      sentimentDonut.setLabel(' 📊 Market Sentiment: no data ');
    }
  }

  function showSources(articles) {
    const counts = {};
    articles.forEach(({ sourceKey, source }) => {
      const key = sourceKey || source;
      counts[key] = (counts[key] || 0) + 1;
    });
    const top = Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    sourcesBar.setData({ titles: top.map(([name]) => name.slice(0, 6)), data: top.map(([, count]) => count) });
  }

  function updateStatus(message) {
    const now = new Date().toLocaleTimeString();
    statusBox.setContent([
      `Last update: ${now}`,
      '',
      message || 'Connected',
      '',
      options.watch ? '🔴 LIVE' : '⏸️ Static',
    ].join('\n'));
  }

  // Initial load
  async function initialLoad() {
    updateStatus('Loading...');
    screen.render();
    
    await Promise.all([
      updateNews(),
      updateFearGreed(),
      updateTrending(),
      updatePrices(),
      updateSentiment(),
    ]);
    
    updateStatus('Ready');
    screen.render();
  }

  // SSE for real-time updates
  function startSSE() {
    if (!options.watch) return;
    
    const es = new EventSource(`${API_BASE}/sse`);
    
    es.addEventListener('news', (event) => {
      const data = JSON.parse(event.data);
      updateNews();
      updateStatus(`New: ${data.articles?.[0]?.title?.slice(0, 30)}...`);
      screen.render();
    });
    
    es.addEventListener('breaking', (event) => {
      for (const article of JSON.parse(event.data).articles) {
        newsList.log(chalk.bgRed.white.bold(' 🚨 BREAKING '));
        newsList.log(chalk.white.bold(article.title));
        newsList.log(`  ${chalk.cyan(article.source)}`);
        newsList.log('');
      }
      screen.render();
    });
    
    es.onerror = () => {
      updateStatus('SSE disconnected, reconnecting...');
      screen.render();
    };
  }

  // Key bindings
  screen.key(['escape', 'q', 'C-c'], () => process.exit(0));
  screen.key(['r'], async () => {
    updateStatus('Refreshing...');
    screen.render();
    await initialLoad();
  });

  // Auto refresh every 5 minutes: 24 requests an hour of the 120 an address gets
  setInterval(async () => {
    if (!options.watch) {
      await updateNews();
      await updatePrices();
      updateStatus('Auto-refreshed');
      screen.render();
    }
  }, 300000);

  // Start
  await initialLoad();
  startSSE();
  screen.render();
}

// Main
async function main() {
  if (options.minimal) {
    await runMinimal();
  } else {
    await runDashboard();
  }
}

main().catch(console.error);
