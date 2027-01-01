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
 * OpenAPI 3.1.0 Specification Generator
 *
 * Generates the canonical discovery document for x402scan registration.
 * Every paid endpoint includes x-payment-info with protocol and pricing.
 * Routes are auto-discovered from the generated route manifest.
 *
 * @see https://github.com/Merit-Systems/x402scan
 */

import { getCharge } from '@/lib/x402/charges';
import {
  CURRENT_NETWORK,
  getNetworkDisplayName,
  isClosedWithoutPayments,
} from '@/lib/x402/config';
import { PREMIUM_PRICING, ENDPOINT_METADATA } from '@/lib/x402/pricing';
import { getOwnershipProofs } from '@/lib/x402/config';
import { ACCESS_COPY, RATE_LIMITS_COPY, SOURCES_COPY } from './discovery-copy';
import { ROUTE_MANIFEST, ROUTE_CATEGORIES } from './routes.generated';
import { ENDPOINT_METADATA_FULL } from './endpoint-metadata.generated';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Build an x-payment-info block for a fixed-price endpoint.
 *
 * The structured shape is what x402scan's discovery parser reads: a `price`
 * object carrying the pricing mode, an ISO 4217 currency and a decimal-USD
 * amount, plus `protocols` as objects rather than bare protocol names. The
 * flat `{ protocols: ['x402'], pricingMode, price }` form this replaced is
 * still parsed, but only as a legacy fallback (L2_PAYMENT_INFO_LEGACY).
 *
 * The amount here is decimal USD. The runtime 402 challenge quotes the same
 * price in token atomic units (see `usdToUsdc`), which is the units mismatch
 * x402scan flags as MALFORMED_RUNTIME_AMOUNT when a server confuses the two.
 *
 * @see https://x402scan.com/discovery/spec
 */
function paymentInfo(usdPrice: string) {
  return {
    price: {
      mode: 'fixed' as const,
      currency: 'USD',
      amount: Number(usdPrice.replace('$', '')).toFixed(6),
    },
    protocols: [{ x402: {} }],
  };
}

/** Generate a unique operationId from path and method */
function pathToOperationId(path: string, method: string): string {
  const segments = path.replace(/^\/api\//, '').split('/').filter(Boolean);
  const camelCase = segments
    .map((s, i) => {
      const clean = s.replace(/[^a-zA-Z0-9]/g, '');
      return i === 0 ? clean : clean.charAt(0).toUpperCase() + clean.slice(1);
    })
    .join('');
  const prefix = method === 'GET' ? 'get' : method === 'POST' ? 'create' : method === 'PUT' ? 'update' : method === 'DELETE' ? 'delete' : method.toLowerCase();
  return `${prefix}${camelCase.charAt(0).toUpperCase()}${camelCase.slice(1)}`;
}

/** Path parameters for `{param}` segments, e.g. /api/coin/{id}. */
function pathParams(path: string) {
  return [...path.matchAll(/\{([^}]+)\}/g)].map((m) => ({
    name: m[1],
    in: 'path' as const,
    required: true,
    description: `The ${m[1]} path segment`,
    schema: { type: 'string' },
  }));
}

/** Convert ENDPOINT_METADATA parameters to OpenAPI parameters */
function toOpenAPIParams(
  params: Record<string, { type: string; description: string; required?: boolean; default?: string }> | undefined,
  details: Record<string, { description: string; enum?: string[] }> = {},
) {
  if (!params) return undefined;
  return Object.entries(params).map(([name, p]) => ({
    name,
    in: 'query' as const,
    required: p.required ?? false,
    description: details[name]?.description ?? p.description,
    schema: {
      type: p.type === 'number' ? 'number' : 'string',
      ...(details[name]?.enum ? { enum: details[name].enum } : {}),
      ...(p.default !== undefined ? { default: p.default } : {}),
    },
  }));
}

// ---------------------------------------------------------------------------
// Routes left out of the document on purpose
// ---------------------------------------------------------------------------

/**
 * Every route under src/app/api that the document leaves out, by exact path.
 *
 * generator.test.ts fails for a route that is neither here nor in the document,
 * so a new route has to be published or listed here, and cannot go missing
 * unnoticed. List only what an API consumer has no use for.
 */
