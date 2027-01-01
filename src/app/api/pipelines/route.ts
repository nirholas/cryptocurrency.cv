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
 * Data Pipeline API
 *
 * @route GET  /api/pipelines — List pipelines + freshness report
 * @route POST /api/pipelines — Trigger a pipeline execution
 */

import { type NextRequest, NextResponse } from 'next/server';
import { getPipelineExecutor, generateFreshnessReport } from '@/lib/pipeline';
import { isAdminAuthorized } from '@/lib/admin-auth';
import { isCronRequest } from '@/lib/cron-auth';
import { readJsonBody } from '@/lib/json-body';
import { isInternalRequest } from '@/middleware/first-party';

export const runtime = 'nodejs';
export const maxDuration = 300; // 5 min for pipeline execution

/**
 * GET /api/pipelines — Freshness dashboard
 */
export async function GET() {
  try {
    const executor = getPipelineExecutor();
    const report = await generateFreshnessReport(executor);
    return NextResponse.json(report, {
      headers: { 'Cache-Control': 'public, s-maxage=30' },
    });
  } catch (error) {
    console.error('pipelines route error:', error);
    return NextResponse.json(
      { error: 'Failed to generate pipeline report', message: 'Internal server error' },
      { status: 500 },
    );
  }
}

/**
 * POST /api/pipelines — Execute a pipeline
 * Body: { pipelineId: string }
 *
 * For this server itself (signed internal header), its scheduler (CRON_SECRET)
 * and its operator (admin token).
 */
export async function POST(request: NextRequest) {
  const authorized =
    isCronRequest(request) || isAdminAuthorized(request) || (await isInternalRequest(request));
  if (!authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const jsonBody = await readJsonBody<{ pipelineId: string }>(request);
    if (!jsonBody.ok) return jsonBody.response;
    const { pipelineId } = jsonBody.body;
    if (!pipelineId) {
      return NextResponse.json({ error: 'Missing pipelineId' }, { status: 400 });
    }

    const executor = getPipelineExecutor();
    const result = await executor.execute(pipelineId);

    return NextResponse.json({
      success: result.status === 'success',
      ...result,
    });
  } catch (error) {
    console.error('pipelines route error:', error);
    return NextResponse.json(
      { error: 'Pipeline execution failed', message: 'Internal server error' },
      { status: 500 },
    );
  }
}
