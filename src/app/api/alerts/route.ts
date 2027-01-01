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
 * Alerts API
 * 
 * Without parameters: current price moves and breaking news.
 *
 * Signed-in users and API key holders can also store user alerts (delivered to their
 * webhook, Telegram chat or Discord channel) and alert rules, and only they can change
 * them. Reading one takes its random id or the userId it was stored under: ids of other
 * people's alerts are never listed, and the credentials stored for delivery are never
 * returned. Development servers also take a few alerts from anonymous callers.
 * /api/cron/alerts does the checking.
 */

import { type NextRequest, NextResponse } from 'next/server';
import {
  createPriceAlert,
  createKeywordAlert,
  deleteAlert,
  toggleAlert,
  getUserAlerts,
  getAlertHistory,
  getAlertStats,
  // Enhanced alert rule functions
  getAllAlertRules,
  createAlertRule,
  getEnhancedAlertStats,
  getAlertEvents,
} from '@/lib/alerts';
import { updateAlertDelivery, withoutDeliverySecrets } from '@/lib/alerts';
import { getSession } from '@/lib/auth/session';
import { isCronRequest } from '@/lib/cron-auth';
import { db } from '@/lib/database';
import { getClientIp } from '@/lib/security';
import {
  alertNotificationSchema,
  alertNotificationUpdateSchema,
  alertRuleChannelsSchema,
  formatIssues,
  resolveNotificationSettings,
} from '@/lib/alerts/schema';
import type { AlertCondition, AlertChannel } from '@/lib/alert-rules';
import { getBreakingNews } from '@/lib/crypto-news';
import { isStale } from '@/lib/coingecko';
import { getTopCoins } from '@/lib/market-data';
import { intParam } from '@/lib/query-params';

// Use Node.js runtime since alerts.ts uses database.ts which requires fs/path modules
export const runtime = 'nodejs';

// ---------------------------------------------------------------------------
// Market alerts
// ---------------------------------------------------------------------------

interface MarketAlert {
  id: string;
  type: 'market_auto';
  kind: 'price_move' | 'breaking_news';
  severity: 'critical' | 'high' | 'medium' | 'info';
  title: string;
  message: string;
  triggeredAt: string;
  data: Record<string, unknown>;
}

const PRICE_CONDITIONS = ['above', 'below', 'percent_up', 'percent_down'];
/** Long enough that a userId cannot be guessed. */
const MIN_USER_ID_LENGTH = 16;

const MARKET_ALERTS_TTL_MS = 2 * 60_000;
/** Kept this long when one source failed, so its alerts appear soon after it recovers. */
const PARTIAL_ALERTS_TTL_MS = 15_000;
/** Longest a request waits for either upstream; a slow one still fills its own cache. */
const MARKET_ALERTS_WAIT_MS = 8_000;
const MOVE_THRESHOLD_PERCENT = 5;
const MAX_ALERTS_PER_KIND = 10;
/** On a quiet day the biggest moves are still listed, marked `info`. */
const QUIET_DAY_MOVERS = 3;

let marketAlerts: { alerts: MarketAlert[]; expiresAt: number } | null = null;
let marketAlertsInflight: Promise<MarketAlert[]> | null = null;

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function loadPriceAlerts(): Promise<MarketAlert[]> {
  const coins = await getTopCoins(100);
  // Every price provider is down and these are the last known prices
  const stale = isStale(coins);
  const movers = coins
    .filter((c) => Number.isFinite(c.price_change_percentage_24h))
    .sort(
      (a, b) => Math.abs(b.price_change_percentage_24h) - Math.abs(a.price_change_percentage_24h),
    );
  const large = movers.filter(
    (c) => Math.abs(c.price_change_percentage_24h) > MOVE_THRESHOLD_PERCENT,
  );
  const selected =
    large.length > 0 ? large.slice(0, MAX_ALERTS_PER_KIND) : movers.slice(0, QUIET_DAY_MOVERS);
  const triggeredAt = new Date().toISOString();

  return selected.map((coin) => {
    const change = coin.price_change_percentage_24h;
    const size = Math.abs(change);
    const symbol = coin.symbol.toUpperCase();
    const direction = change >= 0 ? 'up' : 'down';
    return {
      id: `market-price-${coin.id}-${direction}`,
      type: 'market_auto',
      kind: 'price_move',
      severity:
        size >= 20 ? 'critical' : size >= 10 ? 'high' : size > MOVE_THRESHOLD_PERCENT ? 'medium' : 'info',
      title: `${symbol} ${direction} ${size.toFixed(1)}% in 24h`,
      message: `${coin.name} (${symbol}) is ${direction} ${size.toFixed(2)}% over 24 hours at $${coin.current_price}${stale ? ' (last known price)' : ''}.`,
      triggeredAt,
      data: {
        coinId: coin.id,
        symbol,
        price: coin.current_price,
        changePercent24h: change,
        marketCapRank: coin.market_cap_rank,
        ...(stale && { _stale: true }),
      },
    };
  });
}