export const INTERNAL_ROUTES: ReadonlySet<string> = new Set([
  // Sign-in, account and billing pages of this site
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/me',
  '/api/auth/refresh',
  '/api/auth/verify',
  '/api/billing',
  '/api/billing/usage',
  '/api/dashboard/keys',
  '/api/dashboard/keys/{keyId}',
  '/api/dashboard/usage',
  '/api/keys/rotate',
  '/api/keys/upgrade',
  '/api/keys/usage',
  '/api/premium/api-keys',
  '/api/register',
  '/api/upgrade',
  // Forms, mail and push messages of this site
  '/api/contact',
  '/api/newsletter',
  '/api/newsletter/subscribe',
  '/api/notifications/email/verify',
  '/api/notifications/preferences',
  '/api/push',
  '/api/views',
  // Scheduled jobs
  '/api/cron/alerts',
  '/api/cron/archive',
  '/api/cron/expire-subscriptions',
  '/api/cron/warm',
  '/api/inngest',
  // Operations
  '/api/cache',
  '/api/health',
  '/api/metrics',
  '/api/monitor',
  '/api/onchain/health',
  '/api/providers/health',
  '/api/providers/metrics',
  '/api/providers/status',
  '/api/storage/cas',
  // Discovery documents, this one included
  '/api/.well-known/x402',
  '/api/docs',
  '/api/llms-full.txt',
  '/api/llms.txt',
  '/api/openapi.json',
  '/api/well-known/agents',
  '/api/well-known/ai-plugin',
]);

/** Methods for operators on routes that are otherwise public: running a pipeline, feeding the monitor. */
export const INTERNAL_METHODS: Readonly<Record<string, readonly string[]>> = {
  '/api/pipelines': ['POST'],
  '/api/social/monitor': ['POST', 'PUT'],
};

/** Default query parameters for GET endpoints without explicit schemas */
const DEFAULT_GET_PARAMS: Record<string, { type: string; description: string; required?: boolean; default?: string }> = {
  limit: { type: 'number', description: 'Maximum number of results to return', default: '50' },
  offset: { type: 'number', description: 'Number of results to skip for pagination', default: '0' },
};

/** Default request body schema for endpoints without explicit schemas */
const DEFAULT_POST_BODY = {
  type: 'object' as const,
  properties: {
    data: { type: 'object', description: 'Request payload' },
  },
};

/** Origin named when the request does not identify a trusted one. */
const DEFAULT_ORIGIN = 'https://cryptocurrency.cv';

/** HTTP methods that carry a JSON request body. DELETE takes query params. */
const BODY_METHODS = new Set(['post', 'put', 'patch']);

/**
 * Response schema for a route whose success body could not be derived from its
 * handler (it proxies an upstream payload, or builds the body dynamically).
 * Claiming a concrete property list here would be fiction; "a JSON object" is
 * what the route actually guarantees.
 */
const GENERIC_JSON_OBJECT = {
  type: 'object' as const,
  description: 'JSON response payload',
  additionalProperties: true,
};

/**
 * Operations whose input is neither a query string nor a JSON payload the
 * metadata generator can read off the handler.
 *
 * `/api/mcp` speaks MCP Streamable HTTP: POST carries a JSON-RPC envelope,
 * while GET (stream reattach) and DELETE (session teardown) identify the
 * session with the `Mcp-Session-Id` header and send no body at all. Without
 * this, DELETE advertised no input schema and POST advertised a generic
 * `{ data }` body that no MCP client would ever send.
 *
 * @see https://modelcontextprotocol.io/specification/basic/transports
 */
const MCP_SESSION_HEADER = {
  name: 'Mcp-Session-Id',
  in: 'header' as const,
  required: false,
  description: 'Session identifier returned by the initialize response',
  schema: { type: 'string' },
};

const MCP_OPERATIONS = {
  get: { parameters: [MCP_SESSION_HEADER] },
  delete: { parameters: [MCP_SESSION_HEADER] },
  post: {
    parameters: [MCP_SESSION_HEADER],
    requestBody: {
      required: true,
      description: 'JSON-RPC 2.0 request envelope',
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              jsonrpc: { type: 'string', const: '2.0' },
              id: { description: 'Request id (omitted for notifications)' },
              method: {
                type: 'string',
                description: 'MCP method, e.g. tools/list, tools/call, resources/read',
              },
              params: { type: 'object', description: 'Method parameters' },
            },
            required: ['jsonrpc', 'method'],
          },
        },
      },
    },
  },
};

/** A JSON body, for a POST whose fields differ from the query parameters of its GET. */
function jsonBody(description: string, properties: Record<string, object>, required: string[] = []) {
  return {
    parameters: [],
    requestBody: {
      required: true,
      description,
      content: {
        'application/json': {
          schema: { type: 'object', properties, ...(required.length > 0 ? { required } : {}) },
        },
      },
    },
  };
}

