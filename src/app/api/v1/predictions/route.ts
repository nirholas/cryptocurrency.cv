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
 * GET /api/v1/predictions
 * POST /api/v1/predictions
 *
 * Premium API v1 - Prediction Tracking Endpoint
 * Enterprise-grade prediction registry with timestamped predictions,
 * outcome tracking, accuracy scoring, and leaderboard functionality.
 *
 * GET lists the predictions registered here. When none match, it lists open
 * crypto markets from Polymarket instead (meta.source is "polymarket");
 * `source=registered` turns that off.
 *
 * POST needs a signed-in session or an API key, which becomes the owner of what
 * it creates. Only the owner or an admin can cancel, and resolving needs the
 * admin key or the cron secret.
 */

import { type NextRequest, NextResponse } from 'next/server';
import { isAdminAuthorized } from '@/lib/admin-auth';
import { validateApiKey } from '@/lib/api-keys';
import { getSession } from '@/lib/auth/session';
import { isCronRequest } from '@/lib/cron-auth';
import { extractApiKeyFromRequest, hybridAuthMiddleware } from '@/lib/x402';
import { ApiError } from '@/lib/api-error';
import { createRequestLogger } from '@/lib/logger';
import {
  createPrediction,
  getUserPredictions,
  getAssetPredictions,
  getPrediction,
  getMarketPredictions,
  resolvePrediction,
  cancelPrediction,
  getLeaderboard,
  getPredictionAnalytics,
  resolveExpiredPredictions,
  type MarketPrediction,
  type Prediction,
  type PredictionInput,
  type PredictionType,
  type PredictionTimeframe,
  type PredictionStatus,
} from '@/lib/predictions';
import { toTicker } from '@/lib/ai-provider';
import { intParam } from '@/lib/query-params';
import { readJsonBody } from '@/lib/json-body';

export const runtime = 'nodejs';
export const revalidate = 60;

const ENDPOINT = '/api/v1/predictions';

// =============================================================================
// AUTHORIZATION
// =============================================================================

interface Caller {
  /** The signed-in user or the API key. Null when the request proves neither. */
  userId: string | null;
  /** Holds the admin key or the cron secret. */
  isOperator: boolean;
}

/** Who is calling, from verified credentials only: nothing in the query or body counts. */
async function identifyCaller(request: NextRequest): Promise<Caller> {
  const isOperator =
    isAdminAuthorized(request) ||
    // Without a secret, isCronRequest accepts everyone on a development server.
    (Boolean(process.env.CRON_SECRET) && isCronRequest(request));

  const session = await getSession();
  if (session) return { userId: session.userId, isOperator };

  const apiKey = extractApiKeyFromRequest(request);
  const keyData = apiKey?.startsWith('cda_') ? await validateApiKey(apiKey) : null;
  return { userId: keyData?.id ?? null, isOperator };
}

/** A record as anyone may see it. Owner ids are account and API key ids. */
function withoutOwner<T extends { userId: string }>({ userId: _userId, ...rest }: T): Omit<T, 'userId'> {
  return rest;
}

// =============================================================================
// VALIDATION
// =============================================================================

