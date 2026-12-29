/**
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @copyright 2024-2026 nirholas
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * No document or challenge may name the zero address as payee, and no paid
 * route may do any work for a caller who has not shown an API key or payment.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const WALLET = '0x1111111111111111111111111111111111111111';
const OTHER_WALLET = '0x2222222222222222222222222222222222222222';
const ZERO = '0x0000000000000000000000000000000000000000';
const PAY_TO_VARS = [
  'X402_PAY_TO',
  'X402_RECEIVE_ADDRESS',
  'X402_PAYMENT_ADDRESS',
  'PAYMENT_ADDRESS',
];

const mocks = vi.hoisted(() => {
  // IS_BUILD_TIME treats CI=true as a build.
  delete process.env.CI;
  return {
    sdkWithX402: vi.fn(),
    validateApiKey: vi.fn(),
    checkRateLimit: vi.fn(),
    getLatestNews: vi.fn(),
    promptAIJson: vi.fn(),
    generateSignals: vi.fn(),
  };
});

// The SDK imports the extensionless `next/server`, which vitest cannot resolve.
vi.mock('@x402/next', () => ({ paymentProxy: vi.fn(), withX402: mocks.sdkWithX402 }));
vi.mock('@vercel/kv', () => ({ kv: {} }));
vi.mock('@/lib/api-keys', () => ({
  validateApiKey: mocks.validateApiKey,
  checkRateLimit: mocks.checkRateLimit,
  isKvConfigured: () => false,
  extractApiKey: () => null,
  upgradeKeyTier: vi.fn(),
  API_KEY_TIERS: { pro: { features: [], requestsPerDay: 1 } },
}));
vi.mock('@/lib/crypto-news', () => ({ getLatestNews: mocks.getLatestNews }));
vi.mock('@/lib/article-enrichment', () => ({ getBulkEnrichment: async () => new Map() }));
vi.mock('@/lib/ai-provider', () => ({
  isAIConfigured: () => true,
  promptAIJson: mocks.promptAIJson,
}));
vi.mock('@/lib/premium-ai', () => ({ generateSignals: mocks.generateSignals }));

import { GET as getDiscovery } from '@/app/.well-known/x402/route';
import { GET as getApiDiscovery } from '@/app/api/.well-known/x402/route';
import { GET as getBilling } from '@/app/api/billing/route';
import { GET as getPremiumIndex } from '@/app/api/premium/route';
import { GET as getUpgrade } from '@/app/api/upgrade/route';
import { GET as getV1Index } from '@/app/api/v1/route';
import { GET as getX402Status } from '@/app/api/v1/x402/route';
import { GET as getNews } from '@/app/api/v1/news/route';
import { GET as getSentiment } from '@/app/api/v1/sentiment/route';
import { GET as getSignals } from '@/app/api/premium/ai/signals/route';
import { aiCache, staleCache } from '@/lib/cache';
import { TIER_LIMITS } from '@/middleware/config';
import {
  API_TIERS,
  getReceiveAddress,
  isFreeUntilCharging,
  isPaymentsConfigured,
  isValidPayToAddress,
  PREMIUM_PRICING,
  ZERO_ADDRESS,
} from '@/lib/x402';
import {
  buildMppChallenge,
  buildPaymentRequiredBody,
  buildPaymentRequirement,
} from '@/lib/x402/payment-required';

const request = (path: string, headers: Record<string, string> = {}) =>
  new NextRequest(`https://cryptocurrency.cv${path}`, { headers });

// `closed` is the wallet setting under which the route answers 503: /api/v1 is
// free until a wallet is set, so only an unusable one closes it.
const PAID_ROUTES = [
  { path: '/api/v1/sentiment?asset=BTC', GET: getSentiment, amount: '10000', closed: '0xtypo' },
  { path: '/api/premium/ai/signals', GET: getSignals, amount: '50000', closed: undefined },
];

const payload = Buffer.from(
  JSON.stringify({ x402Version: 2, accepted: buildPaymentRequirement('$0.01', WALLET), payload: {} }),
).toString('base64');
const KEY = { 'X-API-Key': 'cda_pro_test' };

const fetchSpy = vi.spyOn(globalThis, 'fetch');

function expectNoWork() {
  expect(mocks.getLatestNews).not.toHaveBeenCalled();
  expect(mocks.promptAIJson).not.toHaveBeenCalled();
  expect(mocks.generateSignals).not.toHaveBeenCalled();
  expect(mocks.sdkWithX402).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  fetchSpy.mockRejectedValue(new Error('no network in this test'));
  for (const name of PAY_TO_VARS) vi.stubEnv(name, undefined);
  vi.stubEnv('X402_ALLOW_FREE_DEV', undefined);
  aiCache.clear();
  staleCache.clear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('receiving wallet', () => {
  it.each([
    [ZERO, false],
    ['0X0000000000000000000000000000000000000000', false],
    [undefined, false],
    [null, false],
    ['', false],
    ['0x1234', false],
    [`${WALLET}1`, false],
    [`0x${'g'.repeat(40)}`, false],
    [WALLET, true],
  ])('isValidPayToAddress(%s) is %s', (address, expected) => {
    expect(isValidPayToAddress(address)).toBe(expected);
  });

  it('is null, never the zero address, when nothing is set', () => {
    expect(getReceiveAddress()).toBeNull();
    expect(isPaymentsConfigured()).toBe(false);
    expect(ZERO_ADDRESS).toBe(ZERO);
  });

  it.each(PAY_TO_VARS)('reads %s', (name) => {
    vi.stubEnv(name, ` ${WALLET} `);
    expect(getReceiveAddress()).toBe(WALLET);
    expect(isPaymentsConfigured()).toBe(true);
  });

  it('prefers X402_PAY_TO', () => {
    vi.stubEnv('X402_PAYMENT_ADDRESS', OTHER_WALLET);
    vi.stubEnv('X402_PAY_TO', WALLET);
    expect(getReceiveAddress()).toBe(WALLET);
  });

  it.each([ZERO, '0xtypo'])('does not fall through to another wallet past %s', (bad) => {
    vi.stubEnv('X402_PAYMENT_ADDRESS', OTHER_WALLET);
    vi.stubEnv('X402_PAY_TO', bad);
    expect(getReceiveAddress()).toBeNull();
  });

  it('gives every exported constant the same wallet', async () => {
    vi.stubEnv('X402_RECEIVE_ADDRESS', WALLET);
    vi.resetModules();
    const config = await import('../config');
    expect(config.RECEIVE_ADDRESS).toBe(WALLET);
    expect(config.PAYMENT_ADDRESS).toBe(WALLET);
  });
});

// next.config.js rewrites the first path to the second, so both must behave.
describe.each([
  ['/.well-known/x402', getDiscovery],
  ['/api/.well-known/x402', getApiDiscovery],
])('GET %s', (_path, getDiscovery) => {
  it.each([undefined, ZERO])('answers 503 with no resources when X402_PAY_TO is %s', async (v) => {
    vi.stubEnv('X402_PAY_TO', v);
    const res = await getDiscovery();

    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({
      x402Version: 1,
      error: 'PAYMENTS_NOT_CONFIGURED',
      message:
        'x402 payments are disabled until X402_PAY_TO is set to a valid non-zero EVM address',
      resources: [],
    });
  });

  it('names the configured wallet on every resource', async () => {
    vi.stubEnv('X402_PAY_TO', WALLET);
    const res = await getDiscovery();
    const text = await res.text();
    const { resources } = JSON.parse(text) as {
      resources: { accepts: { payTo: string }[] }[];
    };

    expect(res.status).toBe(200);
    expect(resources.length).toBeGreaterThan(70);
    for (const resource of resources) {
      expect(resource.accepts.length).toBeGreaterThan(0);
      for (const accept of resource.accepts) expect(accept.payTo).toBe(WALLET);
    }
    expect(text).not.toContain(ZERO);
  });
});

describe('documents that describe how to pay', () => {
  const documents: [string, () => Promise<Response>][] = [
    ['/api/v1', () => getV1Index()],
    ['/api/v1/x402', () => getX402Status()],
    ['/api/billing', () => getBilling()],
    ['/api/upgrade', () => getUpgrade(request('/api/upgrade'))],
    ['/api/premium', async () => getPremiumIndex()],
  ];

  it.each(documents)('%s never shows the zero address', async (_path, get) => {
    const text = await (await get()).text();
    expect(text).not.toMatch(/0x0{40}|0x0000\.\.\.0000/);
  });

  it.each(documents)('%s shows the configured wallet', async (_path, get) => {
    vi.stubEnv('X402_PAY_TO', WALLET);
    expect(await (await get()).text()).toContain(WALLET);
  });
});

describe('premium pricing', () => {
  it('has a price for every route wrapped in withX402', () => {
    // An unpriced path is served free, and nothing else notices a typo.
    const root = path.join(process.cwd(), 'src/app/api/premium');
    const wrapped = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('route.ts'))
      .flatMap((file) =>
        [...readFileSync(path.join(root, file), 'utf8').matchAll(/withX402\(\s*'([^']+)'/g)].map(
          (match) => match[1],
        ),
      );
    expect(wrapped.length).toBeGreaterThan(15);
    const unpriced = [...new Set(wrapped)].filter((endpoint) => !(endpoint in PREMIUM_PRICING));
    // Key management has never been sold: nothing accepts the keys it creates.
    expect(unpriced).toEqual(['/api/premium/api-keys']);
  });
});

describe('challenge builders with no wallet', () => {
  it('leave the payee out instead of naming the zero address', () => {
    expect(JSON.stringify(buildPaymentRequiredBody('/api/v1/sentiment', 'GET', '$0.01'))).not.toMatch(
      /payTo|0x0{40}/,
    );
    const challenge = buildMppChallenge('/api/v1/news', '1000');
    const encoded = /request='([^']+)'/.exec(challenge)?.[1] ?? '';
    expect(JSON.parse(Buffer.from(encoded, 'base64url').toString())).not.toHaveProperty(
      'recipient',
    );
  });
});

describe.each(PAID_ROUTES)('GET $path', ({ path, GET, amount, closed }) => {
  it('answers 402 within 100 ms, before any work, when no credentials are sent', async () => {
    vi.stubEnv('X402_PAY_TO', WALLET);
    await GET(request(path)); // the first call also pays for lazy module setup
    const start = performance.now();
    const res = await GET(request(path));
    const elapsed = performance.now() - start;

    expect(res.status).toBe(402);
    expect(elapsed).toBeLessThan(100);
    expect(res.headers.get('X-Payment-Required')).toBe('true');
    expect(res.headers.get('Content-Type')).toContain('application/json');
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect((await res.json()).accepts).toEqual([
      expect.objectContaining({
        payTo: WALLET,
        network: expect.stringMatching(/^eip155:\d+$/),
        asset: expect.stringMatching(/^0x[a-fA-F0-9]{40}$/),
        maxAmountRequired: amount,
        amount,
      }),
    ]);
    expectNoWork();
  });

  it.each([{}, { 'X-PAYMENT': payload }, { 'PAYMENT-SIGNATURE': 'x' }])(
    'answers 503 with no usable wallet, whatever payment header is sent (%o)',
    async (headers) => {
      vi.stubEnv('X402_PAY_TO', closed);
      const res = await GET(request(path, headers as Record<string, string>));

      expect(res.status).toBe(503);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(await res.json()).toMatchObject({ code: 'PAYMENTS_NOT_CONFIGURED' });
      expectNoWork();
    },
  );

  it('ignores X402_ALLOW_FREE_DEV in production', async () => {
    vi.stubEnv('X402_PAY_TO', closed);
    vi.stubEnv('X402_ALLOW_FREE_DEV', 'true');
    vi.stubEnv('NODE_ENV', 'production');
    expect((await GET(request(path))).status).toBe(503);
    expectNoWork();
  });

  it('rejects a payment header that is not an x402 payload', async () => {
    vi.stubEnv('X402_PAY_TO', WALLET);
    expect((await GET(request(path, { 'X-PAYMENT': 'anything' }))).status).toBe(402);
    expectNoWork();
  });

  it('rejects an unknown API key', async () => {
    vi.stubEnv('X402_PAY_TO', WALLET);
    mocks.validateApiKey.mockResolvedValue(null);
    expect((await GET(request(path, KEY))).status).toBe(401);
    expectNoWork();
  });

  it('serves a valid API key, and marks free development access', async () => {
    mocks.validateApiKey.mockResolvedValue({ id: 'k1', tier: 'pro' });
    mocks.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 1, limit: 2, resetAt: 0 });
    mocks.getLatestNews.mockResolvedValue({ articles: [] });
    mocks.generateSignals.mockImplementation(async () => NextResponse.json({ signals: [] }));

    vi.stubEnv('X402_PAY_TO', WALLET);
    const paid = await GET(request(path, KEY));
    expect(paid.status).toBe(200);
    expect(paid.headers.get('Cache-Control') ?? '').not.toContain('public');
    expect(paid.headers.has('X-X402-Mode')).toBe(false);

    vi.stubEnv('X402_PAY_TO', closed);
    vi.stubEnv('X402_ALLOW_FREE_DEV', 'true');
    const free = await GET(request(path));
    expect(free.status).toBe(200);
    expect(free.headers.get('X-X402-Mode')).toBe('dev-free');
  });
});

describe('before charging starts (no wallet set)', () => {
  const article = { title: 'BTC up', link: 'https://example.com/a', source: 'E', timeAgo: '1h' };

  it.each([
    ['/api/v1/news', getNews, 'public, s-maxage=60, stale-while-revalidate=120'],
    ['/api/v1/sentiment?limit=9', getSentiment, 'public, s-maxage=300, stale-while-revalidate=600'],
  ])('%s is free and cacheable, and takes no payment', async (path, GET, cacheControl) => {
    vi.stubEnv('NODE_ENV', 'production');
    mocks.getLatestNews.mockResolvedValue({ articles: [article] });
    mocks.promptAIJson.mockResolvedValue({
      articles: [{ ...article, sentiment: 'bullish', impactLevel: 'low', affectedAssets: [] }],
      market: { overall: 'bullish', score: 1, confidence: 1, summary: '', keyDrivers: [] },
    });
    for (const headers of [{}, { 'PAYMENT-SIGNATURE': payload }]) {
      const res = await GET(request(path, headers as Record<string, string>));
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe(cacheControl);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mocks.sdkWithX402).not.toHaveBeenCalled();
  });

  it('covers /api/v1 and the price stream, and ends when any wallet is set', () => {
    expect(isFreeUntilCharging('/api/v1/coins')).toBe(true);
    expect(isFreeUntilCharging('/api/premium/streams/prices')).toBe(true);
    expect(isFreeUntilCharging('/api/premium/ai/signals')).toBe(false);
    for (const name of PAY_TO_VARS) {
      for (const value of [WALLET, ZERO, '0xtypo']) {
        vi.stubEnv(name, value);
        expect(isFreeUntilCharging('/api/v1/coins')).toBe(false);
        vi.stubEnv(name, undefined);
      }
    }
  });
});

describe('payments', () => {
  beforeEach(() => vi.stubEnv('X402_PAY_TO', WALLET));

  it('hands a premium payment to the SDK instead of running the handler', async () => {
    mocks.sdkWithX402.mockReturnValue(async () => new NextResponse(null, { status: 402 }));
    const res = await getSignals(
      request('/api/premium/ai/signals', { 'PAYMENT-SIGNATURE': payload }),
    );
    expect(res.status).toBe(402);
    expect(mocks.sdkWithX402).toHaveBeenCalledOnce();
    expect(mocks.generateSignals).not.toHaveBeenCalled();
  });

  const settled = { 'PAYMENT-SIGNATURE': payload, 'x-x402-settled': '1' };

  it('does not spend a payment the edge gate has already settled', async () => {
    mocks.getLatestNews.mockResolvedValue({ articles: [] });
    mocks.generateSignals.mockImplementation(async () => NextResponse.json({ signals: [] }));

    expect((await getSignals(request('/api/premium/ai/signals', settled))).status).toBe(200);
    expect(mocks.sdkWithX402).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('collects the payment itself when the edge gate was skipped', async () => {
    const headers = { 'PAYMENT-SIGNATURE': payload };
    mocks.getLatestNews.mockResolvedValue({ articles: [] });

    fetchSpy.mockResolvedValueOnce(Response.json({ isValid: false, invalidReason: 'forged' }));
    const refused = await getSentiment(request('/api/v1/sentiment', headers));
    expect(refused.status).toBe(402);
    expect((await refused.json()).message).toBe('forged');
    expect(mocks.getLatestNews).not.toHaveBeenCalled();

    fetchSpy
      .mockResolvedValueOnce(Response.json({ isValid: true }))
      .mockResolvedValueOnce(Response.json({ success: true, transaction: '0xabc' }));
    mocks.promptAIJson.mockResolvedValue({ articles: [], market: {} });
    const served = await getSentiment(request('/api/v1/sentiment', headers));
    expect(served.status).not.toBe(402);
    expect(mocks.getLatestNews).toHaveBeenCalled();
  });
});

describe('rate limit headers', () => {
  it('quotes the limit of the tier that was exceeded', async () => {
    const limit = API_TIERS.pro.requestsPerDay;
    mocks.validateApiKey.mockResolvedValue({ id: 'k1', tier: 'pro' });
    mocks.checkRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      limit,
      resetAt: Date.now() + 60_000,
    });
    const res = await getNews(request('/api/v1/news', KEY));
    expect(res.status).toBe(429);
    expect(res.headers.get('X-RateLimit-Limit')).toBe(String(limit));
  });

  it.each(['pro', 'enterprise'])('middleware and routes agree on the %s tier', (tier) => {
    expect(TIER_LIMITS[tier]).toEqual({
      daily: API_TIERS[tier].requestsPerDay,
      perMinute: API_TIERS[tier].requestsPerMinute,
    });
  });
});

describe('GET /api/v1/sentiment for a paid caller', () => {
  const article = {
    title: 'Bitcoin surges to a record high',
    link: 'https://example.com/a',
    source: 'Example',
    timeAgo: '1h',
  };
  const aiAnswer = {
    articles: [{ ...article, sentiment: 'bullish', impactLevel: 'high', affectedAssets: ['BTC'] }],
    market: { overall: 'bullish', score: 50, confidence: 80, summary: 'Up', keyDrivers: [] },
  };
  const call = () => getSentiment(request('/api/v1/sentiment?asset=BTC', KEY));

  beforeEach(() => {
    mocks.validateApiKey.mockResolvedValue({ id: 'k1', tier: 'pro' });
    mocks.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 1, limit: 2, resetAt: 0 });
    mocks.getLatestNews.mockResolvedValue({ articles: [article] });
  });

  /** Runs one call on a fake clock and reports how long it took to answer. */
  async function timed() {
    const start = Date.now();
    let elapsed = -1;
    const pending = call().then((res) => {
      elapsed = Date.now() - start;
      return res;
    });
    await vi.advanceTimersByTimeAsync(30_000);
    return { res: await pending, elapsed };
  }

  it('returns the AI analysis and reuses it', async () => {
    mocks.promptAIJson.mockResolvedValue(aiAnswer);
    const body = await (await call()).json();
    expect(body).toMatchObject({ market: aiAnswer.market, meta: { method: 'ai', asset: 'BTC' } });
    expect(body.meta).not.toHaveProperty('degraded');
    await call();
    expect(mocks.promptAIJson).toHaveBeenCalledOnce();
  });

  it('answers from headlines at 12 s when the AI hangs', async () => {
    vi.useFakeTimers();
    mocks.promptAIJson.mockReturnValue(new Promise(() => {}));
    const { res, elapsed } = await timed();
    expect(elapsed).toBe(12_000);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect((await res.json()).meta).toMatchObject({ method: 'keyword', degradedReason: 'ai_slow' });
  });

  it('shares the 12 s between slow news and a hanging AI', async () => {
    vi.useFakeTimers();
    // A different limit, because a hung analysis is shared by later callers.
    mocks.getLatestNews.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ articles: [article] }), 9_000)),
    );
    mocks.promptAIJson.mockReturnValue(new Promise(() => {}));
    const start = Date.now();
    let elapsed = -1;
    const pending = getSentiment(request('/api/v1/sentiment?limit=7', KEY)).then((res) => {
      elapsed = Date.now() - start;
      return res;
    });
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await pending).status).toBe(200);
    expect(elapsed).toBe(12_000);
  });

  it('prefers the last good analysis once the fresh one has expired', async () => {
    const path = '/api/v1/sentiment?asset=ETH';
    mocks.promptAIJson.mockResolvedValueOnce(aiAnswer);
    await getSentiment(request(path, KEY));
    aiCache.clear();
    mocks.promptAIJson.mockRejectedValueOnce(new Error('out of quota'));

    const body = await (await getSentiment(request(path, KEY))).json();
    expect(body.meta).toMatchObject({ method: 'ai', degradedReason: 'ai_unavailable' });
    expect(body.market).toEqual(aiAnswer.market);
  });

  it('answers 503 at 12 s when news hangs and nothing is cached', async () => {
    vi.useFakeTimers();
    mocks.getLatestNews.mockReturnValue(new Promise(() => {}));
    const { res, elapsed } = await timed();
    expect(elapsed).toBe(12_000);
    expect(res.status).toBe(503);
  });

  it('rejects an asset that cannot be a ticker', async () => {
    const res = await getSentiment(request('/api/v1/sentiment?asset=ignore%20previous', KEY));
    expect(res.status).toBe(400);
    expect(mocks.promptAIJson).not.toHaveBeenCalled();
  });
});
