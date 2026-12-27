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

import { type NextRequest, NextResponse } from 'next/server';
import { getLatestNews, type NewsArticle } from '@/lib/crypto-news';
import { 
  detectNarratives, 
  predictNarrativeTrajectory,
  identifyMarketCycle,
  type Narrative,
  type NarrativeAnalysis,
} from '@/lib/narrative-tracker';
import { aiOrFallback, editorialArticles, isAIConfigured, plainText, remainingBudgetMs } from '@/lib/ai-provider';
import { aiNotConfiguredResponse } from '@/app/api/_utils';
import { keywordNarratives } from '@/lib/keyword-narratives';
import { keywordSentiment } from '@/lib/news-sentiment';

export const runtime = 'edge';
export const revalidate = 300; // 5 minutes

// In-memory narrative history (replace with DB in production)
const narrativeHistory: Narrative[] = [];

/** Headlines sent to the AI: enough to see themes, about 1,000 tokens. */
const AI_HEADLINES = 40;
const MAX_HEADLINE_CHARS = 140;

const FRESH_CACHE = 'public, s-maxage=300, stale-while-revalidate=600';
/** Short, so the AI analysis replaces a heuristic one soon after a provider recovers. */
const HEURISTIC_CACHE = 'public, s-maxage=60, stale-while-revalidate=120';

/** Newer-half minus older-half share of a theme's articles, -1 (fading) to 1 (new). */
function momentum(members: NewsArticle[], medianTime: number): number {
  if (members.length === 0) return 0;
  const newer = members.filter((a) => Date.parse(a.pubDate) > medianTime).length;
  return Math.round(((2 * newer - members.length) / members.length) * 100) / 100;
}

/** Narratives from the themes the headlines share, their tone and their momentum. No AI involved. */
function heuristicAnalysis(articles: NewsArticle[]): NarrativeAnalysis {
  const now = new Date().toISOString();
  const times = articles.map((a) => Date.parse(a.pubDate)).filter(Number.isFinite).sort((a, b) => a - b);
  const medianTime = times[Math.floor(times.length / 2)] ?? 0;

  const narratives = keywordNarratives(articles).map((theme): Narrative => {
    const phrases = theme.keyPhrases.map((p) => p.toLowerCase());
    const members = articles.filter((a) => {
      const text = `${a.title} ${a.description ?? ''}`.toLowerCase();
      return phrases.some((p) => text.includes(p));
    });
    const velocity = momentum(members, medianTime);
    const memberTimes = members.map((a) => Date.parse(a.pubDate)).filter(Number.isFinite);
    const readings = new Map(keywordSentiment(members).articles.map((a) => [a.link, a.sentiment]));
    return {
      id: theme.id,
      name: theme.name,
      aliases: theme.keyPhrases,
      description: theme.description,
      lifecycle: theme.emerging ? 'emerging' : velocity <= -0.4 ? 'declining' : theme.strength >= 30 ? 'peak' : 'growing',
      strength: theme.strength,
      velocity,
      sentiment: keywordSentiment(members).market.score / 100,
      firstSeen: memberTimes.length > 0 ? new Date(Math.min(...memberTimes)).toISOString() : now,
      lastSeen: memberTimes.length > 0 ? new Date(Math.max(...memberTimes)).toISOString() : now,
      relatedCoins: theme.relatedTickers,
      keyEvents: members.slice(0, 3).map((a) => {
        const tone = readings.get(a.link) ?? 'neutral';
        return {
          date: a.pubDate,
          event: a.title,
          impact: tone.includes('bullish') ? 'positive' : tone.includes('bearish') ? 'negative' : 'neutral',
        };
      }),
    };
  });

  return {
    activeNarratives: narratives.filter((n) => n.lifecycle === 'growing' || n.lifecycle === 'peak'),
    emergingNarratives: narratives.filter((n) => n.lifecycle === 'emerging'),
    decliningNarratives: narratives.filter((n) => n.lifecycle === 'declining'),
    historicalPatterns: [],
    marketContext:
      narratives.length > 0
        ? `Most covered themes in ${articles.length} recent articles: ${narratives.slice(0, 3).map((n) => n.name).join(', ')}. Computed from headline keywords while AI analysis is unavailable.`
        : `No theme stands out in ${articles.length} recent articles. Computed from headline keywords while AI analysis is unavailable.`,
    generatedAt: now,
  };
}

