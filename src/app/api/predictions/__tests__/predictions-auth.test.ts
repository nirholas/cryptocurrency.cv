// @vitest-environment node
/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Who may change predictions, and what everyone else gets to see. The store,
 * the payment gate and the admin and cron checks are the real ones; only the
 * session, the key lookup, prices and the network are stand-ins.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type * as ApiKeys from '@/lib/api-keys';

const mocks = vi.hoisted(() => ({ getSession: vi.fn(), validateApiKey: vi.fn(), fetch: vi.fn() }));

vi.mock('@vercel/kv', () => ({ kv: {} }));
// Pulls in next/server in a form vitest cannot resolve; no payment gets that far here.
vi.mock('@x402/next', () => ({ paymentProxy: vi.fn(), withX402: vi.fn() }));
vi.mock('@/lib/auth/session', () => ({ getSession: mocks.getSession }));
vi.mock('@/lib/api-keys', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiKeys>()),
  validateApiKey: mocks.validateApiKey,
  checkRateLimit: async () => ({ allowed: true, remaining: 1, limit: 1, resetAt: 0 }),
}));
vi.mock('@/lib/market-data', () => ({
  getTopCoins: async () => [{ id: 'bitcoin', symbol: 'btc', current_price: 50_000 }],
}));
vi.mock('@/lib/ratelimit', () => ({
  checkRateLimitFromRequest: async () => ({ allowed: true }),
  getRateLimitErrorResponse: vi.fn(),
  isRedisConfigured: () => false,
  checkRateLimit: vi.fn(),
}));

import { GET, POST } from '../route';
import { GET as GET_V1, POST as POST_V1 } from '../../v1/predictions/route';
import { cache, staleCache } from '@/lib/cache';
import { db } from '@/lib/database';
import { createPrediction, getPrediction, type PredictionInput } from '@/lib/predictions';

const ADMIN = { authorization: 'Bearer admin-secret' };
const CRON = { authorization: 'Bearer cron-secret' };
const KEY = { 'x-api-key': 'cda_pro_valid' };

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const input = () => ({ type: 'event', asset: 'BTC', targetDate: inDays(5), timeframe: '1w', confidence: 60 });
const signIn = (userId: string) => mocks.getSession.mockResolvedValue({ userId, email: 'x@example.com', role: 'developer' });
const register = (userId: string, extra: Partial<PredictionInput> = {}) =>
  createPrediction({ ...input(), userId, ...extra } as PredictionInput);

const market = (id: string, days: number) => ({
  id, question: `Will Bitcoin reach $${id}0,000?`, slug: `m-${id}`, active: true, closed: false,
  endDate: inDays(days), startDate: inDays(-1), outcomes: '["Yes", "No"]', outcomePrices: '["0.1", "0.9"]',
});

