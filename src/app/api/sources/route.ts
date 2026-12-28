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
 * GET /api/sources
 *
 * The source catalog, with the status each feed had when this server instance
 * last fetched it.
 *
 * Query:
 *   ?category=defi        one category
 *   ?tier=tier1           one tier (`1` works too)
 *   ?status=active        active | unavailable | unknown | quarantined | disabled
 *   ?search=coin          text in the key, name, category or URL
 *   ?page=2&limit=20      one page; without either, the whole list is returned
 *   ?status=true&token=…  probe every feed now (site pages only)
 */

import { NextResponse, type NextRequest } from 'next/server';
import { getSourceCatalog, getSources, type SourceInfo } from '@/lib/crypto-news';
import { ApiError } from '@/lib/api-error';
import { createRequestLogger } from '@/lib/logger';
import { intParam } from '@/lib/query-params';
import { validateSourcesToken } from '@/lib/sources-token';

// Node.js runtime: feed health lives in process memory, which an edge sandbox
// does not share with the routes that fetch the feeds.
export const runtime = 'nodejs';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 500;

const STATUS_FILTERS: Record<string, (source: SourceInfo) => boolean> = {
  active: (s) => s.status === 'active',
  unavailable: (s) => s.status === 'unavailable',
  unknown: (s) => s.status === 'unknown',
  quarantined: (s) => s.quarantinedUntil !== undefined,
  disabled: (s) => s.enabled === false,
};

function listCatalog(params: URLSearchParams): NextResponse {
  const text = (name: string) => params.get(name)?.trim().toLowerCase() || undefined;
  const status = text('status');
  if (status && status !== 'false' && !Object.hasOwn(STATUS_FILTERS, status)) {
    return NextResponse.json(
      {
        error: 'Invalid status',
        code: 'INVALID_STATUS',
        available: Object.keys(STATUS_FILTERS),
      },
      { status: 400 },
    );
  }

  const category = text('category');
  const search = text('search');
  const tier = text('tier')?.replace(/^(\d+)$/, 'tier$1');
  const matchesStatus = status && status !== 'false' ? STATUS_FILTERS[status] : () => true;

  const matching = getSourceCatalog().filter(
    (s) =>
      (!category || s.category === category) &&
      (!tier || s.tier === tier) &&
      (!search || [s.key, s.name, s.category, s.url].some((v) => v.toLowerCase().includes(search))) &&
      matchesStatus(s),
  );

  const paged = params.has('page') || params.has('limit');
  const limit = intParam(params, 'limit', { fallback: DEFAULT_PAGE_SIZE, min: 1, max: MAX_PAGE_SIZE });
  const page = intParam(params, 'page', { fallback: 1, min: 1, max: 10_000 });
  const start = (page - 1) * limit;
  const sources = paged ? matching.slice(start, start + limit) : matching;

  return NextResponse.json(
    {
      sources,
      count: sources.length,
      total: matching.length,
      ...(paged && {
        pagination: {
          page,
          limit,
          totalPages: Math.ceil(matching.length / limit),
          hasMore: start + limit < matching.length,
        },
      }),
      statusChecked: sources.some((s) => s.enabled && s.status !== 'unknown'),
    },
    {
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        'Access-Control-Allow-Origin': '*',
      },
    },
  );
}

export async function GET(request: NextRequest) {
  const logger = createRequestLogger(request);
  const startTime = Date.now();

  // The catalog itself is public: every /api/news response already lists these
  // source names and the docs publish the list, so gating it made an endpoint
  // advertised as free answer 403. Only the live status probe (a HEAD request
  // to every enabled feed) is expensive enough to keep behind the HMAC token.
  const token = request.nextUrl.searchParams.get('token');
  const wantsStatus = request.nextUrl.searchParams.get('status') === 'true';

  if (!wantsStatus) {
    const response = listCatalog(request.nextUrl.searchParams);
    logger.request(request.method, request.nextUrl.pathname, response.status, Date.now() - startTime);
    return response;
  }

  if (!token || !(await validateSourcesToken(token))) {
    return NextResponse.json(
      {
        error: 'Forbidden',
        code: 'INVALID_TOKEN',
        message:
          'Live source status requires a token. Drop ?status=true for the free source catalog.',
      },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    logger.info('Fetching sources');
    const data = await getSources();
    
    logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);
    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'private, no-store',
        // CORS restricted — only same-origin requests
      },
    });
  } catch (error) {
    logger.error('Failed to fetch sources', error);
    return ApiError.internal('Failed to fetch sources', error);
  }
}
