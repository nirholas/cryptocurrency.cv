/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }));
vi.mock('@/lib/internal-fetch', () => ({ internalFetch: mockFetch }));

import { POST } from './route';

const post = (body: unknown) =>
  POST(
    new NextRequest('http://localhost/api/ai-anchor', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

describe('POST /api/ai-anchor', () => {
  beforeEach(() => vi.clearAllMocks());

  it('does not pretend to generate a video', async () => {
    const response = await post({ action: 'generate' });
    expect(response.status).toBe(501);
    expect(await response.json()).not.toHaveProperty('jobId');
  });

  it('writes the script from real headlines only', async () => {
    mockFetch.mockResolvedValueOnce(
      Response.json({ articles: [{ title: 'Synthetic headline', description: 'Synthetic summary.' }] }),
    );
    const body = await (await post({ action: 'preview' })).json();
    expect(body.script).toContain('First up, Synthetic headline. Synthetic summary.');
    expect(body.articleCount).toBe(1);

    mockFetch.mockRejectedValueOnce(new Error('down'));
    expect((await post({ action: 'preview' })).status).toBe(503);
  });
});
