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
 * Personalization API — Phase 4.3
 *
 * POST /api/rag/personalization   — Update the caller's preferences
 * GET  /api/rag/personalization   — Get the caller's profile / stats
 * DELETE /api/rag/personalization — Delete the caller's data (right to erasure)
 *
 * All need a session or an API key, which decide whose profile it is. A `userId` may be
 * sent, but anyone else's is refused with 403.
 */

import { type NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { getPersonalizationEngine } from '@/lib/rag/personalization';
import { UpdatePreferencesSchema, formatValidationError } from '../schemas';
import { applyRateLimit, withRateLimitHeaders, handleAPIError, logRequest } from '../middleware';
import { readJsonBody } from '@/lib/json-body';

export const runtime = 'nodejs';

const engine = getPersonalizationEngine();

/**
 * Who is calling: the signed-in account, else the owner of a valid API key. The key is
 * identified by its stored hash, never by anything the caller types.
 */
async function getCallerId(request: NextRequest): Promise<string | null> {
  const session = await getSession();
  if (session) return session.userId;
  const rawKey =
    request.headers.get('x-api-key') ??
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!rawKey?.startsWith('cda_')) return null;
  // Loaded on demand: the key store needs its environment variables on import
  const { validateApiKey } = await import('@/lib/api-keys');
  const key = await validateApiKey(rawKey);
  return key ? `key:${key.key}` : null;
}

const unauthorized = () =>
  NextResponse.json(
    { error: 'Authentication required', message: 'Sign in, or send a valid X-API-Key', code: 'UNAUTHORIZED' },
    { status: 401 },
  );

const forbidden = () =>
  NextResponse.json(
    { error: 'Forbidden', message: 'This profile belongs to another user', code: 'FORBIDDEN' },
    { status: 403 },
  );

// ─── POST: Update Preferences ─────────────────────────────────

export async function POST(request: NextRequest) {
  const rateLimitResponse = applyRateLimit(request, 'feedback');
  if (rateLimitResponse) return rateLimitResponse;

  try {
    const callerId = await getCallerId(request);
    if (!callerId) return unauthorized();

    const jsonBody = await readJsonBody(request);
    if (!jsonBody.ok) return jsonBody.response;
    const body = { ...jsonBody.body, userId: jsonBody.body?.userId ?? callerId };
    logRequest(request, 'personalization', body);

    const parsed = UpdatePreferencesSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(formatValidationError(parsed.error), { status: 400 });
    }

    const { userId, preferences } = parsed.data;
    if (userId !== callerId) return forbidden();
    const profile = engine.updatePreferences(userId, preferences);

    const response = NextResponse.json({
      success: true,
      userId: profile.userId,
      preferences: profile.preferences,
      inferredInterests: profile.inferredInterests.slice(0, 20),
    });

    return withRateLimitHeaders(response, request, 'feedback');
  } catch (error) {
    return handleAPIError(error, 'personalization');
  }
}

// ─── GET: User Stats / Export ─────────────────────────────────

export async function GET(request: NextRequest) {
  const rateLimitResponse = applyRateLimit(request, 'metrics');
  if (rateLimitResponse) return rateLimitResponse;

  try {
    logRequest(request, 'personalization-get');

    const callerId = await getCallerId(request);
    if (!callerId) return unauthorized();

    const { searchParams } = request.nextUrl;
    const userId = searchParams.get('userId') ?? callerId;
    if (userId !== callerId) return forbidden();

    // ?export=true — full data export (GDPR portability)
    if (searchParams.get('export') === 'true') {
      const data = engine.exportUserData(userId);
      if (!data) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 });
      }
      const response = NextResponse.json({ data });
      return withRateLimitHeaders(response, request, 'metrics');
    }

    // ?privacy=<true|false> — toggle privacy mode
    const privacy = searchParams.get('privacy');
    if (privacy !== null) {
      engine.setPrivacyMode(userId, privacy === 'true');
      const stats = engine.getUserStats(userId);
      const response = NextResponse.json({
        success: true,
        privacyMode: stats?.privacyMode ?? false,
      });
      return withRateLimitHeaders(response, request, 'metrics');
    }

    // Default: user stats
    const stats = engine.getUserStats(userId);
    if (!stats) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }
    const response = NextResponse.json(stats);
    return withRateLimitHeaders(response, request, 'metrics');
  } catch (error) {
    return handleAPIError(error, 'personalization-get');
  }
}

// ─── DELETE: Erase User Data ──────────────────────────────────

export async function DELETE(request: NextRequest) {
  const rateLimitResponse = applyRateLimit(request, 'feedback');
  if (rateLimitResponse) return rateLimitResponse;

  try {
    logRequest(request, 'personalization-delete');

    const callerId = await getCallerId(request);
    if (!callerId) return unauthorized();

    const userId = request.nextUrl.searchParams.get('userId') ?? callerId;
    if (userId !== callerId) return forbidden();

    const deleted = engine.deleteUser(userId);
    const response = NextResponse.json({
      success: true,
      deleted,
      message: deleted ? 'All user data has been permanently removed' : 'User not found',
    });

    return withRateLimitHeaders(response, request, 'feedback');
  } catch (error) {
    return handleAPIError(error, 'personalization-delete');
  }
}
