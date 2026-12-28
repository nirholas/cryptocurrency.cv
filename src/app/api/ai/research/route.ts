/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * AI Research Agent API
 * 
 * Deep-dive research on any crypto topic.
 * 
 * GET /api/ai/research?topic=Bitcoin
 * GET /api/ai/research?topic=Solana&mode=quick
 * GET /api/ai/research?compare=BTC,ETH
 * GET /api/ai/research?contrarian=true
 */

import { after, type NextRequest, NextResponse } from 'next/server';
import { getLatestNews, isSyntheticArticle, type NewsArticle } from '@/lib/crypto-news';
import { getTopCoins } from '@/lib/market-data';
import {
  generateResearchReport,
  generateQuickTake,
  compareAssets,
  findContrarianOpportunities,
  type QuickTake,
  type ResearchReport,
} from '@/lib/ai-research-agent';
import {
  answerWithin,
  articleText,
  assetsIn,
  headlineThemes,
  headlineTone,
  HEURISTIC_CONFIDENCE_CAP,
  mean,
  newsWithinBudget,
  rankAssets,
  ROUTE_BUDGET_MS,
  settleWithin,
  toneLabel,
} from '@/lib/ai-provider';

// Node.js, not edge: each edge route bundles its own copy of the caches and of
// the provider cooldowns, so none of them would learn from the others.
export const runtime = 'nodejs';
export const revalidate = 60; // 1 minute — fresh analysis

/** Articles searched for the topic. */
const POOL_ARTICLES = 200;
/** Prices are optional context, so a slow market provider must not use up the route's budget. */
const PRICE_WAIT_MS = 2_500;

// Topic patterns, on whole words: "ada" must not match "Canada".
const TOPIC_PATTERNS: Record<string, RegExp> = {
  'bitcoin': /\b(?:bitcoin|btc)\b/i,
  'ethereum': /\b(?:ethereum|eth|ether)\b/i,
  'solana': /\b(?:solana|sol)\b/i,
  'xrp': /\b(?:xrp|ripple)\b/i,
  'cardano': /\b(?:cardano|ada)\b/i,
  'polygon': /\b(?:polygon|matic)\b/i,
  'avalanche': /\b(?:avalanche|avax)\b/i,
  'chainlink': /\bchainlink\b/i,
  'defi': /\b(?:defi|decentralized finance)\b/i,
  'nft': /\b(?:nfts?|non.?fungible)\b/i,
  'etf': /\betfs?\b/i,
  'layer2': /\b(?:layer.?2s?|l2s?|rollups?)\b/i,
  'ai': /\b(?:ai|artificial intelligence)\b/i,
};

/** Tickers people use for the topics above. */
const TOPIC_ALIASES: Record<string, string> = {
  btc: 'bitcoin',
  eth: 'ethereum',
  sol: 'solana',
  ripple: 'xrp',
  ada: 'cardano',
  matic: 'polygon',
  avax: 'avalanche',
  link: 'chainlink',
};

