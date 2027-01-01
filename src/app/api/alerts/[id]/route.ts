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
 * Individual Alert Management API
 * 
 * Handles GET, PUT, DELETE operations for individual alert rules. Everything but reading
 * needs a session or an API key, and the rule must be the caller's own.
 */

import { type NextRequest, NextResponse } from 'next/server';
import {
  getAlertRule,
  updateAlertRule,
  deleteAlertRule,
  testTriggerAlert,
  getAlertEventsByRule,
} from '@/lib/alerts';
import { getSession } from '@/lib/auth/session';
import { db } from '@/lib/database';
import { getClientIp } from '@/lib/security';
import { alertRuleChannelsSchema, formatIssues } from '@/lib/alerts/schema';
import type { AlertCondition, AlertChannel } from '@/lib/alert-rules';
import { intParam } from '@/lib/query-params';

// Use Node.js runtime since alerts.ts uses database.ts which requires fs/path modules
export const runtime = 'nodejs';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** Who owns each alert and rule: a document per alert id. */
const OWNERS_COLLECTION = 'alert_owners';
const ANONYMOUS_PREFIX = 'ip:';

/**
 * Who is calling: the signed-in account, else the owner of a valid API key (identified by
 * its stored hash). Anonymous callers are refused in production; development servers
 * know them by address.
 */
async function getCallerId(request: NextRequest): Promise<string | null> {
  const session = await getSession().catch((error: unknown) => {
    console.warn('[Alerts] session lookup failed:', error);
    return null;
  });
  if (session) return session.userId;
  const rawKey =
    request.headers.get('x-api-key') ??
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (rawKey?.startsWith('cda_')) {
    // Loaded on demand: the key store needs its environment variables on import
    const { validateApiKey } = await import('@/lib/api-keys');
    const key = await validateApiKey(rawKey);
    if (key) return `key:${key.key}`;
  }
  return process.env.NODE_ENV === 'production' ? null : `${ANONYMOUS_PREFIX}${getClientIp(request)}`;
}

const unauthorized = () =>
  NextResponse.json(
    { error: 'Authentication required', message: 'Sign in, or send a valid X-API-Key', code: 'UNAUTHORIZED' },
    { status: 401 },
  );

/**
 * Whether the caller may change this alert. Alerts stored before owners were recorded
 * have none: for those, knowing the random id is the proof, as it was then.
 */
async function mayChange(alertId: string, callerId: string): Promise<boolean> {
  const owner = await db.getDocument<{ ownerId: string }>(OWNERS_COLLECTION, alertId);
  return !owner || owner.data.ownerId === callerId;
}

const forbidden = () =>
  NextResponse.json(
    { error: 'Forbidden', message: 'This alert belongs to another user', code: 'FORBIDDEN' },
    { status: 403 },
  );

/** The refusal when the caller may not change this rule, else null. */
async function requireOwner(request: NextRequest, alertId: string): Promise<NextResponse | null> {
  const callerId = await getCallerId(request);
  if (!callerId) return unauthorized();
  return (await mayChange(alertId, callerId)) ? null : forbidden();
}

/**
 * GET /api/alerts/[id] - Get a single alert rule
 */
export async function GET(
  request: NextRequest,
  { params }: RouteParams
): Promise<NextResponse> {
  const { id } = await params;
  const searchParams = request.nextUrl.searchParams;
  const action = searchParams.get('action');

  // Test trigger endpoint
  if (action === 'test' || id === 'test') {
    const alertId = id === 'test' ? searchParams.get('alertId') : id;
    
    if (!alertId || alertId === 'test') {
      return NextResponse.json(
        { error: 'alertId is required for test trigger' },
        { status: 400 }
      );
    }

    // A test stores an event, so it counts as a change
    const denied = await requireOwner(request, alertId);
    if (denied) return denied;

    const event = await testTriggerAlert(alertId);
    
    if (!event) {
      return NextResponse.json(
        { error: 'Alert not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      event,
    });
  }

  // Get events for this rule
  if (action === 'events') {
    const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 1000 });
    const events = await getAlertEventsByRule(id, limit);
    return NextResponse.json({
      events,
      total: events.length,
      ruleId: id,
    });
  }

  // Get the alert rule
  const alert = await getAlertRule(id);

  if (!alert) {
    return NextResponse.json(
      { error: 'Alert not found' },
      { status: 404 }
    );
  }

  return NextResponse.json({ alert });
}

/**
 * PUT /api/alerts/[id] - Update an alert rule
 */
