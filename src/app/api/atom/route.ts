/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { type NextRequest, NextResponse } from 'next/server';
import { cdata, escapeXml, resolveFeed, feedSlugs, FEED_MAX_ITEMS } from '@/app/api/_feed-utils';
import { intParam } from '@/lib/query-params';

// Node.js runtime: every edge route runs in its own sandbox with its own copy of
// the feed cache, so each would repeat the whole aggregation.
export const runtime = 'nodejs';
export const revalidate = 300; // 5 minutes

function generateAtom(articles: any[], title: string, subtitle: string, feedUrl: string): string {
  const updated =
    articles.length > 0 ? new Date(articles[0].pubDate).toISOString() : new Date().toISOString();

  const entries = articles
    .map(
      (article) => `
  <entry>
    <title>${cdata(article.title)}</title>
    <link href="${escapeXml(article.link)}" rel="alternate" type="text/html"/>
    <id>${escapeXml(article.link)}</id>
    <published>${new Date(article.pubDate).toISOString()}</published>
    <updated>${new Date(article.pubDate).toISOString()}</updated>
    <summary type="html">${cdata(article.description || '')}</summary>
    <author>
      <name>${escapeXml(article.source)}</name>
    </author>
    <category term="${escapeXml(article.category)}"/>
  </entry>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${escapeXml(title)}</title>
  <subtitle>${escapeXml(subtitle)}</subtitle>
  <link href="${escapeXml(feedUrl)}" rel="self" type="application/atom+xml"/>
  <link href="https://cryptocurrency.cv" rel="alternate" type="text/html"/>
  <id>https://cryptocurrency.cv/</id>
  <updated>${updated}</updated>
  <generator uri="https://github.com/nirholas/cryptocurrency.cv" version="1.0">Crypto Vision News</generator>
  <icon>https://cryptocurrency.cv/icon.png</icon>
  ${entries}
</feed>`;
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const feed = searchParams.get('feed') || 'all';
  const limit = intParam(searchParams, 'limit', { fallback: 20, min: 1, max: FEED_MAX_ITEMS });

  try {
    const resolved = await resolveFeed(feed, 'atom', limit);
    if (!resolved) {
      // An unknown slug used to fall through to the firehose under the wrong
      // title. Naming the valid ones makes the mistake self-correcting.
      return NextResponse.json(
        { error: 'unknown_feed', feed, available: feedSlugs() },
        { status: 400 },
      );
    }
    const { articles, meta } = resolved;
    const atom = generateAtom(articles, meta.title, meta.description, meta.feedUrl);

    return new NextResponse(atom, {
      headers: {
        'Content-Type': 'application/atom+xml; charset=utf-8',
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Failed to generate Atom feed' }, { status: 500 });
  }
}
