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

import { type NextRequest, NextResponse } from 'next/server';
import { getLatestNews, type NewsArticle } from '@/lib/crypto-news';
import { getTopCoins, type TokenPrice } from '@/lib/market-data';
import { 
  generateResearchReport,
  generateQuickTake,
  compareAssets,
  findContrarianOpportunities,
  type QuickTake,
  type ResearchReport,
} from '@/lib/ai-research-agent';
import {
  aiOrFallback,
  contextLines,
  editorialArticles,
  isAIConfigured,
  remainingBudgetMs,
  settleWithin,
  type AIFallbackResult,
} from '@/lib/ai-provider';
import { aiNotConfiguredResponse } from '@/app/api/_utils';
import { keywordNarratives } from '@/lib/keyword-narratives';
import { keywordSentiment, type SentimentArticle } from '@/lib/news-sentiment';

export const runtime = 'edge';
export const revalidate = 60; // 1 minute — fresh analysis

// Topic patterns
const TOPIC_PATTERNS: Record<string, RegExp> = {
  'bitcoin': /bitcoin|btc/i,
  'ethereum': /ethereum|eth(?!er)/i,
  'solana': /solana|sol(?!id|ution)/i,
  'xrp': /xrp|ripple/i,
  'cardano': /cardano|ada/i,
  'polygon': /polygon|matic/i,
  'avalanche': /avalanche|avax/i,
  'chainlink': /chainlink|link/i,
  'defi': /defi|decentralized finance/i,
  'nft': /nft|non.?fungible/i,
  'etf': /etf/i,
  'layer2': /layer.?2|l2|rollup/i,
  'ai': /\bai\b|artificial intelligence/i,
};

/** Prices are a detail of the report; a slow price API must not use up its time. */
const PRICE_WAIT_MS = 2_000;

type Tone = 'bullish' | 'bearish' | 'neutral';
type Comparison = Awaited<ReturnType<typeof compareAssets>>;
type Contrarian = Awaited<ReturnType<typeof findContrarianOpportunities>>;

const NO_AI_NOTE = 'Computed from headline keywords while AI analysis is unavailable.';

function toneOf(label: SentimentArticle['sentiment']): Tone {
  return label.includes('bullish') ? 'bullish' : label.includes('bearish') ? 'bearish' : 'neutral';
}

/** Headline tone of a set of articles; confidence is 0-1 and never above the keyword cap. */
function readTone(articles: NewsArticle[]) {
  const { articles: readings, market } = keywordSentiment(articles);
  const byTone = (tone: Tone) =>
    readings.filter((r) => toneOf(r.sentiment) === tone).sort((a, b) => b.confidence - a.confidence);
  return {
    tone: toneOf(market.overall),
    score: market.score,
    confidence: market.confidence / 100,
    bullish: byTone('bullish'),
    bearish: byTone('bearish'),
    total: readings.length,
  };
}

function heuristicReport(topic: string, articles: NewsArticle[], coin: TokenPrice | undefined): ResearchReport {
  const reading = readTone(articles);
  const percent = (n: number) => Math.round((n / Math.max(1, reading.total)) * 100);
  const bullish = percent(reading.bullish.length);
  const bearish = percent(reading.bearish.length);
  const change = coin?.price_change_percentage_24h;
  const price = coin
    ? ` It trades at $${coin.current_price.toLocaleString('en-US')}${change != null ? ` (${change >= 0 ? '+' : ''}${change.toFixed(2)}% in 24 hours)` : ''}.`
    : '';
  const side = (tone: 'positive' | 'negative', items: SentimentArticle[]) => ({
    summary:
      items.length > 0
        ? `${items.length} of ${reading.total} recent articles read ${tone}.`
        : `No recent article reads ${tone}.`,
    arguments: items.slice(0, 4).map((a) => `${a.title} (${a.source})`),
    confidence: Math.min(0.4, items.length / Math.max(1, reading.total)),
  });
  return {
    topic,
    executiveSummary: `${reading.total} recent articles mention ${topic}: ${reading.bullish.length} read positive and ${reading.bearish.length} negative by keyword.${price} ${NO_AI_NOTE}`,
    newsAnalysis: {
      totalArticles: reading.total,
      sentimentBreakdown: { bullish, bearish, neutral: 100 - bullish - bearish },
      keyThemes: keywordNarratives(articles).slice(0, 5).map((n) => n.name),
      recentDevelopments: articles.slice(0, 5).map((a) => ({
        date: a.pubDate,
        event: a.title,
        significance: [...reading.bullish, ...reading.bearish].some((r) => r.link === a.link) ? 'medium' : 'low',
      })),
    },
    investmentThesis: {
      bullCase: side('positive', reading.bullish),
      bearCase: side('negative', reading.bearish),
      verdict: reading.tone === 'neutral' ? 'uncertain' : reading.tone,
    },
    // Judgements a keyword count cannot support are left empty, not invented.
    risks: [],
    opportunities: [],
    openQuestions: [],
    sources: [...new Set(articles.slice(0, 20).map((a) => a.source))],
    generatedAt: new Date().toISOString(),
    confidence: reading.confidence,
    disclaimer: 'Automated keyword summary of recent headlines for informational purposes only. Not financial advice. Always do your own research.',
  };
}

