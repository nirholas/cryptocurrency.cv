/**
 * Discovery documents must agree with the code and with each other.
 *
 * llms.txt, llms-full.txt, agent.json, ai-plugin.json and the OpenAPI document
 * each carried their own source count, endpoint count, MCP tool count and rate
 * limits, and they drifted apart. The numbers here are read from the code that
 * enforces them, so a change there fails until the documents follow.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateOpenAPISpec } from '../generator';
import { MCP_TOOLS } from '@/lib/mcp/tools';
import {
  API_CLIENT_RATE_LIMIT,
  FREE_TIER_RATE_LIMIT,
  PUBLIC_RATE_LIMIT,
  TIER_LIMITS,
} from '@/middleware/config';

const feedFreshness = vi.hoisted(() => vi.fn());
const feedSummary = vi.hoisted(() => vi.fn());
vi.mock('@/lib/crypto-news', () => ({ getFeedFreshness: feedFreshness }));
vi.mock('@/lib/source-health', () => ({ summarizeFeedHealth: feedSummary }));

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf-8');

const DOCUMENTS = {
  'public/llms.txt': read('public/llms.txt'),
  'public/llms-full.txt': read('public/llms-full.txt'),
  'public/.well-known/agent.json': read('public/.well-known/agent.json'),
  'public/.well-known/ai-plugin.json': read('public/.well-known/ai-plugin.json'),
};
const documents = Object.entries(DOCUMENTS);

const spec = generateOpenAPISpec();
const pathCount = Object.keys(spec.paths).length;
const operationCount = Object.values(spec.paths).flatMap((item) => Object.keys(item)).length;

const thousands = (n: number) => n.toLocaleString('en-US');

describe('OpenAPI description', () => {
  it('states the real path and operation counts', () => {
    expect(spec.info.description).toContain(`${pathCount} REST paths`);
    expect(spec.info.description).toContain(`(${operationCount} operations)`);
    expect(spec.info.description).toContain('300+ crypto news & market intelligence sources');
  });

  it('never says "350+ endpoints"', () => {
    expect(JSON.stringify(spec)).not.toContain('350+ endpoints');
  });

  it('takes its rate limits from the middleware config', () => {
    const guidance = spec.info['x-guidance'];
    expect(guidance).toContain(`${FREE_TIER_RATE_LIMIT.requests} requests/hour`);
    expect(guidance).toContain(`${API_CLIENT_RATE_LIMIT.requests} requests/hour`);
    expect(guidance).toContain(`Pro ${thousands(TIER_LIMITS.pro.daily)} requests/day`);
  });
});

describe.each(documents)('%s', (_file, text) => {
  it('has no stale count or payment claim', () => {
    expect(text).not.toMatch(/200\+ (?:\w+ )?sources/);
    expect(text).not.toMatch(/350\+ (?:\w+ )*endpoints/);
    expect(text).not.toContain('All API endpoints require x402 micropayment');
    expect(text).not.toContain('All endpoints are free');
  });

  it('uses the shared source, endpoint and access wording', () => {
    expect(text).toContain('300+ crypto news & market intelligence sources');
    expect(text).toContain('450+ API operations across 390+ REST paths');
    expect(text).toContain(
      'Public endpoints (/api/news, /api/market/*, /api/defi, /api/rss, etc.) are free with no API key required; ' +
        '/api/v1/* and /api/premium/* endpoints use API keys or x402 USDC micropayments.',
    );
  });

  it('documents the enforced rate limits of all three tiers', () => {
    expect(text).toContain(`${FREE_TIER_RATE_LIMIT.requests} requests/hour`);
    expect(text).toContain(`${API_CLIENT_RATE_LIMIT.requests} requests/hour`);
    expect(text).toContain(`(${PUBLIC_RATE_LIMIT.requests} for browsers)`);
    expect(text).toContain(`Pro ${thousands(TIER_LIMITS.pro.daily)} requests/day`);
    expect(text).toContain(`Enterprise ${thousands(TIER_LIMITS.enterprise.daily)} requests/day`);
    expect(text).toContain('billed per request with no daily quota or key');
  });
});

describe('claims checked against the code', () => {
  it('"450+ operations across 390+ paths" holds', () => {
    expect(operationCount).toBeGreaterThanOrEqual(450);
    expect(pathCount).toBeGreaterThanOrEqual(390);
  });

  it('only documents /api routes that exist, at the price they charge', () => {
    const shape = (path: string) => path.split('?')[0].replace(/\[[^\]]+\]|\{[^}]+\}/g, '{}');
    const priceOf = new Map(Object.entries(spec.paths).map(([path, item]) => [shape(path), item]));

    // Route files, not the spec: some real routes are left out of it on purpose.
    const routes = new Set(
      readdirSync(join(process.cwd(), 'src/app/api'), { recursive: true, encoding: 'utf-8' })
        .filter((file) => /(?:^|\/)route\.tsx?$/.test(file))
        .map((file) => shape(`/api/${dirname(file)}`)),
    );
    for (const file of ['public/llms.txt', 'public/llms-full.txt'] as const) {
      const mentioned = [...DOCUMENTS[file].matchAll(/(?:GET|POST) (\/api\/[^\s`"]+)/g)]
        .map((m) => shape(m[1]))
        .filter((path) => !path.endsWith('*'));
      expect(mentioned.length).toBeGreaterThan(30);
      expect(mentioned.filter((path) => !routes.has(path))).toEqual([]);
    }

    const priced = [
      ...DOCUMENTS['public/llms.txt'].matchAll(/`GET (\/api\/[^`]+)`.*\(\$([0-9.]+)\)$/gm),
    ];
    expect(priced.length).toBeGreaterThan(10);
    const wrong = priced.filter(([, path, price]) => {
      const operation = priceOf.get(shape(path))?.get as
        | { 'x-payment-info'?: { price: { amount: string } } }
        | undefined;
      return Number(operation?.['x-payment-info']?.price.amount) !== Number(price);
    });
    expect(wrong.map(([line]) => line)).toEqual([]);
  });

  it('lists the real tool count of each MCP server', () => {
    const localTools = new Set(
      [...read('mcp/src/tools.ts').matchAll(/^\s*name: '([a-z0-9_]+)'/gm)].map((m) => m[1]),
    );
    const { mcp } = JSON.parse(DOCUMENTS['public/.well-known/agent.json']).protocols;

    expect(mcp.hosted.url).toBe('https://cryptocurrency.cv/api/mcp');
    expect(mcp.hosted.tools).toBe(MCP_TOOLS.length);
    expect(mcp.local.install).toBe('npx -y @nirholas/free-crypto-news-mcp');
    expect(mcp.local.tools).toBe(localTools.size);

    for (const file of ['public/llms.txt', 'public/llms-full.txt'] as const) {
      expect(DOCUMENTS[file]).toContain(`${MCP_TOOLS.length} tools`);
      expect(DOCUMENTS[file]).toContain(`${localTools.size} tools`);
    }
  });

  it('states the same tool counts in the README and docs', () => {
    const counts = new Set([MCP_TOOLS.length, 59]);
    for (const file of [
      'README.md',
      'AGENTS.md',
      'llms.txt',
      'llms-full.txt',
      'docs/AGENTS.md',
      'docs/ARCHITECTURE.md',
      'docs/examples/ai-platforms.md',
      'docs/integrations/index.md',
      'docs/integrations/mcp.md',
      'docs/reference/integrations.md',
    ]) {
      const stated = [...read(file).matchAll(/\b(\d{2}) (?:hosted |local )?tools\b/g)].map((m) => Number(m[1]));
      expect(stated.filter((n) => !counts.has(n)), file).toEqual([]);
    }
  });

  it('serves the checked documents, not an older copy', async () => {
    const config = read('next.config.js');
    for (const path of ['/llms-full.txt', '/.well-known/agent.json', '/.well-known/ai-plugin.json']) {
      expect(config).not.toMatch(new RegExp(`source: '${path.replaceAll('.', '\\.')}',\\s*destination`));
    }
    const plugin = await import('@/app/api/well-known/ai-plugin/route');
    expect(await plugin.GET().json()).toEqual(JSON.parse(DOCUMENTS['public/.well-known/ai-plugin.json']));
    const full = await import('@/app/api/llms-full.txt/route');
    expect(await (await full.GET()).text()).toBe(DOCUMENTS['public/llms-full.txt']);
  });

  it('agents.json says which endpoints are free and whether payments are on', async () => {
    const { GET } = await import('@/app/api/well-known/agents/route');
    const text = await (await GET()).text();
    expect(text).not.toContain('All API endpoints require x402');
    expect(text).not.toContain('350+ endpoints');
    expect(text).toContain(`${FREE_TIER_RATE_LIMIT.requests} requests/hour`);
    const { payment } = JSON.parse(text);
    expect(payment.enabled).toBe(false);
    expect(payment.description).toContain('/api/v1/* is free with no key');
  });

  it('only documents hosted MCP tools that exist', () => {
    const section = DOCUMENTS['public/llms-full.txt']
      .split('## MCP Tool Signatures')[1]
      .split('\n## ')[0];
    const documented = [...section.matchAll(/^### (\w+)/gm)].map((m) => m[1]);
    const hosted = new Set(MCP_TOOLS.map((tool) => tool.name));
    expect(documented.length).toBeGreaterThan(10);
    expect(documented.filter((name) => !hosted.has(name))).toEqual([]);
  });
});

describe('GET /api/health', () => {
  const FRESH = {
    cached: true,
    articleCount: 500,
    newestPublishedAt: '2026-12-28T00:00:00.000Z',
    newestAgeMinutes: 5,
  };
  const CACHE_ENV = [
    'REDIS_URL',
    'KV_REST_API_URL',
    'KV_REST_API_TOKEN',
    'UPSTASH_REDIS_REST_URL',
    'UPSTASH_REDIS_REST_TOKEN',
    'X402_FACILITATOR_URL',
    'X402_PAYMENT_ADDRESS',
  ];

  /** HTTP status per host; anything not listed refuses the connection. */
  let upstream: Record<string, number>;
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const status = upstream[new URL(String(input)).hostname];
    if (!status) throw new TypeError('fetch failed');
    return new Response('{}', { status });
  });
  const callsTo = (host: string) =>
    fetchMock.mock.calls.filter(([input]) => new URL(String(input)).hostname === host).length;

  /** A fresh module per test, so no probe result carries over. */
  async function loadHealth() {
    vi.resetModules();
    const { GET } = await import('@/app/api/health/route');
    return async () => {
      const res = await GET(new Request('https://cryptocurrency.cv/api/health') as never);
      return { httpStatus: res.status, body: await res.json() };
    };
  }

  beforeEach(() => {
    for (const name of CACHE_ENV) vi.stubEnv(name, undefined);
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockClear();
    feedFreshness.mockReturnValue(FRESH);
    feedSummary.mockReturnValue({ totalSources: 100, healthy: 90 });
    upstream = {
      'api.coingecko.com': 200,
      'coins.llama.fi': 200,
      'api.coinlore.net': 200,
      'api.coinpaprika.com': 200,
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('stays healthy with an in-memory cache and CoinGecko answering 429', async () => {
    upstream['api.coingecko.com'] = 429;
    const { httpStatus, body } = await (await loadHealth())();

    expect(httpStatus).toBe(200);
    expect(body.status).toBe('healthy');
    expect(body.checks.externalAPIs.status).toBe('healthy');
    expect(body.checks.externalAPIs.providers.coingecko).toMatchObject({
      reachable: false,
      httpStatus: 429,
    });
    expect(body.checks.cache).toMatchObject({
      status: 'healthy',
      cacheMode: 'memory',
      redisConfigured: false,
    });
  });

  it('is degraded when every market provider is unreachable', async () => {
    upstream = {};
    const { body } = await (await loadHealth())();
    expect(body.status).toBe('degraded');
    expect(body.checks.externalAPIs.status).toBe('degraded');
    expect(Object.keys(body.checks.externalAPIs.providers)).toContain('coinpaprika');
  });

  it('spends CoinPaprika quota only when the other providers are down', async () => {
    await (await loadHealth())();
    expect(callsTo('api.coinpaprika.com')).toBe(0);

    upstream = { 'api.coinpaprika.com': 200 };
    const { body } = await (await loadHealth())();
    expect(callsTo('api.coinpaprika.com')).toBe(1);
    expect(body.status).toBe('healthy');
  });

  it('probes each provider at most once a minute, also under concurrency', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const health = await loadHealth();
    await Promise.all([health(), health(), health()]);
    expect(callsTo('api.coingecko.com')).toBe(1);

    vi.advanceTimersByTime(59_000);
    await health();
    expect(callsTo('api.coingecko.com')).toBe(1);

    vi.advanceTimersByTime(2_000);
    await health();
    expect(callsTo('api.coingecko.com')).toBe(2);
  });

  it.each([
    ['stale', { ...FRESH, newestAgeMinutes: 181 }, { totalSources: 100, healthy: 90 }],
    ['failing', FRESH, { totalSources: 100, healthy: 0 }],
  ])('is degraded when the news feeds are %s', async (state, freshness, summary) => {
    feedFreshness.mockReturnValue(freshness);
    feedSummary.mockReturnValue(summary);
    const { httpStatus, body } = await (await loadHealth())();
    expect(httpStatus).toBe(200);
    expect(body.status).toBe('degraded');
    expect(body.checks.feeds).toMatchObject({ status: 'degraded', state });
  });

  it('does not call a freshly started instance degraded', async () => {
    feedFreshness.mockReturnValue({
      cached: false,
      articleCount: 0,
      newestPublishedAt: null,
      newestAgeMinutes: null,
    });
    feedSummary.mockReturnValue({ totalSources: 0, healthy: 0 });
    const { body } = await (await loadHealth())();
    expect(body.status).toBe('healthy');
    expect(body.checks.feeds.state).toBe('warming');
  });

  it('shows a configured but broken KV store without degrading the platform', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://kv.example');
    const { httpStatus, body } = await (await loadHealth())();
    expect(httpStatus).toBe(200);
    expect(body.status).toBe('healthy');
    expect(body.checks.cache).toMatchObject({
      status: 'degraded',
      cacheMode: 'memory',
      redisConfigured: true,
    });
  });
});
