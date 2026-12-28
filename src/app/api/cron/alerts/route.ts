/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * GET /api/cron/alerts
 *
 * Compares every price alert, keyword alert and alert rule with the current market
 * and news, and delivers those that fire. Runs once a minute (deploy/oracle/up.sh,
 * deploy/compose-cron.sh). Answers with counts only, never with a user's alerts.
 */

import { type NextRequest, NextResponse } from 'next/server';
import { checkKeywordAlerts, checkPriceAlerts, evaluateAllAlerts } from '@/lib/alerts';
import { isCronRequest } from '@/lib/cron-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** One check at a time: two at once would deliver the same alert twice. */
let running: Promise<{ price: number; keyword: number; rules: number }> | null = null;

async function check() {
  // One after the other: a user's price and keyword alerts share one history document
  const price = await checkPriceAlerts();
  const keyword = await checkKeywordAlerts();
  const rules = await evaluateAllAlerts();
  return { price: price.length, keyword: keyword.length, rules: rules.length };
}

export async function GET(request: NextRequest) {
  if (!isCronRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  running ??= check().finally(() => {
    running = null;
  });
  return NextResponse.json(
    { triggered: await running, timestamp: new Date().toISOString() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
