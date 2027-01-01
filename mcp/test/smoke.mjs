#!/usr/bin/env node
/**
 * Smoke test for the stdio MCP server.
 *
 * Speaks real JSON-RPC over a spawned `dist/index.js` and asserts the
 * handshake, the tool/resource/prompt listings, and the registry's own
 * invariants. Runs offline by default; `--live` additionally calls one tool
 * against the production API.
 *
 * Usage: npm test        (offline)
 *        npm run test:live
 */

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const entry = path.join(root, 'dist/index.js');
const live = process.argv.includes('--live');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const serverJson = JSON.parse(readFileSync(path.join(root, '..', 'server.json'), 'utf8'));

/** Names the hosted endpoint lists, read from its registry in the main app. */
const HOSTED_NAMES = [
  ...readFileSync(path.join(root, '..', 'src/lib/mcp/tools.ts'), 'utf8').matchAll(/^ {4}name: '([a-z0-9_]+)',$/gm),
].map((match) => match[1]);

/** Names before 4.3.0, mapped to the current ones. */
const RENAMED = {
  get_latest_news: 'get_crypto_news',
  search_news: 'search_crypto_news',
  get_sentiment: 'get_ai_sentiment',
  get_fear_greed: 'get_fear_greed_index',
  get_coin_prices: 'get_crypto_prices',
  get_top_coins: 'get_market_coins',
  get_stablecoins: 'get_stablecoin_data',
  get_layer2_data: 'get_l2_data',
  get_macro_indicators: 'get_macro_data',
  summarize_news: 'get_ai_summary',
  ask_crypto: 'ask_crypto_question',
  get_ai_brief: 'get_ai_market_brief',
  get_rss_feeds: 'get_rss_feed',
};

const { CURRENT_TOOLS, TOOLS, TOOL_GROUPS } = await import(path.join(root, 'dist/tools.js'));
const { apiRequest, MAX_RESULT_CHARS, toResultText } = await import(path.join(root, 'dist/api.js'));

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`  FAIL ${name}\n       ${error.message}`);
  }
}

// ---------------------------------------------------------------------------
// Registry invariants (no process needed)
// ---------------------------------------------------------------------------

check('server.json registers this package at its version', () => {
  assert.equal(serverJson.name, pkg.mcpName);
  const npm = serverJson.packages.find((p) => p.registryType === 'npm');
  assert.equal(npm.identifier, pkg.name);
  assert.equal(npm.version, pkg.version);
  assert.equal(serverJson.version, pkg.version);
});

console.log('registry');

check('every tool has a unique name', () => {
  const names = TOOLS.map((tool) => tool.name);
  assert.equal(new Set(names).size, names.length);
});

check('has the 69 tools of the hosted endpoint, and no others', () => {
  assert.equal(HOSTED_NAMES.length, 69);
  assert.deepEqual(CURRENT_TOOLS.map((tool) => tool.name).sort(), [...HOSTED_NAMES].sort());
});

check('the 13 earlier names are registered next to the current ones', () => {
  const names = new Set(TOOLS.map((tool) => tool.name));
  for (const [earlier, current] of Object.entries(RENAMED)) {
    assert.ok(names.has(earlier), `${earlier} is gone`);
    assert.ok(names.has(current), `${current} is missing`);
  }
  assert.equal(TOOLS.length, HOSTED_NAMES.length + Object.keys(RENAMED).length);
});

check('every tool has a title, description, group and input schema', () => {
  for (const tool of TOOLS) {
    assert.ok(tool.title, `${tool.name} has no title`);
    assert.ok(tool.description.length > 20, `${tool.name} has a stub description`);
    assert.ok(TOOL_GROUPS.includes(tool.group), `${tool.name} has group ${tool.group}`);
    assert.equal(typeof tool.input, 'object', `${tool.name} has no input shape`);
    assert.equal(typeof tool.run, 'function', `${tool.name} has no run()`);
  }
});

check('every tool documents a real API route', () => {
  for (const tool of TOOLS) {
    assert.match(
      tool.endpoint,
      /^(GET|POST) \/api\//,
      `${tool.name} endpoint "${tool.endpoint}" is not an /api/ route`,
    );
  }
});

check('tool names are snake_case', () => {
  for (const tool of TOOLS) {
    assert.match(tool.name, /^[a-z][a-z0-9_]*$/, `${tool.name} is not snake_case`);
  }
});

check('list_sources and get_options_data can be narrowed', () => {
  const input = (name) => Object.keys(TOOLS.find((tool) => tool.name === name).input);
  for (const key of ['category', 'tier', 'search', 'limit', 'offset']) {
    assert.ok(input('list_sources').includes(key), `list_sources has no ${key}`);
  }
  assert.ok(input('get_options_data').includes('limit'), 'get_options_data has no limit');
});

