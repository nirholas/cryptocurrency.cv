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
 * The hosted MCP server (Streamable HTTP, stateless), served at two addresses:
 *
 * - `/api/mcp`: every tool. Some cost money through x402 once a wallet is set.
 * - `/api/mcp/free`: only tools that are always free. It names no price, offers
 *   no payment and passes none on, for marketplaces that do not let a plugin
 *   charge its users.
 *
 * Any MCP client can point at either with zero install. Each POST carries one
 * JSON-RPC message; a fresh server + transport pair is built per request, so
 * the routes need no session state and scale horizontally. Tools proxy the
 * public REST API on this origin with the same auth and x402 rules as any other
 * anonymous caller. Each request carries the MCP client's address, signed, so
 * that the limits (MCP_RATE_LIMIT) count against that client and not against
 * this server, which every client would share. A key of this API sent with the
 * MCP connection is passed on, so its tier applies.
 *
 * @module lib/mcp/endpoint
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  type CallToolResult,
  CallToolRequestSchema,
  ErrorCode,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import {
  DEFAULT_API_BASE,
  DEFAULT_TIMEOUT_MS,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  FREE_MCP_TOOLS,
  InvalidArgumentError,
  MCP_TOOLS,
  PAYMENT_META,
  executeTool,
  getTool,
  resolveArgs,
  toolDescriptor,
  type ToolArgs,
  type ToolDefinition,
} from '@/lib/mcp/tools';
import { getClientIp } from '@/middleware/config';
import { RELAYED_IP_HEADER, signRelayedIp } from '@/middleware/first-party';

const USER_AGENT = 'cryptocurrency.cv-mcp/1.0';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, X-API-Key, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id, Mcp-Protocol-Version',
  'Access-Control-Max-Age': '86400',
};

const RESOURCES = [
  {
    uri: 'cryptocurrency.cv://llms.txt',
    name: 'llms.txt',
    title: 'API guide for LLM agents',
    description: 'Compact guide to the cryptocurrency.cv API: key endpoints, pricing, x402 payment flow.',
    mimeType: 'text/plain',
  },
  {
    uri: 'cryptocurrency.cv://openapi',
    name: 'openapi',
    title: 'OpenAPI 3.1 specification',
    description: 'Machine-readable spec for every REST endpoint, including x402 payment metadata.',
    mimeType: 'application/json',
  },
] as const;

/** Longest prompt argument accepted; each is a coin, chain, topic or number. */
const MAX_PROMPT_ARG_CHARS = 64;

interface PromptDefinition {
  name: string;
  title: string;
  description: string;
  arguments: Array<{ name: string; description: string; required: boolean }>;
  /** `free`: written for the free server, which lacks the paid tools. */
  build: (args: Record<string, string | undefined>, free: boolean) => string;
}

/**
 * The stdio package's prompts (mcp/src/prompts.ts), written with the tool and
 * argument names this endpoint lists, since a client can only call those.
 */
