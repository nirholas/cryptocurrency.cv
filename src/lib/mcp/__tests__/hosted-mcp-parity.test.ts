// @vitest-environment node
/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NextRequest, type NextResponse } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OPTIONS, POST } from '@/app/api/mcp/route';
import { POST as POST_FREE } from '@/app/api/mcp/free/route';
import { getCharge } from '@/lib/x402/charges';
import {
  AI_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  FREE_MCP_TOOLS,
  MAX_RESULT_CHARS,
  MCP_SERVER_VERSION,
  MCP_TOOLS,
  buildToolRequest,
  executeTool,
  getTool,
  toolDescriptor,
  truncateJsonSafely,
  type ToolArgs,
} from '@/lib/mcp/tools';
import { apiResponse } from '@/middleware/api-response';
import { compose } from '@/middleware/compose';
import { observability } from '@/middleware/observability';
import { MCP_RATE_LIMIT } from '@/middleware/config';
import { checkRateLimit, isRepeat429Blocked, rateLimitHandler } from '@/middleware/rate-limit';
import { trustedOriginHandler } from '@/middleware/trusted-origins';
import type { MiddlewareContext } from '@/middleware/types';

const STDIO_NAMES = [
  ...readFileSync(resolve(process.cwd(), 'mcp/src/tools.ts'), 'utf8').matchAll(/^ {4}name: '([a-z0-9_]+)',$/gm),
].map((match) => match[1]);

const ADDED: Array<[name: string, args: ToolArgs, request: string]> = [
  ['get_article', { url: 'https://example.com/a' }, '/api/article?url=https%3A%2F%2Fexample.com%2Fa'],
  ['get_coin_detail', { coin: 'bitcoin' }, '/api/market/compare?ids=bitcoin'],
  ['get_daily_digest', {}, '/api/digest?period=24h&format=brief'],
  ['get_defi_overview', {}, '/api/defi/summary'],
  ['get_derivatives', {}, '/api/market/derivatives'],
  ['get_dex_volumes', { chain: 'base' }, '/api/dex-volumes?chain=base&top=20'],
  ['get_market_dominance', {}, '/api/market/dominance'],
  ['get_narratives', { emerging: true }, '/api/narratives?limit=50&emerging=true'],
  ['get_ohlc', { coin: 'bitcoin', days: 7 }, '/api/ohlc?coinId=bitcoin&days=7'],
  ['get_price_chart', { coin: 'ethereum' }, '/api/charts?coin=ethereum&range=24h'],
  ['get_source_feed_health', { summary_only: true }, '/api/sources/health?summary=1'],
  ['get_source_health', {}, '/api/health'],
  ['get_source_leaderboard', { ranked_only: true }, '/api/sources/leaderboard?limit=300&ranked=1'],
  ['get_stories', {}, '/api/stories?limit=150&minOutlets=2'],
  ['get_story', { id: 'kvg38rbchm4h' }, '/api/stories/kvg38rbchm4h'],
  ['get_top_gainers', {}, '/api/market/gainers?limit=10&timeframe=24h'],
  ['get_top_losers', { timeframe: '7d' }, '/api/market/losers?limit=10&timeframe=7d'],
  ['get_trading_signals', { ticker: 'BTC' }, '/api/signals?ticker=BTC&limit=30'],
  ['list_categories', {}, '/api/news/categories'],
  ['list_endpoints', { filter: 'defi' }, '/api/openapi.json'],
  ['list_sources', { category: 'defi', offset: 50 }, '/api/sources?category=defi'],
  ['search_coins', { query: 'sol' }, '/api/market/search?q=sol'],
];

function tool(name: string) {
  const found = getTool(name);
  if (!found) throw new Error(`tool ${name} missing from registry`);
  return found;
}

function requestPath(name: string, args: ToolArgs = {}): string {
  return buildToolRequest(tool(name), args, 'https://example.test').url.replace('https://example.test', '');
}

