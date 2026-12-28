/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import * as vscode from "vscode";

const API_BASE = "https://cryptocurrency.cv";
const REQUEST_TIMEOUT_MS = 30_000;
const SOURCE_FOOTER =
  "\n\n---\n*Source: [cryptocurrency.cv](https://cryptocurrency.cv)*";

// ---------------------------------------------------------------------------
// API response types (only the fields used here)
// ---------------------------------------------------------------------------

interface NewsArticle {
  title: string;
  link: string;
  source: string;
  description?: string | null;
  pubDate?: string;
  timeAgo?: string;
  sentiment?: string | null;
}

/** GET /api/news, /api/breaking and /api/search */
interface NewsResponse {
  articles: NewsArticle[];
  total?: number;
  totalCount?: number;
  fetchedAt?: string;
  /** Set when an anonymous answer was cut short. */
  limited?: boolean;
  maxResults?: number;
}

/** One entry of GET /api/prices, which is keyed by CoinGecko id. */
interface PriceEntry {
  usd: number;
  usd_market_cap?: number;
  usd_24h_vol?: number;
  usd_24h_change?: number;
}

/** GET /api/market/search */
interface CoinSearchResponse {
  coins: {
    id: string;
    name: string;
    symbol: string;
    market_cap_rank: number | null;
  }[];
}

/** GET /api/market/coins */
interface TopCoinsResponse {
  coins: {
    symbol: string;
    name: string;
    current_price: number;
    price_change_percentage_24h: number | null;
  }[];
}

/** GET /api/gas */
interface GasResponse {
  slow: number;
  standard: number;
  fast: number;
  baseFee?: number;
  low?: { usd: number | null };
  medium?: { usd: number | null };
  high?: { usd: number | null };
  lastUpdated?: string;
}

/** GET /api/fear-greed */
interface FearGreedResponse {
  current: { value: number; valueClassification: string };
  trend?: { direction: string; change7d: number; change30d: number };
  /** `weight` is a percentage, 0 to 100. */
  breakdown?: Record<string, { value: number; weight: number }>;
  lastUpdated?: string;
}

/** GET /api/glossary */
interface GlossaryResponse {
  terms: { term: string; definition: string; category: string }[];
}

interface SentimentArticle {
  title: string;
  link: string;
  source: string;
  sentiment: string;
  reasoning: string;
  impactLevel: string;
  timeHorizon: string;
  affectedAssets: string[];
}

/** GET /api/sentiment. `score` runs from -100 to 100. */
interface SentimentResponse {
  articles: SentimentArticle[];
  market: {
    overall: string;
    score: number;
    confidence: number;
    summary: string;
    keyDrivers: string[];
  };
  distribution?: Record<string, number>;
  meta?: { articlesAnalyzed: number; method: string };
}

/** GET /api/ai/explain */
interface ExplainResponse {
  success: boolean;
  message?: string;
  explanation?: {
    whyTrending: string;
    background: string;
    keyEvents?: { event: string; date?: string; significance: string }[];
    marketImplications: string;
    sentiment: string;
    priceContext?: string;
    whatToWatch?: string[];
    relatedTopics?: string[];
  };
  articleCount?: number;
  recentHeadlines?: string[];
}

interface ResearchCase {
  summary: string;
  arguments: string[];
  priceTarget?: string;
}

/** GET /api/ai/research */
interface ResearchResponse {
  success: boolean;
  error?: string;
  report?: {
    executiveSummary: string;
    newsAnalysis?: {
      sentimentBreakdown: { bullish: number; bearish: number; neutral: number };
      keyThemes: string[];
      recentDevelopments: { date: string; event: string }[];
    };
    investmentThesis?: {
      bullCase: ResearchCase;
      bearCase: ResearchCase;
      verdict: string;
    };
    risks?: { risk: string; severity: string; mitigation?: string }[];
    opportunities?: { opportunity: string; timeframe?: string }[];
    openQuestions?: string[];
    disclaimer?: string;
  };
  articlesAnalyzed?: number;
}

// ---------------------------------------------------------------------------
// Settings and API access
// ---------------------------------------------------------------------------

