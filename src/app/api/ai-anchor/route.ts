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
 * AI News Anchor
 *
 * Writes a read-aloud script from the latest news. Producing the video itself
 * needs an avatar service that is not connected, so `generate` says so. It used
 * to report a finished video at an address that did not exist.
 *
 * GET  /api/ai-anchor - What the service can do
 * POST /api/ai-anchor - { "action": "preview", "style": "professional" }
 */

import { type NextRequest, NextResponse } from 'next/server';
import { internalFetch } from '@/lib/internal-fetch';
import { readJsonBody } from '@/lib/json-body';

interface Article {
  title: string;
  description?: string;
}

const STYLES = ['professional', 'casual', 'energetic'];

const VIDEO_UNAVAILABLE = {
  error: 'Video generation is not available. Use action "preview" for the news script.',
};

// Generate news script from articles
function generateScript(articles: Article[], style: string): string {
  const intro = {
    professional: "Good evening, I'm your AI news anchor with today's top crypto developments.",
    casual: "Hey there, crypto family! Let's dive into what's happening in the market.",
    energetic: "Welcome back to Crypto News Flash! We've got some MASSIVE updates for you today!",
  }[style] || "Here's your crypto news update.";
  
  const articleSummaries = articles.slice(0, 5).map((article, i) => {
    const transition = ['First up,', 'Moving on,', 'Next,', 'Also,', 'Finally,'][i];
    return `${transition} ${article.title}. ${article.description || 'This story is developing.'}`;
  }).join(' ');
  
  const outro = {
    professional: "That's all for now. Stay informed, and we'll see you in the next update.",
    casual: "That's the wrap for today! Remember to DYOR and stay safe out there.",
    energetic: "And that's the news! Smash that subscribe button and we'll catch you next time!",
  }[style] || "Thanks for watching.";
  
  return `${intro}\n\n${articleSummaries}\n\n${outro}`;
}

// Estimate how long the script takes to read, in seconds
function estimateDuration(script: string): number {
  const wordsPerMinute = 150;
  const words = script.split(/\s+/).length;
  return Math.ceil((words / wordsPerMinute) * 60);
}

export async function GET(request: NextRequest) {
  const action = request.nextUrl.searchParams.get('action') || 'info';
  if (action !== 'info') return NextResponse.json(VIDEO_UNAVAILABLE, { status: 501 });

  return NextResponse.json({
    success: true,
    service: 'AI News Anchor',
    description: 'Writes a read-aloud script from the latest crypto news',
    styles: STYLES,
    videoGeneration: false,
    _links: { preview: 'POST /api/ai-anchor {"action":"preview","style":"professional"}' },
  });
}

export async function POST(request: NextRequest) {
  try {
    const jsonBody = await readJsonBody(request);
    if (!jsonBody.ok) return jsonBody.response;
    const { action, style = 'professional' } = jsonBody.body;

    if (action === 'generate') return NextResponse.json(VIDEO_UNAVAILABLE, { status: 501 });
    if (action !== 'preview') return NextResponse.json({ error: 'Unknown action' }, { status: 400 });

    const newsRes = await internalFetch(`/api/news?limit=5`).catch(() => null);
    const articles: Article[] = newsRes?.ok ? ((await newsRes.json()).articles ?? []) : [];
    if (articles.length === 0) {
      return NextResponse.json(
        { error: 'News is temporarily unavailable. Please retry shortly.' },
        { status: 503, headers: { 'Retry-After': '60' } },
      );
    }

    const script = generateScript(articles, style);
    return NextResponse.json({
      success: true,
      script,
      wordCount: script.split(/\s+/).length,
      estimatedDuration: estimateDuration(script),
      articleCount: articles.length,
    });
  } catch (error: unknown) {
    console.error('[ai-anchor] request failed:', error);
    return NextResponse.json({ error: 'AI anchor request failed' }, { status: 500 });
  }
}