const PROMPTS: readonly PromptDefinition[] = [
  {
    name: 'daily_brief',
    title: 'Daily crypto brief',
    description: 'A morning briefing: market snapshot, sentiment, top stories, derivatives positioning and what to watch.',
    arguments: [
      { name: 'focus', description: 'Optional focus, e.g. "bitcoin", "defi", "regulation"', required: false },
    ],
    build: ({ focus }, free) =>
      [
        `Write a concise daily crypto brief for a professional reader.${focus ? ` Keep the lens on ${focus} where the data allows.` : ''}`,
        '',
        'Gather the data with these tools, in parallel where possible:',
        '1. get_market_overview and get_fear_greed_index (days=2) for the macro snapshot.',
        '2. get_top_gainers and get_top_losers (limit=5) for movers.',
        '3. get_breaking_news, then get_crypto_news (limit=15, sort="impact") for stories.',
        `4. get_trending_topics (limit=8)${free ? '' : ' and get_narratives'} for themes.`,
        '5. get_funding_rates (symbol="BTCUSDT") and get_liquidations for positioning.',
        '6. get_events_calendar (limit=8) and get_token_unlocks (limit=5) for the week ahead.',
        '',
        'Then produce, in this order: a two-sentence market read; a table of key numbers (total cap, 24h change, BTC dominance, Fear & Greed); the five stories that matter with one line each and the source; positioning and risk (funding, liquidations, unlocks); and three things to watch. Cite tool data for every number. Do not speculate beyond the data.',
      ].join('\n'),
  },
  {
    name: 'coin_deep_dive',
    title: 'Coin deep dive',
    description: 'Fundamental and news-driven analysis of one coin: price context, chart, news flow, sentiment, derivatives, unlocks.',
    arguments: [{ name: 'coin', description: 'Coin name, symbol or CoinGecko id, e.g. "solana" or "SOL"', required: true }],
    build: ({ coin }, free) =>
      [
        `Produce a deep dive on ${coin}.`,
        '',
        'Steps:',
        `1. If "${coin}" is not already a CoinGecko id, call search_coins to resolve it. Use the id for market tools and the ticker for news tools.`,
        '2. get_coin_detail for current market data and get_price_chart (range="30d") for the trend; summarise the 7d and 30d move.',
        `3. search_crypto_news (keywords=coin name, limit=15)${free ? '' : ' and get_ai_sentiment (asset=ticker)'} for the news picture.`,
        '4. get_funding_rates (symbol=<TICKER>USDT) and get_derivatives for positioning, if the coin has perps.',
        "5. get_token_unlocks (project=coin) for supply overhangs and get_whale_alerts (coin=ticker, only for btc and eth) for large flows.",
        '',
        'Deliver: what the coin is and why it is in the news; price and volume context with numbers; the three most important recent developments with sources; sentiment and positioning; supply and unlock risks; and a balanced bull/bear summary. Every claim must trace to a tool result.',
      ].join('\n'),
  },
  {
    name: 'defi_yield_scan',
    title: 'DeFi yield scan',
    description: 'Screen DeFi yields on a chain, filter for real TVL, and cross-check protocol risk against the news.',
    arguments: [
      { name: 'chain', description: 'Chain to scan, e.g. ethereum, arbitrum, solana, base (default ethereum)', required: false },
      { name: 'min_tvl', description: 'Minimum pool TVL in USD (default 5000000)', required: false },
    ],
    build: ({ chain = 'ethereum', min_tvl = '5000000' }) =>
      [
        `Scan DeFi yield opportunities on ${chain} with at least $${min_tvl} TVL.`,
        '',
        'Steps:',
        `1. get_defi_yields (chain="${chain}", min_tvl=${min_tvl}, max_apy=200, limit=25) and get_defi_yields with stable=true for a stablecoin subset.`,
        '2. get_defi_overview for the TVL backdrop and get_stablecoin_data for peg health.',
        '3. For the top five protocols by APY, search_crypto_news (keywords=protocol name, limit=5) to catch exploits, governance drama or incentive changes.',
        '4. get_gas_prices if the chain is Ethereum mainnet, so the reader can judge entry cost.',
        '',
        'Deliver a ranked table (protocol, pool, APY, TVL, stable or volatile), a risk note per pool grounded in the news, and a short caveat on what the APY figure does and does not include.',
      ].join('\n'),
  },
];

function buildPrompt(prompt: PromptDefinition, free: boolean, given: Record<string, string> = {}): string {
  const args: Record<string, string | undefined> = {};
  for (const { name, required } of prompt.arguments) {
    const value = given[name]?.trim();
    if (value && value.length > MAX_PROMPT_ARG_CHARS) {
      throw new McpError(ErrorCode.InvalidParams, `Argument "${name}" is longer than ${MAX_PROMPT_ARG_CHARS} characters`);
    }
    if (!value && required) {
      throw new McpError(ErrorCode.InvalidParams, `Missing required argument "${name}" for prompt ${prompt.name}`);
    }
    args[name] = value || undefined;
  }
  return prompt.build(args, free);
}

/** First value of a header that each proxy on the way may have added to. */
const forwarded = (request: Pick<Request, 'headers'>, name: string): string | undefined =>
  request.headers.get(name)?.split(',')[0].trim() || undefined;

/**
 * The origin in the forwarded headers, if the operator listed it in
 * X402_ALLOWED_ORIGINS. Any client can send these headers, and this server
 * fetches from the result and returns what it gets, so an unlisted host would
 * let a caller aim those requests anywhere, private networks included.
 */
function forwardedOrigin(request: Pick<Request, 'url' | 'headers'>): string | undefined {
  const host = forwarded(request, 'x-forwarded-host');
  if (!host) return undefined;
  const protocol = forwarded(request, 'x-forwarded-proto') ?? new URL(request.url).protocol.replace(':', '');
  if (protocol !== 'http' && protocol !== 'https') return undefined;
  const claimed = `${protocol}://${host}`;
  if (!URL.canParse(claimed)) return undefined;
  const isAllowed = (process.env.X402_ALLOWED_ORIGINS ?? '').split(',').some((entry) => {
    const allowed = entry.trim();
    const url = allowed.includes('://') ? allowed : `${protocol}://${allowed}`;
    return URL.canParse(url) && new URL(url).host === new URL(claimed).host;
  });
  return isAllowed ? new URL(claimed).origin : undefined;
}

/**
 * Where tool calls and documents are fetched from: the configured address,
 * else the server that received the request, so that a local or staging server
 * never answers with production data.
 */
export function resolveApiBase(request?: Pick<Request, 'url' | 'headers'>): string {
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL;
  if (!request) return DEFAULT_API_BASE;
  const fromProxy = forwardedOrigin(request);
  if (fromProxy) return fromProxy;
  const url = new URL(request.url);
  // Behind a TLS proxy Next.js reports its own listener as https://localhost:3000,
  // but `next start` only speaks http.
  if (process.env.NODE_ENV === 'production' && url.port === (process.env.PORT || '3000')) url.protocol = 'http:';
  return url.origin;
}

