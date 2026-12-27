/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Regression tests for the Google Search Console audit of 2026-12-27: canonicals that
 * pointed away from the URL being served, untranslated locales indexed as duplicates,
 * the /sources noindex rule that never fired, and the duplicate /tags/airdrop page.
 */

import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import { NextRequest, NextResponse } from 'next/server';
import { generateCoinMetadata, generateCategoryMetadata } from '@/lib/seo';
import { intl } from '@/middleware/intl';
import { redirects } from '@/middleware/redirects';
import { getTagBySlug } from '@/lib/tags';
import { INDEXABLE_LOCALES, TRANSLATED_LOCALES } from '@/i18n/config';
import type { MiddlewareContext } from '@/middleware/types';

// next-intl's ESM build imports 'next/server' without an extension, which vitest cannot
// resolve. The locale routing itself is next-intl's job; these tests cover the headers
// our handler adds on top, so a stand-in that mimics next-intl's 'as-needed' behaviour
// (a temporary redirect from /en/... to the unprefixed path) is enough.
vi.mock('next-intl/middleware', async () => {
  const { NextResponse: Res } = await import('next/server');
  return {
    default: () => (req: Request) => {
      const url = new URL(req.url);
      if (url.pathname === '/en' || url.pathname.startsWith('/en/')) {
        url.pathname = url.pathname.slice(3) || '/';
        return Res.redirect(url, 307);
      }
      return Res.next();
    },
  };
});

const require = createRequire(import.meta.url);
const generator = require('../../scripts/lib/translated-locales.js');
const SITE = 'https://cryptocurrency.cv';

function ctxFor(pathname: string): MiddlewareContext {
  return {
    request: new NextRequest(new URL(`https://cryptocurrency.cv${pathname}`)),
    requestId: 'req_test',
    startTime: Date.now(),
    pathname,
    isApiRoute: pathname.startsWith('/api/'),
    isEmbedRoute: false,
    isSperaxOS: false,
    speraxosKeyId: null,
    isTrustedOrigin: false,
    isApiClient: false,
    clientIp: '127.0.0.1',
    apiKeyTier: null,
    apiKeyId: null,
    headers: {},
  };
}

function robotsHeader(pathname: string): string | null {
  const res = intl(ctxFor(pathname));
  expect(res).toBeInstanceOf(NextResponse);
  return (res as NextResponse).headers.get('X-Robots-Tag');
}

describe('canonical URLs match the URL being served', () => {
  it('coin pages canonicalise to the coin id, not a slug of its display name', () => {
    const meta = generateCoinMetadata({ id: 'elrond-erd-2', name: 'MultiversX (Elrond)', symbol: 'egld' });
    expect(meta.alternates?.canonical).toBe(`${SITE}/coin/elrond-erd-2`);
  });

  it('category pages canonicalise to their slug, not a slug of their name', () => {
    const meta = generateCategoryMetadata({ slug: 'nft', category: 'NFTs', description: 'x' });
    expect(meta.alternates?.canonical).toBe(`${SITE}/category/nft`);
  });
});

describe('indexable locales', () => {
  it('always includes the default locale and only locales with a messages file', () => {
    expect(INDEXABLE_LOCALES).toContain('en');
    for (const locale of INDEXABLE_LOCALES) expect(TRANSLATED_LOCALES).toContain(locale);
  });

  it('requires real translation coverage, not just a messages file', () => {
    for (const locale of INDEXABLE_LOCALES) {
      if (locale === 'en') continue;
      expect(generator.translationCoverage(locale)).toBeGreaterThanOrEqual(generator.MIN_INDEXABLE_COVERAGE);
    }
    expect(generator.translationCoverage('en')).toBe(0);
  });

  it('matches what the generator computes from messages/ (regenerate if this fails)', () => {
    expect([...INDEXABLE_LOCALES]).toEqual(generator.readIndexableLocales());
  });
});

describe('X-Robots-Tag from the intl middleware', () => {
  it('noindexes /sources on the default locale too', () => {
    expect(robotsHeader('/sources')).toBe('noindex, nofollow');
    expect(robotsHeader('/de/sources')).toBe('noindex, nofollow');
  });

  it('does not treat the first letters of an unprefixed path as a locale', () => {
    // "/sol..." used to lose "/so" and "/sources" became "urces"
    expect(robotsHeader('/solana')).toBeNull();
    expect(robotsHeader('/markets')).toBeNull();
  });

  it('noindexes untranslated locale pages but keeps links followable', () => {
    const untranslated = TRANSLATED_LOCALES.find((l) => !(INDEXABLE_LOCALES as readonly string[]).includes(l));
    expect(untranslated).toBeDefined();
    expect(robotsHeader(`/${untranslated}/markets`)).toBe('noindex, follow');
  });

  it('leaves default-locale pages indexable', () => {
    expect(robotsHeader('/')).toBeNull();
    expect(robotsHeader('/coin/bitcoin')).toBeNull();
  });
});

describe('duplicate /tags/airdrop', () => {
  it('is gone from the tag list and redirects to /tags/airdrops', () => {
    expect(getTagBySlug('airdrop')).toBeFalsy();
    expect(getTagBySlug('airdrops')).toBeTruthy();
    for (const [from, to] of [
      ['/tags/airdrop', '/tags/airdrops'],
      ['/de/tags/airdrop/', '/de/tags/airdrops'],
    ]) {
      const res = redirects(ctxFor(from));
      expect(res).toBeInstanceOf(NextResponse);
      expect((res as NextResponse).status).toBe(308);
      expect(new URL((res as NextResponse).headers.get('location') ?? '').pathname).toBe(to);
    }
  });
});

describe('permanent redirect for /en/ URLs', () => {
  it('turns next-intl\'s 307 from /en/... into a 308 to the same place', () => {
    const res = intl(ctxFor('/en/opinion')) as NextResponse;
    expect(res.status).toBe(308);
    expect(new URL(res.headers.get('location') ?? '').pathname).toBe('/opinion');
    expect(res.headers.get('Content-Security-Policy')).toBeTruthy();
  });

  it('leaves non-redirect responses alone', () => {
    expect((intl(ctxFor('/opinion')) as NextResponse).status).toBe(200);
  });
});

describe('coin title price formatting', () => {
  const title = (price: number) =>
    String(generateCoinMetadata({ id: 'x', name: 'X', symbol: 'x', price }).title);

  it('shows cents for prices of a dollar or more', () => {
    expect(title(49409.569)).toContain('$49,409.57');
  });

  it('keeps significant digits for sub-dollar prices', () => {
    expect(title(0.000012345)).toContain('$0.00001235');
  });
});

describe('retired pages Google still shows', () => {
  it.each([
    ['/ai/debate', '/ask'],
    ['/af/ai/debate', '/af/ask'],
    ['/ai/oracle/', '/ask'],
    ['/kk/markets/gainers', '/kk/screener'],
  ])('%s redirects permanently to %s', (from, to) => {
    const res = redirects(ctxFor(from));
    expect(res).toBeInstanceOf(NextResponse);
    expect((res as NextResponse).status).toBe(308);
    expect(new URL((res as NextResponse).headers.get('location') ?? '').pathname).toBe(to);
  });

  it('leaves pages without a successor alone (they answer 404)', () => {
    for (const path of ['/orderbook', '/faq', '/ai', '/markets']) {
      expect(redirects(ctxFor(path))).not.toBeInstanceOf(NextResponse);
    }
  });
});
