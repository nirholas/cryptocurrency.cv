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
 * WebSocket API Route
 * 
 * The site streams over Server-Sent Events. WebSocket needs the standalone
 * ws-server.js, which docker-compose.yml runs beside the app.
 */

import { type NextRequest, NextResponse } from 'next/server';
import { getStats } from '@/lib/websocket';

export const runtime = 'edge';

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const mode = searchParams.get('mode');

  // Stats endpoint
  if (mode === 'stats') {
    return NextResponse.json({
      message: 'WebSocket server stats',
      stats: getStats(),
      wsEndpoint: process.env.WS_ENDPOINT || null,
      sseEndpoint: '/api/sse',
    });
  }

  // Instructions for WebSocket setup
  return NextResponse.json({
    message: 'WebSocket endpoint info',
    instructions: {
      sse: '/api/sse - Server-Sent Events endpoint',
      websocket: 'Self-hosted only: run ws-server.js (the websocket service in docker-compose.yml)',
    },
    endpoints: {
      sse: '/api/sse',
      polling: '/api/news?limit=5',
      wsServer: process.env.WS_ENDPOINT || null,
    },
    example: {
      sse: `
const events = new EventSource('/api/sse?sources=coindesk,theblock');
events.addEventListener('news', (e) => console.log(JSON.parse(e.data)));
      `.trim(),
      websocket: `
const ws = new WebSocket('ws://localhost:8080');
ws.onopen = () => ws.send(JSON.stringify({ type: 'subscribe', payload: { sources: ['coindesk'] } }));
ws.onmessage = (e) => console.log(JSON.parse(e.data));
      `.trim(),
    },
  });
}
