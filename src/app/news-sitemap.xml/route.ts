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
 * Google News Sitemap Generator
 * 
 * Generates a news-specific sitemap for Google News indexing
 * @see https://developers.google.com/search/docs/specialty/google-news-sitemap
 */

import { NextResponse } from 'next/server';
import { getHomepageNews } from '@/lib/crypto-news';
import { generateArticleSlug } from '@/lib/archive-v2';
import { INDEXABLE_LOCALES } from '@/i18n/config';

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://cryptocurrency.cv';

/**
 * next-intl runs with localePrefix 'as-needed', so the default locale lives at the bare
 * path and `/en/...` only 307-redirects there. Emit the URL Google will actually land on.
 */
function localizedArticleUrl(locale: string, articleSlug: string): string {
  return locale === 'en'
    ? `${BASE_URL}/article/${articleSlug}`
    : `${BASE_URL}/${locale}/article/${articleSlug}`;
}

// Only locales that are genuinely translated are listed: article bodies are English, and a
// /de/article/... URL tagged <news:language>de</news:language> would misstate the language
// to Google News. Untranslated locale URLs are served noindex (src/middleware/intl.ts).
const locales: readonly string[] = INDEXABLE_LOCALES;

// Language codes for Google News (ISO 639-1)
const googleNewsLangMap: Record<string, string> = {
  'en': 'en',
  'es': 'es',
  'fr': 'fr',
  'de': 'de',
  'ja': 'ja',
  'ko': 'ko',
  'zh-CN': 'zh-cn',
  'zh-TW': 'zh-tw',
  'pt': 'pt',
  'ru': 'ru',
  'ar': 'ar',
  'it': 'it',
  'nl': 'nl',
  'pl': 'pl',
  'tr': 'tr',
};

export async function GET() {
  try {
    // Google News only cares about articles from the last 2 days. Draw from the
    // homepage feeds: they are the pool the article page resolves slugs against, so
    // every URL listed here renders an article instead of "Article not found".
    const { latest } = await getHomepageNews({ latestLimit: 50 });
    const articles = latest.articles;
    
    // Filter to articles from last 48 hours
    const now = new Date();
    const twoDaysAgo = new Date(now.getTime() - 48 * 60 * 60 * 1000);
    
    const recentArticles = articles.filter(article => {
      const pubDate = new Date(article.pubDate);
      return pubDate >= twoDaysAgo;
    });

    // Build XML sitemap
    let xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
`;

    for (const article of recentArticles) {
      const articleSlug = generateArticleSlug(article.title, article.pubDate);
      const pubDate = new Date(article.pubDate);
      
      // Skip if invalid date
      if (isNaN(pubDate.getTime())) continue;
      
      // Format date for Google News (YYYY-MM-DDTHH:MM:SS+00:00)
      const formattedDate = pubDate.toISOString();
      
      // Extract keywords from title (simple extraction)
      const keywords = extractKeywords(article.title);
      
      // Add entry for each locale
      for (const locale of locales) {
        const lang = googleNewsLangMap[locale] || 'en';
        const url = localizedArticleUrl(locale, articleSlug);
        
        xml += `  <url>
    <loc>${escapeXml(url)}</loc>
    <news:news>
      <news:publication>
        <news:name>Crypto Vision News</news:name>
        <news:language>${lang}</news:language>
      </news:publication>
      <news:publication_date>${formattedDate}</news:publication_date>
      <news:title>${escapeXml(article.title)}</news:title>
      ${keywords.length > 0 ? `<news:keywords>${escapeXml(keywords.join(', '))}</news:keywords>` : ''}
    </news:news>
${article.imageUrl ? `    <image:image>
      <image:loc>${escapeXml(article.imageUrl)}</image:loc>
      <image:title>${escapeXml(article.title)}</image:title>
    </image:image>
` : ''}`;
        
        // Add hreflang alternates (pointless for a single-language site)
        for (const altLocale of locales.length > 1 ? locales : []) {
          const altUrl = localizedArticleUrl(altLocale, articleSlug);
          const altLang = googleNewsLangMap[altLocale] || 'en';
          xml += `    <xhtml:link rel="alternate" hreflang="${altLang}" href="${escapeXml(altUrl)}"/>
`;
        }
        
        xml += `  </url>
`;
      }
    }

    xml += `</urlset>`;

    return new NextResponse(xml, {
      headers: {
        'Content-Type': 'application/xml',
        'Cache-Control': 'public, max-age=300, s-maxage=300', // 5 minute cache
      },
    });
  } catch (error) {
    console.error('Error generating news sitemap:', error);
    return new NextResponse('Error generating sitemap', { status: 500 });
  }
}

/**
 * Extract relevant keywords from article title
 */
function extractKeywords(title: string): string[] {
  const cryptoTerms = [
    'bitcoin', 'btc', 'ethereum', 'eth', 'crypto', 'blockchain',
    'defi', 'nft', 'web3', 'solana', 'sol', 'xrp', 'ripple',
    'cardano', 'ada', 'dogecoin', 'doge', 'polygon', 'matic',
    'avalanche', 'avax', 'chainlink', 'link', 'uniswap', 'aave',
    'binance', 'coinbase', 'sec', 'regulation', 'etf', 'stablecoin',
    'usdt', 'usdc', 'tether', 'bull', 'bear', 'market', 'price',
    'trading', 'exchange', 'wallet', 'mining', 'staking', 'yield',
  ];
  
  const words = title.toLowerCase().split(/\s+/);
  const keywords: string[] = [];
  
  for (const word of words) {
    const cleaned = word.replace(/[^a-z0-9]/g, '');
    if (cryptoTerms.includes(cleaned) && !keywords.includes(cleaned)) {
      keywords.push(cleaned);
    }
  }
  
  return keywords.slice(0, 10); // Max 10 keywords
}

/**
 * Escape special XML characters
 */
function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
