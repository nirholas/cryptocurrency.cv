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
 * Portfolio Holding API
 *
 * Needs a session or an API key, and changes only portfolios of that caller.
 */

import { type NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth/session';
import {
  addHolding,
  getPortfolio,
  removeHolding,
  updateHolding,
} from '@/lib/portfolio';

// Sessions are looked up in the database, which needs the Node.js runtime
export const runtime = 'nodejs';

/**
 * Who is calling: the signed-in account, else the owner of a valid API key. The key is
 * identified by its stored hash, never by anything the caller types.
 */
async function getCallerId(request: NextRequest): Promise<string | null> {
  const session = await getSession();
  if (session) return session.userId;
  const rawKey =
    request.headers.get('x-api-key') ??
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!rawKey?.startsWith('cda_')) return null;
  // Loaded on demand: the key store needs its environment variables on import
  const { validateApiKey } = await import('@/lib/api-keys');
  const key = await validateApiKey(rawKey);
  return key ? `key:${key.key}` : null;
}

const unauthorized = () =>
  NextResponse.json(
    { error: 'Authentication required', message: 'Sign in, or send a valid X-API-Key', code: 'UNAUTHORIZED' },
    { status: 401 },
  );

/** The refusal when the portfolio is missing or someone else's, else null. */
function checkOwner(portfolioId: string, callerId: string): NextResponse | null {
  const portfolio = getPortfolio(portfolioId);
  if (!portfolio) return NextResponse.json({ error: 'Portfolio not found' }, { status: 404 });
  if (portfolio.userId === callerId) return null;
  return NextResponse.json(
    { error: 'Forbidden', message: 'This portfolio belongs to another user', code: 'FORBIDDEN' },
    { status: 403 },
  );
}

export async function POST(request: NextRequest) {
  const callerId = await getCallerId(request);
  if (!callerId) return unauthorized();

  try {
    const body = await request.json();
    const { portfolioId, coinId, symbol, name, amount, averageBuyPrice } = body;

    if (!portfolioId || !coinId || !symbol || !name || amount === undefined || averageBuyPrice === undefined) {
      return NextResponse.json(
        { error: 'portfolioId, coinId, symbol, name, amount, and averageBuyPrice are required' },
        { status: 400 }
      );
    }

    const denied = checkOwner(portfolioId, callerId);
    if (denied) return denied;

    const portfolio = await addHolding(portfolioId, {
      coinId,
      symbol,
      name,
      amount,
      averageBuyPrice,
    });

    if (!portfolio) {
      return NextResponse.json(
        { error: 'Portfolio not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, portfolio }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: 'Invalid request body' },
      { status: 400 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const callerId = await getCallerId(request);
  if (!callerId) return unauthorized();

  try {
    const body = await request.json();
    const { portfolioId, coinId, amount, averageBuyPrice } = body;

    if (!portfolioId || !coinId) {
      return NextResponse.json(
        { error: 'portfolioId and coinId are required' },
        { status: 400 }
      );
    }

    if (amount === undefined && averageBuyPrice === undefined) {
      return NextResponse.json(
        { error: 'At least one of amount or averageBuyPrice is required' },
        { status: 400 }
      );
    }

    const denied = checkOwner(portfolioId, callerId);
    if (denied) return denied;

    const portfolio = await updateHolding(portfolioId, coinId, {
      amount,
      averageBuyPrice,
    });

    if (!portfolio) {
      return NextResponse.json(
        { error: 'Portfolio or holding not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, portfolio });
  } catch {
    return NextResponse.json(
      { error: 'Invalid request body' },
      { status: 400 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const callerId = await getCallerId(request);
  if (!callerId) return unauthorized();

  const searchParams = request.nextUrl.searchParams;
  const portfolioId = searchParams.get('portfolioId');
  const coinId = searchParams.get('coinId');

  if (!portfolioId || !coinId) {
    return NextResponse.json(
      { error: 'portfolioId and coinId are required' },
      { status: 400 }
    );
  }

  const denied = checkOwner(portfolioId, callerId);
  if (denied) return denied;

  const portfolio = await removeHolding(portfolioId, coinId);

  if (!portfolio) {
    return NextResponse.json(
      { error: 'Portfolio not found' },
      { status: 404 }
    );
  }

  return NextResponse.json({ success: true, portfolio });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
    },
  });
}
