/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * GET /api/well-known/ai-plugin
 *
 * The same document as /.well-known/ai-plugin.json. It is imported rather than
 * repeated here, because the two copies used to disagree.
 */

import { NextResponse } from 'next/server';
import plugin from '../../../../../public/.well-known/ai-plugin.json';

export const runtime = 'nodejs';

export function GET() {
  return NextResponse.json(plugin, {
    headers: {
      'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
