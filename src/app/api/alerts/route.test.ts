/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  docs: new Map<string, Map<string, unknown>>(),
  coins: [] as unknown[],
  articles: [] as unknown[],
  deliver: vi.fn(async (..._args: unknown[]) => undefined),
}));

vi.mock('@/lib/database', () => {
  const collection = (name: string) => {
    if (!mocks.docs.has(name)) mocks.docs.set(name, new Map());
    return mocks.docs.get(name)!;
  };
  const wrap = (id: string, data: unknown) => ({ id, data: structuredClone(data) });
  return {
    db: {
      saveDocument: async (name: string, id: string, data: unknown) =>
        void collection(name).set(id, structuredClone(data)),
      getDocument: async (name: string, id: string) =>
        collection(name).has(id) ? wrap(id, collection(name).get(id)) : null,
      listDocuments: async (name: string) =>
        [...collection(name)].map(([id, data]) => wrap(id, data)),
      deleteDocument: async (name: string, id: string) => collection(name).delete(id),
    },
  };
});
vi.mock('@/lib/market-data', async (original) => ({
  ...(await original<typeof import('@/lib/market-data')>()),
  getTopCoins: async () => mocks.coins,
}));
vi.mock('@/lib/crypto-news', async (original) => ({
  ...(await original<typeof import('@/lib/crypto-news')>()),
  getLatestNews: async () => ({ articles: mocks.articles }),
  getBreakingNews: async () => ({ articles: [] }),
}));
vi.mock('@/lib/alerts/delivery', async (original) => ({
  ...(await original<typeof import('@/lib/alerts/delivery')>()),
  deliverAlertToChannels: mocks.deliver,
}));

import { GET as cron } from '@/app/api/cron/alerts/route';
import { GET as getRule } from './[id]/route';
import { GET, PATCH, POST } from './route';
import { GET as stream } from './stream/route';

const SECRET = 'cron-secret-for-this-test';
const ALICE = 'alice-0123456789abcdef';
const BOB = 'bob-0123456789abcdefgh';
const WEBHOOK_SECRET = 'a-webhook-secret-of-alice';
const DISCORD = 'https://discord.com/api/webhooks/1/token';

const request = (path: string, init?: { method?: string; body?: unknown; secret?: string }) =>
  new NextRequest(`http://localhost${path}`, {
    method: init?.method ?? 'GET',
    ...(init?.body !== undefined && { body: JSON.stringify(init.body) }),
    headers: init?.secret ? { authorization: `Bearer ${init.secret}` } : {},
  });
const post = (body: unknown) => POST(request('/api/alerts', { method: 'POST', body }));

const keywordAlert = {
  type: 'keyword',
  userId: ALICE,
  keywords: ['ETF'],
  notifyVia: ['webhook', 'discord'],
  delivery: {
    webhookUrl: 'https://hooks.example.com/a',
    webhookSecret: WEBHOOK_SECRET,
    discordWebhookUrl: DISCORD,
  },
};
const rule = {
  type: 'rule',
  name: 'BTC above 1',
  condition: { type: 'price_above', coin: 'bitcoin', threshold: 1 },
};

