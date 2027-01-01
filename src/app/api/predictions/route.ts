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
 * Prediction Tracking API
 * 
 * Enterprise-grade prediction registry with timestamped predictions,
 * outcome tracking, accuracy scoring, and leaderboard functionality.
 * 
 * @module api/predictions
 */

import { type NextRequest, NextResponse } from 'next/server';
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
import { isAdminAuthorized } from '@/lib/admin-auth';
import { getSession } from '@/lib/auth/session';
import { isCronRequest } from '@/lib/cron-auth';
import { checkRateLimitFromRequest, getRateLimitErrorResponse } from '@/lib/ratelimit';
import { toTicker } from '@/lib/ai-provider';
import { intParam, optionalNumParam } from '@/lib/query-params';
import { readJsonBody } from '@/lib/json-body';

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

  // The same headers the API key middleware reads.
  const apiKey =
    request.headers.get('x-api-key') || request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!apiKey?.startsWith('cda_')) return { userId: null, isOperator };
  // Loaded on demand: the key store's client needs its settings just to be imported.
  const { validateApiKey } = await import('@/lib/api-keys');
  return { userId: (await validateApiKey(apiKey))?.id ?? null, isOperator };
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

  // Required fields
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

  // Validate target date is in the future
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

  // Validate target values based on type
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

const TIMEFRAME_DAYS: Record<string, number> = { '24h': 1, '7d': 7, '30d': 30, '90d': 90 };

/** True when a registered prediction passes the `query` and `timeframe` filters. */
function matchesFilters(prediction: Prediction, query: string | undefined, withinDays: number | undefined): boolean {
  const text = [prediction.asset, prediction.assetName, prediction.reasoning, ...(prediction.tags ?? [])].join(' ').toLowerCase();
  const daysLeft = (Date.parse(prediction.targetDate) - Date.now()) / 86_400_000;
  return (
    (!query || query.toLowerCase().split(/\s+/).every((word) => text.includes(word))) &&
    (withinDays === undefined || daysLeft <= withinDays)
  );
}

/**
 * @openapi
 * /api/predictions:
 *   get:
 *     summary: List predictions with filtering
 *     description: >
 *       Lists the predictions registered here. When none match, lists open crypto
 *       markets from Polymarket instead (meta.source is "polymarket"). The owner's
 *       userId is shown, and private predictions are listed, only when the owner
 *       or an admin asks for that userId.
 *     parameters:
 *       - name: userId
 *         in: query
 *         schema:
 *           type: string
 *       - name: asset
 *         in: query
 *         description: Coin symbol or name. `coin` is accepted as an alias.
 *         schema:
 *           type: string
 *       - name: query
 *         in: query
 *         description: Words the prediction must contain. `q` is accepted as an alias.
 *         schema:
 *           type: string
 *       - name: timeframe
 *         in: query
 *         description: >
 *           Only predictions that resolve within this time. An upper bound, not a
 *           bucket: 30d includes everything 7d does.
 *         schema:
 *           type: string
 *           enum: [24h, 7d, 30d, 90d]
 *       - name: withinDays
 *         in: query
 *         description: The same bound as a number of days. Overrides `timeframe`.
 *         schema:
 *           type: number
 *       - name: status
 *         in: query
 *         schema:
 *           type: string
 *           enum: [pending, correct, incorrect, partially_correct, expired, cancelled]
 *       - name: view
 *         in: query
 *         schema:
 *           type: string
 *           enum: [list, leaderboard, analytics]
 *       - name: limit
 *         in: query
 *         schema:
 *           type: integer
 *           default: 50
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId');
    const asset = (searchParams.get('asset') ?? searchParams.get('coin'))?.trim() || null;
    const query = (searchParams.get('query') ?? searchParams.get('q'))?.trim() || undefined;
    const exactDays = optionalNumParam(searchParams, 'withinDays', { min: 0, max: 3650 });
    const timeframe = exactDays === undefined ? searchParams.get('timeframe') : null;
    const withinDays = exactDays ?? TIMEFRAME_DAYS[timeframe ?? ''];
    const status = searchParams.get('status') as PredictionStatus | null;
    const view = searchParams.get('view') || 'list';
    const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 100 });
    const minPredictions = intParam(searchParams, 'minPredictions', { fallback: 5, min: 0, max: 1000 });

    // Rate limiting
    const rateLimit = await checkRateLimitFromRequest(request);
    if (!rateLimit.allowed) {
      return getRateLimitErrorResponse(rateLimit);
    }

    // Handle different views
    switch (view) {
      case 'leaderboard': {
        const leaderboard = await getLeaderboard({ limit, minPredictions });
        return NextResponse.json({
          success: true,
          data: leaderboard.map(withoutOwner),
          meta: {
            view: 'leaderboard',
            minPredictions,
            limit,
          },
        });
      }

      case 'analytics': {
        const analytics = await getPredictionAnalytics();
        return NextResponse.json({
          success: true,
          data: analytics,
          meta: {
            view: 'analytics',
          },
        });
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

        let predictions: Array<Prediction | MarketPrediction> = registered
          .filter((p) => matchesFilters(p, query, withinDays))
          .slice(0, limit);
        let source = 'registry';
        let marketsUnavailable = false;

        // Markets are open predictions, and nobody's in particular.
        if (predictions.length === 0 && !userId && (!status || status === 'pending')) {
          try {
            predictions = await getMarketPredictions({ asset: asset ?? undefined, query, withinDays, limit });
            source = 'polymarket';
          } catch (error) {
            console.warn('[predictions] Polymarket unavailable:', String(error));
            marketsUnavailable = true;
          }
        }

        return NextResponse.json({
          success: true,
          data: showOwner ? predictions : predictions.map(withoutOwner),
          meta: {
            view: 'list',
            source,
            ...(marketsUnavailable && { marketsUnavailable, degraded: true }),
            count: predictions.length,
            limit,
            filters: {
              userId: userId || undefined,
              asset: asset || undefined,
              query,
              ...(withinDays !== undefined && {
                timeframe: timeframe ?? undefined,
                // An upper bound: 30d lists everything 7d does, and more only if more exists.
                timeframeMode: 'withinDays',
                maxResolutionDays: withinDays,
              }),
              status: status || undefined,
            },
          },
        }, {
          // The answer depends on who asks, and the proxy caches by URL alone.
          headers: userId ? { 'Cache-Control': 'private, no-store' } : undefined,
        });
      }
    }
  } catch (error) {
    console.error('Error fetching predictions:', error);
    return NextResponse.json(
      { 
        success: false, 
        error: 'Failed to fetch predictions' 
      },
      { status: 500 }
    );
  }
}

// =============================================================================
// POST: Create or resolve prediction
// =============================================================================

/**
 * @openapi
 * /api/predictions:
 *   post:
 *     summary: Create, cancel or resolve a prediction
 *     description: >
 *       Needs a signed-in session or an API key, which becomes the owner of what
 *       it creates; a userId in the body is ignored. Only the owner or an admin
 *       can cancel. `resolve` and `resolve_expired` need the admin key or the
 *       cron secret.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             oneOf:
 *               - $ref: '#/components/schemas/PredictionInput'
 *               - $ref: '#/components/schemas/ResolvePredictionInput'
 *     responses:
 *       401:
 *         description: No session, API key or admin credential
 *       403:
 *         description: Not the owner, or not an admin
 */