const FRAME_HTML = {
  '200': {
    description: 'HTML page with Farcaster frame tags',
    content: { 'text/html': { schema: { type: 'string' } } },
  },
};

const MANUAL_OPERATIONS: Record<
  string,
  Record<string, { parameters?: unknown[]; requestBody?: unknown; responses?: Record<string, unknown> }>
> = {
  '/api/mcp': MCP_OPERATIONS,
  '/api/mcp/free': MCP_OPERATIONS,
  '/api/frames': {
    get: { responses: FRAME_HTML },
    post: {
      ...jsonBody(
        'Farcaster frame action',
        {
          untrustedData: {
            type: 'object',
            properties: { buttonIndex: { type: 'number', description: 'Button pressed, from 1' } },
            required: ['buttonIndex'],
          },
        },
        ['untrustedData'],
      ),
      responses: FRAME_HTML,
    },
  },
  '/api/gateway': {
    post: jsonBody(
      'Plugin call',
      {
        apiName: {
          type: 'string',
          enum: [
            'getLatestNews',
            'searchNews',
            'getDefiNews',
            'getBitcoinNews',
            'getBreakingNews',
            'getSources',
          ],
        },
        arguments: {
          type: ['object', 'string'],
          description:
            'Arguments, as an object or as JSON text: limit (1-100), source (getLatestNews), keywords (searchNews)',
        },
      },
      ['apiName'],
    ),
  },
  '/api/i18n/translate': {
    post: jsonBody(
      'Send text or texts',
      {
        text: { type: 'string', maxLength: 4000 },
        texts: {
          type: 'object',
          description: 'Several texts by key: at most 200 keys and 8,000 characters',
          additionalProperties: { type: 'string' },
        },
        targetLocale: { type: 'string', description: 'Locale to translate into, e.g. es' },
        sourceLocale: { type: 'string', default: 'en' },
        context: { type: 'string', maxLength: 100, description: 'Short hint, e.g. button label' },
      },
      ['targetLocale'],
    ),
  },
  '/api/origins': {
    post: jsonBody(
      'Article to trace',
      {
        title: { type: 'string' },
        description: { type: 'string', description: 'Description or content of the article' },
      },
      ['title'],
    ),
  },
  '/api/pipelines': {
    // The scan finds only `pipelineId`, which belongs to the operators' POST.
    get: { parameters: toOpenAPIParams(DEFAULT_GET_PARAMS) },
  },
  '/api/predictions': {
    // `timeframe` means something else here than on GET (see PARAM_DETAILS).
    post: jsonBody(
      'A new prediction (userId, type, asset, targetDate, timeframe and confidence are required), or an action on an existing one',
      {
        userId: { type: 'string' },
        type: {
          type: 'string',
          enum: [
            'price_above',
            'price_below',
            'price_range',
            'percentage_up',
            'percentage_down',
            'event',
            'trend',
            'dominance',
            'custom',
          ],
        },
        asset: { type: 'string', description: 'Coin symbol or name' },
        targetDate: { type: 'string', format: 'date-time', description: 'Resolution date, in the future' },
        timeframe: {
          type: 'string',
          enum: ['1h', '4h', '1d', '3d', '1w', '2w', '1m', '3m', '6m', '1y'],
          description: 'Horizon of the new prediction',
        },
        confidence: { type: 'number', minimum: 0, maximum: 100 },
        targetValue: { type: 'number', description: 'Required for price_* (except price_range) and percentage_* types' },
        targetValueMin: { type: 'number', description: 'Required for price_range' },
        targetValueMax: { type: 'number', description: 'Required for price_range' },
        userDisplayName: { type: 'string' },
        reasoning: { type: 'string' },
        isPublic: { type: 'boolean' },
        tags: { type: 'array', items: { type: 'string' } },
        action: {
          type: 'string',
          enum: ['resolve', 'cancel', 'resolve_expired'],
          description: 'Act on existing predictions instead: resolve and cancel need predictionId, cancel also userId',
        },
        predictionId: { type: 'string' },
      },
    ),
  },
};