function getSettings() {
  const config = vscode.workspace.getConfiguration("crypto");
  const limit = Math.round(Number(config.get("defaultLimit")) || 10);
  return {
    apiUrl: (config.get<string>("apiUrl") || API_BASE).replace(
      /\/+$|\/api\/*$/,
      "",
    ),
    apiKey: (config.get<string>("apiKey") || "").trim(),
    limit: Math.min(Math.max(limit, 1), 50),
    showSentiment: config.get<boolean>("showSentiment") ?? true,
  };
}

/** A request the API refused, with a message that can be shown as it is. */
class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }

  /** Rate limit, payment or key problem: another request would fail the same way. */
  get isAccessProblem(): boolean {
    return [401, 402, 403, 429].includes(this.status);
  }
}

function describeFailure(
  status: number,
  body: Record<string, unknown>,
  retryAfter: string | null,
): string {
  const seconds = Number(body.retryAfter ?? retryAfter);
  const wait =
    seconds > 0
      ? ` Try again in ${seconds < 90 ? `${Math.ceil(seconds)} seconds` : `${Math.ceil(seconds / 60)} minutes`}.`
      : "";
  const detail = String(body.message ?? body.error ?? "").replace(/\.$/, "");
  switch (status) {
    case 429:
      return `The API rate limit for this connection is used up.${wait} An API key (setting \`crypto.apiKey\`) raises the limit.`;
    case 402:
      return "This endpoint needs an API key or a pay-per-request payment. Set `crypto.apiKey` to use it here.";
    case 401:
    case 403:
      return `The API refused the request: ${detail || "access denied"}.${wait}`;
    default:
      return `The API answered with status ${status}${detail ? ` (${detail})` : ""}.${wait}`;
  }
}

async function fetchAPI<T>(
  path: string,
  params: Record<string, string | number> = {},
  token?: vscode.CancellationToken,
): Promise<T> {
  const { apiUrl, apiKey } = getSettings();
  const url = new URL(`${apiUrl}${path}`);
  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, String(value));
  }

  const controller = new AbortController();
  if (token?.isCancellationRequested) controller.abort();
  const cancellation = token?.onCancellationRequested(() => controller.abort());
  const timer = setTimeout(
    () => controller.abort(new Error("The API did not answer in time.")),
    REQUEST_TIMEOUT_MS,
  );

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(apiKey && { "X-API-Key": apiKey }),
      },
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      throw new ApiError(
        response.status,
        describeFailure(
          response.status,
          body ?? {},
          response.headers.get("retry-after"),
        ),
      );
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
    cancellation?.dispose();
  }
}

/**
 * The coin a user means by an id, ticker or name ("bitcoin", "btc", "Bitcoin").
 * Several coins can share a ticker, so exact matches are ranked by market cap.
 */
