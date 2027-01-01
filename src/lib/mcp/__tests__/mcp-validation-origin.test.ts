// @vitest-environment node
/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/mcp/route';
import { resolveApiBase } from '@/lib/mcp/endpoint';
import {
  DEFAULT_API_BASE,
  InvalidArgumentError,
  MCP_TOOLS,
  buildToolRequest,
  getTool,
  resolveArgs,
  toolInputSchema,
  type ToolArgs,
} from '@/lib/mcp/tools';
import { CURRENT_TOOLS, TOOLS as STDIO_TOOLS, type ToolContext } from '../../../../mcp/src/tools';

function tool(name: string) {
  const found = getTool(name);
  if (!found) throw new Error(`tool ${name} missing from registry`);
  return found;
}
const resolve = (name: string, args: ToolArgs) => resolveArgs(tool(name), args);

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', '');
  vi.stubEnv('X402_ALLOWED_ORIGINS', '');
  vi.stubEnv('PORT', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('resolveArgs', () => {
  it.each<[string, string, ToolArgs, RegExp]>([
    ['an unknown name', 'get_crypto_news', { limt: 5 }, /Unknown argument "limt".*Accepted arguments: limit, source/],
    ['a name on a tool without arguments', 'get_gas_prices', { chain: 'base' }, /Accepted arguments: none/],
    ['a name every object inherits', 'get_gas_prices', { constructor: 1 }, /Unknown argument "constructor"/],
    ['a word for a number', 'get_crypto_news', { limit: 'ten' }, /"limit".*expected a number from 1 to 100, got "ten"/],
    ['NaN', 'get_crypto_news', { limit: Number.NaN }, /"limit"/],
    ['Infinity', 'get_whale_alerts', { min_usd: Infinity }, /"min_usd"/],
    ['white space for a number', 'get_crypto_news', { limit: ' ' }, /"limit"/],
    ['a boolean for a number', 'get_crypto_news', { limit: true }, /"limit"/],
    ['a list for a number', 'get_crypto_news', { limit: [5] }, /"limit"/],
    ['a number below the range', 'get_crypto_news', { limit: 0 }, /from 1 to 100, got 0/],
    ['a number above the range', 'get_crypto_news', { limit: 101 }, /from 1 to 100, got 101/],
    ['a negative offset', 'list_sources', { offset: -1 }, /at least 0/],
    ['a number that is not listed', 'get_ohlc', { coin: 'bitcoin', days: 8 }, /one of 1, 7, 14/],
    ['a word that is not listed', 'get_predictions', { timeframe: '1y' }, /one of 24h, 7d, 30d, 90d/],
    ['a word for a boolean', 'get_defi_yields', { stable: 'yes' }, /"stable".*true or false/],
    ['a number for a boolean', 'get_defi_yields', { stable: 1 }, /true or false/],
    ['an object for a string', 'get_crypto_news', { source: { id: 'x' } }, /"source".*a string/],
    ['a bad value under another accepted name', 'get_whale_alerts', { min_value: 'lots' }, /"min_usd"/],
    ['nothing for a required argument', 'compare_coins', { coins: '' }, /Missing required argument "coins"/],
  ])('refuses %s', (_label, name, args, message) => {
    expect(() => resolve(name, args)).toThrow(InvalidArgumentError);
    expect(() => resolve(name, args)).toThrow(message);
  });

  it('applies defaults, also for null and empty values', () => {
    expect(resolve('get_predictions', {})).toEqual({ coin: 'btc', timeframe: '7d' });
    expect(resolve('get_predictions', { coin: null, timeframe: '' })).toEqual({ coin: 'btc', timeframe: '7d' });
  });

  it('accepts other argument names', () => {
    expect(resolve('search_crypto_news', { query: 'ETF' })).toMatchObject({ keywords: 'ETF' });
    expect(resolve('get_exchange_flows', { asset: 'eth' })).toEqual({ coin: 'eth' });
  });

  it('accepts both ends of a range, and numbers and booleans written as strings', () => {
    expect(resolve('get_crypto_news', { limit: 1 })).toMatchObject({ limit: 1 });
    expect(resolve('get_crypto_news', { limit: 100 })).toMatchObject({ limit: 100 });
    expect(resolve('get_crypto_news', { limit: '25' })).toMatchObject({ limit: 25 });
    expect(resolve('get_ohlc', { coin: 'bitcoin', days: '7' })).toEqual({ coin: 'bitcoin', days: 7 });
    expect(resolve('get_defi_yields', { stable: 'true' })).toMatchObject({ stable: true });
    expect(resolve('get_portfolio_news', { coins: 'btc', prices: 'false' })).toMatchObject({ prices: false });
  });

  it('accepts a listed word in any case, and an all-digit string sent as a number', () => {
    expect(resolve('get_whale_alerts', { coin: 'BTC' })).toMatchObject({ coin: 'btc' });
    expect(resolve('get_article', { id: 123 })).toEqual({ id: '123' });
  });

  it('accepts every default it declares, and advertises the limits it enforces', () => {
    for (const each of MCP_TOOLS) {
      const defaults = Object.fromEntries(
        Object.entries(each.params).flatMap(([key, param]) => (param.default === undefined ? [] : [[key, param.default]])),
      );
      expect(() => resolveArgs({ ...each, required: [] }, defaults), each.name).not.toThrow();
    }
    expect(toolInputSchema(tool('get_crypto_news')).properties.limit).toMatchObject({ minimum: 1, maximum: 100 });
  });
});

describe('resolveApiBase', () => {
  const request = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers });
  const forwarded = (host: string, proto = 'https') => ({ 'X-Forwarded-Host': host, 'X-Forwarded-Proto': proto });

  it('prefers NEXT_PUBLIC_APP_URL', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example');
    expect(resolveApiBase(request('http://localhost:3000/api/mcp'))).toBe('https://app.example');
    expect(resolveApiBase()).toBe('https://app.example');
  });

  it('uses the origin of the request when it is not set', () => {
    expect(resolveApiBase(request('http://localhost:3000/api/mcp'))).toBe('http://localhost:3000');
    expect(resolveApiBase(request('https://staging.example/api/mcp'))).toBe('https://staging.example');
  });

  it('uses production only when there is no request', () => {
    expect(resolveApiBase()).toBe(DEFAULT_API_BASE);
  });

  it('follows a forwarded host the operator allowed', () => {
    vi.stubEnv('X402_ALLOWED_ORIGINS', 'https://other.example, staging.example');
    expect(resolveApiBase(request('http://localhost:3000/api/mcp', forwarded('staging.example')))).toBe('https://staging.example');
    expect(resolveApiBase(request('http://localhost:3000/api/mcp', forwarded('staging.example, proxy.internal', 'https, http')))).toBe(
      'https://staging.example',
    );
  });

  it.each([
    ['an unlisted host', 'attacker.example', 'https'],
    ['a private address', '10.0.0.5', 'http'],
    ['another port of a listed host', 'staging.example:6379', 'https'],
    ['a listed host as user name', 'staging.example@attacker.example', 'https'],
    ['another protocol', 'staging.example', 'ftp'],
    ['a malformed host', 'a b', 'https'],
  ])('never fetches from %s named in the headers', (_label, host, proto) => {
    vi.stubEnv('X402_ALLOWED_ORIGINS', 'https://staging.example');
    expect(resolveApiBase(request('http://localhost:3000/api/mcp', forwarded(host, proto)))).toBe('http://localhost:3000');
  });

  it('calls its own listener over http when a TLS proxy made Next.js report https', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(resolveApiBase(request('https://localhost:3000/api/mcp', forwarded('staging.example')))).toBe('http://localhost:3000');
    vi.stubEnv('PORT', '8080');
    expect(resolveApiBase(request('https://0.0.0.0:8080/api/mcp'))).toBe('http://0.0.0.0:8080');
    expect(resolveApiBase(request('https://staging.example/api/mcp'))).toBe('https://staging.example');
  });
});