check('an oversized result is cut to valid JSON', () => {
  const sources = Array.from({ length: 1_000 }, (_, i) => ({ key: `source_${i}`, name: 'x'.repeat(100) }));
  const text = toResultText({ sources });
  assert.ok(text.length <= MAX_RESULT_CHARS, `${text.length} characters`);
  const parsed = JSON.parse(text);
  assert.equal(parsed._truncated, true);
  assert.equal(parsed._originalItems, 1_000);
  assert.equal(parsed.sources.length, parsed._returnedItems);
});

{
  const realFetch = globalThis.fetch;
  const messageFor = async (headers) => {
    globalThis.fetch = async () => Response.json({ error: 'Too many requests' }, { status: 429, headers });
    const config = { baseUrl: 'https://example.test', timeoutMs: 1_000 };
    return apiRequest(config, { path: '/api/news' }).then(() => '', (error) => error.message);
  };
  const withHeader = await messageFor({ 'Retry-After': '120' });
  const without = await messageFor({});
  globalThis.fetch = realFetch;
  check('a 429 says how long to wait and how to raise the limit', () => {
    assert.match(withHeader, /Retry-After: 120 seconds/);
    for (const message of [withHeader, without]) assert.match(message, /Retry-After.*CRYPTO_NEWS_API_KEY/);
  });
}

// ---------------------------------------------------------------------------
// Protocol round-trip against the built server
// ---------------------------------------------------------------------------

console.log('protocol');

const child = spawn(process.execPath, [entry], { stdio: ['pipe', 'pipe', 'pipe'] });
const pending = new Map();
let buffer = '';

child.stdout.on('data', (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    const resolve = pending.get(message.id);
    if (resolve) {
      pending.delete(message.id);
      resolve(message);
    }
  }
});

child.stderr.resume();

let nextId = 0;
function call(method, params) {
  const id = ++nextId;
  const message = { jsonrpc: '2.0', id, method, ...(params ? { params } : {}) };
  const answered = new Promise((resolve, reject) => {
    pending.set(id, resolve);
    setTimeout(() => reject(new Error(`${method} timed out`)), 30_000).unref();
  });
  child.stdin.write(JSON.stringify(message) + '\n');
  return answered;
}

function notify(method) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n');
}

try {
  const init = await call('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'smoke', version: '1.0.0' },
  });
  notify('notifications/initialized');

  check('initialize returns the server identity', () => {
    assert.equal(init.result.serverInfo.name, 'free-crypto-news');
    assert.equal(init.result.serverInfo.version, pkg.version, 'serverInfo.version is the installed package version');
    assert.ok(init.result.capabilities.tools, 'tools capability missing');
    assert.ok(init.result.capabilities.resources, 'resources capability missing');
    assert.ok(init.result.capabilities.prompts, 'prompts capability missing');
  });

  const tools = await call('tools/list');
  check('tools/list matches the registry', () => {
    assert.equal(tools.result.tools.length, TOOLS.length);
    const listed = new Set(tools.result.tools.map((tool) => tool.name));
    assert.deepEqual(HOSTED_NAMES.filter((name) => !listed.has(name)), []);
    for (const tool of tools.result.tools) {
      assert.ok(tool.inputSchema, `${tool.name} has no inputSchema`);
      assert.equal(tool.inputSchema.type, 'object');
    }
  });

  const resources = await call('resources/list');
  check('resources/list is non-empty', () => {
    assert.ok(resources.result.resources.length > 0);
  });

  const prompts = await call('prompts/list');
  check('prompts/list is non-empty', () => {
    assert.ok(prompts.result.prompts.length > 0);
  });

  const unknown = await call('tools/call', { name: 'no_such_tool', arguments: {} });
  check('an unknown tool is an error, not a crash', () => {
    assert.ok(unknown.error || unknown.result?.isError, 'expected an error result');
  });

  if (live) {
    const result = await call('tools/call', {
      name: 'get_latest_news',
      arguments: { limit: 3 },
    });
    check('get_latest_news returns content from the live API', () => {
      assert.ok(!result.error, `JSON-RPC error: ${JSON.stringify(result.error)}`);
      assert.ok(result.result.content?.[0]?.text, 'no text content returned');
    });

    // The two tools whose payloads used to be cut mid-object.
    const [sources, options] = await Promise.all([
      call('tools/call', { name: 'list_sources', arguments: { limit: 200 } }),
      call('tools/call', { name: 'get_options_data', arguments: { limit: 100 } }),
    ]);
    for (const [name, answer] of [['list_sources', sources], ['get_options_data', options]]) {
      check(`${name} returns parseable JSON from the live API`, () => {
        assert.ok(!answer.error && !answer.result.isError, JSON.stringify(answer.error ?? answer.result));
        const { text } = answer.result.content[0];
        assert.ok(text.length <= MAX_RESULT_CHARS, `${text.length} characters`);
        JSON.parse(text);
      });
    }
  }
} finally {
  child.kill();
  await once(child, 'exit').catch(() => {});
}

console.log(failures === 0 ? `\nall checks passed (${CURRENT_TOOLS.length} tools, ${TOOLS.length - CURRENT_TOOLS.length} earlier names)` : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
