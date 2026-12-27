/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Canonical, hreflang and og:url must name URLs that answer 200 without a redirect.
 * Production runs next-intl with localePrefix 'as-needed': the default locale lives at
 * the bare path and `/en/...` answers 307. Descriptions must never be cut mid-word.
 */

import { describe, it, expect } from 'vitest';
import {
  generateSEOMetadata,
  generateArticleMetadata,
  articleNotFoundMetadata,
  truncateDescription,
} from '@/lib/seo';
import { getAlternateLanguages } from '@/components/AlternateLinks';
import { INDEXABLE_LOCALES, isIndexableLocale } from '@/i18n/config';

const SITE = 'https://cryptocurrency.cv';

describe('generateSEOMetadata canonical URLs', () => {
  it('uses the bare path for the default locale', () => {
    const meta = generateSEOMetadata({ title: 'Developers', description: 'Docs.', path: '/developers', locale: 'en' });
    expect(meta.alternates?.canonical).toBe(`${SITE}/developers`);
    expect(meta.openGraph?.url).toBe(`${SITE}/developers`);
  });

  it('uses the bare site root for the default locale home page', () => {
    const meta = generateSEOMetadata({ title: 'Home', description: 'Home page.', locale: 'en' });
    expect(meta.alternates?.canonical).toBe(SITE);
    expect(meta.openGraph?.url).toBe(SITE);
  });

  it('keeps the locale prefix for other locales', () => {
    const meta = generateSEOMetadata({ title: 'Entwickler', description: 'Doku.', path: '/developers', locale: 'de' });
    expect(meta.alternates?.canonical).toBe(`${SITE}/de/developers`);
    expect(meta.openGraph?.url).toBe(`${SITE}/de/developers`);
  });

  it('gives article pages a bare canonical for the default locale', () => {
    const meta = generateArticleMetadata({
      title: 'Bitcoin moves',
      description: 'A short description.',
      slug: 'bitcoin-moves-abc123',
      publishedTime: '2026-12-01T00:00:00Z',
    });
    expect(meta.alternates?.canonical).toBe(`${SITE}/article/bitcoin-moves-abc123`);
  });
});

describe('hreflang alternates', () => {
  it('points x-default and en at the bare URL', () => {
    const { languages } = getAlternateLanguages('/developers');
    expect(languages['x-default']).toBe(`${SITE}/developers`);
    expect(languages.en).toBe(`${SITE}/developers`);
  });

  it('advertises exactly the indexable locales, prefixed unless default', () => {
    const { languages } = getAlternateLanguages('/developers');
    expect(Object.keys(languages).sort()).toEqual(['x-default', ...INDEXABLE_LOCALES].sort());
    for (const locale of INDEXABLE_LOCALES) {
      if (locale === 'en') continue;
      expect(languages[locale]).toBe(`${SITE}/${locale}/developers`);
    }
  });

  it('does not advertise untranslated locales as alternates', () => {
    const { languages } = getAlternateLanguages('/developers');
    for (const locale of Object.keys(languages)) {
      if (locale === 'x-default') continue;
      expect(isIndexableLocale(locale)).toBe(true);
    }
  });

  it('never advertises a /en/ URL', () => {
    const { languages } = getAlternateLanguages('');
    for (const url of Object.values(languages)) {
      expect(url.startsWith(`${SITE}/en/`) || url === `${SITE}/en`).toBe(false);
    }
    expect(languages['x-default']).toBe(SITE);
  });
});

describe('truncateDescription', () => {
  it('leaves a description of 160 characters or fewer untouched', () => {
    const text = 'a'.repeat(160);
    expect(truncateDescription(text)).toBe(text);
  });

  it('cuts at a word boundary and stays within 160 characters', () => {
    const text = 'Live cryptocurrency prices, breaking news, and market analysis. Free API endpoints, developer SDKs, embeddable widgets, and AI integrations. Bitcoin, Ethereum, DeFi and more.';
    const out = truncateDescription(text);
    expect(out.length).toBeLessThanOrEqual(160);
    expect(out.endsWith('...')).toBe(true);
    const body = out.slice(0, -3);
    expect(text.startsWith(body)).toBe(true);
    expect(text[body.length]).toMatch(/[\s,;:.-]/);
  });
});

describe('article metadata', () => {
  it('does not repeat the site name that the layout title template already appends', () => {
    const meta = generateArticleMetadata({
      title: 'Bitcoin moves',
      description: 'A short description.',
      slug: 'bitcoin-moves-abc123',
      publishedTime: '2026-12-01T00:00:00Z',
    });
    expect(meta.title).toBe('Bitcoin moves');
  });

  it('keeps a missing article out of the index', () => {
    const meta = articleNotFoundMetadata();
    expect(meta.robots).toEqual({ index: false, follow: false });
    expect(meta.alternates).toBeUndefined();
  });
});
