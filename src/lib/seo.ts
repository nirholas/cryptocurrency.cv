/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * SEO Utilities
 * Helper functions for generating optimized metadata
 */

import type { Metadata } from 'next';
import { getAlternateLanguages, localizedUrl } from '@/components/AlternateLinks';

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://cryptocurrency.cv';

interface SEOConfig {
  title: string;
  description: string;
  path?: string;
  locale?: string;
  image?: string;
  type?: 'website' | 'article';
  publishedTime?: string;
  modifiedTime?: string;
  authors?: string[];
  tags?: string[];
  noindex?: boolean;
}

const MAX_DESCRIPTION_LENGTH = 160;

/**
 * Keep a meta description within 160 characters, cutting at a word boundary so it
 * never ends mid-word in a search snippet.
 */
export function truncateDescription(description: string): string {
  if (description.length <= MAX_DESCRIPTION_LENGTH) return description;
  const room = MAX_DESCRIPTION_LENGTH - 3;
  const cut = description.slice(0, room + 1);
  const lastSpace = cut.lastIndexOf(' ');
  const body = lastSpace > 0 ? cut.slice(0, lastSpace) : description.slice(0, room);
  return `${body.replace(/[\s,;:.\-]+$/, '')}...`;
}

/**
 * Generate comprehensive metadata for any page
 * Includes Open Graph, Twitter Cards, and proper alternates
 */
