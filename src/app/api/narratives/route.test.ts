/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { mockIsAIConfigured, mockPromptAIJson, mockGetLatestNews } = vi.hoisted(() => ({
  mockIsAIConfigured: vi.fn(() => true),
  mockPromptAIJson: vi.fn(),
  mockGetLatestNews: vi.fn(),
}));

// `after` only works inside a real request
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (work: () => Promise<void>) => void work(),
}));

vi.mock('@/lib/ai-provider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai-provider')>()),
  isAIConfigured: mockIsAIConfigured,
  promptAIJson: mockPromptAIJson,
}));

vi.mock('@/lib/crypto-news', () => ({
  getLatestNews: mockGetLatestNews,
}));

import { GET } from './route';
import { AIAllProvidersUnavailableError } from '@/lib/ai-provider';
import { aiCache, staleCache } from '@/lib/cache';

function article(n: number) {
  return {
    title: `Synthetic headline ${n}`,
    link: `https://example.com/${n}`,
    description: `Synthetic summary ${n}`,
    pubDate: '2026-10-08T09:00:00.000Z',
    source: 'Example Wire',
    sourceKey: 'example',
    category: 'general',
    timeAgo: '1h ago',
  };
}

function newsOf(articles: ReturnType<typeof article>[]) {
  return { articles, totalCount: articles.length, sources: ['example'], fetchedAt: new Date().toISOString() };
}

const narrativeResult = {
  narratives: [
    {
      id: 'synthetic_theme',
      name: 'Synthetic theme',
      description: 'A synthetic narrative.',
      sentiment: 'bullish',
      strength: 60,
      articleIndexes: [0],
      relatedTickers: [],
      keyPhrases: [],
      emerging: false,
    },
  ],
};

const outOfQuota = () => new AIAllProvidersUnavailableError(['groq: quota']);

function makeRequest(url = 'http://localhost/api/narratives') {
  return new NextRequest(url);
}

describe('GET /api/narratives', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    aiCache.clear();
    staleCache.clear();
    mockIsAIConfigured.mockReturnValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reuses one analysis across requests instead of re-prompting', async () => {
    mockGetLatestNews.mockResolvedValue(newsOf([article(0), article(1)]));
    mockPromptAIJson.mockResolvedValue(narrativeResult);

    const first = await GET(makeRequest());
    const second = await GET(makeRequest());

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(mockPromptAIJson).toHaveBeenCalledTimes(1);
  });

  it('keeps the articles a cached analysis was built from when the feed moves on', async () => {
    mockGetLatestNews.mockResolvedValueOnce(newsOf([article(0), article(1)]));
    mockPromptAIJson.mockResolvedValueOnce(narrativeResult);
    await GET(makeRequest());

    mockGetLatestNews.mockResolvedValueOnce(newsOf([article(7), article(8)]));
    const response = await GET(makeRequest());
    const body = await response.json();

    expect(body.narratives[0].articles[0].link).toBe('https://example.com/0');
  });

  it('serves the last good analysis while every AI provider is down', async () => {
    mockGetLatestNews.mockResolvedValue(newsOf([article(0)]));
    mockPromptAIJson.mockResolvedValueOnce(narrativeResult);
    await GET(makeRequest());

    aiCache.clear();
    mockPromptAIJson.mockRejectedValueOnce(outOfQuota());
    const response = await GET(makeRequest());

    expect(response.status).toBe(200);
    expect((await response.json()).narratives).toHaveLength(1);
  });

  it('answers from headline keywords when no provider answers and nothing is cached', async () => {
    mockGetLatestNews.mockResolvedValue(
      newsOf([article(0), article(1)].map((a, i) => ({ ...a, title: `Spot ETF inflows rally ${i}` }))),
    );
    mockPromptAIJson.mockRejectedValueOnce(outOfQuota());
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const response = await GET(makeRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ method: 'keyword', degraded: true, degradedReason: 'ai_unavailable' });
    expect(body.narratives[0]).toMatchObject({ id: 'etf', strength: 100 });
    expect(response.headers.get('Cache-Control')).toContain('s-maxage=60');
    warn.mockRestore();
  });

  it('answers from headline keywords when the AI is slow, then serves its late answer', async () => {
    vi.useFakeTimers();
    mockGetLatestNews.mockResolvedValue(newsOf([article(0)]));
    let finish = (_: unknown) => {};
    mockPromptAIJson.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));

    const pending = GET(makeRequest());
    await vi.advanceTimersByTimeAsync(7_500);
    const slow = await (await pending).json();
    expect(slow).toMatchObject({ method: 'keyword', degraded: true, degradedReason: 'ai_slow' });

    finish(narrativeResult);
    await vi.advanceTimersByTimeAsync(0);
    const late = await (await GET(makeRequest())).json();
    expect(late).toMatchObject({ method: 'ai' });
    expect(late.degraded).toBeUndefined();
    expect(mockPromptAIJson).toHaveBeenCalledTimes(1);
  });

  it('uses the curated feeds when the full news read is slow', async () => {
    vi.useFakeTimers();
    mockIsAIConfigured.mockReturnValue(false);
    mockGetLatestNews.mockImplementation((_limit, _source, options) =>
      options?.homepageOnly ? Promise.resolve(newsOf([article(3)])) : new Promise(() => {}),
    );

    const pending = GET(makeRequest());
    await vi.advanceTimersByTimeAsync(2_500);

    expect((await (await pending).json()).articlesAnalyzed).toBe(1);
  });

  it('answers from headline keywords without prompting when no provider is configured', async () => {
    mockIsAIConfigured.mockReturnValue(false);
    mockGetLatestNews.mockResolvedValue(newsOf([article(0)]));

    const response = await GET(makeRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ method: 'keyword', degradedReason: 'ai_not_configured' });
    expect(mockPromptAIJson).not.toHaveBeenCalled();
  });

  it('answers 503 with Retry-After when the news feed itself fails', async () => {
    mockGetLatestNews.mockRejectedValue(new Error('feed down'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await GET(makeRequest());

    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBeTruthy();
    error.mockRestore();
  });

  it('falls back to the default limit when limit is not a number', async () => {
    mockGetLatestNews.mockResolvedValue(newsOf([article(0)]));
    mockPromptAIJson.mockResolvedValue(narrativeResult);

    await GET(makeRequest('http://localhost/api/narratives?limit=abc'));

    expect(mockGetLatestNews).toHaveBeenCalledWith(40);
  });
});