export async function PUT(
  request: NextRequest,
  { params }: RouteParams
): Promise<NextResponse> {
  const { id } = await params;
  const denied = await requireOwner(request, id);
  if (denied) return denied;

  try {
    const body = await request.json();
    const { name, condition, channels, cooldown, enabled } = body;

    // Build updates object
    const updates: {
      name?: string;
      condition?: AlertCondition;
      channels?: AlertChannel[];
      cooldown?: number;
      enabled?: boolean;
    } = {};

    if (name !== undefined) {
      if (typeof name !== 'string' || name.trim().length === 0) {
        return NextResponse.json(
          { error: 'name must be a non-empty string' },
          { status: 400 }
        );
      }
      updates.name = name.trim();
    }
    if (condition !== undefined) updates.condition = condition as AlertCondition;
    // Channels used to be silently filtered, so a typo produced an alert that
    // never notified anyone. Reject it at the boundary instead.
    if (channels !== undefined) {
      const parsedChannels = alertRuleChannelsSchema.safeParse(channels);
      if (!parsedChannels.success) {
        return NextResponse.json(
          {
            error: 'Invalid channels for an alert rule',
            issues: formatIssues(parsedChannels.error),
            supported: ['websocket'],
          },
          { status: 400 }
        );
      }
      updates.channels = parsedChannels.data;
    }
    if (cooldown !== undefined) {
      if (typeof cooldown !== 'number' || !Number.isFinite(cooldown) || cooldown < 0) {
        return NextResponse.json(
          { error: 'cooldown must be a non-negative number of seconds' },
          { status: 400 }
        );
      }
      updates.cooldown = cooldown;
    }
    if (enabled !== undefined) {
      if (typeof enabled !== 'boolean') {
        return NextResponse.json({ error: 'enabled must be a boolean' }, { status: 400 });
      }
      updates.enabled = enabled;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { error: 'No valid updates provided' },
        { status: 400 }
      );
    }

    const alert = await updateAlertRule(id, updates);

    if (!alert) {
      return NextResponse.json(
        { error: 'Alert not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({ alert });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Invalid request body' },
      { status: 400 }
    );
  }
}

/**
 * DELETE /api/alerts/[id] - Delete an alert rule
 */
export async function DELETE(
  request: NextRequest,
  { params }: RouteParams
): Promise<NextResponse> {
  const { id } = await params;
  const denied = await requireOwner(request, id);
  if (denied) return denied;

  const success = await deleteAlertRule(id);

  if (!success) {
    return NextResponse.json(
      { error: 'Alert not found' },
      { status: 404 }
    );
  }
  await db.deleteDocument(OWNERS_COLLECTION, id);

  return NextResponse.json({
    success: true,
    message: 'Alert deleted',
    deletedId: id,
  });
}

/**
 * POST /api/alerts/[id] - Special actions (test trigger)
 */
export async function POST(
  request: NextRequest,
  { params }: RouteParams
): Promise<NextResponse> {
  const { id } = await params;
  const searchParams = request.nextUrl.searchParams;
  const action = searchParams.get('action');

  // Handle test endpoint: POST /api/alerts/test
  if (id === 'test') {
    try {
      const body = await request.json();
      const alertId = body.alertId;

      if (!alertId) {
        return NextResponse.json(
          { error: 'alertId is required' },
          { status: 400 }
        );
      }

      const denied = await requireOwner(request, alertId);
      if (denied) return denied;

      const event = await testTriggerAlert(alertId);

      if (!event) {
        return NextResponse.json(
          { error: 'Alert not found' },
          { status: 404 }
        );
      }

      return NextResponse.json({
        success: true,
        event,
      });
    } catch {
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400 }
      );
    }
  }

  // Test trigger for specific alert
  if (action === 'test') {
    const denied = await requireOwner(request, id);
    if (denied) return denied;

    const event = await testTriggerAlert(id);

    if (!event) {
      return NextResponse.json(
        { error: 'Alert not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      event,
    });
  }

  return NextResponse.json(
    { error: 'Unknown action. Use ?action=test to test trigger the alert.' },
    { status: 400 }
  );
}

/**
 * PATCH /api/alerts/[id] - Partial update (enable/disable)
 */
export async function PATCH(
  request: NextRequest,
  { params }: RouteParams
): Promise<NextResponse> {
  const { id } = await params;
  const denied = await requireOwner(request, id);
  if (denied) return denied;

  try {
    const body = await request.json();
    const { enabled } = body;

    if (typeof enabled !== 'boolean') {
      return NextResponse.json(
        { error: 'enabled (boolean) is required' },
        { status: 400 }
      );
    }

    const alert = await updateAlertRule(id, { enabled });

    if (!alert) {
      return NextResponse.json(
        { error: 'Alert not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      alert,
      message: `Alert ${enabled ? 'enabled' : 'disabled'}`,
    });
  } catch {
    return NextResponse.json(
      { error: 'Invalid request body' },
      { status: 400 }
    );
  }
}

export async function OPTIONS() {
  return new Response(null, {
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, PATCH, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
    },
  });
}