async function run(name: string, args: ToolArgs, body: unknown) {
  const result = await executeTool(tool(name), args, {
    userAgent: 'test/1.0',
    fetchImpl: async () => (typeof body === 'string' ? new Response(body) : Response.json(body)),
  });
  return { ...result, text: result.content[0].text };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('v4 parity', () => {
  it('is version 4.2.0', () => {
    expect(MCP_SERVER_VERSION).toBe('4.2.0');
  });

  it.each(ADDED)('lists %s and maps it to its route', (name, args, request) => {
    expect(MCP_TOOLS.map((t) => t.name)).toContain(name);
    expect(tool(name).name).toBe(name);
    expect(requestPath(name, args)).toBe(request);
  });

  it('resolves every tool name of the stdio server', () => {
    expect(STDIO_NAMES).toHaveLength(59);
    expect(STDIO_NAMES.filter((name) => !getTool(name))).toEqual([]);
  });

  it('points every tool at a route that exists', () => {
    for (const { name, path } of MCP_TOOLS) {
      const file = `src/app${path.replace(/\{(\w+)\}/g, '[$1]')}/route.ts`;
      expect(() => readFileSync(resolve(process.cwd(), file)), `${name} -> ${file}`).not.toThrow();
    }
  });

  it('accepts the stdio argument names', () => {
    expect(requestPath('search_news', { query: 'ETF' })).toBe('/api/search?q=ETF&limit=10');
    expect(requestPath('get_archive', { query: 'ETF' })).toBe('/api/archive?q=ETF&limit=20');
    expect(requestPath('get_exchange_flows', { asset: 'ETH' })).toContain('asset=ETH');
    expect(requestPath('get_glossary', { query: 'halving' })).toContain('term=halving');
    expect(requestPath('get_sentiment')).toBe('/api/sentiment?limit=20');
  });
});

describe('name resolution', () => {
  const camel = (name: string) => name.replace(/_([a-z0-9])/g, (_match, char: string) => char.toUpperCase());

  it('resolves the listed name and its camelCase form to the same tool', () => {
    for (const listed of MCP_TOOLS) {
      expect(getTool(listed.name)).toBe(listed);
      expect(getTool(camel(listed.name)), camel(listed.name)).toBe(listed);
    }
  });

  it('keeps every name distinct, aliases included', () => {
    const keys = MCP_TOOLS.flatMap((t) => [t.name, ...(t.aliases ?? [])]).map((name) => name.replace(/_/g, ''));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('does not resolve unknown names', () => {
    expect(getTool('get_nothing')).toBeUndefined();
    expect(getTool('')).toBeUndefined();
  });
});

describe('parameter forwarding', () => {
  it('asks for NFT articles, not NFT market stats', () => {
    expect(requestPath('getNftNews', { limit: 5 })).toBe('/api/search?q=NFT&type=news&limit=5');
  });

  it('forwards the glossary term', () => {
    expect(requestPath('getGlossary', { term: 'staking' })).toContain('/api/glossary?limit=20&term=staking');
  });

  it('forwards days and limit to the calendar, and drops the match-nothing "all" category', () => {
    expect(requestPath('getEventsCalendar', { days: 14, limit: 5, category: 'all' })).toBe('/api/events?days=14&limit=5');
    expect(requestPath('getEventsCalendar', { category: 'conference' })).toContain('category=conference');
  });

  it('forwards the options coin under the name the route reads, with a limit of 25', () => {
    expect(requestPath('getOptionsData')).toBe('/api/options?underlying=btc&view=dashboard&limit=25');
    expect(requestPath('get_options_data', { underlying: 'ETH', limit: 5 })).toContain('underlying=ETH&view=dashboard&limit=5');
  });

  it('still accepts the old single-exchange argument of get_orderbook', () => {
    expect(requestPath('get_orderbook', { exchange: 'kraken' })).toContain('exchanges=kraken');
  });

  it('translates sentiment into the words the archive uses', () => {
    expect(requestPath('get_archive', { sentiment: 'bullish', limit: 1 })).toBe('/api/archive?sentiment=positive&limit=1');
    expect(requestPath('get_archive', { sentiment: 'neutral', limit: 1 })).toBe('/api/archive?sentiment=neutral&limit=1');
    expect(requestPath('analyze_news', { sentiment: 'bullish', limit: 1 })).toBe('/api/analyze?limit=1&sentiment=bullish');
  });

  it('leaves false flags out', () => {
    expect(requestPath('get_top_coins')).toBe('/api/market/coins?limit=50');
    expect(requestPath('get_stablecoins', { chains: false })).toBe('/api/stablecoins?limit=20');
  });

  it('picks the article route from the argument given', async () => {
    expect(requestPath('get_article', { id: 'abc' })).toBe('/api/articles?id=abc');
    expect(requestPath('get_article', { slug: 'a-b' })).toBe('/api/articles?slug=a-b');
    const result = await run('get_article', {}, {});
    expect(result).toMatchObject({ isError: true, text: 'Provide one of id, slug or url.' });
  });

  it.each(['..', '../news', 'a/b', '', 'a?x=1'])('refuses story id %j', (id) => {
    expect(() => requestPath('get_story', { id })).toThrow(/"id"/);
  });
});

describe('executeTool results', () => {
  const trades = Array.from({ length: 400 }, (_, i) => ({ id: String(i), note: 'x'.repeat(250), strike: i }));

  it('returns an object, not a JSON string literal, even for a double-encoded body', async () => {
    const payload = { data: { trades: [{ id: '1' }] } };
    for (const body of [payload, JSON.stringify(payload), JSON.stringify(JSON.stringify(payload))]) {
      expect(JSON.parse((await run('getOptionsData', {}, body)).text)).toEqual(payload);
    }
  });

  it('cuts the options trade list to the limit and says so', async () => {
    const parsed = JSON.parse((await run('getOptionsData', { limit: 10 }, { data: { flow: { trades } }, meta: { view: 'x' } })).text);
    expect(parsed.data.flow.trades).toHaveLength(10);
    expect(parsed.meta).toEqual({ view: 'x', trimmed: { 'data.flow.trades': { returned: 10, total: 400 } } });
  });

  it.each([
    ['an object holding a list', { articles: trades, total: 400 }],
    ['a bare list', trades],
  ])('keeps a 100 KB payload parseable: %s', async (_label, payload) => {
    expect(JSON.stringify(payload).length).toBeGreaterThan(100_000);
    const { text, isError } = await run('get_crypto_news', {}, payload);
    expect(isError).toBeUndefined();
    expect(text.length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
    const parsed = JSON.parse(text);
    const rows = parsed.articles ?? parsed.items;
    expect(parsed).toMatchObject({ _truncated: true, _originalItems: 400, _returnedItems: rows.length });
    expect(rows.length).toBeGreaterThan(100);
    expect(rows).toEqual(trades.slice(0, rows.length));
  });

  it.each(MCP_TOOLS.filter((t) => t.responseType !== 'text').map((t) => t.name))(
    'keeps %s parseable on a 100 KB payload',
    async (name) => {
      const args = ADDED.find(([added]) => added === name)?.[1] ?? { keywords: 'x', coins: 'bitcoin', question: 'why?' };
      const { text, isError } = await run(name, args, { data: { rows: trades }, sources: trades, paths: { '/api/defi': {} } });
      expect(isError).toBeUndefined();
      expect(text.length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
      expect(JSON.parse(text)).toBeTypeOf('object');
    },
  );

  it.each([
    ['one long string', { text: '😀"\\'.repeat(40_000) }],
    ['many large branches', Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, trades.slice(0, 40)]))],
    ['a huge flat object', Object.fromEntries(Array.from({ length: 9_000 }, (_, i) => [`key${i}`, i]))],
  ])('stays valid JSON when the bulk is %s', (_label, value) => {
    const text = truncateJsonSafely(value);
    expect(text.length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
    expect(JSON.parse(text)._truncated).toBe(true);
  });

  it('pages list_sources without cutting it', async () => {
    const sources = Array.from({ length: 120 }, (_, i) => ({ key: `s${i}` }));
    const page = JSON.parse((await run('list_sources', { limit: 50, offset: 100 }, { sources })).text);
    expect(page).toMatchObject({ total: 120, limit: 50, offset: 100, hasMore: false });
    expect(page.sources).toEqual(sources.slice(100));
    expect(JSON.parse((await run('list_sources', {}, { sources })).text)).toMatchObject({ offset: 0, limit: 50, hasMore: true });
  });

  it('says when a call timed out, and does not repeat it', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new DOMException('late', 'TimeoutError');
    });
    const result = await executeTool(tool('get_gas_prices'), {}, {
      apiBase: 'https://cryptocurrency.cv',
      userAgent: 'test',
      fetchImpl,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('did not answer in time') }] });
  });

  it('says how to raise the limit after a 429', async () => {
    const result = await executeTool(tool('get_gas_prices'), {}, {
      apiBase: 'https://cryptocurrency.cv',
      userAgent: 'test',
      fetchImpl: async () => Response.json({ error: 'Too many requests' }, { status: 429 }),
    });
    expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('X-API-Key') }] });
  });

  it('summarizes the OpenAPI spec', async () => {
    const spec = { paths: { '/api/defi': { get: { summary: 'DeFi news' } }, '/api/news': { get: {} } } };
    const parsed = JSON.parse((await run('list_endpoints', { filter: 'DEFI' }, spec)).text);
    expect(parsed.paths).toEqual([{ path: '/api/defi', methods: ['GET'], summary: 'DeFi news' }]);
    expect(parsed.total_paths).toBe(2);
    expect(parsed.tools).toHaveLength(MCP_TOOLS.length);
  });

  it('waits 25 s for AI tools and 10 s for the rest', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    await run('get_narratives', {}, {});
    await run('get_gas_prices', {}, {});
    expect(timeout.mock.calls).toEqual([[AI_TIMEOUT_MS], [DEFAULT_TIMEOUT_MS]]);
    expect([AI_TIMEOUT_MS, DEFAULT_TIMEOUT_MS]).toEqual([25_000, 10_000]);
  });
});

