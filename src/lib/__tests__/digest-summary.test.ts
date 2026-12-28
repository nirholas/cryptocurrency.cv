import { describe, expect, it } from 'vitest';
import { headlineDigest } from '@/lib/digest-summary';

const article = (title: string, description = '') => ({
  title,
  description,
  source: 'Example',
  link: 'https://example.com/a',
  pubDate: '2026-12-28T00:00:00Z',
});

const articles = [
  article('SEC approves Bitcoin ETF rule', 'The SEC approved the rule on Monday.'),
  article('Bitcoin rallies after SEC approval'),
  article('DeFi protocol loses $10M in exploit', 'Attackers drained the pool.'),
] as Parameters<typeof headlineDigest>[0];

describe('headlineDigest', () => {
  it('only uses headlines it was given', () => {
    const digest = headlineDigest(articles);
    const titles = articles.map((a) => a.title);
    expect(titles).toContain(digest.headline);
    for (const section of digest.sections) for (const title of section.articles) expect(titles).toContain(title);
    for (const { title } of digest.mustRead) expect(titles).toContain(title);
    expect(digest.marketSentiment.reasoning).toContain('Of 3 headlines');
  });

  it('counts the assets that were mentioned', () => {
    expect(headlineDigest(articles).tickers[0]).toMatchObject({ symbol: 'BTC', mentions: 2 });
  });

  it('leaves the sections out of a brief', () => {
    expect(headlineDigest(articles, 'brief').sections).toEqual([]);
  });

  it('copes with one headline that fits no theme', () => {
    const digest = headlineDigest([article('Quiet day')] as typeof articles);
    expect(digest).toMatchObject({ headline: 'Quiet day', tldr: 'Quiet day' });
  });
});