async function loadNewsAlerts(): Promise<MarketAlert[]> {
  const { articles } = await getBreakingNews(MAX_ALERTS_PER_KIND);
  return articles.map((article) => ({
    id: `market-news-${article.link}`,
    type: 'market_auto',
    kind: 'breaking_news',
    severity: 'high',
    title: article.title,
    message: article.description || article.title,
    triggeredAt: article.pubDate,
    data: { link: article.link, source: article.source, category: article.category },
  }));
}

/** Current price moves and breaking news, cached for two minutes. */
async function getMarketAlerts(): Promise<MarketAlert[]> {
  if (marketAlerts && marketAlerts.expiresAt > Date.now()) return marketAlerts.alerts;

  marketAlertsInflight ??= (async () => {
    try {
      const results = await Promise.allSettled([
        within(loadPriceAlerts(), MARKET_ALERTS_WAIT_MS),
        within(loadNewsAlerts(), MARKET_ALERTS_WAIT_MS),
      ]);
      const alerts = results.flatMap((result) => {
        if (result.status === 'fulfilled') return result.value;
        console.warn('[Alerts] market alert source failed:', result.reason);
        return [];
      });
      // Never cache "nothing": both upstreams failing is not a quiet market
      if (alerts.length > 0) {
        const complete = results.every((result) => result.status === 'fulfilled');
        const ttl = complete ? MARKET_ALERTS_TTL_MS : PARTIAL_ALERTS_TTL_MS;
        marketAlerts = { alerts, expiresAt: Date.now() + ttl };
      }
      return alerts;
    } finally {
      marketAlertsInflight = null;
    }
  })();
  return marketAlertsInflight;
}

// ---------------------------------------------------------------------------
// Ownership
// ---------------------------------------------------------------------------

/** Who owns each alert and rule: a document per alert id. */
const OWNERS_COLLECTION = 'alert_owners';
const ANONYMOUS_PREFIX = 'ip:';
/** Alerts and rules one address may have stored without an account (development only). */
const MAX_ANONYMOUS_ALERTS = 5;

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

const recordOwner = (alertId: string, ownerId: string) =>
  db.saveDocument(OWNERS_COLLECTION, alertId, { ownerId });

async function hasReachedAnonymousLimit(callerId: string): Promise<boolean> {
  const owners = await db.listDocuments<{ ownerId: string }>(OWNERS_COLLECTION, { limit: 10000 });
  return owners.filter((owner) => owner.data.ownerId === callerId).length >= MAX_ANONYMOUS_ALERTS;
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const action = searchParams.get('action');
  const userId = searchParams.get('userId');

  if (action === 'check' || action === 'evaluate') {
    return NextResponse.json(
      { error: 'Alerts are checked automatically every minute. No request is needed.' },
      { status: 410 },
    );
  }

  // Everyone's alerts: for the operator of this server only
  if (action && ['stats', 'rules', 'list', 'events'].includes(action) && !isCronRequest(request)) {
    return NextResponse.json(
      {
        error:
          'Alerts of other users are not listed. Use GET /api/alerts/{id} for a rule, ?action=events there for its events, or ?userId= for your own alerts.',
      },
      { status: 403 },
    );
  }

  if (action === 'stats') {
    const [legacyStats, enhancedStats] = await Promise.all([
      getAlertStats(),
      getEnhancedAlertStats(),
    ]);
    return NextResponse.json({
      legacy: legacyStats,
      enhanced: enhancedStats,
    });
  }

  if (action === 'rules' || action === 'list') {
    const alerts = await getAllAlertRules();
    return NextResponse.json({
      alerts,
      total: alerts.length,
    });
  }

  // Get recent alert events
  if (action === 'events') {
    const limit = intParam(searchParams, 'limit', { fallback: 100, min: 1, max: 1000 });
    const events = await getAlertEvents(limit);
    return NextResponse.json({
      events,
      total: events.length,
    });
  }

  // Get user alerts (legacy)
  if (userId) {
    const [alerts, history] = await Promise.all([
      getUserAlerts(userId),
      getAlertHistory(userId),
    ]);

    return NextResponse.json({
      alerts: {
        priceAlerts: alerts.priceAlerts.map(withoutDeliverySecrets),
        keywordAlerts: alerts.keywordAlerts.map(withoutDeliverySecrets),
      },
      history,
    });
  }

  const alerts = await getMarketAlerts();
  return NextResponse.json({
    alerts,
    total: alerts.length,
    source: 'market_auto',
    ...(alerts.length === 0 ? { note: 'Live market and news sources are unavailable right now.' } : {}),
  });
}

