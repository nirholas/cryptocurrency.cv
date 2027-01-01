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
import {
  type L2BeatSummaryResponse,
  type L2Project,
  type L2RiskAssessment,
  mapDefiLlamaChains,
  riskAssessmentFromSummary,
} from '@/lib/apis/l2beat';
import { cache, staleCache, withCache } from '@/lib/cache';
import { resilientFetch } from '@/lib/resilient-fetch';

export const runtime = 'edge';
export const revalidate = 3600;

const CACHE_SECONDS = 600;
const CORS = { 'Access-Control-Allow-Origin': '*' };

interface Entry {
  /** Null when L2Beat does not know the project */
  data: (L2RiskAssessment & Partial<Pick<L2Project, 'tvl' | 'riskLevel'>>) | null;
  source: 'l2beat' | 'defillama';
  fetchedAt: number;
}

/**
 * TVL from DefiLlama, with the stage and risk level L2Beat last gave the chain.
 * The individual risk factors exist only at L2Beat, so they are null.
 */
async function loadFallback(projectId: string): Promise<Entry> {
  const { data: chains } = await resilientFetch<Array<{ name: string; tvl: number }>>(
    'https://api.llama.fi/v2/chains',
    { service: 'defillama', timeoutMs: 4_500, retries: 0 },
  );
  const project = mapDefiLlamaChains(chains).find((p) => p.id === projectId);
  // Only some chains are mapped, so a miss does not mean the project is unknown
  if (!project) throw new Error(`No fallback data for ${projectId}`);

  return {
    data: {
      projectId: project.id,
      projectName: project.name,
      stage: project.stage,
      stateValidation: null,
      dataAvailability: null,
      exitWindow: null,
      sequencerFailure: null,
      proposerFailure: null,
      overallRiskScore: null,
      riskLevel: project.riskLevel,
      tvl: project.tvl,
    },
    source: 'defillama',
    fetchedAt: Date.now(),
  };
}

async function loadProject(projectId: string, cacheKey: string): Promise<Entry> {
  try {
    const { data } = await resilientFetch<L2BeatSummaryResponse>(
      'https://l2beat.com/api/scaling/summary',
      { service: 'l2beat', timeoutMs: 4_500, retries: 0 },
    );
    if (!data?.projects) throw new Error('L2Beat returned no projects');
    return {
      data: riskAssessmentFromSummary(data, projectId),
      source: 'l2beat',
      fetchedAt: Date.now(),
    };
  } catch (error) {
    // A full assessment from the last hour says more than the fallback
    if (staleCache.get<Entry>(cacheKey)?.source === 'l2beat') throw error;
    return loadFallback(projectId);
  }
}

/**
 * GET /api/l2/projects/[projectId]
 * Returns L2Beat's risk assessment for a specific L2 project (L2Beat id or slug).
 *
 * When L2Beat fails: its assessment from the last hour (`stale: true`), then
 * DefiLlama's TVL (`source: 'defillama'`, risk factors null), then 503.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> },
): Promise<NextResponse> {
  const { projectId } = await params;

  if (!projectId) {
    return NextResponse.json({ error: 'Project ID is required' }, { status: 400 });
  }

  const key = projectId.toLowerCase();
  const cacheKey = `route:l2:project:${key}`;

  try {
    const entry = await withCache(
      cache,
      cacheKey,
      CACHE_SECONDS,
      () => loadProject(key, cacheKey),
      { shouldCache: ({ data }) => data !== null },
    );

    if (!entry.data) {
      return NextResponse.json(
        {
          error: 'L2 project not found',
          message: `No data found for project ID "${projectId}"`,
        },
        { status: 404 },
      );
    }

    const stale = Date.now() - entry.fetchedAt > CACHE_SECONDS * 1000;
    const degraded = stale || entry.source !== 'l2beat';
    return NextResponse.json(
      {
        ...entry.data,
        source: entry.source,
        ...(degraded && { degraded: true }),
        ...(stale && { stale: true }),
      },
      {
        headers: {
          ...CORS,
          'Cache-Control': degraded
            ? 'public, s-maxage=60'
            : 'public, s-maxage=3600, stale-while-revalidate=7200',
        },
      },
    );
  } catch {
    return NextResponse.json(
      {
        error: 'L2Beat is unavailable, try again shortly',
        code: 'UPSTREAM_UNAVAILABLE',
        unavailable: true,
        upstream: 'l2beat',
        retryAfter: 60,
      },
      { status: 503, headers: { ...CORS, 'Retry-After': '60', 'Cache-Control': 'no-store' } },
    );
  }
}
