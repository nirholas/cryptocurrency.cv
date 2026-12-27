/**
 * Result truncation, list_sources / get_options_data arguments, and the
 * timeout and retry policy. Runs the built server against a local stub of the
 * REST API, so it needs `npm run build` first and no network.
 *
 * Usage: node --test test/truncation-and-tools.test.mjs
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  AI_TIMEOUT_MS,
  apiRequest,
  clipText,
  configFromEnv,
  DEFAULT_TIMEOUT_MS,
  MAX_RESULT_CHARS,
  toResultText,
  truncateJsonSafely,
} from '../dist/api.js';
import { createServer } from '../dist/server.js';
import { createToolContext, getTool } from '../dist/tools.js';

const CATEGORIES = ['general', 'bitcoin', 'defi', 'security'];

function makeSources(count) {
  return Array.from({ length: count }, (_, i) => ({
    key: `source_${i}`,
    name: `Source Number ${i}`,
    url: `https://feeds.example.com/${i}/${'rss-path/'.repeat(5)}`,
    category: CATEGORIES[i % CATEGORIES.length],
    ...(i % 5 === 0 ? {} : { tier: `tier${(i % 3) + 1}` }),
    status: 'unknown',
  }));
}

function makeOptions(trades, strikes = 100) {
  const trade = (i) => ({
    id: `BTC-${i}`,
    contract: { underlying: 'BTC', strike: 50_000 + i * 500, expiry: '2027-01-29', type: i % 2 ? 'put' : 'call' },
    price: 0.0123,
    side: 'buy',
    premium: 12_345.67,
    note: 'n'.repeat(180),
  });
  return {
    success: true,
    data: {
      flow: {
        trades: Array.from({ length: trades }, (_, i) => trade(i)),
        summary: { totalVolume: 1_234 },
        topTrades: Array.from({ length: 10 }, (_, i) => trade(i)),
      },
      surface: {
        strikes: Array.from({ length: strikes }, (_, i) => 50_000 + i * 500),
        expiries: ['2027-01-29', '2027-02-26'],
        ivMatrix: [Array(strikes).fill(0.5), Array(strikes).fill(0.6)],
      },
    },
    meta: { underlying: 'BTC', view: 'dashboard' },
  };
}

function parseWithin(text, max = MAX_RESULT_CHARS) {
  assert.ok(text.length <= max, `${text.length} characters is over ${max}`);
  return JSON.parse(text);
}

describe('truncateJsonSafely', () => {
  test('indents small values and leaves them unmarked', () => {
    assert.equal(truncateJsonSafely({ a: [1] }, 100), JSON.stringify({ a: [1] }, null, 2));
  });

  test('uses compact JSON when only the indented form is too long', () => {
    const value = { sources: makeSources(300) };
    const compact = JSON.stringify(value);
    const max = compact.length;
    assert.ok(JSON.stringify(value, null, 2).length > max);
    assert.equal(truncateJsonSafely(value, max), compact);
  });

  test('cuts a 120KB source list to as many whole rows as fit', () => {
    const value = { sources: makeSources(800), count: 800 };
    assert.ok(JSON.stringify(value).length > 120_000);
    const text = truncateJsonSafely(value, MAX_RESULT_CHARS);
    const result = parseWithin(text);
    assert.equal(result._truncated, true);
    assert.equal(result._originalItems, 800);
    assert.equal(result._returnedItems, result.sources.length);
    assert.equal(result._hint, 'Pass limit/page/category filters to narrow results.');
    assert.equal(result.count, 800);
    assert.deepEqual(result.sources, value.sources.slice(0, result.sources.length));
    // One more row would not have fitted in the budget.
    const next = JSON.stringify(value.sources[result.sources.length]).length + 1;
    assert.ok(text.length + next > MAX_RESULT_CHARS - 512);
    assert.equal(value.sources.length, 800, 'the input is not modified');
  });

  test('cuts a 120KB nested options payload and keeps everything else', () => {
    const value = makeOptions(400);
    assert.ok(JSON.stringify(value).length > 120_000);
    const result = parseWithin(truncateJsonSafely(value, MAX_RESULT_CHARS));
    assert.equal(result._truncatedPath, 'data.flow.trades');
    assert.equal(result._originalItems, 400);
    assert.equal(result.data.flow.trades.length, result._returnedItems);
    assert.deepEqual(result.data.surface, value.data.surface);
    assert.deepEqual(result.meta, value.meta);
  });

  test('cuts same-length sibling arrays together', () => {
    const series = (n) => Array.from({ length: 5_000 }, (_, i) => [1_700_000_000_000 + i, i * n]);
    const result = parseWithin(truncateJsonSafely({ prices: series(1), volumes: series(7) }, 50_000), 50_000);
    assert.equal(result.prices.length, result.volumes.length);
    assert.ok(result.prices.length > 500);
  });

  test('wraps a bare array in an object', () => {
    const result = parseWithin(truncateJsonSafely(makeSources(800), MAX_RESULT_CHARS));
    assert.equal(result.items.length, result._returnedItems);
  });

  test('shortens one long string and keeps the fields around it', () => {
    const value = { title: 'Article', text: '"quoted" \u{1F680}\n'.repeat(10_000), tags: ['a', 'b'] };
    const result = parseWithin(truncateJsonSafely(value, MAX_RESULT_CHARS));
    assert.equal(result.title, 'Article');
    assert.deepEqual(result.tags, ['a', 'b']);
    assert.equal(result._originalChars, value.text.length);
    assert.ok(result.text.length > 30_000 && value.text.startsWith(result.text));
  });

  test('stays valid when no single cut is enough', () => {
    const branches = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`branch${i}`, makeSources(400 + i)]));
    const map = Object.fromEntries(Array.from({ length: 20_000 }, (_, i) => [`coin-${i}`, { usd: i }]));
    for (const value of [branches, map, 'x'.repeat(100_000)]) {
      assert.equal(parseWithin(truncateJsonSafely(value, MAX_RESULT_CHARS))._truncated, true);
    }
  });

  test('is valid JSON within the limit at any size', () => {
    const values = [{ sources: makeSources(60) }, makeOptions(30), makeSources(60), { text: '\u{1F680}\u0001'.repeat(3_000) }];
    for (const value of values) {
      for (let max = 2; max < 12_000; max += 97) parseWithin(truncateJsonSafely(value, max), max);
    }
  });
});

describe('toResultText', () => {
  test('keeps already serialized JSON parseable', () => {
    const text = JSON.stringify({ articles: makeSources(800) }, null, 2);
    assert.equal(parseWithin(toResultText(text))._originalItems, 800);
  });

  test('cuts XML as plain text, note included in the cap', () => {
    const text = toResultText(`<rss>${'<item/>'.repeat(20_000)}</rss>`);
    assert.equal(text.length, MAX_RESULT_CHARS);
    assert.match(text, /^<rss>.*\[truncated; .*\]$/s);
    assert.equal(clipText('short'), 'short');
  });
});

describe('against a stub API', () => {
  let stub;
  let baseUrl;
  let hits = [];
  let respond;

  before(async () => {
    stub = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://stub');
      hits.push(url);
      const answer = respond(url, hits.length);
      if (answer === 'hang') return;
      if (answer === 'drop') return void req.socket.destroy();
      res.writeHead(answer.status ?? 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(answer.body ?? {}));
    });
    await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${stub.address().port}`;
  });
  beforeEach(() => {
    hits = [];
  });
  after(() => {
    stub.closeAllConnections();
    stub.close();
  });

  const config = (timeoutMs = 5_000) => ({ baseUrl, timeoutMs });

  /** Calls a tool through a real MCP client, so argument defaults and limits apply. */
  async function callTool(name, args = {}) {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const server = createServer(config());
    const client = new Client({ name: 'test', version: '1.0.0' });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    try {
      const result = await client.callTool({ name, arguments: args });
      return { isError: result.isError === true, text: result.content[0].text };
    } finally {
      await client.close();
    }
  }
  const callJson = async (name, args) => {
    const { isError, text } = await callTool(name, args);
    assert.equal(isError, false, text);
    return parseWithin(text);
  };

  describe('list_sources', () => {
    const all = makeSources(800);
    beforeEach(() => {
      respond = () => ({ body: { sources: all, count: all.length } });
    });

    test('returns the first 50 of a 120KB catalog by default', async () => {
      const page = await callJson('list_sources');
      assert.deepEqual(page, { sources: all.slice(0, 50), total: 800, limit: 50, offset: 0, hasMore: true });
    });

    test('pages through the whole catalog without gaps or repeats', async () => {
      const seen = [];
      let page;
      do {
        page = await callJson('list_sources', { limit: 200, offset: seen.length });
        seen.push(...page.sources);
      } while (page.hasMore);
      assert.deepEqual(seen, all);
      assert.deepEqual((await callJson('list_sources', { offset: 5_000 })).sources, []);
    });

    test('filters by category, tier and search, and forwards only the filters', async () => {
      const bitcoin = await callJson('list_sources', { category: 'Bitcoin', limit: 5, offset: 5 });
      assert.equal(bitcoin.total, 200);
      assert.equal(bitcoin.sources.length, 5);
      assert.ok(bitcoin.sources.every((s) => s.category === 'bitcoin'));
      assert.equal(hits[0].search, '?category=bitcoin');

      const expected = all.filter((s) => s.tier === 'tier2').length;
      for (const tier of [2, '2', 'tier2']) {
        assert.equal((await callJson('list_sources', { tier })).total, expected);
      }
      assert.deepEqual((await callJson('list_sources', { search: 'NUMBER 799' })).sources, [all[799]]);
      assert.deepEqual((await callJson('list_sources', { search: 'source_799' })).sources, [all[799]]);
      assert.equal((await callJson('list_sources', { search: 'nothing-here' })).total, 0);
    });

    test('rejects out-of-range arguments and an unexpected body', async () => {
      for (const args of [{ limit: 0 }, { limit: 201 }, { offset: -1 }]) {
        assert.equal((await callTool('list_sources', args)).isError, true);
      }
      respond = () => ({ body: { error: 'nope' } });
      assert.deepEqual(await callTool('list_sources'), {
        isError: true,
        text: 'GET /api/sources returned no source list.',
      });
    });
  });

  describe('get_options_data', () => {
    test('cuts a 120KB response to the requested number of trades and says so', async () => {
      const full = makeOptions(400);
      respond = () => ({ body: full });
      const result = await callJson('get_options_data');
      assert.equal(hits[0].searchParams.get('limit'), '25');
      assert.equal(result.data.flow.trades.length, 25);
      assert.equal(result._truncated, undefined);
      assert.deepEqual(result.meta.trimmed, { 'data.flow.trades': { returned: 25, total: 400 } });
      assert.deepEqual(result.data.surface, full.data.surface);
      assert.equal((await callJson('get_options_data', { limit: 100 })).data.flow.trades.length, 100);
      assert.equal((await callTool('get_options_data', { limit: 101 })).isError, true);
    });

    test('cuts other record lists only when the response is oversized', async () => {
      const contracts = (n) => Array.from({ length: n }, (_, i) => ({ name: `BTC-${i}`, pad: 'p'.repeat(200) }));
      respond = () => ({ body: { data: { contracts: contracts(100) } } });
      assert.equal((await callJson('get_options_data')).data.contracts.length, 100);
      respond = () => ({ body: { data: { contracts: contracts(600) } } });
      assert.equal((await callJson('get_options_data')).data.contracts.length, 25);
    });
  });

  test('an oversized JSON resource stays parseable', async () => {
    respond = () => ({ body: { articles: makeSources(800) } });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const server = createServer(config());
    const client = new Client({ name: 'test', version: '1.0.0' });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    const { contents } = await client.readResource({ uri: 'news://latest' });
    await client.close();
    assert.equal(parseWithin(contents[0].text)._truncated, true);
  });

  describe('retries', () => {
    for (const status of [400, 401, 402, 403, 404, 422, 429, 500]) {
      test(`HTTP ${status} is not retried`, async () => {
        respond = () => ({ status, body: { error: 'no' } });
        await assert.rejects(apiRequest(config(), { path: '/api/x' }), { name: 'ApiError', status });
        assert.equal(hits.length, 1);
      });
    }

    for (const failure of [{ status: 502 }, { status: 503 }, { status: 504 }, 'drop']) {
      test(`${failure.status ?? 'a dropped connection'} is retried once after 500ms`, async () => {
        respond = (_url, hit) => (hit === 1 ? failure : { body: { ok: true } });
        const started = performance.now();
        const response = await apiRequest(config(), { path: '/api/x' });
        assert.deepEqual(response.json, { ok: true });
        assert.equal(hits.length, 2);
        assert.ok(performance.now() - started >= 490);
      });
    }

    test('a timeout is not retried and reports the timeout that applied', async () => {
      respond = () => 'hang';
      await assert.rejects(apiRequest(config(300), { path: '/api/x' }), /timed out after 0\.3s/);
      assert.equal(hits.length, 1);
    });
  });
});

describe('timeouts', () => {
  const effective = (env, name) => createToolContext(configFromEnv(env), getTool(name).timeoutMs).config.timeoutMs;

  test('AI tools get 25s and the rest keep 10s', () => {
    for (const name of ['ask_crypto', 'get_trading_signals', 'get_sentiment', 'get_narratives', 'analyze_news', 'get_daily_digest']) {
      assert.equal(effective({}, name), AI_TIMEOUT_MS, name);
    }
    assert.equal(effective({}, 'get_coin_prices'), DEFAULT_TIMEOUT_MS);
    assert.deepEqual([AI_TIMEOUT_MS, DEFAULT_TIMEOUT_MS], [25_000, 10_000]);
  });

  test('CRYPTO_NEWS_TIMEOUT_MS overrides every tool', () => {
    assert.equal(effective({ CRYPTO_NEWS_TIMEOUT_MS: '3000' }, 'ask_crypto'), 3_000);
    assert.equal(effective({ CRYPTO_NEWS_TIMEOUT_MS: '3000' }, 'get_coin_prices'), 3_000);
  });
});
