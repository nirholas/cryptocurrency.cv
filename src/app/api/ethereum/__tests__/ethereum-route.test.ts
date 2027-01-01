/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { getNewsByCategory, getLatestNews, translateArticles } = vi.hoisted(() => ({
  getNewsByCategory: vi.fn(),
  getLatestNews: vi.fn(),
  translateArticles: vi.fn(),
}));

vi.mock('@/lib/crypto-news', () => ({
  getLatestNews,
  getEthereumNews: (limit: number, options: unknown) => getNewsByCategory('ethereum', limit, options),
}));
vi.mock('@/lib/translate', () => ({
  translateArticles,
  isLanguageSupported: (lang: string) => lang === 'es',
  SUPPORTED_LANGUAGES: { en: 'English', es: 'Spanish' },
}));

import { GET } from '../route';
import { serializeJsonLd } from '@/lib/json-ld';

const ETHEREUM = { title: 'Ethereum validators approve upgrade', link: 'https://x.test/1', category: 'ethereum' };
const GENERAL = { title: 'vLLM-Omni adds native duplex tool calling', link: 'https://x.test/2', category: 'general' };

const feed = (articles: unknown[]) => ({
  articles,
  totalCount: articles.length,
  sources: ['Test'],
  fetchedAt: '2027-01-01T00:00:00.000Z',
});
const get = (query = '') => GET(new NextRequest(`http://localhost/api/ethereum${query}`));

beforeEach(() => {
  vi.clearAllMocks();
  getNewsByCategory.mockResolvedValue(feed([ETHEREUM]));
  getLatestNews.mockResolvedValue(feed([GENERAL]));
});

describe('GET /api/ethereum', () => {
  it('answers with the ethereum category, not the general feed', async () => {
    const res = await get();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.category).toBe('ethereum');
    expect(body.articles).toEqual([ETHEREUM]);
    expect(getNewsByCategory).toHaveBeenCalledWith('ethereum', 10, { includeSynthetic: false });
    expect(getLatestNews).not.toHaveBeenCalled();
    expect(res.headers.get('cache-control')).toBe('public, s-maxage=300, stale-while-revalidate=600');
  });

  it('does not let the caller pick another category', async () => {
    const body = await (await get('?category=bitcoin&limit=5')).json();

    expect(body.category).toBe('ethereum');
    expect(getNewsByCategory).toHaveBeenCalledWith('ethereum', 5, { includeSynthetic: false });
  });

  it('translates, and refuses a language it does not know', async () => {
    translateArticles.mockResolvedValue([{ ...ETHEREUM, title: 'Traducido' }]);
    const body = await (await get('?lang=es')).json();
    expect(body.lang).toBe('es');
    expect(body.articles[0].title).toBe('Traducido');

    expect((await get('?lang=xx')).status).toBe(400);
  });

  it('answers 500 when the feeds fail', async () => {
    getNewsByCategory.mockRejectedValue(new Error('down'));
    expect((await get()).status).toBe(500);
  });
});

describe('the /api/ethereum rewrite', () => {
  it('is gone, so the route answers', async () => {
    const { default: config } = await import('../../../../../next.config.js');
    const rewrites = await config.rewrites?.();
    const rules = Array.isArray(rewrites) ? rewrites : (rewrites?.beforeFiles ?? []);

    expect(rules.length).toBeGreaterThan(0);
    expect(rules.map((rule) => rule.source)).not.toContain('/api/ethereum');
  });
});

describe('serializeJsonLd', () => {
  it('cannot close the script element and parses back to the same value', () => {
    const data = { title: '</script><script>alert(1)</script>', note: 'a & b > c \u2028\u2029' };
    const json = serializeJsonLd(data);

    expect(json).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(json)).toEqual(data);
  });
});
