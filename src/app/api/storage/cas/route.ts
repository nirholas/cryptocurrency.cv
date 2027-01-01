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
 * Content-Addressable Storage API
 * 
 * IPFS-style content-addressed storage for news articles and market data.
 */

import { type NextRequest, NextResponse } from 'next/server';
import { requireAdminAuth } from '@/lib/admin-auth';
import { checkRateLimitFromRequest, getRateLimitErrorResponse } from '@/lib/ratelimit';
import { 
  cas,
  type ContentIdentifier,
} from '@/lib/content-addressable';
import { intParam } from '@/lib/query-params';
import { INVALID_JSON_BODY_MESSAGE } from '@/lib/json-body';

// Use Node.js runtime since content-addressable.ts uses database.ts which requires fs/path modules
export const runtime = 'nodejs';
export const revalidate = 0; // No caching for CAS

/** Largest request body accepted, also from the operator: 1 MB. */
const MAX_BODY_BYTES = 1024 * 1024;

/**
 * The request body, or null when it is over the limit. Counts what arrives, since
 * Content-Length may be absent or wrong, and stops reading once over.
 */
async function readBodyWithinLimit(request: NextRequest): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return '';

  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/**
 * GET /api/storage/cas
 * 
 * Retrieve content by CID or list pinned content
 */
export async function GET(request: NextRequest) {
  const rateLimitResult = await checkRateLimitFromRequest(request);
  if (!rateLimitResult.allowed) {
    return getRateLimitErrorResponse(rateLimitResult);
  }

  try {
    const { searchParams } = new URL(request.url);
    const cid = searchParams.get('cid');
    const action = searchParams.get('action');

    if (action === 'stats') {
      const stats = await cas.getStats();
      return NextResponse.json({ stats });
    }

    if (action === 'pins') {
      const limit = intParam(searchParams, 'limit', { fallback: 100, min: 1, max: 1000 });
      const pins = await cas.listPins({ limit });
      return NextResponse.json({ 
        pins,
        count: pins.length,
      });
    }

    if (cid) {
      // Get content by CID
      const content = await cas.get(cid);
      
      if (content === null) {
        return NextResponse.json(
          { error: 'Content not found' },
          { status: 404 }
        );
      }

      // Get block info
      const block = await cas.getBlock(cid);

      return NextResponse.json({
        cid,
        content,
        metadata: block ? {
          size: block.size,
          codec: block.codec,
          created: block.created,
          links: block.links,
        } : null,
      });
    }

    return NextResponse.json(
      { error: 'Provide cid parameter or action (stats, pins)' },
      { status: 400 }
    );
  } catch (error) {
    console.error('CAS GET error:', error);
    return NextResponse.json(
      { error: 'Failed to retrieve content' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/storage/cas
 * 
 * Store content, verify, or perform other CAS operations. Operator only (admin token).
 */
export async function POST(request: NextRequest) {
  const rateLimitResult = await checkRateLimitFromRequest(request);
  if (!rateLimitResult.allowed) {
    return getRateLimitErrorResponse(rateLimitResult);
  }

  const denied = requireAdminAuth(request);
  if (denied) return denied;

  try {
    const text = await readBodyWithinLimit(request);
    if (text === null) {
      return NextResponse.json(
        { error: 'Payload too large', message: `The limit is ${MAX_BODY_BYTES} bytes` },
        { status: 413 }
      );
    }

    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON', message: INVALID_JSON_BODY_MESSAGE },
        { status: 400 }
      );
    }
    const { action } = body;

    if (action === 'put' || !action) {
      // Store content
      const { content, pin, name, codec } = body as {
        content: string | object | null;
        pin?: boolean;
        name?: string;
        codec?: 'raw' | 'json' | 'dag-json';
      };

      if (content === undefined || content === null) {
        return NextResponse.json(
          { error: 'Content is required' },
          { status: 400 }
        );
      }

      const cid = await cas.put(content as string | object, { pin, name, codec });
      const block = await cas.getBlock(cid);

      return NextResponse.json({
        success: true,
        cid,
        size: block?.size || 0,
        pinned: pin || false,
      });
    }

    if (action === 'put-dag') {
      // Store DAG node with links
      const { data, links, pin, name } = body as {
        data: unknown;
        links: Array<{ name: string; cid: ContentIdentifier }>;
        pin?: boolean;
        name?: string;
      };

      const cid = await cas.putDAG(data, links || [], { pin, name });
      return NextResponse.json({
        success: true,
        cid,
      });
    }

    if (action === 'pin') {
      const { cid, name, recursive } = body as {
        cid: ContentIdentifier;
        name?: string;
        recursive?: boolean;
      };

      if (!cid) {
        return NextResponse.json(
          { error: 'CID is required' },
          { status: 400 }
        );
      }

      const pinData = await cas.pin(cid, { name, recursive });
      return NextResponse.json({
        success: true,
        pin: pinData,
      });
    }

    if (action === 'unpin') {
      const { cid, recursive } = body as {
        cid: ContentIdentifier;
        recursive?: boolean;
      };

      if (!cid) {
        return NextResponse.json(
          { error: 'CID is required' },
          { status: 400 }
        );
      }

      await cas.unpin(cid, recursive);
      return NextResponse.json({
        success: true,
        message: `Unpinned ${cid}`,
      });
    }

    if (action === 'verify') {
      const { cid, recursive } = body as {
        cid: ContentIdentifier;
        recursive?: boolean;
      };

      if (!cid) {
        return NextResponse.json(
          { error: 'CID is required' },
          { status: 400 }
        );
      }

      const result = recursive 
        ? await cas.verifyDAG(cid)
        : await cas.verify(cid);

      return NextResponse.json({
        success: true,
        verification: result,
      });
    }

    if (action === 'resolve') {
      const { cid, path } = body as {
        cid: ContentIdentifier;
        path?: string[];
      };

      if (!cid) {
        return NextResponse.json(
          { error: 'CID is required' },
          { status: 400 }
        );
      }

      const result = await cas.resolve(cid, path);
      return NextResponse.json({
        success: true,
        resolution: result,
      });
    }

    if (action === 'gc') {
      const { dryRun, olderThan } = body as {
        dryRun?: boolean;
        olderThan?: number;
      };

      const result = await cas.gc({ dryRun, olderThan });
      return NextResponse.json({
        success: true,
        gc: result,
      });
    }

    if (action === 'store-article') {
      const { article } = body as {
        article: {
          title: string;
          content: string;
          source: string;
          pubDate: string;
          url: string;
        };
      };

      if (!article) {
        return NextResponse.json(
          { error: 'Article is required' },
          { status: 400 }
        );
      }

      const cid = await cas.storeNewsArticle(article);
      return NextResponse.json({
        success: true,
        cid,
        articleUrl: article.url,
      });
    }

    if (action === 'store-snapshot') {
      const { snapshot } = body as {
        snapshot: {
          timestamp: string;
          prices: Array<{ symbol: string; price: number; volume: number }>;
        };
      };

      if (!snapshot) {
        return NextResponse.json(
          { error: 'Snapshot is required' },
          { status: 400 }
        );
      }

      const cid = await cas.storeMarketSnapshot(snapshot);
      return NextResponse.json({
        success: true,
        cid,
        timestamp: snapshot.timestamp,
      });
    }

    return NextResponse.json(
      { error: 'Invalid action' },
      { status: 400 }
    );
  } catch (error) {
    console.error('CAS POST error:', error);
    return NextResponse.json(
      { error: 'CAS operation failed' },
      { status: 500 }
    );
  }
}
