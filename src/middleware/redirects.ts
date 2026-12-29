/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 */

/**
 * Redirects Handler
 *
 * Handles /docs/api → /api-reference, /docs → external docs site redirect and
 * /dashboard/dashboard → /dashboard dedup fix.
 *
 * @module middleware/redirects
 */

import { NextResponse } from 'next/server';
import type { MiddlewareHandler } from './types';

export const redirects: MiddlewareHandler = (ctx) => {
  const { pathname } = ctx;

  // /docs/api is the on-site Swagger reference, now served at /api-reference.
  // Checked before the external /docs redirect so the catch-all cannot shadow it.
  if (/^(?:\/[a-z]{2}(?:-[A-Z]{2})?)?\/docs\/api\/?$/.test(pathname)) {
    const url = ctx.request.nextUrl.clone();
    url.pathname = '/api-reference';
    return NextResponse.redirect(url, { status: 301 });
  }

  // /docs is served by this app now. It used to 301 to docs.cryptocurrency.cv,
  // which stopped resolving, so every documentation link on the site led to a
  // DNS failure. The markdown under docs/ renders at /docs instead.

  // Fix double-dashboard paths (/dashboard/dashboard/… → /dashboard/…)
  const dblDash = pathname.match(/^(\/[a-z]{2}(?:-[A-Z]{2})?)?\/dashboard\/dashboard(\/.*)?$/);
  if (dblDash) {
    const url = ctx.request.nextUrl.clone();
    url.pathname = `${dblDash[1] || ''}/dashboard${dblDash[2] || ''}`;
    return NextResponse.redirect(url, { status: 301 });
  }

  // /tags/airdrop duplicated /tags/airdrops (same name and topic, two indexable URLs).
  // The singular entry was removed from src/lib/tags.ts; send old links to the survivor.
  const airdropTag = pathname.match(/^(\/[a-z]{2,3}(?:-[A-Za-z]{2,4})?)?\/tags\/airdrop\/?$/);
  if (airdropTag) {
    // A plain URL: NextURL would keep a trailing slash and chain a second redirect
    const url = new URL(ctx.request.url);
    url.pathname = `${airdropTag[1] || ''}/tags/airdrops`;
    return NextResponse.redirect(url, { status: 308 });
  }

  // Pages removed in the March 2026 frontend rebuild that Google still shows in results
  // (Search Console, Dec 2026: /ai/debate alone had 130 impressions at position 3).
  // Only pages with a real successor are redirected; the rest correctly answer 404.
  // API paths are left alone: "api" looks like a locale to this pattern, which
  // sent /api/ai/debate and /api/ai/oracle to /api/ask.
  const retired = !ctx.isApiRoute && pathname.match(
    /^(\/[a-z]{2,3}(?:-[A-Za-z]{2,4})?)?\/(ai\/debate|ai\/oracle|markets\/gainers)\/?$/,
  );
  if (retired) {
    const successor: Record<string, string> = {
      'ai/debate': '/ask', // "AI bull vs bear" on any claim -> Ask AI
      'ai/oracle': '/ask',
      'markets/gainers': '/screener', // sortable by 24h change
    };
    const url = new URL(ctx.request.url);
    url.pathname = `${retired[1] || ''}${successor[retired[2]]}`;
    return NextResponse.redirect(url, { status: 308 });
  }

  return ctx;
};
