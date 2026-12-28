/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * AI daily digest generation, shared by `/api/digest` and the `/digest` page
 * so the page calls the generator in-process instead of fetching its own
 * public API route over HTTP.
 */

import { getLatestNews } from '@/lib/crypto-news';
import {
  answerWithin,
  articleText,
  type BudgetedAnswer,
  clip,
  firstSentence,
  type HeadlineArticle,
  headlineThemes,
  headlineTone,
  mean,
  newsWithinBudget,
  promptAIJson,
  assetsIn,
  rankAssets,
  ROUTE_BUDGET_MS,
  toneLabel,
} from '@/lib/ai-provider';

export type DigestPeriod = '6h' | '12h' | '24h';
export type DigestFormat = 'full' | 'brief' | 'newsletter';

export interface DigestSection {
  title: string;
  summary: string;
  articles: string[];
}

export interface DigestResponse {
  headline: string;
  tldr: string;
  marketSentiment: {
    overall: 'bullish' | 'bearish' | 'neutral' | 'mixed';
    reasoning: string;
  };
  sections: DigestSection[];
  mustRead: {
    title: string;
    source: string;
    why: string;
  }[];
  tickers: {
    symbol: string;
    mentions: number;
    sentiment: 'bullish' | 'bearish' | 'neutral';
  }[];
}

export interface DigestResult {
  digest: DigestResponse;
  meta: {
    period: string;
    format: string;
    articlesAnalyzed: number;
    generatedAt: string;
    /** Set when no AI answered in time and the digest was compiled from the headlines. */
    degradedReason?: BudgetedAnswer<unknown>['reason'];
  };
}

/** Thrown when the feed returned nothing to summarise. */
export class DigestNoArticlesError extends Error {
  constructor() {
    super('No articles available for digest');
    this.name = 'DigestNoArticlesError';
  }
}

const SYSTEM_PROMPT = `You are a crypto news editor creating a daily digest. Analyze the provided articles and create a structured summary.

Create a digest with:
1. headline: A catchy headline summarizing the day's biggest story
2. tldr: 2-3 sentence summary of what happened today
3. marketSentiment: Overall market mood with reasoning
4. sections: Group related news into 3-5 themed sections (e.g., "Bitcoin & ETFs", "DeFi Updates", "Regulatory News")
5. mustRead: Top 2-3 must-read articles with reasons why they matter
6. tickers: Most mentioned cryptocurrencies with sentiment

Respond with valid JSON matching this structure.`;

const PERIOD_HOURS: Record<string, number> = { '6h': 6, '12h': 12, '24h': 24 };

const FORMAT_INSTRUCTIONS: Record<string, string> = {
  full: 'Create a comprehensive digest with all sections.',
  brief: 'Create a brief digest with just headline, tldr, and top 3 tickers.',
  newsletter: 'Format for email newsletter - make it engaging and readable.',
};

const listed = (names: string[]): string => names.join(', ').replace(/, ([^,]*)$/, ' and $1');

/** The digest without an AI: themes, tone and assets counted from the articles themselves. */
export function headlineDigest(articles: HeadlineArticle[], format: string = 'full'): DigestResponse {
  const themes = headlineThemes(articles);
  const lead = themes[0]?.articles[0] ?? articles[0];
  const tone = mean(articles.map((article) => headlineTone(articleText(article))));
  const tones = articles.map((article) => toneLabel(headlineTone(articleText(article))));
  const count = (label: string) => tones.filter((t) => t === label).length;
  const overall = toneLabel(tone);
  const topThemes = themes.slice(0, 3).map((theme) => theme.name);

  return {
    headline: lead.title,
    tldr: [
      topThemes.length > 0 ? `Most covered: ${listed(topThemes)}.` : '',
      firstSentence(lead) ?? '',
    ]
      .filter(Boolean)
      .join(' ') || lead.title,
    marketSentiment: {
      overall: overall === 'neutral' && count('bullish') > 0 && count('bearish') > 0 ? 'mixed' : overall,
      reasoning: `Of ${articles.length} headlines, ${count('bullish')} read positive, ${count('bearish')} negative and ${count('neutral')} neutral.`,
    },
    sections:
      format === 'brief'
        ? []
        : themes.slice(0, 5).map((theme) => ({
            title: theme.name,
            summary: clip(
              theme.articles
                .slice(0, 2)
                .map((article) => firstSentence(article) ?? article.title)
                .join(' '),
              500,
            ),
            articles: theme.articles.slice(0, 5).map((article) => article.title),
          })),
    mustRead: (themes.length > 0 ? themes.slice(0, 3).map((theme) => ({ article: theme.articles[0], why: `Leads coverage of ${theme.name}` })) : [])
      .filter(({ article }, i, all) => all.findIndex((other) => other.article === article) === i)
      .map(({ article, why }) => ({ title: article.title, source: article.source, why })),
    tickers: rankAssets(articles)
      .slice(0, format === 'brief' ? 3 : 10)
      .map(({ ticker, mentions }) => ({
        symbol: ticker,
        mentions,
        sentiment: toneLabel(
          mean(articles.filter((a) => assetsIn(articleText(a)).includes(ticker)).map((a) => headlineTone(articleText(a)))),
        ),
      })),
  };
}

/**
 * Digest of the last `period`. Without an AI answer inside the route budget the
 * digest is compiled from the headlines and says so in `meta.degradedReason`;
 * the AI work carries on through `keepAlive` and serves the next caller.
 */
export async function generateDigest(
  period: string = '24h',
  format: string = 'full',
  keepAlive: (work: Promise<void>) => void = () => {},
): Promise<DigestResult> {
  const startedAt = Date.now();
  const hours = PERIOD_HOURS[period] || 24;
  const limit = Math.min(hours * 5, 100); // ~5 articles per hour

  const data = await newsWithinBudget(
    () => getLatestNews(limit),
    () => getLatestNews(limit, undefined, { homepageOnly: true }),
  );
  if (data.articles.length === 0) throw new DigestNoArticlesError();

  // Filter to articles within the time period
  const cutoff = new Date(startedAt - hours * 60 * 60 * 1000);
  const recentArticles = data.articles.filter((a) => new Date(a.pubDate) >= cutoff);
  const articlesForDigest = recentArticles.length > 0 ? recentArticles : data.articles.slice(0, 20);

  const articlesText = articlesForDigest
    .map((a) => `- [${a.source}] ${a.title}: ${a.description || 'No description'}`)
    .join('\n');

  const formatInstructions = FORMAT_INSTRUCTIONS[format] || FORMAT_INSTRUCTIONS.full;

  const userPrompt = `${formatInstructions}

Period: Last ${hours} hours
Total articles: ${articlesForDigest.length}

Articles:
${articlesText}`;

  const outcome = await answerWithin(
    `digest:${JSON.stringify([hours, format])}`,
    startedAt + ROUTE_BUDGET_MS,
    async () => {
      const digest = await promptAIJson<DigestResponse>(
        SYSTEM_PROMPT,
        userPrompt,
        { maxTokens: 3000, temperature: 0.5 },
        true,
      );
      if (!digest?.headline) throw new Error('AI digest response has no headline');
      return digest;
    },
    keepAlive,
  );

  return {
    digest: outcome.value ?? headlineDigest(articlesForDigest, format),
    meta: {
      period,
      format,
      articlesAnalyzed: articlesForDigest.length,
      generatedAt: new Date().toISOString(),
      ...(outcome.reason && { degradedReason: outcome.reason }),
    },
  };
}
