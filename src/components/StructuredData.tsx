/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 */

import { serializeJsonLd } from '@/lib/json-ld';
import { NonceScript } from './NonceScript';

export function WebsiteStructuredData() {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'Crypto Vision',
    alternateName: ['CV', 'Crypto Vision News', 'cryptocurrency.cv'],
    url: 'https://cryptocurrency.cv',
    potentialAction: {
      '@type': 'SearchAction',
      target: 'https://cryptocurrency.cv/search?q={search_term_string}',
      'query-input': 'required name=search_term_string',
    },
  };
  return (
    <NonceScript
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}

export function OrganizationStructuredData() {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'Crypto Vision',
    url: 'https://cryptocurrency.cv',
    logo: 'https://cryptocurrency.cv/icons/icon-512x512.png',
    sameAs: ['https://github.com/nirholas/cryptocurrency.cv', 'https://x.com/nichxbt'],
    contactPoint: {
      '@type': 'ContactPoint',
      email: 'support@cryptocurrency.cv',
      contactType: 'customer support',
    },
  };
  return (
    <NonceScript
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}

export function NewsListStructuredData({
  articles,
}: {
  articles: {
    title: string;
    link: string;
    pubDate: string;
    description?: string;
    imageUrl?: string;
  }[];
}) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    itemListElement: articles.slice(0, 10).map((a, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      item: {
        '@type': 'NewsArticle',
        headline: a.title,
        url: a.link,
        datePublished: a.pubDate,
        ...(a.description ? { description: a.description } : {}),
        ...(a.imageUrl ? { image: a.imageUrl } : {}),
      },
    })),
  };
  return (
    <NonceScript
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}

/**
 * Breadcrumb structured data for rich breadcrumb results in search
 */
export function BreadcrumbStructuredData({ items }: { items: { name: string; url: string }[] }) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: item.url,
    })),
  };
  return (
    <NonceScript
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}

/**
 * FAQ structured data for FAQ pages (pricing, about, etc.)
 */
export function FAQStructuredData({
  questions,
}: {
  questions: { question: string; answer: string }[];
}) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: questions.map((q) => ({
      '@type': 'Question',
      name: q.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: q.answer,
      },
    })),
  };
  return (
    <NonceScript
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}

/**
 * NewsArticle structured data for individual article pages
 */
export function ArticleStructuredData({
  headline,
  description,
  url,
  image,
  datePublished,
  dateModified,
  author,
  publisher,
  section,
  keywords,
  inLanguage = 'en',
}: {
  headline: string;
  description: string;
  url: string;
  image?: string;
  datePublished: string;
  dateModified?: string;
  author?: string;
  publisher?: string;
  section?: string;
  keywords?: string[];
  inLanguage?: string;
}) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline,
    description,
    url,
    inLanguage,
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': url,
    },
    isPartOf: {
      '@type': 'WebSite',
      name: 'Crypto Vision',
      url: 'https://cryptocurrency.cv',
    },
    ...(image ? { image: [image] } : {}),
    datePublished,
    dateModified: dateModified || datePublished,
    author: {
      '@type': 'Organization',
      name: author || 'Crypto Vision',
      url: author === 'Crypto Vision' || !author ? 'https://cryptocurrency.cv' : undefined,
    },
    publisher: {
      '@type': 'Organization',
      name: publisher || 'Crypto Vision',
      url: 'https://cryptocurrency.cv',
      logo: {
        '@type': 'ImageObject',
        url: 'https://cryptocurrency.cv/icons/icon-512x512.png',
        width: 512,
        height: 512,
      },
    },
    ...(section ? { articleSection: section } : {}),
    ...(keywords && keywords.length > 0 ? { keywords: keywords.join(', ') } : {}),
  };
  return (
    <NonceScript
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}

/**
 * CollectionPage structured data for category/tag listing pages
 */
export function CollectionPageStructuredData({
  name,
  description,
  url,
  articles,
}: {
  name: string;
  description: string;
  url: string;
  articles: { title: string; url: string; datePublished?: string; image?: string }[];
}) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name,
    description,
    url,
    isPartOf: {
      '@type': 'WebSite',
      name: 'Crypto Vision',
      url: 'https://cryptocurrency.cv',
    },
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: articles.slice(0, 10).map((article, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: article.url,
        item: {
          '@type': 'NewsArticle',
          headline: article.title,
          url: article.url,
          ...(article.datePublished ? { datePublished: article.datePublished } : {}),
          ...(article.image ? { image: article.image } : {}),
        },
      })),
    },
  };
  return (
    <NonceScript
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}

/**
 * SoftwareApplication structured data for the API product. Every claim here is
 * checkable: the source count comes from /api/sources, the free tier and its limits
 * from src/middleware/config.ts, the SDK languages from sdk/, the tool surface from mcp/.
 */
export function SoftwareApplicationStructuredData() {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Crypto Vision News API',
    alternateName: 'Free Crypto News API',
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Any',
    description:
      'Free cryptocurrency news API: REST JSON, RSS and Atom feeds, search, sentiment and an MCP server over 300+ news sources. Anonymous use needs no API key.',
    url: 'https://cryptocurrency.cv/developers',
    documentation: 'https://cryptocurrency.cv/api-reference',
    codeRepository: 'https://github.com/nirholas/cryptocurrency.cv',
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
      description: 'Free anonymous tier with fair-use rate limits',
    },
    creator: {
      '@type': 'Organization',
      name: 'Crypto Vision',
      url: 'https://cryptocurrency.cv',
    },
    featureList: [
      'JSON REST API',
      'RSS and Atom feeds',
      'Server-Sent Events stream',
      'Historical news archive',
      'Sentiment analysis',
      'MCP server for AI agents',
      'SDKs for Python, TypeScript, Go, React, PHP and more',
    ],
  };
  return (
    <NonceScript
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}
