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
 * Narrative Tracker API
 * 
 * Tracks crypto narratives through their lifecycle:
 * - Emerging: New narratives gaining traction
 * - Active: Currently driving market attention
 * - Declining: Fading narratives
 * 
 * GET /api/ai/narratives
 * GET /api/ai/narratives?predict=bitcoin-etf
 */

import { after, type NextRequest, NextResponse } from 'next/server';
import { getLatestNews, isSyntheticArticle, type NewsArticle } from '@/lib/crypto-news';
import {
  detectNarratives,
  predictNarrativeTrajectory,
  identifyMarketCycle,
  type Narrative,
  type NarrativeAnalysis,
} from '@/lib/narrative-tracker';
import {
  answerWithin,
  articleText,
  headlineThemes,
  headlineTone,
  HEURISTIC_CONFIDENCE_CAP,
  newsWithinBudget,
  ROUTE_BUDGET_MS,
  toneLabel,
  type HeadlineTheme,
} from '@/lib/ai-provider';

// Node.js, not edge: each edge route bundles its own copy of the caches and of
// the provider cooldowns, so none of them would learn from the others.
export const runtime = 'nodejs';
export const revalidate = 300; // 5 minutes

const NEWS_ARTICLES = 100;

// In-memory narrative history (replace with DB in production)
const narrativeHistory: Narrative[] = [];

const round = (value: number) => Math.round(value * 100) / 100;

function lifecycleOf(theme: HeadlineTheme, strength: number): Narrative['lifecycle'] {
  if (theme.velocity > 0.3) return theme.articles.length <= 3 ? 'emerging' : 'growing';
  if (theme.velocity < -0.3) return 'declining';
  return strength >= 70 ? 'peak' : 'growing';
}

/**
 * Narratives read from the headlines alone, for when no AI provider answers:
 * known market themes, their share of coverage, how that share is changing and
 * the tone of their headlines.
 */
function headlineNarratives(articles: NewsArticle[]): NarrativeAnalysis {
  const themes = headlineThemes(articles);
  const mostCovered = themes[0]?.articles.length ?? 1;
  const narratives = themes.map((theme): Narrative => {
    const strength = Math.round((theme.articles.length / mostCovered) * 100);
    const dates = theme.articles.map((a) => a.pubDate).sort((a, b) => Date.parse(a) - Date.parse(b));
    return {
      id: theme.id,
      name: theme.name,
      aliases: [],
      description: theme.description,
      lifecycle: lifecycleOf(theme, strength),
      strength,
      velocity: round(theme.velocity),
      sentiment: round(theme.tone),
      firstSeen: dates[0],
      lastSeen: dates[dates.length - 1],
      relatedCoins: theme.assets.slice(0, 5),
      keyEvents: theme.articles.slice(0, 3).map((a) => {
        const tone = toneLabel(headlineTone(articleText(a)));
        return {
          date: a.pubDate,
          event: a.title,
          impact: tone === 'bullish' ? 'positive' : tone === 'bearish' ? 'negative' : 'neutral',
        };
      }),
    };
  });
  const top = narratives.slice(0, 3).map((n) => n.name);
  return {
    activeNarratives: narratives.filter((n) => n.lifecycle === 'growing' || n.lifecycle === 'peak'),
    emergingNarratives: narratives.filter((n) => n.lifecycle === 'emerging'),
    decliningNarratives: narratives.filter((n) => n.lifecycle === 'declining'),
    historicalPatterns: [],
    marketContext: `Counted from ${articles.length} recent headlines without AI analysis. ${
      top.length > 0 ? `Most covered: ${top.join(', ')}.` : 'No theme stands out.'
    }`,
    generatedAt: new Date().toISOString(),
  };
}

