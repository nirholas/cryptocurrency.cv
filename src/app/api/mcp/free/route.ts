/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/** Hosted MCP server with only the free tools: no prices, no payments. See lib/mcp/endpoint. */

import { mcpHandlers } from '@/lib/mcp/endpoint';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handlers = mcpHandlers({ free: true });

// Declared one by one: the API reference is generated from these.
export function POST(request: Request) {
  return handlers.POST(request);
}

export function GET(request: Request) {
  return handlers.GET(request);
}

export function DELETE(request: Request) {
  return handlers.DELETE(request);
}

export function OPTIONS() {
  return handlers.OPTIONS();
}
