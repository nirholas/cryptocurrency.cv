/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Who may call the routes that change something: the operator, the scheduler, or the
 * user the data belongs to, and never an anonymous caller in production.
 */

import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  /** Keys are stored, and identified, by their SHA-256 hash. */
  bobKeyHash: 'b0b'.padEnd(64, '0'),
  session: null as { userId: string; email: string; role: string } | null,
  docs: new Map<string, Map<string, unknown>>(),
  execute: vi.fn(),
  casPut: vi.fn(),
  getLatestNews: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getSession: async () => mocks.session }));
vi.mock('@/lib/api-keys', () => ({
  // Only this key exists; any other cda_ string is a made-up one
  validateApiKey: async (raw: string) => (raw === 'cda_pro_bob' ? { key: mocks.bobKeyHash } : null),
}));
vi.mock('@/lib/database', () => {
  const collection = (name: string) => {
    if (!mocks.docs.has(name)) mocks.docs.set(name, new Map());
    return mocks.docs.get(name)!;
  };
  const wrap = (id: string, data: unknown) => ({ id, data: structuredClone(data) });
  const db = {
    get: async () => null,
    set: async () => undefined,
    saveDocument: async (name: string, id: string, data: unknown) =>
      void collection(name).set(id, structuredClone(data)),
    getDocument: async (name: string, id: string) =>
      collection(name).has(id) ? wrap(id, collection(name).get(id)) : null,
    listDocuments: async (name: string) => [...collection(name)].map(([id, data]) => wrap(id, data)),
    deleteDocument: async (name: string, id: string) => collection(name).delete(id),
  };
  return { db, default: db };
});
vi.mock('@/lib/pipeline', () => ({
  getPipelineExecutor: () => ({ execute: mocks.execute }),
  generateFreshnessReport: vi.fn(),
}));
vi.mock('@/lib/content-addressable', () => ({
  cas: { put: mocks.casPut, getBlock: async () => ({ size: 1 }) },
}));
vi.mock('@/lib/ratelimit', async (original) => ({
  ...(await original<typeof import('@/lib/ratelimit')>()),
  checkRateLimitFromRequest: async () => ({ allowed: true }),
}));
vi.mock('@/lib/crypto-news', async (original) => ({
  ...(await original<typeof import('@/lib/crypto-news')>()),
  getLatestNews: mocks.getLatestNews,
}));

import * as alerts from '@/app/api/alerts/route';
import * as alertById from '@/app/api/alerts/[id]/route';
import * as archiveWebhook from '@/app/api/archive/webhook/route';
import * as cache from '@/app/api/cache/route';
import * as pipelines from '@/app/api/pipelines/route';
import * as holding from '@/app/api/portfolio/holding/route';
import * as personalization from '@/app/api/rag/personalization/route';
import * as social from '@/app/api/social/monitor/route';
import * as casRoute from '@/app/api/storage/cas/route';
import { newsCache } from '@/lib/cache';
import { createPortfolio, getPortfolio } from '@/lib/portfolio';
import { getPersonalizationEngine } from '@/lib/rag/personalization';
import { INTERNAL_HEADER, internalRequestToken } from '@/middleware/first-party';

const CRON = { authorization: 'Bearer cron-secret-for-this-test' };
const ADMIN = { authorization: 'Bearer admin-token-for-this-test' };
const BOB_KEY = { 'x-api-key': 'cda_pro_bob' };
const ALICE = { userId: '11111111-1111-4111-8111-111111111111', email: 'alice@example.com', role: 'user' };
const BOB = { ...ALICE, userId: '22222222-2222-4222-8222-222222222222', email: 'bob@example.com' };

function request(path: string, method: string, headers: Record<string, string> = {}, body?: unknown) {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers,
    ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
}

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('CRON_SECRET', 'cron-secret-for-this-test');
  vi.stubEnv('ADMIN_API_KEY', 'admin-token-for-this-test');
  vi.stubEnv('FIRST_PARTY_SECRET', 'first-party-secret-for-this-test');
  mocks.session = null;
  mocks.docs.clear();
  mocks.execute.mockResolvedValue({ status: 'success' });
  mocks.casPut.mockResolvedValue('cid-1');
  mocks.getLatestNews.mockResolvedValue({ articles: [] });
});