function heuristicQuickTake(topic: string, articles: NewsArticle[]): QuickTake {
  const reading = readTone(articles);
  const strongest = [...reading.bullish, ...reading.bearish].sort((a, b) => b.confidence - a.confidence)[0];
  return {
    topic,
    oneLineSummary: `${reading.total} recent articles on ${topic}, ${reading.tone} by headline keywords. ${NO_AI_NOTE}`,
    sentiment: reading.tone,
    confidence: reading.confidence,
    keyPoint: strongest?.title ?? articles[0].title,
    watchFor: articles.find((a) => a.title !== strongest?.title)?.title ?? 'New coverage',
    generatedAt: new Date().toISOString(),
  };
}

function heuristicComparison(
  a: { name: string; articles: NewsArticle[] },
  b: { name: string; articles: NewsArticle[] },
): Comparison {
  const [first, second] = [a, b].map(({ name, articles }) => ({ name, articles, reading: readTone(articles) }));
  const total = first.articles.length + second.articles.length;
  // Tone decides; coverage breaks a tie.
  const lead =
    first.reading.score - second.reading.score || first.articles.length - second.articles.length;
  const describe = ({ articles, reading }: typeof first) => ({
    sentiment: reading.tone,
    strength: Math.round((articles.length / total) * 100),
    keyNarrative: keywordNarratives(articles)[0]?.name ?? articles[0].title,
  });
  return {
    comparison: {
      winner: lead === 0 ? 'tie' : lead > 0 ? first.name : second.name,
      reasoning: `Headline tone ${first.reading.score} for ${first.name} (${first.articles.length} articles) and ${second.reading.score} for ${second.name} (${second.articles.length} articles), on a -100 to 100 scale. ${NO_AI_NOTE}`,
      confidence: Math.min(0.4, Math.abs(first.reading.score - second.reading.score) / 100),
    },
    asset1Analysis: describe(first),
    asset2Analysis: describe(second),
    generatedAt: new Date().toISOString(),
  };
}

/** Assets whose headlines run against the market mood (or, in a neutral market, lean clearly one way). */
function heuristicContrarian(articles: NewsArticle[], mood: 'fearful' | 'neutral' | 'greedy'): Contrarian {
  const byAsset = new Map<string, NewsArticle[]>();
  keywordSentiment(articles).articles.forEach((reading, i) => {
    for (const asset of reading.affectedAssets) byAsset.set(asset, [...(byAsset.get(asset) ?? []), articles[i]]);
  });
  const against = [...byAsset]
    .map(([asset, list]) => ({ asset, count: list.length, reading: readTone(list) }))
    .filter(({ count, reading }) =>
      count >= 2 && (mood === 'fearful' ? reading.score > 10 : mood === 'greedy' ? reading.score < -10 : Math.abs(reading.score) > 10),
    )
    .sort((x, y) => Math.abs(y.reading.score) - Math.abs(x.reading.score))
    .slice(0, 3);
  return {
    opportunities: against.map(({ asset, count, reading }) => ({
      asset,
      contraPerspective: `${asset} headlines read ${reading.tone} while the market is ${mood}.`,
      reasoning: `Tone ${reading.score} (-100 to 100) across ${count} recent articles. ${NO_AI_NOTE}`,
      risk: 'Headline keywords are a weak signal and say nothing about price or liquidity.',
      confidence: reading.confidence,
    })),
    marketContext: `Market mood is ${mood}, judged from Bitcoin's 24-hour move. ${NO_AI_NOTE}`,
    generatedAt: new Date().toISOString(),
  };
}

/** Response for either kind of answer: a heuristic one is flagged and cached briefly. */
function respond<T>(result: AIFallbackResult<T>, body: Record<string, unknown>): NextResponse {
  const heuristic = result.source === 'heuristic';
  return NextResponse.json(
    { success: true, ...body, ...(heuristic && { _fallback: 'heuristic', fallbackReason: result.reason }) },
    {
      headers: {
        'Cache-Control': heuristic
          ? 'public, s-maxage=60, stale-while-revalidate=120'
          : 'public, s-maxage=300, stale-while-revalidate=600',
      },
    },
  );
}

