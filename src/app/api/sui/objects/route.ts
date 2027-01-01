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
import { describeSuiFailure, getOwnedObjects, getObject, getMultiObjects } from '@/lib/apis/sui';
import { intParam } from '@/lib/query-params';

export const runtime = 'edge';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

/**
 * GET /api/sui/objects?address=<addr>         — owned objects
 * GET /api/sui/objects?id=<object_id>         — single object
 * GET /api/sui/objects?ids=<id1>,<id2>,...    — batch object lookup
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const address = searchParams.get('address');
    const objectId = searchParams.get('id');
    const objectIds = searchParams.get('ids');

    if (objectId) {
      const data = await getObject(objectId);
      return NextResponse.json({
        data,
        source: 'sui-graphql',
        timestamp: new Date().toISOString(),
      }, {
        headers: { ...CORS_HEADERS, 'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=30' },
      });
    }

    if (objectIds) {
      const ids = objectIds.split(',').slice(0, 50);
      const data = await getMultiObjects(ids);
      return NextResponse.json({
        count: data.length,
        data,
        source: 'sui-graphql',
        timestamp: new Date().toISOString(),
      }, {
        headers: { ...CORS_HEADERS, 'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=30' },
      });
    }

    if (!address) {
      return NextResponse.json(
        { error: 'Missing required parameter: address, id, or ids' },
        { status: 400, headers: CORS_HEADERS },
      );
    }

    const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 50 });
    const cursor = searchParams.get('cursor') || undefined;
    const data = await getOwnedObjects(address, { limit, cursor });

    return NextResponse.json({
      address,
      ...data,
      source: 'sui-graphql',
      timestamp: new Date().toISOString(),
    }, {
      headers: { ...CORS_HEADERS, 'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=30' },
    });
  } catch (err) {
    const failure = describeSuiFailure(err, 'Failed to fetch Sui objects');
    return NextResponse.json(failure.body, {
      status: failure.status,
      headers: { ...CORS_HEADERS, ...failure.headers },
    });
  }
}

export function OPTIONS() {
  return new NextResponse(null, { headers: CORS_HEADERS });
}