describe('POST /api/mcp', () => {
  async function rpc(method: string, params: Record<string, unknown> = {}, ip = '203.0.113.1') {
    const response = await POST(
      new Request('https://cryptocurrency.cv/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'X-Forwarded-For': ip },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
    );
    expect(response.status).toBe(200);
    return response.json();
  }

  it('advertises prompts and the new version', async () => {
    const { result } = await rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1.0' },
    });
    expect(result.serverInfo.version).toBe('4.2.0');
    expect(result.capabilities).toMatchObject({ tools: {}, resources: {}, prompts: {} });
  });

  it('lists all tools', async () => {
    const { result } = await rpc('tools/list');
    expect(result.tools).toEqual(JSON.parse(JSON.stringify(MCP_TOOLS.map(toolDescriptor))));
  });

  it('calls a tool by its camelCase name', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ articles: [{ title: 'NFT' }] }));
    const { result } = await rpc('tools/call', { name: 'getNftNews', arguments: { limit: 3 } });
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/api\/search\?q=NFT&type=news&limit=3$/);
    expect(JSON.parse(result.content[0].text)).toEqual({ articles: [{ title: 'NFT' }] });
  });

  it('counts tool calls against each client, not against the server they come from', async () => {
    const limits = compose(observability, trustedOriginHandler, rateLimitHandler, apiResponse);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const headers = new Headers(init?.headers);
      // The proxy in front of the app writes the address it sees: this server's own.
      headers.set('X-Forwarded-For', '198.51.100.1');
      const request = new NextRequest(String(url), { headers });
      const ctx = { request, pathname: request.nextUrl.pathname, isApiRoute: true, headers: {}, startTime: 0 };
      const response = (await limits(ctx as unknown as MiddlewareContext)) as NextResponse;
      if (response.status !== 200) return new Response(response.body, { status: response.status });
      expect(response.headers.get('x-middleware-request-x-forwarded-for')).toMatch(/^203\.0\.113\.5[01]$/);
      return Response.json({ ok: true });
    });
    const call = async (ip: string) =>
      (await rpc('tools/call', { name: 'get_dex_volumes', arguments: {} }, ip)).result.isError === true;

    expect(await call('203.0.113.50')).toBe(false);
    for (let i = 1; i < MCP_RATE_LIMIT.requests; i += 1) await checkRateLimit('203.0.113.50', 'mcp');
    expect(await call('203.0.113.50')).toBe(true);
    // Retrying a refused call does not get the address blocked.
    for (let i = 0; i < 12; i += 1) await call('203.0.113.50');
    expect(isRepeat429Blocked('203.0.113.50')).toBe(false);
    expect(await call('203.0.113.51')).toBe(false);
  });

  it.each([
    [{ 'X-API-Key': 'cda_free_example' }, 'cda_free_example'],
    [{ Authorization: 'Bearer cda_pro_example' }, 'cda_pro_example'],
    [{ Authorization: 'Bearer another-service' }, null],
  ])('passes on only a key of this API: %j', async (headers, expected) => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ ok: true }));
    await POST(
      new Request('https://cryptocurrency.cv/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(headers as Record<string, string>) },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_gas_prices', arguments: {} } }),
      }),
    );
    const sent = new Headers(fetchMock.mock.calls[0][1]?.headers);
    expect(sent.get('x-api-key')).toBe(expected);
    expect(sent.has('authorization')).toBe(false);
  });

  it('lists the three prompts', async () => {
    const { result } = await rpc('prompts/list');
    expect(result.prompts.map((p: { name: string }) => p.name)).toEqual(['daily_brief', 'coin_deep_dive', 'defi_yield_scan']);
    expect(result.prompts[1].arguments).toEqual([expect.objectContaining({ name: 'coin', required: true })]);
  });

  it('builds daily_brief with and without a focus', async () => {
    const plain = (await rpc('prompts/get', { name: 'daily_brief' })).result.messages[0];
    expect(plain).toMatchObject({ role: 'user', content: { type: 'text' } });
    expect(plain.content.text).not.toContain('Keep the lens on');
    const focused = await rpc('prompts/get', { name: 'daily_brief', arguments: { focus: 'defi' } });
    expect(focused.result.messages[0].content.text).toContain('Keep the lens on defi');
  });

  it('only names listed tools in its prompts', async () => {
    const listed = new Set(MCP_TOOLS.map((t) => t.name));
    for (const name of ['daily_brief', 'coin_deep_dive', 'defi_yield_scan']) {
      const { result } = await rpc('prompts/get', { name, arguments: { coin: 'solana' } });
      const text: string = result.messages[0].content.text;
      const named = text.match(/\b(?:get|search|list)_[a-z0-9_]+/g) ?? [];
      expect(named.length).toBeGreaterThan(3);
      expect(named.filter((n) => !listed.has(n))).toEqual([]);
    }
  });

  it('fills the defi_yield_scan defaults', async () => {
    const { result } = await rpc('prompts/get', { name: 'defi_yield_scan' });
    expect(result.messages[0].content.text).toContain('chain="ethereum", min_tvl=5000000');
  });

  it.each([
    ['an unknown prompt', { name: 'nope' }, /Unknown prompt/],
    ['a missing argument', { name: 'coin_deep_dive' }, /"coin"/],
    ['an oversized argument', { name: 'daily_brief', arguments: { focus: 'x'.repeat(65) } }, /longer than 64/],
  ])('rejects %s', async (_label, params, message) => {
    const { error } = await rpc('prompts/get', params);
    expect(error.code).toBe(-32602);
    expect(error.message).toMatch(message);
  });

  it('answers preflight requests', () => {
    expect(OPTIONS().status).toBe(204);
  });
});

