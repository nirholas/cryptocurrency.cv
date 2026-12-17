/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/groq', () => ({ callGroq: vi.fn(), isGroqConfigured: vi.fn(() => true) }));

import { callGroq, isGroqConfigured } from '@/lib/groq';
import { POST } from './route';

const mockCallGroq = vi.mocked(callGroq);
const post = (body: unknown) =>
  POST(new Request('https://cryptocurrency.cv/api/translate', { method: 'POST', body: JSON.stringify(body) }) as never);

describe('POST /api/translate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(isGroqConfigured).mockReturnValue(true);
  });

  it('translates through callGroq (Groq, then the free chain)', async () => {
    mockCallGroq.mockResolvedValueOnce({ content: ' Hola mundo ', usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } });
    const res = await post({ text: 'Hello world', targetLocale: 'es' });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ original: 'Hello world', translation: 'Hola mundo', locale: 'es' });
    // No retired Groq model pinned any more: the model choice is callGroq's.
    expect(mockCallGroq.mock.calls[0][1]).not.toHaveProperty('model');
  });

  it('returns the original text when no provider can answer', async () => {
    mockCallGroq.mockRejectedValueOnce(new Error('every provider is out of quota'));
    const res = await post({ text: 'Hello world', targetLocale: 'es' });
    await expect(res.json()).resolves.toMatchObject({ translation: 'Hello world' });
  });

  it('answers 503 only when no AI provider is available at all', async () => {
    vi.mocked(isGroqConfigured).mockReturnValue(false);
    const res = await post({ text: 'Hello world', targetLocale: 'es' });
    expect(res.status).toBe(503);
  });
});
