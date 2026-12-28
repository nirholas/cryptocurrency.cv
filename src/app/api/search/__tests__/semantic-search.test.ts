/**
 * @vitest-environment node
 *
 * GET /api/search: local semantic ranking without an embedding key, blending
 * with stored embeddings, and the relaxed keyword match.
 */
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getLatestNews: vi.fn(),
  searchNews: vi.fn(),
  isDbAvailable: vi.fn(),
  pgFullTextSearch: vi.fn(),
  kv: { scan: vi.fn(), mget: vi.fn(), get: vi.fn(), set: vi.fn() },
}));

vi.mock('@/lib/crypto-news', () => ({ getLatestNews: mocks.getLatestNews, searchNews: mocks.searchNews }));
vi.mock('@/lib/db/queries', () => ({
  isDbAvailable: mocks.isDbAvailable,
  pgFullTextSearch: mocks.pgFullTextSearch,
}));
vi.mock('@vercel/kv', () => ({ kv: mocks.kv }));

let sequence = 0;
function article(title: string, description = '') {
  sequence += 1;
  return {
    title,
    description,
    link: `https://news.example.com/${sequence}`,
    pubDate: new Date(Date.UTC(2026, 11, 28) - sequence * 60_000).toISOString(),
    source: 'Example News',
    sourceKey: 'example',
    category: 'general',
    timeAgo: '',
  };
}

const PRICE = article('Bitcoin slips below $50,000 as traders cut risk', 'Futures open interest fell again.');
const LIDO = article('Lido validators see APY climb to 3.4%', 'Liquid staking rewards on ETH rose after the upgrade.');
const EXACT = article('Ethereum staking yields hit a two-year high', 'Validators earn more as activity rises.');
const ETHER = article('Ether whales move coins to exchanges', 'Large holders sent ETH to trading venues.');
const COURT = article('SEC drops lawsuit against exchange', 'The regulator ended its case.');
const NFT = article('Digital art auction draws record crowd', 'Collectors gathered in London.');
const ARTICLES = [PRICE, LIDO, ETHER, COURT, NFT, EXACT];

async function search(params: Record<string, string>) {
  const { GET } = await import('../route');
  const response = await GET(new NextRequest(`http://localhost/api/search?${new URLSearchParams(params)}`));
  return { response, body: await response.json() };
}

const titles = (body: { articles: Array<{ title: string }> }) => body.articles.map(({ title }) => title);

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  mocks.isDbAvailable.mockReturnValue(false);
  mocks.getLatestNews.mockResolvedValue({ articles: ARTICLES, totalCount: ARTICLES.length, sources: [], fetchedAt: '' });
  mocks.searchNews.mockResolvedValue({ articles: [], totalCount: 0, sources: [], fetchedAt: '' });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('semantic=true without an embedding key', () => {
  it('ranks relevant articles by meaning', async () => {
    const { response, body } = await search({ q: 'ethereum staking yields', semantic: 'true', limit: '3' });
    expect(response.status).toBe(200);
    expect(body.search_type).toBe('semantic');
    // LIDO's title shares no word with the query, and "yields" and "ethereum"
    // appear nowhere in it. ETHER is about one query word of three: too weak.
    expect(titles(body)).toEqual([EXACT.title, LIDO.title]);
    const scores = body.articles.map((a: { relevanceScore: number }) => a.relevanceScore);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    for (const score of scores) {
      expect(score).toBeGreaterThan(0);
      expect(score).toBeLessThanOrEqual(1);
    }
    expect(body.totalCount).toBe(2);
    expect(mocks.kv.scan).not.toHaveBeenCalled();
  });

  it('matches concepts that share no word with the query', async () => {
    const { body } = await search({ q: 'regulation', semantic: 'true' });
    expect(titles(body)).toEqual([COURT.title]);
  });

  it('puts an article about most of the query above one about its rarest word', async () => {
    const generic = article('Selected yields and key metrics: week 50', 'Yields across our pools.');
    const onTopic = article(
      'Ethereum price holds as ETH waits to leave staking',
      'Large holders kept their coins while the exit queue grew and trading volume stayed low through the holidays.',
    );
    const filler = Array.from({ length: 20 }, (_, i) => article(`Ethereum developers discuss upgrade ${i}`));
    mocks.getLatestNews.mockResolvedValue({ articles: [generic, ...filler, onTopic] });
    const { body } = await search({ q: 'ethereum staking yields', semantic: 'true' });
    expect(titles(body)[0]).toBe(onTopic.title);
  });

  it('gives the same answer every time', async () => {
    const run = async () => (await search({ q: 'ethereum staking yields', semantic: 'true' })).body.articles;
    expect(await run()).toEqual(await run());
  });

  it('returns nothing for a query about nothing in the news', async () => {
    const { body } = await search({ q: 'zzqx plover', semantic: 'true' });
    expect(body).toMatchObject({ articles: [], totalCount: 0, search_type: 'semantic' });
  });

  it('asks the database when the current feeds have nothing', async () => {
    mocks.isDbAvailable.mockReturnValue(true);
    mocks.pgFullTextSearch.mockResolvedValue({
      total: 1,
      results: [{ title: 'Old story', link: 'https://news.example.com/old', firstSeen: new Date(0), source: 'Example News' }],
    });
    const { body } = await search({ q: 'zzqx plover', semantic: 'true' });
    expect(body).toMatchObject({ search_type: 'fulltext', totalCount: 1 });
  });
});