function topicPattern(topic: string): RegExp {
  const name = topic.trim().toLowerCase();
  const known = TOPIC_ALIASES[name] ?? name;
  if (Object.hasOwn(TOPIC_PATTERNS, known)) return TOPIC_PATTERNS[known];
  return new RegExp(topic.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
}

const DISCLAIMER =
  'Counted from recent headlines without AI analysis. For informational purposes only. Not financial advice. Always do your own research.';

const toneOf = (article: NewsArticle) => headlineTone(articleText(article));
const round = (value: number) => Math.round(value * 100) / 100;
const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** 0 to the heuristic cap, as the 0-1 fraction these responses use: more headlines that agree, more confidence. */
function confidenceFrom(articles: NewsArticle[]): number {
  const coverage = Math.min(1, articles.length / 10);
  return round((HEURISTIC_CONFIDENCE_CAP / 100) * coverage * Math.min(1, 0.3 + Math.abs(mean(articles.map(toneOf)))));
}

// The four functions below answer from the headlines when no AI provider does.

function headlineReport(topic: string, articles: NewsArticle[]): ResearchReport {
  const toned = articles.map((article) => ({ article, tone: toneOf(article) }));
  const titles = (label: string) =>
    toned
      .filter((t) => toneLabel(t.tone) === label)
      .sort((a, b) => Math.abs(b.tone) - Math.abs(a.tone))
      .map((t) => t.article.title);
  const positive = titles('bullish');
  const negative = titles('bearish');
  const neutral = articles.length - positive.length - negative.length;
  const themes = headlineThemes(articles, 1).slice(0, 5).map((t) => t.name);
  const verdict = articles.length < 3 ? 'uncertain' : toneLabel(mean(toned.map((t) => t.tone)));
  const confidence = confidenceFrom(articles);
  const count = (n: number, kind: string) => `${n} of ${articles.length} recent headlines ${n === 1 ? 'is' : 'are'} ${kind}.`;

  return {
    topic,
    executiveSummary: `${articles.length} recent articles mention ${topic}: ${positive.length} positive, ${negative.length} negative and ${neutral} neutral by headline wording.${
      themes.length > 0 ? ` Main themes: ${themes.slice(0, 3).join(', ')}.` : ''
    }`,
    newsAnalysis: {
      totalArticles: articles.length,
      sentimentBreakdown: {
        bullish: percent(positive.length, articles.length),
        bearish: percent(negative.length, articles.length),
        neutral: percent(neutral, articles.length),
      },
      keyThemes: themes,
      recentDevelopments: toned.slice(0, 5).map(({ article, tone }) => ({
        date: article.pubDate,
        event: article.title,
        significance: Math.abs(tone) >= 0.6 ? 'high' : Math.abs(tone) > 0.1 ? 'medium' : 'low',
      })),
    },
    investmentThesis: {
      bullCase: { summary: count(positive.length, 'positive'), arguments: positive.slice(0, 3), confidence },
      bearCase: { summary: count(negative.length, 'negative'), arguments: negative.slice(0, 3), confidence },
      verdict,
    },
    risks: [],
    opportunities: [],
    openQuestions: [],
    sources: [...new Set(articles.map((a) => a.source))],
    generatedAt: new Date().toISOString(),
    confidence,
    disclaimer: DISCLAIMER,
  };
}

function headlineQuickTake(topic: string, articles: NewsArticle[]): QuickTake {
  const sentiment = toneLabel(mean(articles.map(toneOf)));
  const themes = headlineThemes(articles, 1);
  return {
    topic,
    oneLineSummary: `${articles.length} recent headlines on ${topic}, ${sentiment} on balance.`,
    sentiment,
    confidence: confidenceFrom(articles),
    keyPoint: articles[0].title,
    watchFor: themes[0]?.name ?? 'No theme stands out',
    generatedAt: new Date().toISOString(),
  };
}

function headlineComparison(assets: Array<{ name: string; articles: NewsArticle[] }>) {
  const [first, second] = assets.map(({ name, articles }) => {
    const tone = mean(articles.map(toneOf));
    return {
      name,
      count: articles.length,
      tone,
      analysis: { sentiment: toneLabel(tone), strength: Math.round((tone + 1) * 50), keyNarrative: articles[0].title },
    };
  });
  const gap = first.tone - second.tone;
  const winner = gap === 0 ? (first.count >= second.count ? first : second) : gap > 0 ? first : second;
  return {
    comparison: {
      winner: winner.name,
      reasoning: `Headline wording scores ${round(first.tone)} for ${first.name} (${first.count} articles) and ${round(second.tone)} for ${second.name} (${second.count} articles), on a scale from -1 to 1.`,
      confidence: round((Math.min(1, Math.abs(gap)) * HEURISTIC_CONFIDENCE_CAP) / 100),
    },
    asset1Analysis: first.analysis,
    asset2Analysis: second.analysis,
    generatedAt: new Date().toISOString(),
  };
}

function headlineContrarian(articles: NewsArticle[], marketSentiment: 'fearful' | 'neutral' | 'greedy') {
  const marketTone = marketSentiment === 'fearful' ? -1 : marketSentiment === 'greedy' ? 1 : Math.sign(mean(articles.map(toneOf)));
  const opportunities = rankAssets(articles)
    .map(({ ticker, mentions }) => ({
      ticker,
      mentions,
      tone: mean(articles.filter((a) => assetsIn(articleText(a)).includes(ticker)).map(toneOf)),
    }))
    .filter((a) => a.mentions >= 2 && Math.abs(a.tone) > 0.1 && Math.sign(a.tone) === -marketTone)
    .slice(0, 5)
    .map((a) => ({
      asset: a.ticker,
      contraPerspective: `Coverage of ${a.ticker} is ${toneLabel(a.tone)} while the market reads ${marketTone > 0 ? 'positive' : 'negative'}.`,
      reasoning: `${a.mentions} recent headlines, average tone ${round(a.tone)} on a scale from -1 to 1.`,
      risk: 'Headline wording is a weak signal and says nothing about price or liquidity.',
      confidence: round((Math.min(1, Math.abs(a.tone)) * HEURISTIC_CONFIDENCE_CAP) / 100),
    }));
  return {
    opportunities,
    marketContext: `Market sentiment is ${marketSentiment}. Counted from ${articles.length} recent headlines without AI analysis.`,
    generatedAt: new Date().toISOString(),
  };
}

export async function GET(request: NextRequest) {
  const deadline = Date.now() + ROUTE_BUDGET_MS;
  const searchParams = request.nextUrl.searchParams;
  const topic = searchParams.get('topic');
  const mode = searchParams.get('mode'); // 'quick' for quick take
  const compare = searchParams.get('compare'); // 'BTC,ETH'
  const contrarian = searchParams.get('contrarian') === 'true';

  /** The AI's answer, or `fallback` marked as such when none arrives in time. */
  const answer = async <T>(key: string, produce: () => Promise<T>, fallback: () => T) => {
    const outcome = await answerWithin(`research:${key.toLowerCase()}`, deadline, produce, (work) => after(() => work));
    return {
      value: outcome.value ?? fallback(),
      marker: outcome.reason ? { _fallback: 'heuristic', degradedReason: outcome.reason } : {},
    };
  };

  try {
    // Fetch news and market data in parallel
    const [newsData, priceData] = await Promise.all([
      newsWithinBudget(
        () => getLatestNews(50, undefined, { perPage: POOL_ARTICLES }),
        () => getLatestNews(50, undefined, { perPage: POOL_ARTICLES, homepageOnly: true }),
      ),
      settleWithin(getTopCoins(50), PRICE_WAIT_MS).then((coins) => coins ?? [], () => []),
    ]);
    const articles = newsData.articles.filter((a) => !isSyntheticArticle(a));

    // Contrarian opportunities mode
    if (contrarian) {
      // Determine market sentiment from fear & greed or price action
      const btc = priceData.find(c => c.symbol.toLowerCase() === 'btc');
      const marketSentiment: 'fearful' | 'neutral' | 'greedy' = 
        btc && btc.price_change_percentage_24h < -5 ? 'fearful' :
        btc && btc.price_change_percentage_24h > 5 ? 'greedy' : 'neutral';

      const { value, marker } = await answer(
        `contrarian:${marketSentiment}`,
        () => findContrarianOpportunities(articles.map(a => a.title), marketSentiment),
        () => headlineContrarian(articles, marketSentiment),
      );

      return NextResponse.json({
        success: true,
        ...value,
        ...marker,
      });
    }

    // Compare mode
    if (compare) {
      const [asset1Name, asset2Name] = compare.split(',').map(s => s.trim());
      if (!asset1Name || !asset2Name) {
        return NextResponse.json(
          { error: 'compare parameter must be in format "BTC,ETH"' },
          { status: 400 }
        );
      }

      const about = (name: string) => {
        const pattern = topicPattern(name);
        return articles.filter(a => pattern.test(articleText(a)));
      };
      const asset1Articles = about(asset1Name);
      const asset2Articles = about(asset2Name);

      if (asset1Articles.length === 0 || asset2Articles.length === 0) {
        return NextResponse.json({
          success: false,
          error: 'Not enough news found for one or both assets',
          asset1Count: asset1Articles.length,
          asset2Count: asset2Articles.length,
        });
      }

      const { value, marker } = await answer<Awaited<ReturnType<typeof compareAssets>>>(
        `compare:${asset1Name},${asset2Name}`,
        () => compareAssets(
          { name: asset1Name, headlines: asset1Articles.map(a => a.title) },
          { name: asset2Name, headlines: asset2Articles.map(a => a.title) }
        ),
        () => headlineComparison([
          { name: asset1Name, articles: asset1Articles },
          { name: asset2Name, articles: asset2Articles },
        ]),
      );

      return NextResponse.json({
        success: true,
        ...value,
        ...marker,
      });
    }

    // Topic research mode
    if (!topic) {
      return NextResponse.json({
        error: 'topic parameter is required',
        examples: [
          '/api/ai/research?topic=Bitcoin',
          '/api/ai/research?topic=DeFi&mode=quick',
          '/api/ai/research?compare=BTC,ETH',
          '/api/ai/research?contrarian=true',
        ],
        availableTopics: Object.keys(TOPIC_PATTERNS),
      }, { status: 400 });
    }

    // Find relevant headlines
    const pattern = topicPattern(topic);
    const relevantArticles = articles.filter(a => pattern.test(articleText(a)));

    if (relevantArticles.length === 0) {
      return NextResponse.json({
        success: false,
        error: `No recent news found for "${topic}"`,
        suggestion: 'Try a broader topic or one from the available list',
        availableTopics: Object.keys(TOPIC_PATTERNS),
      });
    }

    const headlines = relevantArticles.map(a => a.title);

    // Get price data if available
    const coin = priceData.find(c => 
      pattern.test(c.name) || pattern.test(c.symbol)
    );

    const additionalContext = coin ? {
      priceData: {
        price: coin.current_price,
        change24h: coin.price_change_percentage_24h || 0,
        change7d: coin.price_change_percentage_7d_in_currency || 0,
      },
      marketCap: coin.market_cap,
      volume: coin.total_volume,
    } : undefined;

    // Quick take mode
    if (mode === 'quick') {
      const { value: quickTake, marker } = await answer(
        `quick:${topic}`,
        () => generateQuickTake(topic, headlines),
        () => headlineQuickTake(topic, relevantArticles),
      );
      return NextResponse.json({
        success: true,
        quickTake,
        articlesAnalyzed: relevantArticles.length,
        ...marker,
      });
    }

    // Full research report
    const { value: report, marker } = await answer(
      `report:${topic}`,
      () => generateResearchReport(topic, headlines, additionalContext),
      () => headlineReport(topic, relevantArticles),
    );

    return NextResponse.json({
      success: true,
      report,
      articlesAnalyzed: relevantArticles.length,
      ...marker,
    });
  } catch (error) {
    console.error('Research API error:', error);
    return NextResponse.json(
      { error: 'Failed to generate research', details: process.env.NODE_ENV === 'development' ? String(error) : 'Internal server error' },
      { status: 500 }
    );
  }
}
