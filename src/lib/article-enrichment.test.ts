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

import { callGroq, isGroqConfigured } from './groq';
import { enrichArticlesBatch } from './article-enrichment';

const mockCallGroq = vi.mocked(callGroq);
const articles = [{ url: 'https://example.com/a', title: 'Bitcoin ETF inflows hit a record', source: 'CoinDesk' }];

describe('enrichArticlesBatch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(isGroqConfigured).mockReturnValue(true);
  });

  it('enriches articles from the AI answer (Groq or the free chain behind callGroq)', async () => {
    mockCallGroq.mockResolvedValueOnce({
      content: JSON.stringify({ articles: [{ n: 0, tldr: 'Record ETF inflows.', sentiment: 'bullish', tickers: ['BTC'], impactScore: 7 }] }),
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    });
    const result = await enrichArticlesBatch(articles);
    expect(result.get('https://example.com/a')).toMatchObject({ tldr: 'Record ETF inflows.', sentiment: 'bullish' });
    expect(mockCallGroq.mock.calls[0][1]).toMatchObject({ jsonMode: true });
  });

  it('returns an empty map when no provider can answer', async () => {
    mockCallGroq.mockRejectedValueOnce(Object.assign(new Error('every provider is out of quota'), { name: 'AIAuthError' }));
    await expect(enrichArticlesBatch(articles)).resolves.toEqual(new Map());
  });

  it('does not call the AI when none is available', async () => {
    vi.mocked(isGroqConfigured).mockReturnValue(false);
    await expect(enrichArticlesBatch(articles)).resolves.toEqual(new Map());
    expect(mockCallGroq).not.toHaveBeenCalled();
  });
});
