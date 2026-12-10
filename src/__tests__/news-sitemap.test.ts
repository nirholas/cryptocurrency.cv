/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * The Google News sitemap may only list article URLs that the article page can
 * resolve. The page looks articles up in the KV archive and then in the
 * homepage feeds (getHomepageNews), so the sitemap must draw from that same pool.
 * Listing the wider getLatestNews feed produced URLs that rendered "Article not found".
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const recent = new Date(Date.now() - 60 * 60 * 1000).toISOString();

const homepageArticle = {
  title: 'Homepage feed article about bitcoin',
  link: 'https://example.com/homepage-article',
  pubDate: recent,
  source: 'Example',
  sourceKey: 'example',
  category: 'general',
  timeAgo: '1h ago',
};
const wideFeedOnlyArticle = {
  title: 'Wide feed only article about ethereum',
  link: 'https://example.com/wide-article',
  pubDate: recent,
  source: 'Example',
  sourceKey: 'example',
  category: 'general',
  timeAgo: '1h ago',
};

const getHomepageNews = vi.fn();
const getLatestNews = vi.fn();

vi.mock('@/lib/crypto-news', () => ({
  getHomepageNews: (...args: unknown[]) => getHomepageNews(...args),
  getLatestNews: (...args: unknown[]) => getLatestNews(...args),
}));

import { GET } from '@/app/news-sitemap.xml/route';
import { generateArticleSlug } from '@/lib/archive-v2';

beforeEach(() => {
  getHomepageNews.mockReset();
  getLatestNews.mockReset();
  getHomepageNews.mockResolvedValue({
    latest: { articles: [homepageArticle] },
    breaking: { articles: [] },
    trending: { articles: [] },
  });
  getLatestNews.mockResolvedValue({ articles: [homepageArticle, wideFeedOnlyArticle] });
});

describe('GET /news-sitemap.xml', () => {
  it('lists only articles the article page can resolve', async () => {
    const xml = await (await GET()).text();
    const resolvable = generateArticleSlug(homepageArticle.title, homepageArticle.pubDate);
    const unresolvable = generateArticleSlug(wideFeedOnlyArticle.title, wideFeedOnlyArticle.pubDate);
    expect(xml).toContain(`https://cryptocurrency.cv/article/${resolvable}`);
    expect(xml).not.toContain(unresolvable);
  });
});