const keyPart = (text: string): string => text.trim().toLowerCase().replace(/\s+/g, ' ');

export async function GET(request: NextRequest) {
  if (!isAIConfigured()) {
    return aiNotConfiguredResponse();
  }

  const startedAt = Date.now();
  const searchParams = request.nextUrl.searchParams;
  const topic = searchParams.get('topic');
  const mode = searchParams.get('mode'); // 'quick' for quick take
  const compare = searchParams.get('compare'); // 'BTC,ETH'
  const contrarian = searchParams.get('contrarian') === 'true';

  try {
    // Fetch news and market data in parallel
    const [newsData, priceData] = await Promise.all([
      getLatestNews(150),
      settleWithin(getTopCoins(50), PRICE_WAIT_MS)
        .catch(() => null)
        .then((coins) => coins ?? []),
    ]);
    const allArticles = editorialArticles(newsData.articles);

    // Contrarian opportunities mode
    if (contrarian) {
      // Determine market sentiment from fear & greed or price action
      const btc = priceData.find(c => c.symbol.toLowerCase() === 'btc');
      const marketSentiment: 'fearful' | 'neutral' | 'greedy' = 
        btc && btc.price_change_percentage_24h < -5 ? 'fearful' :
        btc && btc.price_change_percentage_24h > 5 ? 'greedy' : 'neutral';

      const result = await aiOrFallback<Contrarian>({
        key: `ai-research:contrarian:${marketSentiment}`,
        budgetMs: remainingBudgetMs(startedAt),
        compute: () => findContrarianOpportunities(contextLines(allArticles), marketSentiment),
        fallback: () => heuristicContrarian(allArticles, marketSentiment),
      });

      return respond(result, { ...result.value });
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

      const pattern1 = TOPIC_PATTERNS[asset1Name.toLowerCase()] || new RegExp(asset1Name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const pattern2 = TOPIC_PATTERNS[asset2Name.toLowerCase()] || new RegExp(asset2Name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

      const asset1Articles = allArticles.filter(a => pattern1.test(a.title) || pattern1.test(a.description || ''));
      const asset2Articles = allArticles.filter(a => pattern2.test(a.title) || pattern2.test(a.description || ''));

      if (asset1Articles.length === 0 || asset2Articles.length === 0) {
        return NextResponse.json({
          success: false,
          error: 'Not enough news found for one or both assets',
          asset1Count: asset1Articles.length,
          asset2Count: asset2Articles.length,
        });
      }

      const result = await aiOrFallback<Comparison>({
        key: `ai-research:compare:${keyPart(asset1Name)}:${keyPart(asset2Name)}`,
        budgetMs: remainingBudgetMs(startedAt),
        compute: () =>
          compareAssets(
            { name: asset1Name, headlines: contextLines(asset1Articles) },
            { name: asset2Name, headlines: contextLines(asset2Articles) },
          ),
        fallback: () =>
          heuristicComparison(
            { name: asset1Name, articles: asset1Articles },
            { name: asset2Name, articles: asset2Articles },
          ),
      });

      return respond(result, { ...result.value });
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
    const pattern = TOPIC_PATTERNS[topic.toLowerCase()] || new RegExp(topic.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const relevantArticles = allArticles.filter(a => 
      pattern.test(a.title) || pattern.test(a.description || '')
    );

    if (relevantArticles.length === 0) {
      return NextResponse.json({
        success: false,
        error: `No recent news found for "${topic}"`,
        suggestion: 'Try a broader topic or one from the available list',
        availableTopics: Object.keys(TOPIC_PATTERNS),
      });
    }

    const headlines = contextLines(relevantArticles);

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
      const result = await aiOrFallback<QuickTake>({
        key: `ai-research:quick:${keyPart(topic)}`,
        budgetMs: remainingBudgetMs(startedAt),
        compute: () => generateQuickTake(topic, headlines),
        fallback: () => heuristicQuickTake(topic, relevantArticles),
      });
      return respond(result, { quickTake: result.value, articlesAnalyzed: relevantArticles.length });
    }

    // Full research report
    const result = await aiOrFallback<ResearchReport>({
      key: `ai-research:report:${keyPart(topic)}`,
      budgetMs: remainingBudgetMs(startedAt),
      compute: () => generateResearchReport(topic, headlines, additionalContext),
      fallback: () => heuristicReport(topic, relevantArticles, coin),
    });

    return respond(result, { report: result.value, articlesAnalyzed: relevantArticles.length });
  } catch (error) {
    console.error('Research API error:', error);
    return NextResponse.json(
      { error: 'Failed to generate research', details: process.env.NODE_ENV === 'development' ? String(error) : 'Internal server error' },
      { status: 500 }
    );
  }
}