describe('POST /api/mcp', () => {
  async function rpc(method: string, params: Record<string, unknown>) {
    const response = await POST(
      new Request('http://localhost:3000/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
    );
    return response.json();
  }

  it.each<[string, ToolArgs]>([
    ['an unknown argument', { limt: 5 }],
    ['a number out of range', { limit: 5_000 }],
    ['a value that is not listed', { category: 'sports' }],
  ])('answers %s with InvalidParams and calls nothing', async (_label, args) => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const { error, result } = await rpc('tools/call', { name: 'get_crypto_news', arguments: args });
    expect(result).toBeUndefined();
    expect(error.code).toBe(-32602);
    expect(error.message).toContain(Object.keys(args)[0]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends tool calls and the OpenAPI document to the server that was asked', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ ok: true }));
    await rpc('tools/call', { name: 'get_gas_prices', arguments: {} });
    await rpc('resources/read', { uri: 'cryptocurrency.cv://openapi' });
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      'http://localhost:3000/api/gas',
      'http://localhost:3000/api/openapi.json',
    ]);
  });
});

describe('stdio parity', () => {
  /** The request a stdio tool makes, as path and sorted query. */
  async function stdioRequest(name: string, args: ToolArgs): Promise<string> {
    const found = STDIO_TOOLS.find((each) => each.name === name);
    if (!found) throw new Error(`stdio tool ${name} missing`);
    let sent = '';
    const record = async (path: string, query: Record<string, unknown> = {}) => {
      const pairs = Object.entries(query).filter(([, value]) => value !== undefined);
      sent = withSortedQuery(`${path}?${new URLSearchParams(pairs.map(([key, value]) => [key, String(value)]))}`);
      return {};
    };
    const parsed = Object.fromEntries(
      Object.entries(found.input).flatMap(([key, schema]) => {
        const value = (schema as unknown as { parse(input: unknown): unknown }).parse(args[key]);
        return value === undefined ? [] : [[key, value]];
      }),
    );
    await found.run(parsed, { get: record, getText: record } as unknown as ToolContext);
    return sent;
  }
  function withSortedQuery(url: string): string {
    const parsed = new URL(url, 'https://example.test');
    parsed.searchParams.sort();
    return parsed.pathname + parsed.search;
  }

  it('has every hosted tool name, and the same number of tools', () => {
    const stdio = new Set(CURRENT_TOOLS.map(({ name }) => name));
    expect(MCP_TOOLS.map(({ name }) => name).filter((name) => !stdio.has(name))).toEqual([]);
    expect(stdio.size).toBe(MCP_TOOLS.length);
  });

  it('still has every name it listed before', () => {
    const stdio = new Set(STDIO_TOOLS.map(({ name }) => name));
    const earlier = MCP_TOOLS.flatMap(({ aliases = [] }) => aliases);
    expect(earlier).toHaveLength(13);
    expect(earlier.filter((name) => !stdio.has(name))).toEqual([]);
  });

  it.each<[string, ToolArgs]>([
    ['get_defi_news', {}],
    ['get_bitcoin_news', { limit: 30 }],
    ['get_ethereum_news', {}],
    ['get_altcoin_news', {}],
    ['get_nft_news', { limit: 5 }],
    ['get_api_health', {}],
    ['get_crypto_stats', {}],
    ['get_alerts', {}],
    ['find_original_sources', { search: 'ETF', source_type: 'government' }],
    ['get_predictions', { coin: 'eth', timeframe: '30d' }],
  ])('%s has the description and makes the request of the hosted tool', async (name, args) => {
    expect(STDIO_TOOLS.find((each) => each.name === name)?.description).toBe(tool(name).description);
    expect(Object.keys(STDIO_TOOLS.find((each) => each.name === name)?.input ?? {}).sort()).toEqual(Object.keys(tool(name).params).sort());
    expect(await stdioRequest(name, args)).toBe(withSortedQuery(buildToolRequest(tool(name), args).url));
  });

  it('search_news takes query and search_crypto_news takes keywords', async () => {
    const expected = '/api/search?limit=10&q=ETF&type=news';
    expect(await stdioRequest('search_news', { query: 'ETF' })).toBe(expected);
    expect(await stdioRequest('search_crypto_news', { keywords: 'ETF' })).toBe(expected);
  });

  it('get_rss_feed returns the feed and get_rss_feeds the list of feeds', async () => {
    expect(await stdioRequest('get_rss_feed', { feed: 'defi' })).toBe('/api/rss?feed=defi&limit=20');
    expect(await stdioRequest('get_rss_feeds', { fetch: true })).toBe('/api/rss?feed=all&limit=20');
  });
});
