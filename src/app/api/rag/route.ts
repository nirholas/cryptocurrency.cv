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
 * RAG API - Ask questions about crypto news
 *
 * POST /api/rag
 * Query the news archive using natural language with RAG.
 * Now powered by the Ultimate RAG Service with full pipeline features.
 *
 * GET /api/rag
 * Returns service status, vector store stats, and endpoint directory. Seeds an
 * empty vector store from the latest news first.
 */

import { after, type NextRequest, NextResponse } from 'next/server';
import { hydrateVectorStoreIfEmpty, vectorStore } from '@/lib/rag/index';
import { ROUTE_BUDGET_MS, settleWithin } from '@/lib/ai-provider';
import { askUltimate } from '@/lib/rag/ultimate-rag-service';
import { AskRequestSchema, formatValidationError, buildRagOptions } from './schemas';
import { applyRateLimit, withRateLimitHeaders, handleAPIError, logRequest } from './middleware';
import { readJsonBody } from '@/lib/json-body';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  // Rate limit
  const rateLimitResponse = applyRateLimit(request, 'ask');
  if (rateLimitResponse) return rateLimitResponse;

  try {
    const jsonBody = await readJsonBody(request);
    if (!jsonBody.ok) return jsonBody.response;
    const body = jsonBody.body;
    logRequest(request, 'ask', body);

    // Validate with Zod schema
    const parsed = AskRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(formatValidationError(parsed.error), { status: 400 });
    }

    const { query, options } = parsed.data;

    const ragOptions = buildRagOptions(options);

    const result = await askUltimate(query, ragOptions);

    const response = NextResponse.json(result);
    return withRateLimitHeaders(response, request, 'ask');
  } catch (error) {
    return handleAPIError(error, 'rag');
  }
}

export async function GET(_request: NextRequest) {
  try {
    const seeding = hydrateVectorStoreIfEmpty().catch((error) => {
      // Status must still be reported when the news feed is down.
      console.warn('[rag] could not seed the vector store:', String(error));
      return 0;
    });
    if ((await settleWithin(seeding, ROUTE_BUDGET_MS)) === null) after(() => seeding);

    const stats = await vectorStore.getStats();

    return NextResponse.json({
      status: 'ok',
      message: 'RAG service is running — Ultimate RAG pipeline active',
      stats,
      endpoints: {
        ask: 'POST /api/rag - Ask questions (Ultimate RAG)',
        askAdvanced: 'POST /api/rag/ask - Ask with full feature toggles',
        search: 'POST /api/rag/search - Search without generating response',
        stream: 'POST /api/rag/stream - Streaming RAG response',
        similar: 'GET /api/rag/similar/:id - Find similar articles',
        summary: 'GET /api/rag/summary/:crypto - Summarize crypto news',
        stats: 'GET /api/rag/stats - Get vector store statistics',
        batch: 'POST /api/rag/batch - Batch parallel queries (1-10)',
        feedback: 'POST /api/rag/feedback - Submit feedback on responses',
        metrics: 'GET /api/rag/metrics - Observability metrics',
      },
    });
  } catch (error) {
    return handleAPIError(error, 'rag-status');
  }
}
