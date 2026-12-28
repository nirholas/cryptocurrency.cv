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
 * x402 Well-Known Discovery Endpoint (API path)
 *
 * Lists every paid endpoint, or answers 503 while no wallet is configured. Reachable at:
 *   - /api/.well-known/x402  (direct)
 *   - /.well-known/x402      (via rewrite in next.config.js)
 *
 * @see https://github.com/Merit-Systems/x402scan
 */

import { NextResponse } from 'next/server';
import { buildX402Discovery } from '@/lib/x402/discovery';

// The wallet is a runtime setting: a prerendered copy would keep advertising
// whatever was configured when the image was built.
export const dynamic = 'force-dynamic';

export async function GET() {
  const discovery = buildX402Discovery();

  return NextResponse.json(discovery, {
    status: discovery.error ? 503 : 200,
    headers: {
      'Cache-Control': discovery.error ? 'no-store' : 'public, max-age=300, s-maxage=300',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