/** A trajectory from the narrative's own coverage trend, for when no AI provider answers. */
function trendPrediction(narrative: Narrative) {
  const direction = narrative.velocity > 0.1 ? 'rising' : narrative.velocity < -0.1 ? 'fading' : 'steady';
  return {
    prediction: `Coverage of ${narrative.name} is ${direction}. This extends the current headline trend and is not an AI forecast.`,
    confidence: round((Math.min(1, Math.abs(narrative.velocity)) * HEURISTIC_CONFIDENCE_CAP) / 100),
    timeToNextPhase: 'unknown',
    priceImplication: `Headline tone is ${toneLabel(narrative.sentiment)}${
      narrative.relatedCoins.length > 0 ? ` for ${narrative.relatedCoins.join(', ')}` : ''
    }.`,
    historicalComparison: 'Not available without AI analysis.',
  };
}

export async function GET(request: NextRequest) {
  const deadline = Date.now() + ROUTE_BUDGET_MS;
  const predictNarrative = request.nextUrl.searchParams.get('predict');
  const keepAlive = (work: Promise<void>) => after(() => work);

  try {
    const data = await newsWithinBudget(
      () => getLatestNews(50, undefined, { perPage: NEWS_ARTICLES }),
      () => getLatestNews(50, undefined, { perPage: NEWS_ARTICLES, homepageOnly: true }),
    );
    const articles = data.articles.filter((a) => !isSyntheticArticle(a));
    const headlines = articles.map((a) => a.title);

    // If predicting specific narrative
    if (predictNarrative) {
      const wanted = predictNarrative.toLowerCase();
      const fromHeadlines = headlineNarratives(articles);
      const known = [
        ...narrativeHistory,
        ...fromHeadlines.activeNarratives,
        ...fromHeadlines.emergingNarratives,
        ...fromHeadlines.decliningNarratives,
      ];
      const narrative = known.find((n) => n.id === predictNarrative || n.name.toLowerCase().includes(wanted));

      if (!narrative) {
        return NextResponse.json({
          success: false,
          error: `Narrative "${predictNarrative}" not found`,
          availableNarratives: [...new Map(known.map((n) => [n.id, { id: n.id, name: n.name }])).values()],
        });
      }

      const relevantHeadlines = headlines.filter((h) => h.toLowerCase().includes(wanted));
      const outcome = await answerWithin(
        `narrative-prediction:${narrative.id}`,
        deadline,
        () => predictNarrativeTrajectory(narrative, relevantHeadlines),
        keepAlive,
      );

      return NextResponse.json({
        success: true,
        narrative: {
          id: narrative.id,
          name: narrative.name,
          currentPhase: narrative.lifecycle,
          strength: narrative.strength,
        },
        prediction: outcome.value ?? trendPrediction(narrative),
        ...(outcome.reason && { _fallback: 'heuristic', degradedReason: outcome.reason }),
        generatedAt: new Date().toISOString(),
      });
    }

    // Detect all narratives
    const outcome = await answerWithin(
      'narratives',
      deadline,
      () => detectNarratives(headlines, narrativeHistory),
      keepAlive,
    );
    const analysis = outcome.value ?? headlineNarratives(articles);

    // Update history
    for (const narrative of [...analysis.activeNarratives, ...analysis.emergingNarratives]) {
      const existing = narrativeHistory.findIndex((n) => n.id === narrative.id);
      if (existing >= 0) {
        narrativeHistory[existing] = narrative;
      } else {
        narrativeHistory.push(narrative);
      }
    }

    // Identify market cycle
    const marketCycle = identifyMarketCycle([
      ...analysis.activeNarratives,
      ...analysis.emergingNarratives,
      ...analysis.decliningNarratives,
    ]);

    return NextResponse.json({
      success: true,
      ...analysis,
      marketCycle,
      headlinesAnalyzed: headlines.length,
      ...(outcome.reason && { _fallback: 'heuristic', degradedReason: outcome.reason }),
    });
  } catch (error) {
    console.error('Narratives API error:', error);
    return NextResponse.json(
      { error: 'Failed to analyze narratives', details: process.env.NODE_ENV === 'development' ? String(error) : 'Internal server error' },
      { status: 500 }
    );
  }
}
