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
import { getExportJob } from '@/lib/data-export';
import { exportFileResponse, readExportFile } from '@/lib/export-jobs';

export const runtime = 'nodejs';

/**
 * GET /api/export/jobs/[jobId]/download
 *
 * The file of a completed export job
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ jobId: string }> },
): Promise<Response> {
  const { jobId } = await params;
  const job = await getExportJob(jobId);
  if (!job) {
    return NextResponse.json({ error: 'Export job not found', jobId }, { status: 404 });
  }

  const file = job.status === 'completed' ? await readExportFile(jobId) : null;
  if (!file) {
    return NextResponse.json(
      { error: 'The export is not ready', jobId, status: job.status, reason: job.error },
      { status: 409 },
    );
  }
  return exportFileResponse(file);
}