beforeEach(async () => {
  vi.stubEnv('ADMIN_API_KEY', 'admin-secret');
  vi.stubEnv('CRON_SECRET', 'cron-secret');
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.getSession.mockResolvedValue(null);
  mocks.validateApiKey.mockImplementation(async (key: string) =>
    key === KEY['x-api-key'] ? { id: 'key_1', tier: 'pro', keyPrefix: 'cda_pro_vali' } : null,
  );
  mocks.fetch.mockImplementation(async (url: string) =>
    Response.json(new URL(url).searchParams.get('offset') === '0' ? [market('6', 3), market('7', 20)] : []),
  );
  cache.clear();
  staleCache.clear();
  for (const collection of ['predictions', 'prediction_user_stats']) {
    for (const doc of await db.listDocuments(collection, { limit: 1000 })) await db.deleteDocument(collection, doc.id);
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each([
  ['/api/predictions', GET, POST],
  ['/api/v1/predictions', GET_V1, POST_V1],
])('%s', (path, get, post) => {
  const send = async (body: unknown, headers: Record<string, string> = {}) => {
    const response = await post(
      new NextRequest(`http://localhost${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', ...headers },
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  const read = async (query = '', headers: Record<string, string> = {}) => {
    const response = await get(new NextRequest(`http://localhost${path}${query}`, { headers }));
    return { status: response.status, headers: response.headers, body: await response.json() };
  };

  describe('without credentials', () => {
    const attempts = (predictionId: string) => [
      { ...input(), userId: 'alice' },
      { action: 'cancel', predictionId, userId: 'alice' },
      { action: 'resolve', predictionId, manualOutcome: { status: 'correct' } },
      { action: 'resolve_expired' },
    ];

    it('refuses every mutation', async () => {
      const { id } = await register('alice');
      for (const body of attempts(id)) expect((await send(body)).status).toBe(401);
      expect((await getPrediction(id))?.status).toBe('pending');
      expect(await db.listDocuments('predictions')).toHaveLength(1);
    });

    it('takes no unknown key, wrong secret or payment header for an identity', async () => {
      const guesses: Record<string, string>[] = [
        { 'x-api-key': 'cda_pro_guess' },
        { authorization: 'Bearer wrong' },
        { 'x-payment': 'anything' },
        { 'x-x402-settled': '1' },
      ];
      for (const headers of guesses) {
        expect((await send(input(), headers)).status).toBe(401);
      }
    });

    it('is not an operator just because no secrets are configured', async () => {
      vi.stubEnv('ADMIN_API_KEY', '');
      vi.stubEnv('ADMIN_TOKEN', '');
      vi.stubEnv('CRON_SECRET', '');
      expect((await send({ action: 'resolve_expired' })).status).toBe(401);
      signIn('mallory');
      expect((await send({ action: 'resolve_expired' })).status).toBe(403);
    });
  });

  describe('as a regular user', () => {
    it('cannot resolve, not even their own prediction', async () => {
      const { id } = await register('alice');
      signIn('alice');
      expect((await send({ action: 'resolve', predictionId: id, manualOutcome: { status: 'correct' } })).status).toBe(403);
      expect((await send({ action: 'resolve', predictionId: id })).status).toBe(403);
      expect((await send({ action: 'resolve_expired' })).status).toBe(403);
      expect((await send({ action: 'resolve_expired' }, KEY)).status).toBe(403);
      expect((await getPrediction(id))?.status).toBe('pending');
    });

    it('creates as themselves, whatever userId they send', async () => {
      signIn('mallory');
      const created = await send({ ...input(), userId: 'alice' });
      expect(created).toMatchObject({ status: 201, body: { data: { userId: 'mallory' } } });
      expect((await getPrediction(created.body.data.id))?.userId).toBe('mallory');
    });

    it('creates as the API key when there is no session', async () => {
      expect(await send({ ...input(), userId: 'alice' }, KEY)).toMatchObject({
        status: 201,
        body: { data: { userId: 'key_1' } },
      });
    });

    it('cancels only their own', async () => {
      const { id } = await register('alice');
      signIn('mallory');
      expect((await send({ action: 'cancel', predictionId: id, userId: 'alice' })).status).toBe(403);
      expect((await getPrediction(id))?.status).toBe('pending');

      signIn('alice');
      expect(await send({ action: 'cancel', predictionId: id })).toMatchObject({
        status: 200,
        body: { data: { status: 'cancelled' } },
      });
      expect((await send({ action: 'cancel', predictionId: id })).status).toBe(409);
      expect((await send({ action: 'cancel', predictionId: 'pred_none' })).status).toBe(404);
    });
  });

  describe.each([['the admin key', ADMIN], ['the cron secret', CRON]])('with %s', (_name, headers) => {
    it('resolves one prediction, or all expired ones', async () => {
      const { id } = await register('alice');
      expect(
        await send({ action: 'resolve', predictionId: id, manualOutcome: { status: 'correct' } }, headers),
      ).toMatchObject({ status: 200, body: { data: { status: 'correct' } } });

      const expired = await register('alice', { type: 'price_above', targetValue: 40_000, targetDate: inDays(-1) });
      expect(await send({ action: 'resolve_expired' }, headers)).toMatchObject({
        status: 200,
        body: { data: { resolved: 1, failed: 0 } },
      });
      expect((await getPrediction(expired.id))?.status).toBe('correct');
    });

    it('cancels for the owner, but owns no predictions', async () => {
      const { id } = await register('alice');
      expect((await send({ action: 'cancel', predictionId: id }, headers)).status).toBe(200);
      expect((await send({ ...input(), userId: 'alice' }, headers)).status).toBe(403);
    });
  });

  describe('GET', () => {
    it('keeps owners out of public lists and the leaderboard', async () => {
      const { id } = await register('alice-account-id');
      await send({ action: 'resolve', predictionId: id, manualOutcome: { status: 'correct' } }, ADMIN);
      for (const query of ['', '?asset=BTC', '?view=leaderboard&minPredictions=0', '?view=analytics']) {
        const { status, body } = await read(query);
        expect(status).toBe(200);
        expect(JSON.stringify(body)).not.toMatch(/userId|alice-account-id/);
      }
      expect((await read('?asset=BTC')).body.data[0].id).toBe(id);
      expect((await read('?view=leaderboard&minPredictions=0')).body.data).toHaveLength(1);
    });

    it('shows private predictions and the owner only to the owner', async () => {
      const shown = await register('alice');
      const hidden = await register('alice', { isPublic: false });
      const ids = (body: { data: { id: string }[] }) => body.data.map((p) => p.id).sort();

      for (const user of [null, 'mallory']) {
        if (user) signIn(user);
        const other = await read('?userId=alice');
        expect(ids(other.body)).toEqual([shown.id]);
        expect(other.body.data[0]).not.toHaveProperty('userId');
        expect(other.headers.get('cache-control')).toBe('private, no-store');
      }

      signIn('alice');
      const own = await read('?userId=alice');
      expect(ids(own.body)).toEqual([shown.id, hidden.id].sort());
      expect(own.body.data[0].userId).toBe('alice');
      expect(own.headers.get('cache-control')).toBe('private, no-store');
    });

    it('lists live markets when nothing is registered, without an owner', async () => {
      const { body } = await read();
      expect(body.meta).toMatchObject({ source: 'polymarket', count: 2 });
      expect(body.data[0]).toMatchObject({ id: 'polymarket_6', source: 'polymarket' });
      expect(body.data[0]).not.toHaveProperty('userId');
    });

    it('says so when the markets are unavailable', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      mocks.fetch.mockRejectedValue(new Error('down'));
      expect((await read()).body).toMatchObject({ data: [], meta: { count: 0, degraded: true } });
    });
  });
});

describe('GET /api/predictions timeframe', () => {
  const list = async (query: string) =>
    (await GET(new NextRequest(`http://localhost/api/predictions${query}`))).json();

  it('says that it is an upper bound', async () => {
    const week = await list('?timeframe=7d');
    expect(week.meta.filters).toMatchObject({ timeframe: '7d', timeframeMode: 'withinDays', maxResolutionDays: 7 });
    expect(week.meta.count).toBe(1);
    expect((await list('?timeframe=30d')).meta).toMatchObject({ count: 2, filters: { maxResolutionDays: 30 } });
    expect((await list('')).meta.filters).not.toHaveProperty('maxResolutionDays');
  });

  it('takes the bound as a number of days, which wins over timeframe', async () => {
    const { meta } = await list('?withinDays=10&timeframe=30d');
    expect(meta).toMatchObject({ count: 1, filters: { timeframeMode: 'withinDays', maxResolutionDays: 10 } });
    expect(meta.filters).not.toHaveProperty('timeframe');
  });
});

describe('GET /api/v1/predictions source', () => {
  const list = async (query: string) =>
    (await GET_V1(new NextRequest(`http://localhost/api/v1/predictions${query}`))).json();

  it('leaves markets out on request, and for one user or a resolved status', async () => {
    for (const query of ['?source=registered', '?userId=alice', '?status=correct']) {
      expect(await list(query)).toMatchObject({ data: [], meta: { source: 'registry', degraded: false, count: 0 } });
    }
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