async function readLlmsTxt(apiBase: string): Promise<string> {
  try {
    return await readFile(path.join(process.cwd(), 'public', 'llms.txt'), 'utf8');
  } catch {
    const response = await fetch(new URL('/llms.txt', apiBase), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/plain' },
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`llms.txt unavailable (HTTP ${response.status})`);
    return response.text();
  }
}

async function readOpenApi(apiBase: string): Promise<string> {
  const response = await fetch(new URL('/api/openapi.json', apiBase), {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`openapi.json unavailable (HTTP ${response.status})`);
  return response.text();
}

/** The caller's key for this API, if any. Other bearer tokens are not ours to pass on. */
function callerKey(request: Request): Record<string, string> {
  const key = request.headers.get('x-api-key') || request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  return key?.startsWith('cda_') ? { 'X-API-Key': key } : {};
}

/** Refuses a call with bad arguments before anything is fetched or paid for. */
function checkArgs(tool: ToolDefinition, args: ToolArgs): void {
  try {
    resolveArgs(tool, args);
  } catch (error) {
    if (error instanceof InvalidArgumentError) throw new McpError(ErrorCode.InvalidParams, error.message);
    throw error;
  }
}

const INSTRUCTIONS =
  'Crypto news and market data from cryptocurrency.cv. Free tools cover headlines, prices, fear & greed, trending topics, unlocks and exchanges. Coin ids are CoinGecko ids (bitcoin, ethereum); use search_coins to resolve a ticker. Tools marked x402 cost $0.01 per answer: an unpaid call returns the x402 payment requirements, and the same call with the signed payment in _meta["x402/payment"] returns the answer. A failed answer is not charged.';

const FREE_INSTRUCTIONS =
  'Crypto news and market data from cryptocurrency.cv: headlines, search, prices, fear & greed, trending topics, DeFi, derivatives, on-chain data, unlocks and exchanges. Every tool is free, read-only and works without an account. Coin ids are CoinGecko ids (bitcoin, ethereum); use search_coins to resolve a ticker.';

function createServer(free: boolean, clientIp: string, apiKey: Record<string, string>, apiBase: string): Server {
  const tools = free ? FREE_MCP_TOOLS : MCP_TOOLS;
  const server = new Server(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    {
      capabilities: { tools: {}, prompts: {}, ...(free ? {} : { resources: {} }) },
      instructions: free ? FREE_INSTRUCTIONS : INSTRUCTIONS,
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map(toolDescriptor),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    const tool = getTool(request.params.name, free);
    if (!tool) {
      return { content: [{ type: 'text', text: `Unknown tool: ${request.params.name}` }], isError: true };
    }
    const args = request.params.arguments ?? {};
    checkArgs(tool, args);
    const result = await executeTool(tool, args, {
      apiBase,
      userAgent: USER_AGENT,
      ...(free ? { freeOnly: true } : { payment: request.params._meta?.[PAYMENT_META] }),
      headers: { ...apiKey, [RELAYED_IP_HEADER]: await signRelayedIp(clientIp) },
    });
    return { ...result };
  });

  // Both documents explain prices and payments.
  if (!free) {
    server.setRequestHandler(ListResourcesRequestSchema, async () => ({
      resources: RESOURCES.map((resource) => ({ ...resource })),
    }));

    server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
      const { uri } = request.params;
      if (uri === RESOURCES[0].uri) {
        return { contents: [{ uri, mimeType: RESOURCES[0].mimeType, text: await readLlmsTxt(apiBase) }] };
      }
      if (uri === RESOURCES[1].uri) {
        return { contents: [{ uri, mimeType: RESOURCES[1].mimeType, text: await readOpenApi(apiBase) }] };
      }
      throw new Error(`Unknown resource: ${uri}`);
    });
  }

  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: PROMPTS.map(({ name, title, description, arguments: args }) => ({ name, title, description, arguments: args })),
  }));

  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    const prompt = PROMPTS.find(({ name }) => name === request.params.name);
    if (!prompt) throw new McpError(ErrorCode.InvalidParams, `Unknown prompt: ${request.params.name}`);
    return {
      description: prompt.description,
      messages: [{ role: 'user', content: { type: 'text', text: buildPrompt(prompt, free, request.params.arguments) } }],
    };
  });

  return server;
}

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function handle(request: Request, free: boolean): Promise<Response> {
  const server = createServer(free, getClientIp(request), callerKey(request), resolveApiBase(request));
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    return withCors(response);
  } catch (error) {
    console.error('[mcp] request failed:', error);
    return withCors(
      Response.json(
        { jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null },
        { status: 500 },
      ),
    );
  } finally {
    // Stateless: tear down after the response has been produced. JSON mode
    // has fully materialised the body by this point.
    void transport.close().catch(() => undefined);
  }
}

/** Route handlers for one of the two addresses. */
export function mcpHandlers({ free }: { free: boolean }) {
  const respond = (request: Request): Promise<Response> => handle(request, free);
  return {
    GET: respond,
    POST: respond,
    DELETE: respond,
    OPTIONS: (): Response => new Response(null, { status: 204, headers: CORS_HEADERS }),
  };
}
