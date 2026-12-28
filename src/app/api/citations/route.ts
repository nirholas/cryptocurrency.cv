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
 * Citation Network API
 *
 * Endpoints for managing and analyzing academic citations.
 */

import { type NextRequest, NextResponse } from 'next/server';
import {
  getCitationGraph,
  getOurDatasetId,
  calculatePaperMetrics,
  calculateAuthorMetrics,
  calculateNetworkMetrics,
  findCoCitationClusters,
  detectResearchFronts,
  detectCitationBursts,
  exportCitations,
  type CitationNode,
  type ExportFormat,
} from '@/lib/citation-network';
import { requireAdminAuth } from '@/lib/admin-auth';
import { intParam } from '@/lib/query-params';
import { readJsonBody } from '@/lib/json-body';

export const runtime = 'edge';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const action = searchParams.get('action') || 'stats';
    const graph = getCitationGraph();

    switch (action) {
      case 'stats': {
        // Network statistics
        const metrics = calculateNetworkMetrics();
        const ourId = getOurDatasetId();
        const papersCitingUs = graph.getPapersCitingUs();

        return NextResponse.json({
          success: true,
          data: {
            network: metrics,
            ourDataset: {
              id: ourId,
              citations: papersCitingUs.length,
              papers: papersCitingUs.map((p) => ({
                id: p.nodeId,
                title: p.title,
                year: p.year,
                venue: p.venue,
              })),
            },
          },
        });
      }

      case 'papers': {
        // List all papers
        const year = searchParams.get('year');
        const keyword = searchParams.get('keyword');
        const author = searchParams.get('author');
        const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 500 });

        let papers = graph.getAllNodes();

        if (year) {
          papers = papers.filter((p) => p.year === parseInt(year));
        }
        if (keyword) {
          papers = graph.findByKeyword(keyword);
        }
        if (author) {
          papers = graph.findByAuthor(author);
        }

        papers = papers.slice(0, limit);

        return NextResponse.json({
          success: true,
          data: papers,
          count: papers.length,
        });
      }

      case 'paper': {
        // Get specific paper
        const paperId = searchParams.get('id');
        if (!paperId) {
          return NextResponse.json(
            { success: false, error: 'Paper ID required' },
            { status: 400 }
          );
        }
        const paper = graph.getNode(paperId);
        if (!paper) {
          return NextResponse.json(
            { success: false, error: 'Paper not found' },
            { status: 404 }
          );
        }
        const metrics = calculatePaperMetrics(paperId);
        return NextResponse.json({
          success: true,
          data: {
            paper,
            metrics,
          },
        });
      }

      case 'author': {
        // Author metrics
        const authorName = searchParams.get('name');
        if (!authorName) {
          return NextResponse.json(
            { success: false, error: 'Author name required' },
            { status: 400 }
          );
        }
        const metrics = calculateAuthorMetrics(authorName);
        if (!metrics) {
          return NextResponse.json(
            { success: false, error: 'Author not found' },
            { status: 404 }
          );
        }
        const papers = graph.findByAuthor(authorName);
        return NextResponse.json({
          success: true,
          data: {
            metrics,
            papers: papers.map((p) => ({
              id: p.nodeId,
              title: p.title,
              year: p.year,
              citations: p.citationCount,
            })),
          },
        });
      }

      case 'citing-us': {
        // Papers that cite our dataset
        const papers = graph.getPapersCitingUs();
        return NextResponse.json({
          success: true,
          data: papers,
          count: papers.length,
        });
      }

      case 'co-citations': {
        // Co-citation clusters
        const minStrength = intParam(searchParams, 'min', { fallback: 2, min: 1, max: 100 });
        const clusters = findCoCitationClusters(minStrength);
        return NextResponse.json({
          success: true,
          data: clusters,
        });
      }

      case 'research-fronts': {
        // Research fronts
        const windowYears = intParam(searchParams, 'window', { fallback: 3, min: 1, max: 50 });
        const fronts = detectResearchFronts(windowYears);
        return NextResponse.json({
          success: true,
          data: fronts,
        });
      }

      case 'bursts': {
        // Citation bursts
        const bursts = detectCitationBursts();
        return NextResponse.json({
          success: true,
          data: bursts,
        });
      }

      case 'path': {
        // Citation path between papers
        const fromId = searchParams.get('from');
        const toId = searchParams.get('to');
        if (!fromId || !toId) {
          return NextResponse.json(
            { success: false, error: 'From and to IDs required' },
            { status: 400 }
          );
        }
        const path = graph.getCitationPath(fromId, toId);
        return NextResponse.json({
          success: true,
          data: {
            path,
            found: path !== null,
            length: path?.length || 0,
          },
        });
      }

      case 'export': {
        // Export citations
        const format = (searchParams.get('format') || 'bibtex') as ExportFormat['format'];
        const ids = searchParams.get('ids')?.split(',') || [];

        if (ids.length === 0) {
          // Export all
          ids.push(...graph.getAllNodes().map((n) => n.nodeId));
        }

        const content = exportCitations(ids, format);
        const contentType = format === 'csl-json' ? 'application/json' : 'text/plain';

        return new NextResponse(content, {
          headers: {
            'Content-Type': contentType,
            'Content-Disposition': `attachment; filename="citations.${format === 'csl-json' ? 'json' : format}"`,
          },
        });
      }

      default:
        return NextResponse.json(
          { success: false, error: 'Invalid action' },
          { status: 400 }
        );
    }
  } catch (error) {
    console.error('Citation API error:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  // Papers added here are shown to everyone
  const denied = requireAdminAuth(request);
  if (denied) return denied;

  try {
    const jsonBody = await readJsonBody(request);
    if (!jsonBody.ok) return jsonBody.response;
    const body = jsonBody.body;
    const { action } = body;
    const graph = getCitationGraph();

    switch (action) {
      case 'add-paper': {
        // Add a new citation
        const {
          nodeId,
          nodeType,
          title,
          authors,
          year,
          venue,
          doi,
          arxivId,
          url,
          abstract,
          keywords,
          references,
          metadata,
        } = body;

        if (!nodeId || !title || !authors || !year) {
          return NextResponse.json(
            { success: false, error: 'Missing required fields (nodeId, title, authors, year)' },
            { status: 400 }
          );
        }

        const node: CitationNode = {
          nodeId,
          nodeType: nodeType || 'paper',
          title,
          authors: authors.map((a: { name: string; affiliations?: string[]; orcid?: string }) => ({
            name: a.name,
            affiliations: a.affiliations || [],
            orcid: a.orcid,
          })),
          year,
          venue,
          doi,
          arxivId,
          url,
          abstract,
          keywords: keywords || [],
          citationCount: 0,
          references: references || [],
          citedBy: [],
          metadata: {
            source: 'manual',
            openAccess: metadata?.openAccess ?? true,
            peerReviewed: metadata?.peerReviewed ?? false,
            language: metadata?.language || 'en',
            fieldsOfStudy: metadata?.fieldsOfStudy || [],
            ...metadata,
          },
          addedAt: new Date(),
          updatedAt: new Date(),
        };

        graph.addNode(node);

        // Add edges for references
        for (const refId of node.references) {
          graph.addEdge({
            fromNodeId: node.nodeId,
            toNodeId: refId,
            strength: 1,
            createdAt: new Date(),
          });
        }

        return NextResponse.json({
          success: true,
          data: node,
        });
      }

      case 'add-citation': {
        // Add a citation relationship
        const { fromId, toId, context } = body;
        if (!fromId || !toId) {
          return NextResponse.json(
            { success: false, error: 'From and to IDs required' },
            { status: 400 }
          );
        }

        graph.addEdge({
          fromNodeId: fromId,
          toNodeId: toId,
          context,
          strength: 1,
          createdAt: new Date(),
        });

        return NextResponse.json({
          success: true,
          data: { added: true, from: fromId, to: toId },
        });
      }

      case 'calculate-metrics': {
        // Calculate metrics for a paper
        const { paperId } = body;
        if (!paperId) {
          return NextResponse.json(
            { success: false, error: 'Paper ID required' },
            { status: 400 }
          );
        }

        const metrics = calculatePaperMetrics(paperId);
        if (!metrics) {
          return NextResponse.json(
            { success: false, error: 'Paper not found' },
            { status: 404 }
          );
        }

        return NextResponse.json({
          success: true,
          data: metrics,
        });
      }

      case 'bulk-export': {
        // Export multiple papers
        const { paperIds, format } = body;
        if (!paperIds || !Array.isArray(paperIds)) {
          return NextResponse.json(
            { success: false, error: 'Paper IDs array required' },
            { status: 400 }
          );
        }

        const content = exportCitations(paperIds, format || 'bibtex');

        return NextResponse.json({
          success: true,
          data: {
            format: format || 'bibtex',
            content,
            count: paperIds.length,
          },
        });
      }

      default:
        return NextResponse.json(
          { success: false, error: 'Invalid action' },
          { status: 400 }
        );
    }
  } catch (error) {
    console.error('Citation API error:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Internal server error',
      },
      { status: 500 }
    );
  }
}
