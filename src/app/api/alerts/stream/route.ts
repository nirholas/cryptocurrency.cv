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
 * GET /api/alerts/stream
 * Streams the alerts of one user (`user_id`, required) as they fire. /api/cron/alerts
 * checks the alerts once a minute; this reads that user's history every 15 seconds.
 */

import { type NextRequest } from 'next/server';
import { getAlertHistory } from '@/lib/alerts';

// force-dynamic required: SSE streaming response
export const dynamic = 'force-dynamic';

const POLL_INTERVAL = 15000; // 15 seconds

export async function GET(request: NextRequest): Promise<Response> {
  const searchParams = request.nextUrl.searchParams;
  const userId = searchParams.get('user_id') || '';
  if (!userId) {
    return Response.json(
      { error: 'user_id is required: the userId your alerts were created with.' },
      { status: 400 },
    );
  }
  let since = new Date().toISOString();

  const encoder = new TextEncoder();
  let isConnected = true;

  const safeEnqueue = (controller: ReadableStreamDefaultController, data: Uint8Array): boolean => {
    if (!isConnected || controller.desiredSize === null) {
      isConnected = false;
      return false;
    }
    try {
      controller.enqueue(data);
      return true;
    } catch {
      isConnected = false;
      return false;
    }
  };

  const stream = new ReadableStream({
    async start(controller) {
      const connectEvent = `event: connected\ndata: ${JSON.stringify({
        message: 'Connected to alerts stream',
        timestamp: new Date().toISOString(),
      })}\n\n`;
      if (!safeEnqueue(controller, encoder.encode(connectEvent))) return;

      const pollAlerts = async () => {
        if (!isConnected) return;

        try {
          const history = await getAlertHistory(userId, 100);
          const allAlerts = history.filter((alert) => alert.timestamp > since).reverse();
          since = allAlerts.at(-1)?.timestamp ?? since;

          if (allAlerts.length > 0) {
            const alertEvent = `event: alert\ndata: ${JSON.stringify({
              type: 'alerts',
              alerts: allAlerts,
              count: allAlerts.length,
              timestamp: new Date().toISOString(),
            })}\n\n`;
            if (!safeEnqueue(controller, encoder.encode(alertEvent))) return;
          }

          // Heartbeat
          const heartbeat = `event: heartbeat\ndata: ${JSON.stringify({
            timestamp: new Date().toISOString(),
          })}\n\n`;
          if (!safeEnqueue(controller, encoder.encode(heartbeat))) return;
        } catch (error) {
          if (!isConnected) return;

          const isControllerClosed =
            error instanceof TypeError &&
            (String(error.message).includes('Controller is already closed') ||
              String(error.message).includes('Invalid state'));

          if (isControllerClosed) {
            isConnected = false;
            return;
          }

          console.error('Alerts stream poll error:', error);
          const errorEvent = `event: error\ndata: ${JSON.stringify({
            message: 'Error checking alerts',
            timestamp: new Date().toISOString(),
          })}\n\n`;
          safeEnqueue(controller, encoder.encode(errorEvent));
        }

        if (isConnected) {
          setTimeout(pollAlerts, POLL_INTERVAL);
        }
      };

      setTimeout(() => pollAlerts(), 0);
    },
    cancel() {
      isConnected = false;
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'X-Accel-Buffering': 'no',
    },
  });
}
