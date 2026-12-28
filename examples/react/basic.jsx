/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/** Latest news, search, trending topics and news sentiment. */

import { useState } from 'react';

import { Result, useApi } from './use-api.jsx';

export function ArticleList({ articles }) {
  if (articles.length === 0) return <p>No articles</p>;
  return (
    <ul>
      {articles.map((article) => (
        <li key={article.link}>
          <a href={article.link} target="_blank" rel="noopener noreferrer">
            {article.title}
          </a>
          <br />
          <small>
            {article.source} {article.timeAgo}
          </small>
        </li>
      ))}
    </ul>
  );
}

/** At most 3 articles without a key. */
export function LatestNews({ category }) {
  const query = category ? `&category=${encodeURIComponent(category)}` : '';
  const news = useApi(`/api/news?limit=3${query}`, { refreshMs: 5 * 60_000 });
  return <Result result={news}>{(data) => <ArticleList articles={data.articles} />}</Result>;
}

export function NewsSearch() {
  const [query, setQuery] = useState('');
  const results = useApi(query ? `/api/search?q=${encodeURIComponent(query)}&limit=10` : null);

  function submit(event) {
    event.preventDefault();
    setQuery(new FormData(event.target).get('q').trim());
  }

  return (
    <div>
      <form onSubmit={submit}>
        <input name="q" aria-label="Search the news" placeholder="ethereum etf" />
        <button>Search</button>
      </form>
      {query && (
        <Result result={results}>{(data) => <ArticleList articles={data.articles} />}</Result>
      )}
    </div>
  );
}

export function TrendingTopics({ hours = 24 }) {
  const trending = useApi(`/api/trending?limit=10&hours=${hours}`);
  return (
    <Result result={trending}>
      {(data) => (
        <ol>
          {data.trending.map((topic) => (
            <li key={topic.topic}>
              {topic.topic}: {topic.count} mentions, {topic.sentiment}
            </li>
          ))}
        </ol>
      )}
    </Result>
  );
}

/** How many recent articles about a ticker read as bullish, neutral or bearish. */
export function NewsSentiment({ ticker = 'BTC' }) {
  const sentiment = useApi(`/api/sentiment?asset=${ticker}`);
  return (
    <Result result={sentiment}>
      {({ distribution: d }) => (
        <p>
          {ticker}: {d.very_bullish + d.bullish} bullish, {d.neutral} neutral,{' '}
          {d.bearish + d.very_bearish} bearish
        </p>
      )}
    </Result>
  );
}
