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

vi.mock('./groq', () => ({ callGroq: vi.fn(), isGroqConfigured: vi.fn(() => true) }));

import { callGroq } from './groq';
import { newsCache } from './cache';
import { isTranslationAvailable, translateInternationalArticles } from './source-translator';
import type { InternationalArticle } from './international-sources';

const mockCallGroq = vi.mocked(callGroq);
let n = 0;
const article = (): InternationalArticle =>
  ({ id: `ko-${++n}-${Date.now()}`, title: '비트코인 급등', description: '설명', language: 'ko' }) as unknown as InternationalArticle;

describe('translateInternationalArticles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (newsCache as { clear?: () => void }).clear?.();
  });

  it('uses the AI translation (Groq or the free chain behind callGroq)', async () => {
    const a = article();
    mockCallGroq.mockResolvedValueOnce({
      content: JSON.stringify({ translations: [{ id: a.id, titleEnglish: 'Bitcoin surges', descriptionEnglish: 'Description' }] }),
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    });
    const [out] = await translateInternationalArticles([a]);
    expect(out).toMatchObject({ titleEnglish: 'Bitcoin surges' });
    expect(mockCallGroq.mock.calls[0][1]).toMatchObject({ jsonMode: true });
  });

  it('keeps the original text when no provider can answer', async () => {
    const a = article();
    mockCallGroq.mockRejectedValueOnce(new Error('every provider is out of quota'));
    const [out] = await translateInternationalArticles([a]);
    expect(out).toMatchObject({ titleEnglish: a.title });
  });

  it('reports translation as available whenever an AI provider is', () => {
    expect(isTranslationAvailable()).toBe(true);
  });
});
