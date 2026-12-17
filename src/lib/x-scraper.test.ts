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
import { analyzeTweetSentiment, type XTweet } from './x-scraper';

const mockCallGroq = vi.mocked(callGroq);
const tweets = (): XTweet[] => [{ id: '1', username: 'trader', content: '$BTC to the moon', timestamp: new Date(0) }];

describe('analyzeTweetSentiment', () => {
  beforeEach(() => vi.clearAllMocks());

  it('attaches the sentiment the AI returns', async () => {
    mockCallGroq.mockResolvedValueOnce({
      content: '[{"index":1,"score":0.9,"label":"bullish","confidence":0.8,"tickers":["BTC"]}]',
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    });
    const [tweet] = await analyzeTweetSentiment(tweets());
    expect(tweet.sentiment).toEqual({ score: 0.9, label: 'bullish', confidence: 0.8, tickers: ['BTC'] });
  });

  it('returns the tweets unchanged when no provider can answer', async () => {
    mockCallGroq.mockRejectedValueOnce(new Error('every provider is out of quota'));
    const [tweet] = await analyzeTweetSentiment(tweets());
    expect(tweet.sentiment).toBeUndefined();
  });
});