async function resolveCoin(
  query: string,
  token: vscode.CancellationToken,
): Promise<{ id: string; name: string; symbol: string }> {
  const wanted = query.trim().replace(/^\$/, "").toLowerCase();
  const asTyped = {
    id: wanted.replace(/\s+/g, "-"),
    name: query.trim(),
    symbol: wanted.toUpperCase(),
  };
  try {
    const { coins } = await fetchAPI<CoinSearchResponse>(
      "/api/market/search",
      { q: wanted },
      token,
    );
    const rank = (coin: { market_cap_rank: number | null }) =>
      coin.market_cap_rank ?? Infinity;
    const exact = (coins ?? [])
      .filter((coin) =>
        [coin.id, coin.symbol, coin.name].some(
          (value) => value.toLowerCase() === wanted,
        ),
      )
      .sort((a, b) => rank(a) - rank(b));
    return exact[0] ?? coins?.[0] ?? asTyped;
  } catch (error) {
    if (error instanceof ApiError && !error.isAccessProblem) return asTyped;
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/** Feed text on one line, with Markdown and HTML syntax escaped. */
function plain(text: string | null | undefined, maxLength = Infinity): string {
  const line = (text ?? "").replace(/\s+/g, " ").trim();
  const cut =
    line.length > maxLength ? `${line.slice(0, maxLength).trimEnd()}…` : line;
  return cut.replace(/[\\`*_[\]<>|~]/g, "\\$&");
}

function link(label: string, url: string): string {
  return /^https?:\/\//i.test(url)
    ? `[${label}](${url.replace(/[()\s]/g, encodeURIComponent)})`
    : label;
}

function formatUsd(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    ...(Math.abs(value) >= 1 || value === 0
      ? { maximumFractionDigits: 2 }
      : { maximumSignificantDigits: 4 }),
  });
}

function formatLargeUsd(value: number | null | undefined): string {
  if (!value) return "—";
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 2,
  });
}

function formatChange(percent: number | null | undefined): string {
  if (percent == null || !Number.isFinite(percent)) return "—";
  const arrow = percent > 0 ? "📈 +" : percent < 0 ? "📉 " : "➡️ ";
  return `${arrow}${percent.toFixed(2)}%`;
}

function formatGwei(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", { maximumSignificantDigits: 3 });
}

const signed = (value: number) => `${value > 0 ? "+" : ""}${value}`;

function timeAgo(article: NewsArticle): string {
  if (article.timeAgo) return article.timeAgo;
  const minutes = Math.round(
    (Date.now() - Date.parse(article.pubDate ?? "")) / 60_000,
  );
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 60) return `${Math.max(minutes, 1)}m ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)}h ago`;
  return `${Math.round(minutes / 1440)}d ago`;
}

function sentimentEmoji(sentiment: string | null | undefined): string {
  switch (sentiment) {
    case "very_bullish":
      return "🟢🟢";
    case "bullish":
    case "positive":
      return "🟢";
    case "bearish":
    case "negative":
      return "🔴";
    case "very_bearish":
      return "🔴🔴";
    default:
      return "⚪";
  }
}

function sentimentLabel(sentiment: string): string {
  return sentiment.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatArticles(articles: NewsArticle[]): string {
  const { showSentiment } = getSettings();
  return articles
    .map((article, i) => {
      // Only some answers carry a sentiment; none is shown when it is unknown.
      const mood =
        showSentiment && article.sentiment
          ? `${sentimentEmoji(article.sentiment)} `
          : "";
      const description = article.description
        ? `\n   > ${plain(article.description, 140)}\n`
        : "";
      const byline = [plain(article.source), timeAgo(article)]
        .filter(Boolean)
        .join(" • ");
      return `${i + 1}. ${mood}**${plain(article.title)}**${description}\n   📰 ${byline} • ${link("Read more", article.link)}`;
    })
    .join("\n\n");
}

/** Says so when an anonymous request returned fewer articles than asked for. */
function anonymousCapNote(data: NewsResponse): string {
  return data.limited
    ? `\n\n*Requests without an API key return up to ${data.maxResults ?? 3} articles here. Set \`crypto.apiKey\` for more.*`
    : "";
}

function fearGreedEmoji(value: number): string {
  if (value < 25) return "😱";
  if (value < 45) return "😨";
  if (value <= 55) return "😐";
  if (value <= 75) return "😀";
  return "🤑";
}

function fearGreedBar(value: number): string {
  const filled = Math.min(Math.max(Math.round(value / 5), 0), 20);
  return `\`${"█".repeat(filled)}${"░".repeat(20 - filled)}\` ${value}/100`;
}

function trendArrow(direction: string): string {
  if (direction === "improving") return "⬆️";
  if (direction === "worsening") return "⬇️";
  return "➡️";
}

function bulletList(items: string[] | undefined): string {
  return (items ?? []).map((item) => `- ${plain(item)}\n`).join("");
}

// ---------------------------------------------------------------------------
// Command handlers
// ---------------------------------------------------------------------------

type Handler = (
  query: string,
  stream: vscode.ChatResponseStream,
  token: vscode.CancellationToken,
) => Promise<void>;

const handleNews: Handler = async (_query, stream, token) => {
  stream.markdown("📰 **Latest Crypto News**\n\n");
  stream.progress("Fetching latest news…");

  const data = await fetchAPI<NewsResponse>(
    "/api/news",
    { limit: getSettings().limit },
    token,
  );
  const articles = data.articles ?? [];
  stream.markdown(
    articles.length > 0
      ? formatArticles(articles) + anonymousCapNote(data)
      : "*No articles found.*",
  );
};

const handleBreaking: Handler = async (_query, stream, token) => {
  stream.markdown("🚨 **Breaking Crypto News**\n\n");
  stream.progress("Fetching breaking news…");

  const data = await fetchAPI<NewsResponse>(
    "/api/breaking",
    { limit: getSettings().limit },
    token,
  );
  const articles = data.articles ?? [];
  stream.markdown(
    articles.length > 0
      ? formatArticles(articles)
      : "*No breaking news in the last two hours. Try `/news` for the latest headlines.*",
  );
};

const handlePrice: Handler = async (query, stream, token) => {
  // "/price btc, eth" asks for several coins; anonymous requests get three.
  const wanted = query
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 3);
  if (wanted.length === 0) wanted.push("bitcoin");

  stream.progress(`Looking up ${wanted.join(", ")}…`);
  const coins = await Promise.all(wanted.map((q) => resolveCoin(q, token)));
  const prices = await fetchAPI<Record<string, PriceEntry | undefined>>(
    "/api/prices",
    { coins: [...new Set(coins.map((coin) => coin.id))].join(",") },
    token,
  );

  const rows: string[] = [];
  const missing: string[] = [];
  coins.forEach((coin, i) => {
    const price = prices[coin.id];
    if (typeof price?.usd !== "number") {
      missing.push(wanted[i]!);
      return;
    }
    rows.push(
      `| ${plain(coin.name)} (${plain(coin.symbol.toUpperCase())}) | ${formatUsd(price.usd)} | ${formatChange(price.usd_24h_change)} | ${formatLargeUsd(price.usd_market_cap)} | ${formatLargeUsd(price.usd_24h_vol)} |\n`,
    );
  });

  if (rows.length > 0) {
    stream.markdown(
      `💰 **Prices**\n\n| Coin | Price | 24h Change | Market Cap | Volume (24h) |\n|------|-------|------------|------------|--------------|\n${rows.join("")}\n`,
    );
  }
  if (missing.length > 0) {
    stream.markdown(
      `*No price found for "${plain(missing.join('", "'))}". Try the coin's full name, for example \`/price solana\`.*`,
    );
  }
};

const handleMarket: Handler = async (_query, stream, token) => {
  stream.markdown("📊 **Market Overview**\n\n");
  stream.progress("Loading market data…");

  // Each section stands alone: one that fails must not hide the others.
  const [fearGreed, sentiment, top] = await Promise.allSettled([
    fetchAPI<FearGreedResponse>("/api/fear-greed", { days: 30 }, token),
    fetchAPI<SentimentResponse>("/api/sentiment", {}, token),
    fetchAPI<TopCoinsResponse>("/api/market/coins", { type: "top", limit: 5 }, token),
  ]);
  if (
    fearGreed.status === "rejected" &&
    sentiment.status === "rejected" &&
    top.status === "rejected"
  ) {
    throw top.reason;
  }

  if (fearGreed.status === "fulfilled" && fearGreed.value.current) {
    const { current, trend } = fearGreed.value;
    stream.markdown(
      `### Fear & Greed Index\n\n${fearGreedEmoji(current.value)} **${current.value}** — ${current.valueClassification}\n\n${fearGreedBar(current.value)}\n\n`,
    );
    if (trend) {
      stream.markdown(
        `${trendArrow(trend.direction)} 7d change: ${signed(trend.change7d)} · 30d change: ${signed(trend.change30d)}\n\n`,
      );
    }
  }

  if (sentiment.status === "fulfilled" && sentiment.value.market) {
    const { market } = sentiment.value;
    stream.markdown(
      `### News Sentiment\n\n${sentimentEmoji(market.overall)} **${sentimentLabel(market.overall)}** (score ${signed(market.score)}, from -100 to 100)\n\n> ${plain(market.summary)}\n\n`,
    );
  }

  if (top.status === "fulfilled" && top.value.coins?.length) {
    const rows = top.value.coins.map(
      (coin) =>
        `| ${plain(coin.name)} (${plain(coin.symbol.toUpperCase())}) | ${formatUsd(coin.current_price)} | ${formatChange(coin.price_change_percentage_24h)} |\n`,
    );
    stream.markdown(
      `### Top Coins\n\n| Coin | Price | 24h |\n|------|-------|-----|\n${rows.join("")}`,
    );
  }

  const failures = [fearGreed, sentiment, top].filter(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (failures.length > 0) {
    stream.markdown(
      `\n\n*Part of this overview is missing. ${(failures[0]!.reason as Error).message}*`,
    );
  }
};

const handleSentiment: Handler = async (query, stream, token) => {
  if (!query) {
    stream.markdown(
      "⚠️ Please provide a coin, e.g. `/sentiment BTC` or `/sentiment ethereum`",
    );
    return;
  }

  stream.progress(`Analyzing sentiment for ${query}…`);
  // The endpoint matches ticker symbols, so "ethereum" has to become "ETH".
  const isTicker = /^\$?[A-Z0-9]{2,5}$/.test(query);
  const asset = (
    isTicker ? query : (await resolveCoin(query, token)).symbol
  )
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase()
    .slice(0, 15);
  if (!asset) {
    stream.markdown(`*"${plain(query)}" is not a coin or ticker symbol.*`);
    return;
  }

  const data = await fetchAPI<SentimentResponse>(
    "/api/sentiment",
    { asset, limit: 50 },
    token,
  );

  stream.markdown(`🧠 **Sentiment Analysis: ${asset}**\n\n`);

  if (data.market) {
    const { market } = data;
    stream.markdown(
      `### Overall Market Mood\n\n${sentimentEmoji(market.overall)} **${sentimentLabel(market.overall)}** (score ${signed(market.score)}, from -100 to 100; confidence ${market.confidence}%)\n\n> ${plain(market.summary)}\n\n`,
    );
    if (market.keyDrivers?.length) {
      stream.markdown(
        `**Key drivers:**\n\n${bulletList(market.keyDrivers)}\n`,
      );
    }
  }

  const articles = data.articles ?? [];
  if (articles.length === 0) {
    stream.markdown(`*No recent article names ${asset}.*`);
    return;
  }

  if (data.distribution) {
    const rows = [
      "very_bullish",
      "bullish",
      "neutral",
      "bearish",
      "very_bearish",
    ]
      .filter((label) => data.distribution![label])
      .map(
        (label) =>
          `| ${sentimentEmoji(label)} ${sentimentLabel(label)} | ${data.distribution![label]} |\n`,
      );
    stream.markdown(
      `### ${asset} Headlines (${articles.length})\n\n| Sentiment | Count |\n|-----------|-------|\n${rows.join("")}\n`,
    );
  }

  const isHighImpact = (a: SentimentArticle) => a.impactLevel === "high";
  const ordered = [
    ...articles.filter(isHighImpact),
    ...articles.filter((a) => !isHighImpact(a)),
  ];
  for (const article of ordered.slice(0, 8)) {
    const impact = isHighImpact(article) ? " `HIGH IMPACT`" : "";
    stream.markdown(
      `- ${sentimentEmoji(article.sentiment)}${impact} **${plain(article.title)}** — ${plain(article.reasoning, 200)} ${link("Read", article.link)}\n`,
    );
  }
  if (ordered.length > 8) {
    stream.markdown(`\n*…and ${ordered.length - 8} more.*\n`);
  }
  if (data.meta?.method === "keyword") {
    stream.markdown(
      "\n*AI analysis was unavailable, so this is a keyword reading of the headlines.*",
    );
  }
};

const handleSearch: Handler = async (query, stream, token) => {
  if (!query) {
    stream.markdown(
      "⚠️ Please provide a search term, e.g. `/search bitcoin ETF`",
    );
    return;
  }

  stream.markdown(`🔍 **Search: "${plain(query, 100)}"**\n\n`);
  stream.progress("Searching…");

  const data = await fetchAPI<NewsResponse>(
    "/api/search",
    { q: query.slice(0, 500), limit: getSettings().limit },
    token,
  );
  const articles = data.articles ?? [];
  if (articles.length === 0) {
    stream.markdown("*No recent articles match. Try fewer or broader words.*");
    return;
  }
  const total = data.total ?? data.totalCount ?? articles.length;
  stream.markdown(
    `Showing **${articles.length}** of **${total}** results:\n\n${formatArticles(articles)}`,
  );
};

const handleGas: Handler = async (_query, stream, token) => {
  stream.markdown("⛽ **Ethereum Gas Prices**\n\n");
  stream.progress("Fetching gas prices…");

  const gas = await fetchAPI<GasResponse>("/api/gas", {}, token);
  stream.markdown(
    "| Speed | Gwei | Est. transfer cost |\n|-------|------|--------------------|\n" +
      `| 🐢 Slow | ${formatGwei(gas.slow)} | ${formatUsd(gas.low?.usd)} |\n` +
      `| 🚶 Standard | ${formatGwei(gas.standard)} | ${formatUsd(gas.medium?.usd)} |\n` +
      `| 🚀 Fast | ${formatGwei(gas.fast)} | ${formatUsd(gas.high?.usd)} |\n\n`,
  );
  if (gas.baseFee != null) {
    stream.markdown(`**Base fee:** ${formatGwei(gas.baseFee)} gwei\n`);
  }
};

const handleFearGreed: Handler = async (_query, stream, token) => {
  stream.markdown("😱 **Fear & Greed Index**\n\n");
  stream.progress("Fetching index…");

  // `days` also bounds the 30-day trend, so it must be at least 30.
  const data = await fetchAPI<FearGreedResponse>(
    "/api/fear-greed",
    { days: 30 },
    token,
  );
  if (!data.current) {
    stream.markdown("*The index is not available right now.*");
    return;
  }

  const { value, valueClassification } = data.current;
  stream.markdown(
    `**Current:** ${fearGreedEmoji(value)} **${value}** — ${valueClassification}\n\n${fearGreedBar(value)}\n\n`,
  );
  if (data.trend) {
    const { direction, change7d, change30d } = data.trend;
    stream.markdown(
      `**Trend:** ${trendArrow(direction)} ${direction}\n\n- 7-day change: ${signed(change7d)}\n- 30-day change: ${signed(change30d)}\n\n`,
    );
  }
  if (data.breakdown) {
    const rows = Object.entries(data.breakdown).map(
      ([factor, { value: score, weight }]) =>
        `| ${sentimentLabel(factor.replace(/([A-Z])/g, " $1").toLowerCase())} | ${score} | ${weight}% |\n`,
    );
    stream.markdown(
      `### Breakdown\n\n| Factor | Value | Weight |\n|--------|-------|--------|\n${rows.join("")}\n`,
    );
  }
  if (data.lastUpdated) {
    stream.markdown(`*Updated: ${data.lastUpdated}*`);
  }
};

const handleExplain: Handler = async (topic, stream, token) => {
  if (!topic) {
    stream.markdown(
      "⚠️ Please provide a topic to explain, e.g. `/explain Bitcoin` or `/explain DeFi`",
    );
    return;
  }

  stream.markdown(`💡 **Why is "${plain(topic, 100)}" trending?**\n\n`);
  stream.progress(`Researching "${topic}"…`);

  try {
    const data = await fetchAPI<ExplainResponse>(
      "/api/ai/explain",
      { topic, includePrice: "true" },
      token,
    );
    if (data.success && data.explanation) {
      const ex = data.explanation;
      stream.markdown(`${plain(ex.whyTrending)}\n\n`);
      if (ex.background) {
        stream.markdown(`### Background\n\n${plain(ex.background)}\n\n`);
      }
      if (ex.keyEvents?.length) {
        const events = ex.keyEvents.map(
          ({ event, date, significance }) =>
            `- ${date ? `${plain(date)}: ` : ""}**${plain(event)}** — ${plain(significance)}\n`,
        );
        stream.markdown(`### Key Events\n\n${events.join("")}\n`);
      }
      if (ex.marketImplications) {
        stream.markdown(
          `### Market Implications\n\n${plain(ex.marketImplications)}\n\n`,
        );
      }
      if (ex.priceContext) {
        stream.markdown(`**Price:** ${plain(ex.priceContext)}\n\n`);
      }
      if (ex.whatToWatch?.length) {
        stream.markdown(
          `### What to Watch\n\n${bulletList(ex.whatToWatch)}\n`,
        );
      }
      if (data.recentHeadlines?.length) {
        stream.markdown(
          `### Recent Headlines\n\n${bulletList(data.recentHeadlines)}\n`,
        );
      }
      if (data.articleCount) {
        stream.markdown(
          `*Based on ${data.articleCount} recent articles. AI-generated.*`,
        );
      }
      return;
    }
    stream.markdown(`*${plain(data.message ?? "No recent news on this topic.")}*\n\n`);
  } catch (error) {
    if (!(error instanceof ApiError) || error.isAccessProblem) throw error;
    stream.markdown("*AI explanations are not available right now.*\n\n");
  }

  stream.progress("Looking in the glossary…");
  const { terms } = await fetchAPI<GlossaryResponse>(
    "/api/glossary",
    { term: topic, limit: 3 },
    token,
  );
  if (!terms?.length) {
    stream.markdown(
      `The glossary has no entry for it either. Try \`/search ${plain(topic, 100)}\`.`,
    );
    return;
  }
  // The best match comes first; the rest only mention the topic.
  const wanted = topic.toLowerCase();
  const own = terms.filter(({ term }) => term.toLowerCase().includes(wanted));
  if (own.length === 0) stream.markdown("Related glossary entries:\n\n");
  for (const entry of own.length > 0 ? own : terms) {
    stream.markdown(
      `### 📖 ${plain(entry.term)}\n\n${plain(entry.definition)}\n\n**Category:** ${plain(entry.category)}\n\n`,
    );
  }
};

const handleResearch: Handler = async (topic, stream, token) => {
  if (!topic) {
    stream.markdown(
      "⚠️ Please provide a topic, e.g. `/research Bitcoin` or `/research Solana`",
    );
    return;
  }

  stream.markdown(`🔬 **Research Report: ${plain(topic, 100)}**\n\n`);
  stream.progress(`Researching "${topic}"… (this may take a moment)`);

  const data = await fetchAPI<ResearchResponse>(
    "/api/ai/research",
    { topic },
    token,
  );
  const report = data.report;
  if (!data.success || !report) {
    stream.markdown(
      `*${plain(data.error ?? "No report could be written for this topic")}. Try a broader topic, such as Bitcoin, DeFi or ETF.*`,
    );
    return;
  }

  const thesis = report.investmentThesis;
  if (thesis) {
    stream.markdown(
      `**Verdict:** ${sentimentEmoji(thesis.verdict)} ${sentimentLabel(thesis.verdict)}\n\n`,
    );
  }
  stream.markdown(
    `### Executive Summary\n\n${plain(report.executiveSummary)}\n\n`,
  );

  const news = report.newsAnalysis;
  if (news) {
    const { bullish, bearish, neutral } = news.sentimentBreakdown;
    stream.markdown(
      `### News\n\n🟢 ${bullish}% bullish · 🔴 ${bearish}% bearish · ⚪ ${neutral}% neutral\n\n`,
    );
    if (news.keyThemes?.length) {
      stream.markdown(
        `**Themes:** ${news.keyThemes.map((theme) => plain(theme)).join(", ")}\n\n`,
      );
    }
    stream.markdown(
      `${bulletList(news.recentDevelopments?.map(({ event }) => event))}\n`,
    );
  }

  for (const [title, side] of [
    ["🟢 Bull Case", thesis?.bullCase],
    ["🔴 Bear Case", thesis?.bearCase],
  ] as const) {
    if (!side) continue;
    stream.markdown(
      `### ${title}\n\n${plain(side.summary)}\n\n${bulletList(side.arguments)}\n`,
    );
  }

  if (report.opportunities?.length) {
    stream.markdown(
      `### Opportunities\n\n${bulletList(
        report.opportunities.map(({ opportunity, timeframe }) =>
          timeframe ? `${opportunity} (${timeframe})` : opportunity,
        ),
      )}\n`,
    );
  }
  if (report.risks?.length) {
    stream.markdown(
      `### Risks\n\n${bulletList(
        report.risks.map(
          ({ risk, severity, mitigation }) =>
            `${risk} (${severity} severity)${mitigation ? `. ${mitigation}` : ""}`,
        ),
      )}\n`,
    );
  }
  if (report.openQuestions?.length) {
    stream.markdown(
      `### Open Questions\n\n${bulletList(report.openQuestions)}\n`,
    );
  }
  if (data.articlesAnalyzed) {
    stream.markdown(`*Based on ${data.articlesAnalyzed} recent articles.*\n\n`);
  }
  stream.markdown(
    `*${plain(report.disclaimer ?? "For informational purposes only. Not financial advice.")}*`,
  );
};

const HANDLERS: Record<string, Handler> = {
  breaking: handleBreaking,
  news: handleNews,
  price: handlePrice,
  market: handleMarket,
  sentiment: handleSentiment,
  search: handleSearch,
  gas: handleGas,
  "fear-greed": handleFearGreed,
  explain: handleExplain,
  research: handleResearch,
};

const HELP = `👋 **Welcome to @crypto!**

| Command | Description |
|---------|-------------|
| \`/breaking\` | News from the last two hours |
| \`/news\` | Latest crypto news headlines |
| \`/price <coin>\` | Current price (e.g. \`/price bitcoin\` or \`/price btc, eth\`) |
| \`/market\` | Market overview with prices & Fear/Greed |
| \`/sentiment <coin>\` | News sentiment (e.g. \`/sentiment BTC\`) |
| \`/search <query>\` | Search news articles |
| \`/gas\` | Ethereum gas prices |
| \`/fear-greed\` | Fear & Greed Index |
| \`/explain <topic>\` | Why is a topic trending? |
| \`/research <topic>\` | Research report on a topic |

Or just type a question to search the news for it.
`;

// ---------------------------------------------------------------------------
// Chat participant
// ---------------------------------------------------------------------------

const chatHandler: vscode.ChatRequestHandler = async (
  request,
  _context,
  stream,
  token,
): Promise<vscode.ChatResult> => {
  const query = request.prompt.trim();
  // Plain text without a command is treated as a news search.
  const command = request.command ?? (query ? "search" : "help");
  const handler = HANDLERS[command];

  if (!handler) {
    stream.markdown(HELP);
    return { metadata: { command: "help" } };
  }
  try {
    await handler(query, stream, token);
    stream.markdown(SOURCE_FOOTER);
    return { metadata: { command } };
  } catch (error) {
    if (token.isCancellationRequested) return { metadata: { command } };
    const message =
      error instanceof ApiError
        ? error.message
        : `Could not reach the API: ${error instanceof Error ? error.message : String(error)}`;
    // VS Code shows errorDetails below whatever was already streamed.
    return { errorDetails: { message }, metadata: { command } };
  }
};

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
}

function dashboardHtml(body: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <style>
    body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 20px; }
    section { background: var(--vscode-editorWidget-background); border-radius: 8px; padding: 4px 16px 12px; margin: 12px 0; }
    td { padding: 2px 16px 2px 0; }
    a { color: var(--vscode-textLink-foreground); }
  </style>
</head>
<body>
  <h1>Crypto Dashboard</h1>
  ${body}
  <p>Use <code>@crypto</code> in Copilot Chat for more, or run <strong>Crypto: Refresh Crypto Data</strong> to reload this page.</p>
</body>
</html>`;
}

async function loadDashboard(): Promise<string> {
  const section = async (title: string, load: () => Promise<string>) => {
    const content = await load().catch(
      (error: Error) => `<p>${escapeHtml(error.message)}</p>`,
    );
    return `<section><h2>${title}</h2>${content}</section>`;
  };
  const sections = await Promise.all([
    section("Fear &amp; Greed Index", async () => {
      const { current } = await fetchAPI<FearGreedResponse>("/api/fear-greed");
      return `<p><strong>${current.value}</strong> ${escapeHtml(current.valueClassification)}</p>`;
    }),
    section("Top coins", async () => {
      const { coins } = await fetchAPI<TopCoinsResponse>("/api/market/coins", {
        type: "top",
        limit: 10,
      });
      const rows = coins.map(
        (coin) =>
          `<tr><td>${escapeHtml(coin.name)}</td><td>${formatUsd(coin.current_price)}</td><td>${formatChange(coin.price_change_percentage_24h)}</td></tr>`,
      );
      return `<table>${rows.join("")}</table>`;
    }),
    section("Latest news", async () => {
      const { articles } = await fetchAPI<NewsResponse>("/api/news", {
        limit: getSettings().limit,
      });
      const items = articles.map(
        (a) =>
          `<li><a href="${escapeHtml(a.link)}">${escapeHtml(a.title)}</a> (${escapeHtml(a.source)}, ${escapeHtml(timeAgo(a))})</li>`,
      );
      return `<ul>${items.join("")}</ul>`;
    }),
  ]);
  return dashboardHtml(sections.join("\n"));
}

// ---------------------------------------------------------------------------
// Extension lifecycle
// ---------------------------------------------------------------------------

export function activate(context: vscode.ExtensionContext) {
  const participant = vscode.chat.createChatParticipant(
    "crypto-news.crypto",
    chatHandler,
  );
  participant.iconPath = vscode.Uri.joinPath(
    context.extensionUri,
    "media",
    "icon.png",
  );

  let panel: vscode.WebviewPanel | undefined;
  /** Opens the dashboard, or reloads it when it is already open. */
  const showDashboard = async () => {
    if (!panel) {
      panel = vscode.window.createWebviewPanel(
        "cryptoDashboard",
        "Crypto Dashboard",
        vscode.ViewColumn.One,
      );
      panel.onDidDispose(() => (panel = undefined));
      panel.webview.html = dashboardHtml("<p>Loading…</p>");
    } else {
      panel.reveal();
    }
    const html = await loadDashboard();
    if (panel) panel.webview.html = html;
  };

  context.subscriptions.push(
    participant,
    vscode.commands.registerCommand("crypto.openDashboard", showDashboard),
    vscode.commands.registerCommand("crypto.refresh", showDashboard),
  );
}

export function deactivate() {}