function validatePredictionInput(body: unknown, userId: string): { valid: true; data: PredictionInput } | { valid: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Request body is required' };
  }

  const data = body as Record<string, unknown>;

  if (!data.type || typeof data.type !== 'string') {
    return { valid: false, error: 'type is required and must be a string' };
  }

  const validTypes: PredictionType[] = [
    'price_above', 'price_below', 'price_range',
    'percentage_up', 'percentage_down', 'event',
    'trend', 'dominance', 'custom'
  ];
  if (!validTypes.includes(data.type as PredictionType)) {
    return { valid: false, error: `type must be one of: ${validTypes.join(', ')}` };
  }

  if (!data.asset || typeof data.asset !== 'string') {
    return { valid: false, error: 'asset is required and must be a string' };
  }

  if (!data.targetDate || typeof data.targetDate !== 'string') {
    return { valid: false, error: 'targetDate is required and must be an ISO date string' };
  }

  const targetDate = new Date(data.targetDate);
  if (isNaN(targetDate.getTime())) {
    return { valid: false, error: 'targetDate must be a valid ISO date string' };
  }
  if (targetDate <= new Date()) {
    return { valid: false, error: 'targetDate must be in the future' };
  }

  if (!data.timeframe || typeof data.timeframe !== 'string') {
    return { valid: false, error: 'timeframe is required' };
  }

  const validTimeframes: PredictionTimeframe[] = [
    '1h', '4h', '1d', '3d', '1w', '2w', '1m', '3m', '6m', '1y'
  ];
  if (!validTimeframes.includes(data.timeframe as PredictionTimeframe)) {
    return { valid: false, error: `timeframe must be one of: ${validTimeframes.join(', ')}` };
  }

  if (typeof data.confidence !== 'number' || data.confidence < 0 || data.confidence > 100) {
    return { valid: false, error: 'confidence must be a number between 0 and 100' };
  }

  const priceTypes: PredictionType[] = ['price_above', 'price_below', 'percentage_up', 'percentage_down'];
  if (priceTypes.includes(data.type as PredictionType)) {
    if (typeof data.targetValue !== 'number' || data.targetValue <= 0) {
      return { valid: false, error: 'targetValue is required for price predictions and must be positive' };
    }
  }

  if (data.type === 'price_range') {
    if (typeof data.targetValueMin !== 'number' || typeof data.targetValueMax !== 'number') {
      return { valid: false, error: 'targetValueMin and targetValueMax are required for range predictions' };
    }
    if (data.targetValueMin >= data.targetValueMax) {
      return { valid: false, error: 'targetValueMin must be less than targetValueMax' };
    }
  }

  return {
    valid: true,
    data: {
      userId,
      userDisplayName: data.userDisplayName as string | undefined,
      type: data.type as PredictionType,
      asset: data.asset as string,
      targetValue: data.targetValue as number | undefined,
      targetValueMin: data.targetValueMin as number | undefined,
      targetValueMax: data.targetValueMax as number | undefined,
      targetDate: data.targetDate as string,
      timeframe: data.timeframe as PredictionTimeframe,
      reasoning: data.reasoning as string | undefined,
      confidence: data.confidence as number,
      isPublic: data.isPublic as boolean | undefined,
      tags: data.tags as string[] | undefined,
    },
  };
}

// =============================================================================
// GET: List predictions
// =============================================================================

export async function GET(request: NextRequest): Promise<NextResponse> {
  const logger = createRequestLogger(request);
  const startTime = Date.now();

  // Check authentication
  const authResponse = await hybridAuthMiddleware(request, ENDPOINT);
  if (authResponse) return authResponse;

  try {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId');
    const asset = searchParams.get('asset')?.trim() || null;
    const registeredOnly = searchParams.get('source') === 'registered';
    const status = searchParams.get('status') as PredictionStatus | null;
    const view = searchParams.get('view') || 'list';
    const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 100 });
    const minPredictions = intParam(searchParams, 'minPredictions', { fallback: 5, min: 0, max: 1000 });

    logger.info('Fetching predictions', { view, userId, asset, limit });

    switch (view) {
      case 'leaderboard': {
        const leaderboard = await getLeaderboard({ limit, minPredictions });
        return NextResponse.json(
          {
            success: true,
            data: leaderboard.map(withoutOwner),
            version: 'v1',
            meta: {
              endpoint: ENDPOINT,
              view: 'leaderboard',
              minPredictions,
              limit,
              timestamp: new Date().toISOString(),
            },
          },
          {
            headers: {
              'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
              'Access-Control-Allow-Origin': '*',
            },
          }
        );
      }

      case 'analytics': {
        const analytics = await getPredictionAnalytics();
        return NextResponse.json(
          {
            success: true,
            data: analytics,
            version: 'v1',
            meta: {
              endpoint: ENDPOINT,
              view: 'analytics',
              timestamp: new Date().toISOString(),
            },
          },
          {
            headers: {
              'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
              'Access-Control-Allow-Origin': '*',
            },
          }
        );
      }

      case 'list':
      default: {
        const options = { status: status || undefined };
        let registered: Prediction[];
        let showOwner = false;
        if (userId) {
          registered = await getUserPredictions(userId, options);
          if (registered.length > 0) {
            const caller = await identifyCaller(request);
            showOwner = caller.isOperator || caller.userId === userId;
          }
          if (!showOwner) registered = registered.filter((p) => p.isPublic);
        } else {
          registered = await getAssetPredictions(asset ?? '', options);
          // Predictions are stored under whatever the user typed, usually the symbol.
          if (registered.length === 0 && asset && toTicker(asset) !== asset.toUpperCase()) {
            registered = await getAssetPredictions(toTicker(asset), options);
          }
        }

        let predictions: Array<Prediction | MarketPrediction> = registered.slice(0, limit);
        let source = 'registry';
        let degraded = false;

        // Markets are open predictions, and nobody's in particular.
        if (predictions.length === 0 && !registeredOnly && !userId && (!status || status === 'pending')) {
          try {
            predictions = await getMarketPredictions({ asset: asset ?? undefined, limit });
            source = 'polymarket';
          } catch (error) {
            logger.warn('Polymarket unavailable', { error: String(error) });
            degraded = true;
          }
        }

        logger.request(request.method, request.nextUrl.pathname, 200, Date.now() - startTime);

        return NextResponse.json(
          {
            success: true,
            data: showOwner ? predictions : predictions.map(withoutOwner),
            version: 'v1',
            meta: {
              endpoint: ENDPOINT,
              view: 'list',
              source,
              degraded,
              count: predictions.length,
              limit,
              filters: {
                userId: userId || undefined,
                asset: asset || undefined,
                status: status || undefined,
              },
              timestamp: new Date().toISOString(),
            },
          },
          {
            headers: {
              'Cache-Control':
                // The answer depends on who asks, and the proxy caches by URL alone.
                userId
                  ? 'private, no-store'
                  : degraded
                    ? 'no-store'
                    : 'public, s-maxage=60, stale-while-revalidate=120',
              'Access-Control-Allow-Origin': '*',
            },
          }
        );
      }
    }
  } catch (error) {
    logger.error('Failed to fetch predictions', error);
    return ApiError.internal('Failed to fetch predictions', error);
  }
}