export async function POST(request: NextRequest) {
  try {
    // Rate limiting
    const rateLimit = await checkRateLimitFromRequest(request);
    if (!rateLimit.allowed) {
      return getRateLimitErrorResponse(rateLimit);
    }

    const caller = await identifyCaller(request);
    if (!caller.userId && !caller.isOperator) {
      return NextResponse.json(
        { success: false, error: 'Authentication required: sign in or send a valid API key' },
        { status: 401 }
      );
    }

    const jsonBody = await readJsonBody(request);
    if (!jsonBody.ok) return jsonBody.response;
    const body = jsonBody.body;

    // Resolving decides scores and the leaderboard, so it is not up to users.
    if ((body?.action === 'resolve' || body?.action === 'resolve_expired') && !caller.isOperator) {
      return NextResponse.json(
        { success: false, error: 'Resolving predictions requires admin credentials' },
        { status: 403 }
      );
    }

    // Check if this is a resolution request
    if (body?.action === 'resolve') {
      if (!body.predictionId) {
        return NextResponse.json(
          { success: false, error: 'predictionId is required for resolution' },
          { status: 400 }
        );
      }

      const prediction = await resolvePrediction(body.predictionId, body.manualOutcome);
      
      return NextResponse.json({
        success: true,
        data: prediction,
        message: `Prediction resolved as ${prediction.status}`,
      });
    }

    // Check if this is a cancel request
    if (body?.action === 'cancel') {
      if (!body.predictionId) {
        return NextResponse.json(
          { success: false, error: 'predictionId is required for cancellation' },
          { status: 400 }
        );
      }

      const existing = await getPrediction(body.predictionId);
      if (!existing) {
        return NextResponse.json(
          { success: false, error: 'Prediction not found' },
          { status: 404 }
        );
      }
      if (!caller.isOperator && existing.userId !== caller.userId) {
        return NextResponse.json(
          { success: false, error: 'Only the owner can cancel this prediction' },
          { status: 403 }
        );
      }
      if (existing.status !== 'pending') {
        return NextResponse.json(
          { success: false, error: 'Only pending predictions can be cancelled' },
          { status: 409 }
        );
      }

      const prediction = await cancelPrediction(existing.id, existing.userId);
      
      return NextResponse.json({
        success: true,
        data: prediction,
        message: 'Prediction cancelled',
      });
    }

    // Check if this is a batch resolution request
    if (body?.action === 'resolve_expired') {
      const result = await resolveExpiredPredictions();
      
      return NextResponse.json({
        success: true,
        data: result,
        message: `Resolved ${result.resolved} predictions, ${result.failed} failed`,
      });
    }

    // Otherwise, create a new prediction
    if (!caller.userId) {
      return NextResponse.json(
        { success: false, error: 'A prediction needs an owner: sign in or use an API key' },
        { status: 403 }
      );
    }

    const validation = validatePredictionInput(body, caller.userId);
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: validation.error },
        { status: 400 }
      );
    }

    const prediction = await createPrediction(validation.data);

    return NextResponse.json({
      success: true,
      data: prediction,
      message: 'Prediction created successfully',
    }, { status: 201 });

  } catch (error) {
    console.error('Error handling prediction request:', error);
    return NextResponse.json(
      { 
        success: false, 
        error: 'Failed to process request' 
      },
      { status: 500 }
    );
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
