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
 * Watchlist API
 * 
 * GET /api/watchlist - Get user's watchlist
 * GET /api/watchlist?check=coinId - Check if coin is in watchlist
 * GET /api/watchlist?prices=true - Get watchlist with current prices
 * POST /api/watchlist - Add coin to watchlist
 * DELETE /api/watchlist - Remove coin from watchlist
 * PUT /api/watchlist - Update watchlist item
 * POST /api/watchlist with `bulk: [...]` - Bulk add coins
 * DELETE /api/watchlist?clear=true - Clear entire watchlist
 */

import { createHash, randomUUID } from 'node:crypto';
import { type NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  getWatchlist,
  addToWatchlist,
  removeFromWatchlist,
  isInWatchlist,
  toggleWatchlist,
  updateWatchlistItem,
  clearWatchlist,
  bulkAddToWatchlist,
  getWatchlistWithPrices,
} from '@/lib/watchlist/service';
import { readJsonBody } from '@/lib/json-body';

// =============================================================================
// Helper to get user ID
// =============================================================================

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const COOKIE = 'watchlist-user-id';
const COOKIE_MAX_AGE_SECONDS = 365 * 86_400;

/**
 * Whose watchlist this is: the API key's, or that of the browser holding our cookie.
 * A caller with neither gets a new id, and `remember` stores it in the cookie. The key
 * is hashed whole, since keys of one tier start with the same characters.
 */
async function getUserId(request: NextRequest, { remember }: { remember: boolean }): Promise<string> {
  const apiKey = request.headers.get('X-API-Key');
  if (apiKey?.startsWith('cda_')) {
    return `key:${createHash('sha256').update(apiKey).digest('hex')}`;
  }

  const cookieStore = await cookies();
  const known = cookieStore.get(COOKIE)?.value;
  if (known && UUID.test(known)) return known;

  const userId = randomUUID();
  if (remember) {
    cookieStore.set(COOKIE, userId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/api/watchlist',
      maxAge: COOKIE_MAX_AGE_SECONDS,
    });
  }
  return userId;
}

// =============================================================================
// GET - Get watchlist or check if coin is in watchlist
// =============================================================================

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userId = await getUserId(request, { remember: false });
    
    // Check if specific coin is in watchlist
    const checkCoinId = searchParams.get('check');
    if (checkCoinId) {
      const isIn = await isInWatchlist(userId, checkCoinId);
      return NextResponse.json({
        success: true,
        coinId: checkCoinId,
        isInWatchlist: isIn,
      });
    }
    
    // Get watchlist with prices
    if (searchParams.get('prices') === 'true') {
      const { watchlist, prices } = await getWatchlistWithPrices(userId);
      
      // Calculate performance for each item
      const itemsWithPerformance = watchlist.items.map(item => {
        const currentPrice = prices[item.coinId];
        const priceAtAdd = item.priceAtAdd;
        let performance = null;
        
        if (currentPrice && priceAtAdd) {
          performance = {
            absoluteChange: currentPrice - priceAtAdd,
            percentChange: ((currentPrice - priceAtAdd) / priceAtAdd) * 100,
          };
        }
        
        return {
          ...item,
          currentPrice,
          performance,
        };
      });
      
      return NextResponse.json({
        success: true,
        watchlist: {
          ...watchlist,
          items: itemsWithPerformance,
        },
        prices,
      });
    }
    
    // Get plain watchlist
    const watchlist = await getWatchlist(userId);
    
    return NextResponse.json({
      success: true,
      watchlist,
      count: watchlist.items.length,
    });
  } catch (error) {
    console.error('Watchlist GET error:', error);
    return NextResponse.json(
      { 
        success: false, 
        error: 'Failed to get watchlist',
        details: process.env.NODE_ENV === 'development' ? (error instanceof Error ? error.message : 'Unknown error') : 'Internal server error',
      },
      { status: 500 }
    );
  }
}

// =============================================================================
// POST - Add coin to watchlist or toggle
// =============================================================================