export async function POST(request: NextRequest) {
  const callerId = await getCallerId(request);
  if (!callerId) return unauthorized();
  const isAnonymous = callerId.startsWith(ANONYMOUS_PREFIX);

  try {
    const body = await request.json();
    const { type, userId: requestedUserId, name, condition, channels, cooldown, ...options } = body;

    if (!isAnonymous && requestedUserId !== undefined && requestedUserId !== callerId) {
      return NextResponse.json(
        {
          error: 'Forbidden',
          message: 'Leave userId out: alerts are stored under your own account or API key',
          code: 'FORBIDDEN',
        },
        { status: 403 }
      );
    }
    const userId = isAnonymous ? requestedUserId : callerId;

    if (isAnonymous && (await hasReachedAnonymousLimit(callerId))) {
      return NextResponse.json(
        {
          error: 'Too many alerts',
          message: `Without an account, at most ${MAX_ANONYMOUS_ALERTS} alerts can be stored. Delete one, or sign in.`,
        },
        { status: 429 }
      );
    }

    // Enhanced alert rule creation
    if (type === 'rule' || (condition && typeof condition === 'object')) {
      if (!name || typeof name !== 'string') {
        return NextResponse.json(
          { error: 'name is required for alert rules' },
          { status: 400 }
        );
      }

      if (!condition || typeof condition !== 'object') {
        return NextResponse.json(
          { error: 'condition object is required for alert rules' },
          { status: 400 }
        );
      }

      let alertChannels: AlertChannel[] = ['websocket'];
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
        alertChannels = parsedChannels.data;
      }

      try {
        const alert = await createAlertRule(name, condition as AlertCondition, alertChannels, {
          cooldown: typeof cooldown === 'number' ? cooldown : undefined,
        });
        await recordOwner(alert.id, callerId);
        return NextResponse.json({ alert }, { status: 201 });
      } catch (error) {
        return NextResponse.json(
          { error: error instanceof Error ? error.message : 'Invalid alert rule' },
          { status: 400 }
        );
      }
    }

    // Legacy user-based alerts
    if (!userId) {
      return NextResponse.json(
        { error: 'userId is required for legacy alerts, or use type: "rule" with condition' },
        { status: 400 }
      );
    }

    if (typeof userId !== 'string' || userId.length < MIN_USER_ID_LENGTH) {
      return NextResponse.json(
        {
          error: `userId must be at least ${MIN_USER_ID_LENGTH} characters. It works like a password: anyone who knows it can read these alerts, so use a long random value.`,
        },
        { status: 400 }
      );
    }

    // Notification channels are user-supplied endpoints, so they are validated
    // before anything is stored: a webhook URL we would later POST to is an
    // SSRF surface, and a half-configured Telegram alert would fail silently
    // at trigger time instead of at create time.
    const parsedNotification = alertNotificationSchema.safeParse({
      notificationChannel: options.notificationChannel,
      notifyVia: options.notifyVia,
      email: options.email,
      delivery: options.delivery,
    });

    if (!parsedNotification.success) {
      return NextResponse.json(
        {
          error: 'Invalid notification settings',
          issues: formatIssues(parsedNotification.error),
        },
        { status: 400 }
      );
    }

    const { notifyVia, delivery, generatedWebhookSecret } = resolveNotificationSettings(
      parsedNotification.data
    );

    if (type === 'price') {
      if (!options.coinId || !condition || options.threshold === undefined) {
        return NextResponse.json(
          { error: 'coinId, condition, and threshold are required for price alerts' },
          { status: 400 }
        );
      }
      if (
        typeof options.coinId !== 'string' ||
        !PRICE_CONDITIONS.includes(condition) ||
        !Number.isFinite(options.threshold)
      ) {
        return NextResponse.json(
          {
            error: `coinId must be a CoinGecko id, condition one of ${PRICE_CONDITIONS.join(', ')}, and threshold a number`,
          },
          { status: 400 }
        );
      }

      const alert = await createPriceAlert(userId, { ...options, condition, notifyVia, delivery });
      await recordOwner(alert.id, callerId);
      return NextResponse.json(
        {
          success: true,
          alert: withoutDeliverySecrets(alert),
          // Returned once, at creation. Store it: we never echo it again.
          ...(generatedWebhookSecret ? { webhookSecret: generatedWebhookSecret } : {}),
        },
        { status: 201 }
      );
    }

    if (type === 'keyword') {
      const { keywords } = options;
      if (
        !Array.isArray(keywords) ||
        keywords.length === 0 ||
        !keywords.every((word) => typeof word === 'string' && word.trim())
      ) {
        return NextResponse.json(
          { error: 'keywords must be a list of words for keyword alerts' },
          { status: 400 }
        );
      }

      const alert = await createKeywordAlert(userId, { ...options, notifyVia, delivery });
      await recordOwner(alert.id, callerId);
      return NextResponse.json(
        {
          success: true,
          alert: withoutDeliverySecrets(alert),
          ...(generatedWebhookSecret ? { webhookSecret: generatedWebhookSecret } : {}),
        },
        { status: 201 }
      );
    }

    return NextResponse.json(
      { error: 'type must be "price", "keyword", or "rule"' },
      { status: 400 }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid request body' },
      { status: 400 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const callerId = await getCallerId(request);
  if (!callerId) return unauthorized();

  const searchParams = request.nextUrl.searchParams;
  const alertId = searchParams.get('alertId') || searchParams.get('id');

  if (!alertId) {
    return NextResponse.json(
      { error: 'alertId is required' },
      { status: 400 }
    );
  }

  if (!(await mayChange(alertId, callerId))) return forbidden();

  // Try legacy alerts first, then enhanced alert rules
  const { deleteAlertRule } = await import('@/lib/alerts');
  let success = await deleteAlert(alertId);
  
  if (!success) {
    success = await deleteAlertRule(alertId);
  }
  if (success) await db.deleteDocument(OWNERS_COLLECTION, alertId);

  return NextResponse.json({
    success,
    message: success ? 'Alert deleted' : 'Alert not found',
  });
}

export async function PATCH(request: NextRequest) {
  const callerId = await getCallerId(request);
  if (!callerId) return unauthorized();

  try {
    const body = await request.json();
    const { alertId, active } = body;

    if (!alertId) {
      return NextResponse.json({ error: 'alertId is required' }, { status: 400 });
    }
    if (!(await mayChange(alertId, callerId))) return forbidden();

    // Notification-only update: move an existing alert onto (or off) a channel
    // without deleting and recreating it.
    if (
      body.notificationChannel !== undefined ||
      body.notifyVia !== undefined ||
      body.delivery !== undefined
    ) {
      const parsed = alertNotificationUpdateSchema.safeParse({
        notificationChannel: body.notificationChannel,
        notifyVia: body.notifyVia,
        email: body.email,
        delivery: body.delivery,
      });

      if (!parsed.success) {
        return NextResponse.json(
          { error: 'Invalid notification settings', issues: formatIssues(parsed.error) },
          { status: 400 }
        );
      }

      const { notifyVia, delivery, generatedWebhookSecret } = resolveNotificationSettings(
        parsed.data
      );
      const updated = await updateAlertDelivery(alertId, { notifyVia, delivery });

      if (!updated) {
        return NextResponse.json({ error: 'Alert not found' }, { status: 404 });
      }

      if (typeof active === 'boolean') {
        await toggleAlert(alertId, active);
      }

      return NextResponse.json({
        success: true,
        alert: withoutDeliverySecrets(updated),
        ...(generatedWebhookSecret ? { webhookSecret: generatedWebhookSecret } : {}),
        message: 'Notification settings updated',
      });
    }

    if (typeof active !== 'boolean') {
      return NextResponse.json(
        { error: 'active (boolean), or a notificationChannel/notifyVia/delivery block, is required' },
        { status: 400 }
      );
    }

    // Try legacy alerts first, then enhanced alert rules
    const { updateAlertRule } = await import('@/lib/alerts');
    let success = await toggleAlert(alertId, active);
    
    if (!success) {
      const updated = await updateAlertRule(alertId, { enabled: active });
      success = updated !== null;
    }

    return NextResponse.json({
      success,
      message: success ? `Alert ${active ? 'enabled' : 'disabled'}` : 'Alert not found',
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
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, PATCH, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
    },
  });
}
