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
 * Export Jobs API
 * 
 * List and manage export jobs
 * 
 * @route GET /api/export/jobs - List all export jobs
 */

import { NextResponse } from 'next/server';

/**
 * GET /api/export/jobs
 *
 * Jobs are not listed: the id is all it takes to read or delete one, so only
 * the caller who created it is told.
 */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    {
      error: 'Export jobs are not listed',
      message: 'POST /api/export returns the id of the new job. Read it at /api/export/jobs/{jobId}.',
    },
    { status: 410 },
  );
}
