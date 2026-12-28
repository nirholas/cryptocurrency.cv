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
 * Export Job Status and Download API
 * 
 * GET /api/exports/[id] - Get export job status
 * GET /api/exports/[id]/download - Download export result
 */

import { type NextRequest, NextResponse } from 'next/server';
import { exportFileResponse, readExportFile } from '@/lib/export-jobs';
import { getExportJob, getMonthlyArchive } from '@/lib/exports';

// =============================================================================
// GET - Job status or download
// =============================================================================

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const isDownload = searchParams.get('download') === 'true';
  
  try {
    // Check if it's a monthly archive
    if (id.startsWith('archive_')) {
      const archive = getMonthlyArchive(id);
      
      if (!archive) {
        return NextResponse.json(
          { success: false, error: 'Archive not found' },
          { status: 404 }
        );
      }
      
      return NextResponse.json({
        success: true,
        archive,
      });
    }
    
    // Get export job
    const job = await getExportJob(id);
    
    if (!job) {
      return NextResponse.json(
        { success: false, error: 'Export job not found' },
        { status: 404 }
      );
    }
    
    // Handle download request
    if (isDownload) {
      if (job.status !== 'completed') {
        return NextResponse.json(
          { 
            success: false, 
            error: 'Export not ready',
            status: job.status,
            progress: job.progress,
          },
          { status: 400 }
        );
      }
      
      const file = await readExportFile(id);
      
      if (!file) {
        return NextResponse.json(
          { success: false, error: 'Export data not available' },
          { status: 404 }
        );
      }
      
      return exportFileResponse(file);
    }
    
    // Return job status
    return NextResponse.json({
      success: true,
      job,
      isReady: job.status === 'completed',
      downloadUrl: job.status === 'completed' 
        ? `/api/exports/${id}?download=true` 
        : null,
    });
  } catch (error) {
    console.error('Export status error:', error);
    return NextResponse.json(
      { 
        success: false, 
        error: 'Failed to get export status',
        details: process.env.NODE_ENV === 'development' ? (error instanceof Error ? error.message : 'Unknown error') : 'Internal server error',
      },
      { status: 500 }
    );
  }
}