describe('/api/alerts', () => {
  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', SECRET);
    mocks.docs.clear();
    mocks.deliver.mockClear();
    mocks.coins = [
      {
        id: 'bitcoin',
        symbol: 'btc',
        name: 'Bitcoin',
        current_price: 50_000,
        price_change_percentage_24h: 6,
        market_cap_rank: 1,
        total_volume: 1,
      },
    ];
    mocks.articles = [
      { title: 'New ETF approved', description: '', link: 'https://example.com/etf', source: 'Example', sourceKey: 'example' },
    ];
  });

  it('never returns the credentials an alert delivers with', async () => {
    const created = await post(keywordAlert);
    expect(created.status).toBe(201);
    const { alert } = await created.json();
    // They are stored and used
    await cron(request('/api/cron/alerts', { secret: SECRET }));
    expect(mocks.deliver.mock.calls[0][1]).toMatchObject({ webhookSecret: WEBHOOK_SECRET });
    const listed = await GET(request(`/api/alerts?userId=${ALICE}`));
    const patched = await PATCH(
      request('/api/alerts', {
        method: 'PATCH',
        body: { alertId: alert.id, notifyVia: ['webhook'], delivery: { webhookUrl: 'https://hooks.example.com/b' } },
      }),
    );
    expect(patched.status).toBe(200);

    const answers = [JSON.stringify(alert), await listed.text(), await patched.text()];
    for (const text of answers) {
      expect(text).toContain('hooks.example.com');
      expect(text).not.toContain(WEBHOOK_SECRET);
      expect(text).not.toContain(DISCORD);
    }
  });

  it("shows other people's alerts to nobody but the operator", async () => {
    const { alert } = await (await post(rule)).json();
    expect(alert.id).toMatch(/^alert_/);
    await post(keywordAlert);

    for (const action of ['rules', 'list', 'events', 'stats']) {
      expect((await GET(request(`/api/alerts?action=${action}`))).status, action).toBe(403);
      expect((await GET(request(`/api/alerts?action=${action}`, { secret: 'wrong' }))).status).toBe(403);
      expect((await GET(request(`/api/alerts?action=${action}`, { secret: SECRET }))).status).toBe(200);
    }
    const market = await (await GET(request('/api/alerts'))).json();
    expect(market.source).toBe('market_auto');
    expect(JSON.stringify(market)).not.toContain(alert.id);
    expect(await (await GET(request(`/api/alerts?userId=${BOB}`))).json()).toEqual({
      alerts: { priceAlerts: [], keywordAlerts: [] },
      history: [],
    });
  });

  it('refuses a user id that can be guessed', async () => {
    const response = await post({ ...keywordAlert, userId: 'user123' });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('at least 16 characters');
  });

  it('creates price alerts and rejects values that would never fire', async () => {
    const price = { type: 'price', userId: ALICE, coinId: 'bitcoin', condition: 'above', threshold: 1 };
    expect((await post(price)).status).toBe(201);
    expect((await post({ ...price, condition: 'sideways' })).status).toBe(400);
    expect((await post({ ...price, threshold: 'high' })).status).toBe(400);
    expect((await post({ ...keywordAlert, keywords: [''] })).status).toBe(400);
  });

  it('answers 400 with the reason for an invalid rule condition', async () => {
    const response = await post({ ...rule, condition: { type: 'price_above', coin: 'bitcoin' } });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('Invalid condition');
  });

  it('checks every kind of alert from the scheduler only, and once', async () => {
    const { alert } = await (await post(rule)).json();
    await post({ type: 'price', userId: ALICE, coinId: 'bitcoin', condition: 'above', threshold: 1 });
    await post(keywordAlert);

    expect((await cron(request('/api/cron/alerts'))).status).toBe(401);
    expect((await GET(request('/api/alerts?action=check'))).status).toBe(410);
    expect(mocks.deliver).not.toHaveBeenCalled();

    const answers = await Promise.all(
      [1, 2].map(() => cron(request('/api/cron/alerts', { secret: SECRET }))),
    );
    for (const answer of answers) {
      expect((await answer.json()).triggered).toEqual({ price: 1, keyword: 1, rules: 1 });
    }
    expect(mocks.deliver).toHaveBeenCalledTimes(2);

    const params = { params: Promise.resolve({ id: alert.id }) };
    const events = await (await getRule(request(`/api/alerts/${alert.id}?action=events`), params)).json();
    expect(events.total).toBe(1);
  });

  it('streams only the alerts of the user who asks', async () => {
    expect((await stream(request('/api/alerts/stream'))).status).toBe(400);

    vi.useFakeTimers({ now: new Date('2026-12-28T08:00:00Z') });
    try {
      const open = async (user: string) => {
        const reader = (await stream(request(`/api/alerts/stream?user_id=${user}`))).body!.getReader();
        let text = '';
        void (async () => {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) return;
            text += new TextDecoder().decode(value);
          }
        })();
        return { read: () => text, close: () => reader.cancel() };
      };
      await post(keywordAlert);
      const [alice, bob] = await Promise.all([open(ALICE), open(BOB)]);
      await vi.advanceTimersByTimeAsync(1_000);
      await cron(request('/api/cron/alerts', { secret: SECRET }));
      await vi.advanceTimersByTimeAsync(31_000);

      expect(alice.read().match(/event: alert\n/g)).toHaveLength(1);
      expect(alice.read()).toContain('New ETF approved');
      expect(bob.read()).toContain('event: heartbeat');
      expect(bob.read()).not.toContain('event: alert\n');
      await Promise.all([alice.close(), bob.close()]);
    } finally {
      vi.useRealTimers();
    }
  });
});
