/**
 * @vitest-environment node
 *
 * GET /api/article: full extraction, the metadata and feed fallbacks, the
 * errors, and the time limit on the AI summary. Network, feeds and AI are
 * stubbed; extraction, sanitizing and metadata parsing are real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  safeFetch: vi.fn(),
  aiComplete: vi.fn(),
  aiConfig: vi.fn(),
  getLatestNews: vi.fn(),
  feedsCached: vi.fn(),
  getSourceCatalog: vi.fn(),
  getArticleById: vi.fn(),
}));

// after() only works inside a Next.js request, which a direct GET() call is not.
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: mocks.after,
}));
vi.mock('@/lib/safe-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/safe-fetch')>()),
  safeFetch: mocks.safeFetch,
}));
vi.mock('@/lib/ai-provider', () => ({ aiComplete: mocks.aiComplete, getAIConfigOrNull: mocks.aiConfig }));
vi.mock('@/lib/crypto-news', () => ({
  getLatestNews: mocks.getLatestNews,
  getFeedFreshness: () => ({ cached: mocks.feedsCached() }),
  getSourceCatalog: mocks.getSourceCatalog,
}));
vi.mock('@/lib/archive-v2', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/archive-v2')>()),
  getArticleById: mocks.getArticleById,
}));

import { generateArticleSlug } from '@/lib/archive-v2';
import { aiCache, staleCache } from '@/lib/cache';
import { UnsafeUrlError } from '@/lib/safe-fetch';
import { GET } from '../route';

const URL_UNDER_TEST = 'https://news.example.com/markets/validators-queue-grows-again';
const SENTENCE = 'Validators queued for a third week as deposits kept climbing across the network. ';
const STORY = SENTENCE.repeat(12);
const STORY_WORDS = STORY.trim().split(' ').length;

const FEED_ITEM = {
  title: 'Validator queue grows again',
  link: `${URL_UNDER_TEST}?utm_source=rss`,
  description: 'The entry queue reached a new high &amp; keeps growing.',
  pubDate: '2026-12-27T10:00:00.000Z',
  source: 'Example News',
  sourceKey: 'example',
  category: 'general',
  timeAgo: '1h ago',
};

function page(html: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });
}

function feeds(...articles: unknown[]) {
  mocks.feedsCached.mockReturnValue(true);
  mocks.getLatestNews.mockResolvedValue({ articles, totalCount: articles.length, sources: [], fetchedAt: '' });
}

async function get(params: Record<string, string>) {
  const response = await GET(new Request(`http://localhost/api/article?${new URLSearchParams(params)}`));
  return { response, body: await response.json() };
}

beforeEach(() => {
  vi.resetAllMocks();
  aiCache.clear();
  staleCache.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.aiConfig.mockReturnValue(null);
  mocks.feedsCached.mockReturnValue(false);
  mocks.getSourceCatalog.mockReturnValue([]);
  mocks.getArticleById.mockResolvedValue(null);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('full extraction', () => {
  it('returns the article text, without scripts or menus, and its metadata', async () => {
    mocks.safeFetch.mockResolvedValue(
      page(`<html><head><title>Tab title</title>
        <meta property="og:title" content="Queue grows &#8212; again">
        <meta content="Short description" property="og:description">
        <meta property="og:site_name" content="Example News">
        </head><body><nav>Home Markets About</nav>
        <article><p>${STORY}</p><script>track('secret')</script></article></body></html>`),
    );
    const { response, body } = await get({ url: URL_UNDER_TEST });
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      url: URL_UNDER_TEST,
      title: 'Queue grows — again',
      source: 'Example News',
      description: 'Short description',
      extractionMode: 'full',
      aiSummary: false,
    });
    expect(body.contentWarning).toBeUndefined();
    expect(body.content).toMatch(/^Validators queued/);
    expect(body.content).not.toMatch(/secret|Home Markets/);
    expect(body.content.length).toBeLessThanOrEqual(301);
    expect(body.sourceWords).toBe(STORY_WORDS);
    expect(mocks.getLatestNews).not.toHaveBeenCalled();
  });

  it('sends browser-like headers through safeFetch', async () => {
    mocks.safeFetch.mockResolvedValue(page(`<article><p>${STORY}</p></article>`));
    await get({ url: URL_UNDER_TEST });
    const [url, init] = mocks.safeFetch.mock.calls[0];
    expect(url).toBe(URL_UNDER_TEST);
    expect(init.headers).toMatchObject({
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.9',
      'User-Agent': expect.stringMatching(/^Mozilla\/5\.0 .*Chrome\//),
    });
  });

  it('keeps the title and source the caller already has', async () => {
    mocks.safeFetch.mockResolvedValue(page(`<title>Other</title><article><p>${STORY}</p></article>`));
    const { body } = await get({ url: URL_UNDER_TEST, title: 'Given title', source: 'Given source' });
    expect(body).toMatchObject({ title: 'Given title', source: 'Given source' });
  });
});

describe('metadata fallback', () => {
  const jsonLd = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;

  it('uses OpenGraph tags when the publisher answers 403', async () => {
    mocks.safeFetch.mockResolvedValue(
      page(
        `<title>Blocked</title><meta property="og:title" content="Queue grows again">
         <meta property="og:description" content="Deposits kept climbing.">`,
        403,
      ),
    );
    const { response, body } = await get({ url: URL_UNDER_TEST });
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      title: 'Queue grows again',
      description: 'Deposits kept climbing.',
      content: 'Deposits kept climbing.',
      source: 'news.example.com',
      extractionMode: 'metadata_fallback',
    });
    expect(body.contentWarning).toMatch(/refused automated access/);
  });

  it('reads JSON-LD, inside @graph and with raw line breaks, from a JavaScript shell', async () => {
    const data = {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebSite', name: 'Example' },
        {
          '@type': ['NewsArticle'],
          headline: 'Queue grows again',
          articleBody: `@@${STORY}`,
          author: [{ '@type': 'Person', name: 'Ada Writer' }],
          datePublished: '2026-12-27T10:00:00+02:00',
          publisher: { '@type': 'Organization', name: 'Example News' },
        },
      ],
    };
    mocks.safeFetch.mockResolvedValue(
      page(`<html><head><title>App</title>${jsonLd(data).replace('@@', '\n')}</head><body><div id="root"></div></body></html>`),
    );
    const { response, body } = await get({ url: URL_UNDER_TEST });
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      title: 'Queue grows again',
      source: 'Example News',
      author: 'Ada Writer',
      pubDate: '2026-12-27T08:00:00.000Z',
      extractionMode: 'metadata_fallback',
      sourceWords: STORY_WORDS,
    });
    expect(body.content).toMatch(/^Validators queued/);
    expect(body.contentWarning).toMatch(/JavaScript/);
  });
});

describe('feed fallback', () => {
  it('uses the feed entry when a bot check replaces the page', async () => {
    feeds({ ...FEED_ITEM, link: 'https://news.example.com/another-long-article-path' }, FEED_ITEM);
    mocks.safeFetch.mockResolvedValue(page('<title>Vercel Security Checkpoint</title>', 429));
    const { response, body } = await get({ url: URL_UNDER_TEST });
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      title: FEED_ITEM.title,
      source: 'Example News',
      pubDate: FEED_ITEM.pubDate,
      content: 'The entry queue reached a new high & keeps growing.',
      extractionMode: 'rss_fallback',
    });
    expect(body.contentWarning).toMatch(/rate-limiting/);
  });

  it("asks only the site's own feeds when nothing is cached", async () => {
    mocks.getSourceCatalog.mockReturnValue([
      { key: 'other', url: 'https://other.test/feed', enabled: true },
      { key: 'example', url: 'https://rss.example.com/feed', enabled: true },
      { key: 'dead', url: 'https://example.com/old-feed', enabled: false },
    ]);
    mocks.getLatestNews.mockResolvedValue({ articles: [FEED_ITEM] });
    mocks.safeFetch.mockRejectedValue(new TypeError('fetch failed'));
    const { body } = await get({ url: URL_UNDER_TEST });
    expect(body.extractionMode).toBe('rss_fallback');
    expect(mocks.getLatestNews.mock.calls.map(([, source]) => source)).toEqual(['example']);
  });

  it('does not mistake one page of a site for another', async () => {
    feeds({ ...FEED_ITEM, link: 'https://video.example.com/watch?v=one' });
    mocks.safeFetch.mockResolvedValue(page('', 403));
    const { response } = await get({ url: 'https://video.example.com/watch?v=two' });
    expect(response.status).toBe(502);
  });

  it('finds an article by its slug', async () => {
    feeds(FEED_ITEM);
    mocks.safeFetch.mockResolvedValue(page('', 503));
    const { response, body } = await get({ slug: generateArticleSlug(FEED_ITEM.title, FEED_ITEM.pubDate) });
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ url: FEED_ITEM.link, extractionMode: 'rss_fallback' });
  });
});

describe('errors', () => {
  it.each([{}, { url: '  ' }, { title: 'only a title' }])('answers 400 without id, slug or url: %j', async (params) => {
    const { response, body } = await get(params as Record<string, string>);
    expect(response.status).toBe(400);
    expect(body).toEqual({ error: 'Provide one of id, slug or url', code: 'MISSING_PARAMETER' });
    expect(mocks.safeFetch).not.toHaveBeenCalled();
  });

  it('answers 400 for a malformed url', async () => {
    const { response, body } = await get({ url: 'not a url' });
    expect(response.status).toBe(400);
    expect(body.code).toBe('INVALID_URL');
  });

  it.each([
    ['thrown directly', new UnsafeUrlError('private')],
    ['wrapped by fetch', new TypeError('fetch failed', { cause: new UnsafeUrlError('private') })],
  ])('answers 400 for a private address (%s) and never falls back', async (_name, error) => {
    feeds({ ...FEED_ITEM, link: 'http://169.254.169.254/latest/meta-data' });
    mocks.safeFetch.mockRejectedValue(error);
    const { response, body } = await get({ url: 'http://169.254.169.254/latest/meta-data' });
    expect(response.status).toBe(400);
    expect(body.code).toBe('UNSAFE_URL');
  });

  it('answers 404 for an unknown id', async () => {
    const { response, body } = await get({ id: '0123456789abcdef' });
    expect(response.status).toBe(404);
    expect(body.code).toBe('ARTICLE_NOT_FOUND');
  });

  it.each([
    [403, 502, 'UPSTREAM_BLOCKED'],
    [429, 502, 'UPSTREAM_RATE_LIMITED'],
    [500, 502, 'UPSTREAM_ERROR'],
    [404, 422, 'UPSTREAM_NOT_FOUND'],
  ])('describes an upstream %i as %i %s', async (upstreamStatus, status, code) => {
    mocks.safeFetch.mockResolvedValue(page('<title>Just a moment...</title>', upstreamStatus));
    const { response, body } = await get({ url: URL_UNDER_TEST });
    expect(response.status).toBe(status);
    expect(body).toEqual({ error: expect.any(String), code, url: URL_UNDER_TEST, upstreamStatus });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('retry-after')).toBe(upstreamStatus === 429 ? '60' : null);
  });

  it('answers 422 for a host that does not exist, a file, and an empty page', async () => {
    mocks.safeFetch.mockRejectedValueOnce(Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' }));
    expect((await get({ url: URL_UNDER_TEST })).body.code).toBe('HOST_NOT_FOUND');
    mocks.safeFetch.mockResolvedValueOnce(page('%PDF', 200, { 'content-type': 'application/pdf' }));
    expect((await get({ url: URL_UNDER_TEST })).body.code).toBe('UNSUPPORTED_CONTENT_TYPE');
    mocks.safeFetch.mockResolvedValueOnce(page('<div id="root"></div>'));
    const { response, body } = await get({ url: URL_UNDER_TEST });
    expect(response.status).toBe(422);
    expect(body.code).toBe('NO_ARTICLE_CONTENT');
  });

  it('gives up on a publisher that never answers', async () => {
    vi.useFakeTimers();
    mocks.safeFetch.mockReturnValue(new Promise(() => undefined));
    const pending = get({ url: URL_UNDER_TEST });
    await vi.advanceTimersByTimeAsync(9_000);
    const { response, body } = await pending;
    expect(response.status).toBe(502);
    expect(body.code).toBe('UPSTREAM_TIMEOUT');
  });
});

describe('AI summary deadline', () => {
  const summary = JSON.stringify({ summary: 'More operators are waiting to join.', sentiment: 'bullish' });

  beforeEach(() => {
    vi.useFakeTimers();
    mocks.aiConfig.mockReturnValue({ provider: 'test' });
    mocks.safeFetch.mockImplementation(async () => page(`<article><p>${STORY}</p></article>`));
    mocks.aiComplete.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(summary), 20_000)));
  });

  it('answers an API client within 7 s, then serves the summary that finished late', async () => {
    const first = get({ url: URL_UNDER_TEST });
    await vi.advanceTimersByTimeAsync(7_100);
    const { response, body } = await first;
    expect(body).toMatchObject({ aiSummary: false, summaryPending: true, extractionMode: 'full' });
    expect(response.headers.get('cache-control')).toBe('public, s-maxage=30');
    expect(mocks.after).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(15_000);
    const second = await get({ url: URL_UNDER_TEST });
    expect(second.body).toMatchObject({ aiSummary: true, summary: 'More operators are waiting to join.' });
    expect(second.body.summaryPending).toBeUndefined();
    expect(mocks.aiComplete).toHaveBeenCalledOnce();
  });

  it('waits longer for the article page, which sends the title', async () => {
    const pending = get({ url: URL_UNDER_TEST, title: 'Queue grows again', source: 'Example' });
    await vi.advanceTimersByTimeAsync(20_100);
    expect((await pending).body.aiSummary).toBe(true);
  });

  it('does not spend AI on a teaser', async () => {
    mocks.safeFetch.mockResolvedValue(
      page('<meta property="og:title" content="T"><meta property="og:description" content="Short.">', 403),
    );
    expect((await get({ url: URL_UNDER_TEST })).response.status).toBe(200);
    expect(mocks.aiComplete).not.toHaveBeenCalled();
  });
});