// =============================================================================
// POST: Create or resolve prediction
// =============================================================================

export async function POST(request: NextRequest): Promise<NextResponse> {
  const logger = createRequestLogger(request);

  try {
    // A payment names no user, so callers are identified before one is collected.
    const caller = await identifyCaller(request);
    if (!caller.userId && !caller.isOperator) {
      return NextResponse.json(
        { success: false, error: 'Authentication required: sign in or send a valid API key', version: 'v1' },
        { status: 401 }
      );
    }

    // An admin key is not an API key, and this would refuse it as a malformed one.
    if (!caller.isOperator) {
      const authResponse = await hybridAuthMiddleware(request, ENDPOINT);
      if (authResponse) return authResponse;
    }

    const jsonBody = await readJsonBody(request);
    if (!jsonBody.ok) return jsonBody.response;
    const body = jsonBody.body;

    // Resolving decides scores and the leaderboard, so it is not up to users.
    if ((body?.action === 'resolve' || body?.action === 'resolve_expired') && !caller.isOperator) {
      return NextResponse.json(
        { success: false, error: 'Resolving predictions requires admin credentials', version: 'v1' },
        { status: 403 }
      );
    }

    // Resolution request
    if (body?.action === 'resolve') {
      if (!body.predictionId) {
        return NextResponse.json(
          { success: false, error: 'predictionId is required for resolution', version: 'v1' },
          { status: 400 }
        );
      }

      const prediction = await resolvePrediction(body.predictionId, body.manualOutcome);

      return NextResponse.json({
        success: true,
        data: prediction,
        message: `Prediction resolved as ${prediction.status}`,
        version: 'v1',
      });
    }

    // Cancel request
    if (body?.action === 'cancel') {
      if (!body.predictionId) {
        return NextResponse.json(
          { success: false, error: 'predictionId is required for cancellation', version: 'v1' },
          { status: 400 }
        );
      }

      const existing = await getPrediction(body.predictionId);
      if (!existing) {
        return NextResponse.json(
          { success: false, error: 'Prediction not found', version: 'v1' },
          { status: 404 }
        );
      }
      if (!caller.isOperator && existing.userId !== caller.userId) {
        return NextResponse.json(
          { success: false, error: 'Only the owner can cancel this prediction', version: 'v1' },
          { status: 403 }
        );
      }
      if (existing.status !== 'pending') {
        return NextResponse.json(
          { success: false, error: 'Only pending predictions can be cancelled', version: 'v1' },
          { status: 409 }
        );
      }

      const prediction = await cancelPrediction(existing.id, existing.userId);

      return NextResponse.json({
        success: true,
        data: prediction,
        message: 'Prediction cancelled',
        version: 'v1',
      });
    }

    // Batch resolution request
    if (body?.action === 'resolve_expired') {
      const result = await resolveExpiredPredictions();

      return NextResponse.json({
        success: true,
        data: result,
        message: `Resolved ${result.resolved} predictions, ${result.failed} failed`,
        version: 'v1',
      });
    }

    // Create new prediction
    if (!caller.userId) {
      return NextResponse.json(
        { success: false, error: 'A prediction needs an owner: sign in or use an API key', version: 'v1' },
        { status: 403 }
      );
    }

    const validation = validatePredictionInput(body, caller.userId);
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: validation.error, version: 'v1' },
        { status: 400 }
      );
    }

    const prediction = await createPrediction(validation.data);

    return NextResponse.json(
      {
        success: true,
        data: prediction,
        message: 'Prediction created successfully',
        version: 'v1',
      },
      { status: 201 }
    );
  } catch (error) {
    logger.error('Failed to process prediction request', error);
    return ApiError.internal('Failed to process prediction request', error);
  }
}

// =============================================================================
// OPTIONS: CORS support
// =============================================================================

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  });
}