/** Query parameters whose meaning the handler scan cannot tell. */
const PARAM_DETAILS: Record<string, Record<string, { description: string; enum?: string[] }>> = {
  '/api/predictions': {
    timeframe: {
      description:
        'Maximum resolution window, an upper bound (withinDays) and not a bucket: 7d returns everything that ' +
        'resolves within 7 days, 24h within 1, 30d within 30, 90d within 90. A longer window includes the shorter ' +
        'ones, so 7d and 30d return the same list when every open market resolves within 7 days. ' +
        'Omit it for no limit; any other value is ignored.',
      enum: ['24h', '7d', '30d', '90d'],
    },
  },
};

/** Response schema for Server-Sent Events routes. */
const SSE_STREAM_SCHEMA = {
  type: 'string' as const,
  description: 'Server-Sent Events stream: one `data: <json>` frame per update',
};

// ---------------------------------------------------------------------------
// Spec generator
// ---------------------------------------------------------------------------

/**
 * Build the discovery document.
 *
 * @param origin - Public origin serving this document. `servers` and every
 *   absolute URL are built from it, so a container deployed to a second
 *   hostname describes itself rather than the host it was built for.
 * @param charging - Whether this deployment takes payments. Without a wallet
 *   nothing answers 402, so the document quotes no price: a directory that
 *   probes a priced route and gets a 200 or 503 rejects it.
 */