describe('POST /api/pipelines', () => {
  const run = (headers?: Record<string, string>) =>
    pipelines.POST(request('/api/pipelines', 'POST', headers, { pipelineId: 'news' }));

  it('refuses a caller who only claims to be internal', async () => {
    expect((await run({ 'x-internal-cron': '1' })).status).toBe(401);
    expect((await run({ 'x-internal-cron': '1', [INTERNAL_HEADER]: 'forged' })).status).toBe(401);
    expect((await run({ authorization: 'Bearer wrong' })).status).toBe(401);
    vi.stubEnv('CRON_SECRET', '');
    vi.stubEnv('ADMIN_API_KEY', '');
    expect((await run({ 'x-internal-cron': '1' })).status).toBe(401);
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('runs for the scheduler, the operator and this server itself', async () => {
    expect((await run(CRON)).status).toBe(200);
    expect((await run(ADMIN)).status).toBe(200);
    expect((await run({ [INTERNAL_HEADER]: await internalRequestToken() })).status).toBe(200);
    expect(mocks.execute).toHaveBeenCalledTimes(3);
  });
});

describe('operator routes', () => {
  it('DELETE /api/cache clears nothing without the admin token', async () => {
    newsCache.set('kept', 'value', 60);
    expect((await cache.DELETE(request('/api/cache', 'DELETE'))).status).toBe(401);
    expect((await cache.DELETE(request('/api/cache', 'DELETE', CRON))).status).toBe(401);
    expect(newsCache.get('kept')).toBe('value');

    expect((await cache.DELETE(request('/api/cache', 'DELETE', ADMIN))).status).toBe(200);
    expect(newsCache.get('kept')).toBeNull();
  });

  it('POST /api/storage/cas stores only for the operator', async () => {
    const put = (headers?: Record<string, string>, body: unknown = { content: 'text' }) =>
      casRoute.POST(request('/api/storage/cas', 'POST', headers, body));
    expect((await put()).status).toBe(401);
    expect(mocks.casPut).not.toHaveBeenCalled();
    expect((await put(ADMIN)).status).toBe(200);
    expect(mocks.casPut).toHaveBeenCalledWith('text', expect.anything());
    expect((await put(ADMIN, '{not json')).status).toBe(400);
  });

  it('POST /api/storage/cas refuses a body over 1 MB, whatever its declared length', async () => {
    const large = JSON.stringify({ content: 'x'.repeat(1024 * 1024) });
    for (const length of [{}, { 'content-length': '10' }, { 'content-length': String(large.length) }]) {
      const response = await casRoute.POST(
        request('/api/storage/cas', 'POST', { ...ADMIN, ...length }, large),
      );
      expect(response.status).toBe(413);
    }
    expect(mocks.casPut).not.toHaveBeenCalled();
  });

  it('/api/social/monitor takes channels from the operator and messages from the scheduler too', async () => {
    const post = (headers: Record<string, string>, body: unknown) =>
      social.POST(request('/api/social/monitor', 'POST', headers, body));
    const put = (headers: Record<string, string>) =>
      social.PUT(request('/api/social/monitor', 'PUT', headers, { platform: 'discord', messages: [{ content: 'BTC' }] }));
    const channel = { platform: 'discord', channelId: '1', name: 'one' };
    const add = { action: 'add_channel', channel };
    const remove = { action: 'remove_channel', channel };
    const ingest = { action: 'ingest', message: { content: 'BTC' } };

    for (const body of [add, remove, ingest]) expect((await post({}, body)).status).toBe(401);
    expect((await put({})).status).toBe(401);

    for (const body of [add, remove]) expect((await post(CRON, body)).status).toBe(401);
    expect((await post(CRON, ingest)).status).toBe(200);
    expect((await put(CRON)).status).toBe(200);

    for (const body of [add, remove, ingest]) expect((await post(ADMIN, body)).status).toBe(200);
  });
});

describe('/api/rag/personalization', () => {
  const path = '/api/rag/personalization';
  const engine = getPersonalizationEngine();
  const save = (body: object, headers?: Record<string, string>) =>
    personalization.POST(request(path, 'POST', headers, { preferences: { interests: ['DeFi'] }, ...body }));

  beforeEach(() => {
    engine.deleteUser(ALICE.userId);
    engine.deleteUser(BOB.userId);
  });

  it('refuses anonymous callers and made-up keys', async () => {
    for (const headers of [{}, { 'x-api-key': 'cda_made_up' }]) {
      expect((await save({ userId: ALICE.userId }, headers)).status).toBe(401);
      for (const query of ['', `?userId=${ALICE.userId}`, `?userId=${ALICE.userId}&export=true`]) {
        expect((await personalization.GET(request(path + query, 'GET', headers))).status).toBe(401);
        expect((await personalization.DELETE(request(path + query, 'DELETE', headers))).status).toBe(401);
      }
    }
    expect(engine.getProfile(ALICE.userId)).toBeUndefined();
  });

  it("keeps a user out of another user's profile", async () => {
    mocks.session = ALICE;
    expect((await save({})).status).toBe(200);

    mocks.session = BOB;
    expect((await save({ userId: ALICE.userId, preferences: {} })).status).toBe(403);
    for (const query of ['', '&export=true', '&privacy=true']) {
      const url = `${path}?userId=${ALICE.userId}${query}`;
      expect((await personalization.GET(request(url, 'GET'))).status).toBe(403);
    }
    const erase = request(`${path}?userId=${ALICE.userId}`, 'DELETE');
    expect((await personalization.DELETE(erase)).status).toBe(403);
    expect(engine.getProfile(ALICE.userId)).toMatchObject({
      preferences: { interests: ['DeFi'] },
      privacyMode: false,
    });
  });

  it('serves the profile of the session or the API key', async () => {
    mocks.session = ALICE;
    await save({});
    const exported = await personalization.GET(request(`${path}?export=true`, 'GET'));
    expect((await exported.json()).data.userId).toBe(ALICE.userId);
    const erased = await personalization.DELETE(request(path, 'DELETE'));
    expect(await erased.json()).toMatchObject({ deleted: true });

    mocks.session = null;
    expect(await (await save({}, BOB_KEY)).json()).toMatchObject({ userId: `key:${mocks.bobKeyHash}` });
  });
});

describe('/api/portfolio/holding', () => {
  const coin = { coinId: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', amount: 1, averageBuyPrice: 10 };
  const call = (portfolioId: string, headers?: Record<string, string>) => ({
    add: () => holding.POST(request('/api/portfolio/holding', 'POST', headers, { portfolioId, ...coin })),
    update: () =>
      holding.PATCH(
        request('/api/portfolio/holding', 'PATCH', headers, { portfolioId, coinId: 'bitcoin', amount: 2 }),
      ),
    remove: () =>
      holding.DELETE(
        request(`/api/portfolio/holding?portfolioId=${portfolioId}&coinId=bitcoin`, 'DELETE', headers),
      ),
  });

  it('lets only the owner change the holdings', async () => {
    const { id } = await createPortfolio(ALICE.userId);
    mocks.session = ALICE;
    expect((await call(id).add()).status).toBe(201);

    for (const [session, headers, status] of [
      [null, {}, 401],
      [null, { 'x-api-key': 'cda_made_up' }, 401],
      [null, BOB_KEY, 403],
      [BOB, {}, 403],
    ] as const) {
      mocks.session = session;
      const { add, update, remove } = call(id, headers);
      for (const attempt of [add, update, remove]) expect((await attempt()).status).toBe(status);
    }
    expect(getPortfolio(id)?.holdings).toMatchObject([{ coinId: 'bitcoin', amount: 1 }]);

    mocks.session = ALICE;
    expect((await call(id).update()).status).toBe(200);
    expect(getPortfolio(id)?.holdings[0].amount).toBe(2);
    expect((await call(id).remove()).status).toBe(200);
    expect(getPortfolio(id)?.holdings).toEqual([]);
    expect((await call('missing').add()).status).toBe(404);
  });
});

describe('POST /api/archive/webhook', () => {
  const archive = (headers?: Record<string, string>) =>
    archiveWebhook.POST(request('/api/archive/webhook', 'POST', headers));

  it('is closed in production when CRON_SECRET is unset', async () => {
    vi.stubEnv('CRON_SECRET', '');
    for (const headers of [{}, CRON, { authorization: 'Bearer ' }, { authorization: 'Bearer undefined' }]) {
      expect((await archive(headers)).status).toBe(401);
    }
    expect(mocks.getLatestNews).not.toHaveBeenCalled();
  });

  it('runs with the secret only', async () => {
    expect((await archive()).status).toBe(401);
    expect((await archive({ authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await archive(CRON)).status).toBe(200);
  });
});

describe('/api/alerts', () => {
  const rule = { type: 'rule', name: 'BTC', condition: { type: 'price_above', coin: 'bitcoin', threshold: 1 } };
  const price = { type: 'price', coinId: 'bitcoin', condition: 'above', threshold: 1 };
  const keyword = { type: 'keyword', keywords: ['etf'] };
  const anonymousId = 'anonymous-0123456789abcdef';

  const create = (body: object, headers?: Record<string, string>) =>
    alerts.POST(request('/api/alerts', 'POST', headers, body));
  const createdId = async (body: object, headers?: Record<string, string>) => {
    const response = await create(body, headers);
    expect(response.status).toBe(201);
    return (await response.json()).alert.id as string;
  };
  const stored = (collection: string) => mocks.docs.get(collection)?.size ?? 0;
  const params = (id: string) => ({ params: Promise.resolve({ id }) });

  /** Every way to change an alert through /api/alerts, then a rule through /api/alerts/{id}. */
  const changes = (id: string) => [
    () => alerts.PATCH(request('/api/alerts', 'PATCH', {}, { alertId: id, active: false })),
    () =>
      alerts.PATCH(
        request('/api/alerts', 'PATCH', {}, {
          alertId: id,
          notifyVia: ['webhook'],
          delivery: { webhookUrl: 'https://hooks.example.com/b' },
        }),
      ),
    () => alerts.DELETE(request(`/api/alerts?alertId=${id}`, 'DELETE')),
  ];
  const ruleChanges = (id: string) => [
    () => alertById.PUT(request(`/api/alerts/${id}`, 'PUT', {}, { name: 'changed' }), params(id)),
    () => alertById.PATCH(request(`/api/alerts/${id}`, 'PATCH', {}, { enabled: false }), params(id)),
    () => alertById.POST(request(`/api/alerts/${id}?action=test`, 'POST'), params(id)),
    () => alertById.POST(request('/api/alerts/test', 'POST', {}, { alertId: id }), params('test')),
    () => alertById.GET(request(`/api/alerts/${id}?action=test`, 'GET'), params(id)),
    () => alertById.GET(request(`/api/alerts/test?alertId=${id}`, 'GET'), params('test')),
    () => alertById.DELETE(request(`/api/alerts/${id}`, 'DELETE'), params(id)),
  ];

  it('stores nothing for anonymous callers in production', async () => {
    for (const headers of [{}, { 'x-api-key': 'cda_made_up' }]) {
      for (const body of [rule, price, keyword]) {
        expect((await create({ ...body, userId: anonymousId }, headers)).status).toBe(401);
      }
    }
    for (const name of ['alert_rules', 'price_alerts', 'keyword_alerts']) expect(stored(name)).toBe(0);
  });

  it('stores alerts under the account or key, never under a userId from the body', async () => {
    mocks.session = ALICE;
    const response = await create(price);
    expect((await response.json()).alert.userId).toBe(ALICE.userId);
    expect((await create({ ...price, userId: BOB.userId })).status).toBe(403);

    mocks.session = null;
    const byKey = await create(keyword, BOB_KEY);
    expect(await byKey.json()).toMatchObject({ alert: { userId: `key:${mocks.bobKeyHash}` } });
  });

  it('lets only the owner change an alert or a rule', async () => {
    mocks.session = ALICE;
    const ruleId = await createdId(rule);
    const priceId = await createdId(price);
    const attempts = [...changes(priceId), ...changes(ruleId), ...ruleChanges(ruleId)];

    for (const [session, status] of [[null, 401], [BOB, 403]] as const) {
      mocks.session = session;
      for (const attempt of attempts) expect((await attempt()).status).toBe(status);
    }
    expect(stored('alert_events')).toBe(0);
    expect(mocks.docs.get('price_alerts')?.get(priceId)).toMatchObject({ active: true });
    expect(mocks.docs.get('alert_rules')?.get(ruleId)).toMatchObject({ name: 'BTC', enabled: true });

    mocks.session = ALICE;
    for (const attempt of [...changes(priceId), ...ruleChanges(ruleId)]) {
      expect((await attempt()).status).toBe(200);
    }
    for (const name of ['price_alerts', 'alert_rules', 'alert_owners']) expect(stored(name)).toBe(0);
  });

  it('lets a signed-in user who knows its id delete an alert from before owners were recorded', async () => {
    mocks.session = ALICE;
    const id = await createdId(rule);
    mocks.docs.delete('alert_owners');
    const remove = () => alertById.DELETE(request(`/api/alerts/${id}`, 'DELETE'), params(id));

    mocks.session = null;
    expect((await remove()).status).toBe(401);
    mocks.session = BOB;
    expect((await remove()).status).toBe(200);
  });

  it('caps anonymous alerts per address outside production', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const from = (ip: string) => ({ 'x-forwarded-for': ip });
    const ids: string[] = [];
    for (const body of [rule, price, keyword, rule, price]) {
      // A new userId each time does not help
      ids.push(await createdId({ ...body, userId: `${anonymousId}-${ids.length}` }, from('203.0.113.1')));
    }
    expect((await create(rule, from('203.0.113.1'))).status).toBe(429);
    expect((await create({ ...price, userId: anonymousId }, from('203.0.113.1'))).status).toBe(429);
    expect((await create(rule, from('203.0.113.2'))).status).toBe(201);

    const remove = (ip: string) =>
      alerts.DELETE(request(`/api/alerts?alertId=${ids[0]}`, 'DELETE', from(ip)));
    expect((await remove('203.0.113.2')).status).toBe(403);
    expect((await remove('203.0.113.1')).status).toBe(200);
    expect((await create(rule, from('203.0.113.1'))).status).toBe(201);
  });
});
