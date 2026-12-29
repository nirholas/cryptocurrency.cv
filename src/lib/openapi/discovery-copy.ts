/**
 * The claims every discovery document makes about this API.
 *
 * Used by the OpenAPI description and the /.well-known routes. The static
 * files (public/llms.txt, public/llms-full.txt, public/.well-known/*) repeat
 * the same sentences; discovery-consistency.test.ts fails when they differ.
 */

import {
  API_CLIENT_RATE_LIMIT,
  FREE_TIER_RATE_LIMIT,
  PUBLIC_RATE_LIMIT,
  TIER_LIMITS,
} from '@/middleware/config';

/** Sources in the catalogue. Some are paused; /api/sources says which. */
export const SOURCES_COPY = '300+ crypto news & market intelligence sources';

export const OPERATIONS_COPY = '450+ API operations across 390+ REST paths';

export const ACCESS_COPY =
  'News, prices, market data and RSS (/api/news, /api/market/*, /api/defi, /api/rss, etc.) are free with no API key required; ' +
  'AI answers, sentiment, signals, bulk exports, archive searches older than 30 days and /api/premium/* cost from $0.01 per request, paid with x402 (USDC on Base) or an API key.';

const perDay = (n: number) => `${n.toLocaleString('en-US')} requests/day`;

export const RATE_LIMITS_COPY = {
  anonymous:
    `${FREE_TIER_RATE_LIMIT.requests} requests/hour per IP on free-tier routes (news, prices, sources, market, DeFi news, archive, RSS/Atom and similar); ` +
    `${API_CLIENT_RATE_LIMIT.requests} requests/hour per IP (${PUBLIC_RATE_LIMIT.requests} for browsers) on every other route`,
  apiKey: `Pro ${perDay(TIER_LIMITS.pro.daily)}, Enterprise ${perDay(TIER_LIMITS.enterprise.daily)}`,
  x402: 'billed per request, with no key and no request limit',
};

export const HOSTED_MCP_URL = 'https://cryptocurrency.cv/api/mcp';
export const LOCAL_MCP_COMMAND = 'npx -y @nirholas/free-crypto-news-mcp';
/** Tools in mcp/src/tools.ts, a separate package this app cannot import. */
export const LOCAL_MCP_TOOL_COUNT = 59;