export function generateSEOMetadata({
  title,
  description,
  path = '',
  locale = 'en',
  image = '/og-image.png',
  type = 'website',
  publishedTime,
  modifiedTime,
  authors = ['Crypto Vision'],
  tags = [],
  noindex = false,
}: SEOConfig): Metadata {
  const url = localizedUrl(locale, path);
  const imageUrl = image.startsWith('http') ? image : `${BASE_URL}${image}`;
  
  const truncatedDescription = truncateDescription(description);

  return {
    title,
    description: truncatedDescription,
    keywords: tags.length > 0 ? tags : undefined,
    authors: authors.map(name => ({ name })),
    alternates: {
      canonical: url,
      languages: getAlternateLanguages(path).languages,
    },
    openGraph: {
      title,
      description: truncatedDescription,
      url,
      siteName: 'Crypto Vision',
      type,
      locale: locale.replace('-', '_'),
      images: [
        {
          url: imageUrl,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
      ...(type === 'article' && {
        publishedTime,
        modifiedTime,
        authors,
        tags,
      }),
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description: truncatedDescription,
      images: [imageUrl],
      site: '@nichxbt',
      creator: '@nichxbt',
    },
    robots: noindex ? {
      index: false,
      follow: false,
    } : {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  };
}

/**
 * Generate article-specific metadata with enhanced schema
 */
export function generateArticleMetadata({
  title,
  description,
  slug,
  locale = 'en',
  image,
  publishedTime,
  modifiedTime,
  author,
  category,
  tags = [],
}: {
  title: string;
  description: string;
  slug: string;
  locale?: string;
  image?: string;
  publishedTime: string;
  modifiedTime?: string;
  author?: string;
  category?: string;
  tags?: string[];
}): Metadata {
  // Build dynamic OG image URL when no explicit image is provided
  const dynamicImage = image || (() => {
    const ogParams = new URLSearchParams({ title });
    if (category) ogParams.set('tags', category);
    if (tags.length > 0) ogParams.set('tags', [...tags, category].filter(Boolean).slice(0, 3).join(','));
    return `${BASE_URL}/api/og?${ogParams.toString()}`;
  })();

  return generateSEOMetadata({
    title,
    description,
    path: `/article/${slug}`,
    locale,
    image: dynamicImage,
    type: 'article',
    publishedTime,
    modifiedTime: modifiedTime || publishedTime,
    authors: author ? [author] : ['Crypto Vision'],
    tags: [...tags, category].filter(Boolean) as string[],
  });
}

/**
 * Metadata for an article URL that resolves to no article. The page answers 404, and
 * this keeps the URL out of the index and off any canonical or hreflang cluster.
 */
export function articleNotFoundMetadata(): Metadata {
  return {
    title: 'Article not found',
    description: 'The requested article could not be found.',
    robots: { index: false, follow: false },
  };
}

/**
 * Generate coin page metadata with dynamic OG image
 */
export function generateCoinMetadata({
  id,
  name,
  symbol,
  locale = 'en',
  price,
  priceChange,
}: {
  /** URL id the page is served at (the CoinGecko id); the canonical must match it */
  id: string;
  name: string;
  symbol: string;
  locale?: string;
  price?: number;
  priceChange?: number;
}): Metadata {
  // Cents for anything worth a dollar or more ("$49,409.57", not "$49,409.569"), and
  // enough significant digits for sub-dollar tokens ("$0.00001234").
  const formattedPrice = price
    ? price.toLocaleString(
        'en-US',
        price >= 1 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 4 },
      )
    : '';
  const priceStr = price ? ` - $${formattedPrice}` : '';
  const changeStr = priceChange 
    ? ` (${priceChange >= 0 ? '+' : ''}${priceChange.toFixed(2)}%)`
    : '';
  
  // Dynamic OG image for coin pages
  const ogParams = new URLSearchParams({
    name,
    symbol,
    ...(price ? { price: `$${formattedPrice}` } : {}),
    ...(priceChange != null ? { change: priceChange.toFixed(2) } : {}),
  });
  const dynamicImage = `${BASE_URL}/api/og/coin?${ogParams.toString()}`;
  
  return generateSEOMetadata({
    title: `${name} (${symbol.toUpperCase()}) Price${priceStr}${changeStr}`,
    description: `Get the latest ${name} (${symbol.toUpperCase()}) price, news, charts, and market data. Real-time updates from Crypto Vision.`,
    path: `/coin/${encodeURIComponent(id)}`,
    locale,
    image: dynamicImage,
    tags: [name, symbol, 'cryptocurrency', 'crypto', 'price', 'news', 'market data'],
  });
}

/**
 * Generate category page metadata
 */
export function generateCategoryMetadata({
  slug,
  category,
  description,
  locale = 'en',
  articleCount,
}: {
  /** URL slug the page is served at; the canonical must match it */
  slug: string;
  category: string;
  description: string;
  locale?: string;
  articleCount?: number;
}): Metadata {
  const countStr = articleCount ? ` - ${articleCount} articles` : '';
  
  return generateSEOMetadata({
    title: `${category} Crypto News${countStr}`,
    description: description || `Latest ${category} cryptocurrency news and updates. Stay informed with Crypto Vision.`,
    path: `/category/${encodeURIComponent(slug)}`,
    locale,
    tags: [category, 'cryptocurrency', 'crypto news', 'blockchain'],
  });
}

/**
 * Clean and optimize title for SEO
 * - Removes excess whitespace
 * - Truncates to optimal length (50-60 chars)
 * - Ensures brand suffix
 */
export function optimizeTitle(title: string, includeBrand = true): string {
  const cleaned = title.trim().replace(/\s+/g, ' ');
  const brand = ' | Crypto Vision';
  const maxLength = includeBrand ? 60 - brand.length : 60;
  
  if (cleaned.length <= maxLength) {
    return includeBrand ? cleaned + brand : cleaned;
  }
  
  // Truncate at word boundary
  const truncated = cleaned.slice(0, maxLength).replace(/\s+\S*$/, '');
  return includeBrand ? truncated + '...' + brand : truncated + '...';
}

/**
 * Clean and optimize description for SEO
 * - Removes HTML tags
 * - Truncates to optimal length (150-160 chars)
 */
export function optimizeDescription(description: string): string {
  // Remove HTML tags (repeat until stable so nested fragments such as
  // "<<b>script>" cannot leave a tag behind)
  let stripped = description;
  let previous: string;
  do {
    previous = stripped;
    stripped = stripped.replace(/<[^>]*>/g, '');
  } while (stripped !== previous);
  const cleaned = stripped
    .replace(/\s+/g, ' ')
    .trim();
  
  if (cleaned.length <= 160) {
    return cleaned;
  }
  
  // Truncate at word boundary, ending with a period if possible
  const truncated = cleaned.slice(0, 157);
  const lastPeriod = truncated.lastIndexOf('.');
  
  if (lastPeriod > 100) {
    return truncated.slice(0, lastPeriod + 1);
  }
  
  return truncated.replace(/\s+\S*$/, '') + '...';
}