export function generateOpenAPISpec(origin: string = DEFAULT_ORIGIN, charging = true) {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const { path, category } of ROUTE_MANIFEST) {
    if (INTERNAL_ROUTES.has(path)) continue;

    // Use comprehensive metadata (generated), fall back to legacy pricing metadata
    const fullMeta = (ENDPOINT_METADATA_FULL as Record<string, {
      description?: string;
      methods?: string[];
      streaming?: boolean;
      parameters?: Record<string, { type: string; description: string; required?: boolean; default?: string }>;
      outputSchema?: object;
      outputSchemas?: Record<string, object>;
    }>)[path];
    const legacyMeta = (ENDPOINT_METADATA as Record<string, { description?: string; parameters?: Record<string, { type: string; description: string; required?: boolean; default?: string }>; outputSchema?: object }>)[path];
    const premiumMeta = (PREMIUM_PRICING as Record<string, { description?: string }>)[path];

    const description = fullMeta?.description ?? legacyMeta?.description ?? premiumMeta?.description ?? `${category} endpoint`;
    const params = fullMeta?.parameters ?? legacyMeta?.parameters;
    const outputSchema = legacyMeta?.outputSchema ?? fullMeta?.outputSchema;

    // Determine HTTP methods from comprehensive metadata
    const methods = (fullMeta?.methods ?? ['GET']).filter((m) => !INTERNAL_METHODS[path]?.includes(m));

    // Build path item with all methods
    const pathItem: Record<string, unknown> = {};

    for (const method of methods) {
      const methodLower = method.toLowerCase();

      // The same rule the payment gate applies. x402scan treats the live 402
      // as authoritative over the spec, so a route advertised as paid that
      // answers an unpaid probe with 200 fails registration.
      const listPrice = getCharge(method, path);
      const price = charging ? listPrice : null;
      // Without payments the premium routes open only with an API key.
      const keyOnly = !charging && listPrice !== null && isClosedWithoutPayments(path);

      // Every operation carries a response schema. x402scan errors an operation
      // with none ("Operation has no input or output schema"), so a route whose
      // body could not be derived from its handler advertises the honest
      // permissive shape rather than inventing properties it never returns.
      const methodOutput = fullMeta?.outputSchemas?.[method] ?? outputSchema ?? GENERIC_JSON_OBJECT;

      const operation: Record<string, unknown> = {
        summary: description,
        operationId: pathToOperationId(path, method),
        tags: [category],
        responses: {
          '200': fullMeta?.streaming
            ? {
                description: 'Server-Sent Events stream',
                content: { 'text/event-stream': { schema: SSE_STREAM_SCHEMA } },
              }
            : {
                description: 'Successful response',
                content: { 'application/json': { schema: methodOutput } },
              },
          // A 402 on a free route is a promise the runtime never keeps.
          ...(price ? { '402': { description: 'Payment Required' } } : {}),
        },
        ...(price ? { 'x-payment-info': paymentInfo(price) } : {}),
        // `security: []` marks a route as explicitly public. Omitting it
        // entirely reads as an undeclared auth mode, not as "free".
        security: price ? [{ X402Payment: [] }] : keyOnly ? [{ ApiKeyAuth: [] }] : [],
      };

      // Path parameters apply to every method: DELETE /api/alerts/{id} needs
      // {id} declared just as much as the GET does. Query parameters do too:
      // the DELETE handlers read `searchParams`, so scoping them to GET left
      // DELETE /api/keys and eight siblings with no input schema at all.
      const inPath = pathParams(path);
      operation.parameters = [
        ...inPath,
        ...(toOpenAPIParams(params ?? (methodLower === 'get' ? DEFAULT_GET_PARAMS : undefined), PARAM_DETAILS[path]) ?? []),
      ];
      if ((operation.parameters as unknown[]).length === 0) delete operation.parameters;

      // Methods that carry a JSON body also declare one.
      if (BODY_METHODS.has(methodLower)) {
        if (params) {
          operation.requestBody = {
            description: 'Request payload',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: Object.fromEntries(
                    Object.entries(params).map(([name, p]) => [
                      name,
                      {
                        type: p.type === 'number' ? 'number' : 'string',
                        description: p.description,
                        ...(p.default !== undefined ? { default: p.default } : {}),
                      },
                    ]),
                  ),
                },
              },
            },
          };
        } else {
          operation.requestBody = {
            description: 'Request payload',
            content: {
              'application/json': { schema: DEFAULT_POST_BODY },
            },
          };
        }
      }

      // Curated overrides win: they describe transports the handler scan
      // cannot infer (see MANUAL_OPERATIONS).
      const manual = MANUAL_OPERATIONS[path]?.[methodLower];
      if (manual?.parameters) operation.parameters = [...inPath, ...manual.parameters];
      if (manual?.requestBody) operation.requestBody = manual.requestBody;
      if (manual?.responses) operation.responses = manual.responses;

      // Mark streaming endpoints
      if (fullMeta?.streaming) {
        operation['x-streaming'] = true;
      }

      // v1 + non-premium paid routes also accept API key auth
      if (price && !path.startsWith('/api/premium/')) {
        operation.security = [{ ApiKeyAuth: [] }, { X402Payment: [] }];
      }

      pathItem[methodLower] = operation;
    }

    paths[path] = pathItem;
  }

  // Counted from the document itself, so the description cannot go stale.
  const pathCount = Object.keys(paths).length;
  const operationCount = Object.values(paths).reduce(
    (total, pathItem) => total + Object.keys(pathItem).length,
    0,
  );

  // Build tags from categories
  const tags = ROUTE_CATEGORIES.map(cat => ({ name: cat, description: cat }));

  return {
    openapi: '3.1.0',
    info: {
      title: 'Crypto Vision News API',
      version: '1.0.0',
      description:
        `Free Crypto News & Market Intelligence API: ${pathCount} REST paths ` +
        `(${operationCount} operations) across ${SOURCES_COPY}. ` +
        'Covers news, market data, DeFi, derivatives, on-chain analytics, AI analysis, ' +
        'social intelligence, NFTs and multi-chain data (EVM, Solana, Aptos, Sui). ' +
        ACCESS_COPY,
      contact: {
        name: 'Crypto Vision News',
        // x402scan uses info.contact.email to verify origin ownership and to
        // reach operators about outages, pricing changes and schema breaks.
        email: process.env.X402_CONTACT_EMAIL || 'support@cryptocurrency.cv',
        url: 'https://github.com/nirholas/cryptocurrency.cv',
      },
      license: {
        name: 'SEE LICENSE IN LICENSE',
        url: 'https://github.com/nirholas/cryptocurrency.cv/blob/main/LICENSE',
      },
      'x-guidance': [
        '# Crypto Vision News API — Agent Guide',
        '',
        '## Payment',
        ...(charging
          ? []
          : [
              'Payments are switched off right now: no request is charged, the prices',
              'below do not apply, and /api/premium/* needs an API key.',
            ]),
        'Operations carrying x-payment-info require an x402 micropayment in USDC',
        `on ${getNetworkDisplayName()} (${CURRENT_NETWORK}); that block holds the exact price.`,
        'Paid: AI answers, sentiment and signals ($0.01-$0.05), bulk exports ($0.05)',
        'and /api/premium/* ($0.01-$0.10). Archive searches further back than 30 days',
        'cost $0.01. A request that fails, or is answered without the AI it asked',
        'for, is not charged.',
        'Operations with security: [] are free and need no payment or key.',
        'Without a payment the answer is a 402 whose PAYMENT-REQUIRED header and JSON',
        'body say what to pay. Send the signed payment in PAYMENT-SIGNATURE.',
        'Over MCP, send it in _meta["x402/payment"] of the tools/call request.',
        'Any x402 v2 SDK does this for you, e.g. @x402/fetch on npm.',
        '',
        '## Rate limits',
        `Anonymous: ${RATE_LIMITS_COPY.anonymous}.`,
        `API key: ${RATE_LIMITS_COPY.apiKey}.`,
        `x402: ${RATE_LIMITS_COPY.x402}.`,
        '',
        '## Recommended endpoints by task',
        '',
        '### Get current crypto news',
        'GET /api/v1/news — latest headlines from 300+ sources (free)',
        'GET /api/breaking — breaking news only (free)',
        'GET /api/search?q={keywords} — full-text search (free)',
        '',
        '### Market data & prices',
        'GET /api/v1/coins — top coins with prices, market cap, volume (free)',
        'GET /api/v1/market-data — global market overview (free)',
        'GET /api/v1/trending — trending coins (free)',
        'GET /api/v1/fear-greed — Fear & Greed Index (free)',
        'GET /api/market/gainers — biggest gainers (free)',
        'GET /api/market/losers — biggest losers (free)',
        '',
        '### AI analysis',
        'GET /api/v1/sentiment?asset=BTC — sentiment analysis ($0.01)',
        'GET /api/v1/ask?q={question} — ask anything about crypto ($0.01)',
        'GET /api/v1/forecast?coinId=bitcoin — price forecast ($0.01)',
        'GET /api/ai/research?topic={topic} — deep research report ($0.02)',
        'GET /api/v1/digest — daily market digest ($0.01)',
        '',
        '### DeFi & on-chain',
        'GET /api/defi/yields — yield farming opportunities (free)',
        'GET /api/v1/whale-alerts — large transactions (free)',
        'GET /api/onchain/exchange-flows — exchange in/outflows (free)',
        '',
        '### Derivatives & trading',
        'GET /api/derivatives — futures/options overview (free)',
        'GET /api/v1/signals — trading signals ($0.01)',
        'GET /api/v1/liquidations — liquidation data (free)',
        'GET /api/funding-rates — funding rates across exchanges (free)',
        '',
        '### Multi-chain',
        'GET /api/solana/* — Solana tokens, DeFi, NFTs, wallet data',
        'GET /api/bitcoin/* — blocks, mempool, difficulty, addresses',
        'GET /api/aptos/* — Aptos transactions, resources, events',
        'GET /api/sui/* — Sui balances, objects, transactions',
        'GET /api/l2/* — Layer 2 activity, projects, risk scores',
        '',
        '### Social intelligence',
        'GET /api/social/sentiment — social media sentiment ($0.01)',
        'GET /api/social/trending-narratives — trending market narratives (free)',
        'GET /api/social/x/sentiment — X/Twitter crypto sentiment (free)',
        '',
        '### Premium (higher value)',
        'GET /api/premium/ai/signals — AI trading signals ($0.05)',
        'POST /api/premium/ai/analyze — deep market analysis ($0.05)',
        'GET /api/premium/whales/transactions — whale tracking ($0.05)',
        'GET /api/premium/smart-money — institutional flows ($0.05)',
        'GET /api/premium/market/history — deep historical market data ($0.01)',
        '',
        '## Response format',
        'All endpoints return JSON. Most include { success: boolean, data: ... }.',
        'Pagination: ?page=1&per_page=100 or ?limit=50&offset=0.',
        'Errors: { error: string, code: string }.',
        '',
        '### Free (no payment, no key)',
        'GET /api/news — headlines, the core free feed',
        'GET /api/market/* — prices, gainers, losers, tickers',
        'GET /api/archive — news archive, last 30 days free',
        'GET /api/rss, /api/atom — feeds',
        'POST /api/mcp — hosted MCP; /api/mcp/free: free tools',
        '',
        '## Discovery endpoints (free, no payment)',
        'GET /.well-known/x402 — x402 resource discovery',
        'GET /llms.txt — short API summary',
        'GET /llms-full.txt — full reference with examples',
        'GET /.well-known/agents.json — agent capabilities and skills',
      ].join('\n'),
    },
    servers: [{ url: origin, description: origin === DEFAULT_ORIGIN ? 'Production' : 'This deployment' }],
    ...(getOwnershipProofs() && {
      'x-discovery': { ownershipProofs: getOwnershipProofs() },
    }),
    tags,
    paths,
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: 'API key for authenticated access',
        },
        X402Payment: {
          type: 'apiKey',
          in: 'header',
          name: 'PAYMENT-SIGNATURE',
          description: `x402 v2 payment header (USDC on ${getNetworkDisplayName()}). X-PAYMENT is accepted too.`,
        },
      },
    },
  };
}