describe('semantic=true with stored embeddings', () => {
  beforeEach(() => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: [{ embedding: [1, 0] }] })));
    mocks.kv.get.mockResolvedValue(null);
  });

  it('blends them with the local ranking', async () => {
    const stored = (title: string, url: string, embedding: number[]) => ({ title, url, embedding, date: '2026-01-02', tags: ['x'] });
    mocks.kv.scan.mockResolvedValue([0, ['article_emb:1', 'article_emb:2', 'article_emb:3']]);
    mocks.kv.mget.mockResolvedValue([
      stored(EXACT.title, EXACT.link, [1, 0]),
      stored('Older staking explainer', 'https://news.example.com/older', [0.9, 0.1]),
      stored('Unrelated', 'https://news.example.com/unrelated', [0, 1]),
    ]);
    const { body } = await search({ q: 'ethereum staking yields', semantic: 'true' });
    expect(body.search_type).toBe('hybrid');
    expect(titles(body).slice(0, 2)).toEqual([EXACT.title, 'Older staking explainer']);
    expect(titles(body)).toContain(LIDO.title);
    expect(titles(body)).not.toContain('Unrelated');
    expect(new Set(body.articles.map((a: { link: string }) => a.link)).size).toBe(body.articles.length);
  });

  it('uses the local ranking alone when the store fails', async () => {
    mocks.kv.scan.mockRejectedValue(new Error('no KV'));
    const { response, body } = await search({ q: 'ethereum staking yields', semantic: 'true' });
    expect(response.status).toBe(200);
    expect(body.search_type).toBe('semantic');
    expect(titles(body)[0]).toBe(EXACT.title);
  });
});

describe('keyword search', () => {
  it('returns exact matches untouched', async () => {
    mocks.searchNews.mockResolvedValue({ articles: [PRICE], totalCount: 1, sources: ['Example News'], fetchedAt: '' });
    const { body } = await search({ q: 'bitcoin slips' });
    expect(body).toMatchObject({ search_type: 'keyword', match: 'exact', totalCount: 1, articles: [{ title: PRICE.title }] });
    expect(mocks.getLatestNews).not.toHaveBeenCalled();
  });

  it('relaxes a multi-word query that has no exact match', async () => {
    const { body } = await search({ q: 'yields for ethereum staking' });
    expect(body).toMatchObject({ search_type: 'keyword', match: 'relaxed' });
    expect(titles(body)[0]).toBe(EXACT.title);
    // One word of three, in the description only, is not enough.
    expect(titles(body)).toEqual([EXACT.title]);
  });

  it('does not relax a single word', async () => {
    const { body } = await search({ q: 'staking' });
    expect(body).toMatchObject({ articles: [], totalCount: 0, match: 'exact' });
    expect(mocks.getLatestNews).not.toHaveBeenCalled();
  });

  it('answers 400 without a query and 500 when the feeds fail', async () => {
    expect((await search({})).response.status).toBe(400);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.searchNews.mockRejectedValue(new Error('feeds down'));
    expect((await search({ q: 'bitcoin' })).response.status).toBe(500);
  });
});
