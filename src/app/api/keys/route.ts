/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { NextResponse } from 'next/server';

/**
 * /api/keys
 *
 * Keys made here were never accepted anywhere: they lived in the memory of one
 * process that no other endpoint reads. Real keys come from /api/register.
 */
function moved(): NextResponse {
  return NextResponse.json(
    {
      error: 'API keys are not managed here',
      message:
        'GET /api/register explains how to get a key. Existing holders list or revoke theirs with POST /api/register and their X-API-Key.',
      register: '/api/register',
      plans: '/api/keys/upgrade',
      usage: '/api/keys/usage',
    },
    { status: 410, headers: { 'Cache-Control': 'no-store' } },
  );
}

export const GET = moved;
export const POST = moved;
export const DELETE = moved;