describe('POST /api/mcp/free', () => {
  async function rpc(method: string, params: Record<string, unknown> = {}) {
    const response = await POST_FREE(
      new Request('https://cryptocurrency.cv/api/mcp/free', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
    );
    expect(response.status).toBe(200);
    return response.json();
  }
  // "USDC" alone is fine: the stablecoin tool lists it as a coin.
  const MONEY = /x402|\bpaid\b|payment|\$\d|\bUSDC per\b|\bprice list\b/i;

  it('lists exactly the tools that never cost anything, and names no price', async () => {
    const { result } = await rpc('tools/list');
    const free = MCP_TOOLS.filter((t) => !getCharge(t.method ?? 'GET', t.path.replace(/\{\w+\}/g, 'x')));
    expect(result.tools.map((t: { name: string }) => t.name)).toEqual(free.map((t) => t.name));
    expect(result.tools.length).toBeLessThan(MCP_TOOLS.length);
    expect(result.tools.filter((t: { description: string }) => MONEY.test(t.description))).toEqual([]);
  });

  it('introduces itself without prices or the documents that explain them', async () => {
    const { result } = await rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1.0' },
    });
    expect(result.instructions).not.toMatch(MONEY);
    expect(result.capabilities).not.toHaveProperty('resources');
  });

  it('refuses a paid tool and never calls its endpoint', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const { result } = await rpc('tools/call', { name: 'get_ai_sentiment', arguments: {} });
    expect(result.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('turns a request for payment into a plain refusal and sends no payment', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ x402Version: 2, accepts: [{ amount: '10000' }] }, { status: 402 }));
    const { result } = await rpc('tools/call', {
      name: 'get_archive',
      arguments: { start_date: '2020-01-01' },
      _meta: { 'x402/payment': { signature: 'x' } },
    });
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).has('PAYMENT-SIGNATURE')).toBe(false);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(MONEY);
  });

  it('only names its own tools in prompts and in list_endpoints', async () => {
    const listed = new Set(FREE_MCP_TOOLS.map((t) => t.name));
    for (const name of ['daily_brief', 'coin_deep_dive', 'defi_yield_scan']) {
      const { result } = await rpc('prompts/get', { name, arguments: { coin: 'solana' } });
      const named = (result.messages[0].content.text as string).match(/\b(?:get|search|list)_[a-z0-9_]+/g) ?? [];
      expect(named.filter((n) => !listed.has(n))).toEqual([]);
    }
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ paths: {} }));
    const { result } = await rpc('tools/call', { name: 'list_endpoints', arguments: {} });
    const tools: Array<{ tool: string }> = JSON.parse(result.content[0].text).tools;
    expect(tools.map(({ tool }) => tool)).toEqual([...listed]);
  });
});