export async function POST(request: NextRequest) {
  try {
    const userId = await getUserId(request, { remember: true });
    const jsonBody = await readJsonBody(request);
    if (!jsonBody.ok) return jsonBody.response;
    const body = jsonBody.body;
    
    const { coinId, symbol, name, priceAtAdd, notes, toggle, bulk } = body;
    
    // Bulk add
    if (bulk && Array.isArray(bulk)) {
      const watchlist = await bulkAddToWatchlist(userId, bulk);
      return NextResponse.json({
        success: true,
        message: `Added ${bulk.length} coins to watchlist`,
        watchlist,
      });
    }
    
    // Validate required fields
    if (!coinId || !symbol || !name) {
      return NextResponse.json(
        { 
          success: false, 
          error: 'coinId, symbol, and name are required',
        },
        { status: 400 }
      );
    }
    
    const item = { coinId, symbol, name, priceAtAdd, notes };
    
    // Toggle mode
    if (toggle) {
      const { watchlist, added } = await toggleWatchlist(userId, item);
      return NextResponse.json({
        success: true,
        action: added ? 'added' : 'removed',
        message: added 
          ? `${symbol} added to watchlist` 
          : `${symbol} removed from watchlist`,
        watchlist,
      });
    }
    
    // Add to watchlist
    const watchlist = await addToWatchlist(userId, item);
    
    return NextResponse.json({
      success: true,
      message: `${symbol} added to watchlist`,
      watchlist,
    });
  } catch (error) {
    console.error('Watchlist POST error:', error);
    return NextResponse.json(
      { 
        success: false, 
        error: 'Failed to add to watchlist',
        details: process.env.NODE_ENV === 'development' ? (error instanceof Error ? error.message : 'Unknown error') : 'Internal server error',
      },
      { status: 500 }
    );
  }
}

// =============================================================================
// DELETE - Remove coin from watchlist
// =============================================================================

export async function DELETE(request: NextRequest) {
  try {
    const userId = await getUserId(request, { remember: false });
    const { searchParams } = new URL(request.url);
    
    // Clear entire watchlist
    if (searchParams.get('clear') === 'true') {
      const watchlist = await clearWatchlist(userId);
      return NextResponse.json({
        success: true,
        message: 'Watchlist cleared',
        watchlist,
      });
    }
    
    // Remove specific coin
    const coinId = searchParams.get('coinId');
    if (!coinId) {
      return NextResponse.json(
        { success: false, error: 'coinId parameter required' },
        { status: 400 }
      );
    }
    
    const watchlist = await removeFromWatchlist(userId, coinId);
    
    return NextResponse.json({
      success: true,
      message: 'Removed from watchlist',
      watchlist,
    });
  } catch (error) {
    console.error('Watchlist DELETE error:', error);
    return NextResponse.json(
      { 
        success: false, 
        error: 'Failed to remove from watchlist',
        details: process.env.NODE_ENV === 'development' ? (error instanceof Error ? error.message : 'Unknown error') : 'Internal server error',
      },
      { status: 500 }
    );
  }
}

// =============================================================================
// PUT - Update watchlist item
// =============================================================================

export async function PUT(request: NextRequest) {
  try {
    const userId = await getUserId(request, { remember: true });
    const jsonBody2 = await readJsonBody(request);
    if (!jsonBody2.ok) return jsonBody2.response;
    const body = jsonBody2.body;
    
    const { coinId, notes } = body;
    
    if (!coinId) {
      return NextResponse.json(
        { success: false, error: 'coinId is required' },
        { status: 400 }
      );
    }
    
    const watchlist = await updateWatchlistItem(userId, coinId, { notes });
    
    return NextResponse.json({
      success: true,
      message: 'Watchlist item updated',
      watchlist,
    });
  } catch (error) {
    console.error('Watchlist PUT error:', error);
    return NextResponse.json(
      { 
        success: false, 
        error: 'Failed to update watchlist item',
        details: process.env.NODE_ENV === 'development' ? (error instanceof Error ? error.message : 'Unknown error') : 'Internal server error',
      },
      { status: 500 }
    );
  }
}