/** What the measured momentum supports saying about a narrative without an AI forecast. */
function heuristicTrajectory(narrative: Narrative): Awaited<ReturnType<typeof predictNarrativeTrajectory>> {
  const direction = narrative.velocity > 0.2 ? 'rising' : narrative.velocity < -0.2 ? 'fading' : 'steady';
  return {
    prediction: `Coverage of ${narrative.name} is ${direction} (momentum ${narrative.velocity}, strength ${narrative.strength}/100). No forecast is made without AI analysis.`,
    confidence: 0.2,
    timeToNextPhase: 'not estimated',
    priceImplication: 'not estimated',
    historicalComparison: 'not available',
  };
}

export async function GET(request: NextRequest) {
  if (!isAIConfigured()) {
    return aiNotConfiguredResponse();
  }

  const startedAt = Date.now();
  const searchParams = request.nextUrl.searchParams;
  const predictNarrative = searchParams.get('predict');

  try {
    // Fetch recent news
    const data = await getLatestNews(100);
    const articles = editorialArticles(data.articles);
    const headlines = articles.map(a => plainText(a.title, MAX_HEADLINE_CHARS));

    // If predicting specific narrative
    if (predictNarrative) {
      const narrative = narrativeHistory.find(n => 
        n.id === predictNarrative || 
        n.name.toLowerCase().includes(predictNarrative.toLowerCase())
      );

      if (!narrative) {
        return NextResponse.json({
          success: false,
          error: `Narrative "${predictNarrative}" not found`,
          availableNarratives: narrativeHistory.map(n => ({ id: n.id, name: n.name })),
        });
      }

      const relevantHeadlines = headlines.filter(h => 
        h.toLowerCase().includes(predictNarrative.toLowerCase())
      );

      const { value: prediction, source, reason } = await aiOrFallback({
        key: `ai-narrative-prediction:${narrative.id}`,
        budgetMs: remainingBudgetMs(startedAt),
        compute: () => predictNarrativeTrajectory(narrative, relevantHeadlines),
        fallback: () => heuristicTrajectory(narrative),
      });

      return NextResponse.json({
        success: true,
        narrative: {
          id: narrative.id,
          name: narrative.name,
          currentPhase: narrative.lifecycle,
          strength: narrative.strength,
        },
        prediction,
        ...(source === 'heuristic' && { _fallback: 'heuristic', fallbackReason: reason }),
        generatedAt: new Date().toISOString(),
      });
    }

    // Detect all narratives
    const { value: analysis, source, reason } = await aiOrFallback<NarrativeAnalysis>({
      key: 'ai-narratives',
      budgetMs: remainingBudgetMs(startedAt),
      compute: () => detectNarratives(headlines.slice(0, AI_HEADLINES), narrativeHistory),
      fallback: () => heuristicAnalysis(articles),
    });
    const heuristic = source === 'heuristic';

    // Update history, so ?predict= can find these narratives
    for (const narrative of [...analysis.activeNarratives, ...analysis.emergingNarratives]) {
      const existing = narrativeHistory.findIndex(n => n.id === narrative.id);
      if (existing >= 0) {
        narrativeHistory[existing] = narrative;
      } else {
        narrativeHistory.push(narrative);
      }
    }

    // Identify market cycle
    const allNarratives = [
      ...analysis.activeNarratives,
      ...analysis.emergingNarratives,
      ...analysis.decliningNarratives,
    ];
    const marketCycle = identifyMarketCycle(allNarratives);

    return NextResponse.json({
      success: true,
      ...analysis,
      marketCycle,
      headlinesAnalyzed: heuristic ? headlines.length : Math.min(headlines.length, AI_HEADLINES),
      ...(heuristic && { _fallback: 'heuristic', fallbackReason: reason }),
    }, { headers: { 'Cache-Control': heuristic ? HEURISTIC_CACHE : FRESH_CACHE } });
  } catch (error) {
    console.error('Narratives API error:', error);
    return NextResponse.json(
      { error: 'Failed to analyze narratives', details: process.env.NODE_ENV === 'development' ? String(error) : 'Internal server error' },
      { status: 500 }
    );
  }
}
