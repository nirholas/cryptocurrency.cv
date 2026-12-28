/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { type NextRequest, NextResponse } from 'next/server';
import { getLatestNews, type NewsArticle } from '@/lib/crypto-news';
import { intParam } from '@/lib/query-params';
import { readJsonBody } from '@/lib/json-body';
import { analyseProvenance, CORPUS_SIZE, isSyntheticPost, type Story } from '@/lib/provenance';

// Not edge: story clusters are cached in memory and Redis, which edge cannot share.
export const runtime = 'nodejs';

type SourceType =
  | 'official'
  | 'press-release'
  | 'social'
  | 'blog'
  | 'government'
  | 'media'
  | 'research';

type Confidence = 'high' | 'medium' | 'low';

/**
 * How an original source was identified:
 *  - `first-publisher`: this article is the earliest report of a multi-outlet story
 *  - `cluster`: another outlet published the same story first
 *  - `citation`: the text credits the source ("according to", "told", "via")
 *  - `primary-link`: the article is hosted by the source itself
 *  - `statement`: the text reports what the source announced or did
 */
type Method = 'first-publisher' | 'cluster' | 'citation' | 'primary-link' | 'statement';

interface OriginalSource {
  name: string;
  type: SourceType;
  confidence: Confidence;
  method: Method;
  matchedText?: string;
  /** The first report, when it is known. */
  link?: string;
}

interface KnownSource {
  name: string;
  type: SourceType;
  /** Matches the source's name. A regex source, so it can be embedded in others. */
  match: string;
}

const known = (type: SourceType, entries: Record<string, string>): KnownSource[] =>
  Object.entries(entries).map(([name, match]) => ({ name, type, match }));

/** Names are matched case-sensitively: "SEC" is an agency, "sec" is not. */
const KNOWN_SOURCES: KnownSource[] = [
  ...known('government', {
    SEC: 'SEC|Securities and Exchange Commission|美国证券交易委员会',
    CFTC: 'CFTC|Commodity Futures Trading Commission',
    OCC: 'OCC|Office of the Comptroller of the Currency',
    FDIC: 'FDIC',
    'Federal Reserve': 'Federal Reserve|Fed|FOMC|Jerome Powell',
    'US Treasury': '(?:US|U\\.S\\.) Treasury|Treasury Department|OFAC|FinCEN',
    DOJ: 'DOJ|Department of Justice|Justice Department',
    FBI: 'FBI',
    'EU Regulators': 'European Commission|European Central Bank|ECB|ESMA|MiCA|欧盟委员会',
  }),
  ...known('media', {
    Reuters: 'Reuters',
    Bloomberg: 'Bloomberg',
    'The Wall Street Journal': '(?:The )?Wall Street Journal|WSJ',
    'Financial Times': 'Financial Times|FT',
    'The New York Times': '(?:The )?New York Times|NYT',
    CNBC: 'CNBC',
    Fortune: 'Fortune',
    Forbes: 'Forbes',
    Axios: 'Axios',
    Politico: 'Politico|POLITICO',
    CoinDesk: 'CoinDesk',
    CoinTelegraph: 'Coin[Tt]elegraph',
    'The Block': 'The Block',
    Decrypt: 'Decrypt',
    Blockworks: 'Blockworks',
    CryptoSlate: 'CryptoSlate',
    WuBlockchain: 'Wu ?Blockchain',
  }),
  ...known('research', {
    Glassnode: 'Glassnode',
    Chainalysis: 'Chainalysis',
    Elliptic: 'Elliptic',
    CryptoQuant: 'CryptoQuant',
    Nansen: 'Nansen',
    Arkham: 'Arkham(?: Intelligence)?',
    Messari: 'Messari',
    'Dune Analytics': 'Dune(?: Analytics)?',
    DefiLlama: 'De[Ff]iLlama',
    CoinGecko: 'CoinGecko',
    CoinMarketCap: 'CoinMarketCap',
    CoinGlass: 'Coin[Gg]lass',
    CoinShares: 'CoinShares',
    'SoSoValue': 'SoSoValue',
    Blockaid: 'Blockaid',
    PeckShield: 'PeckShield',
    CertiK: 'CertiK',
    ZachXBT: 'ZachXBT',
  }),
  ...known('official', {
    Binance: 'Binance',
    Coinbase: 'Coinbase',
    Kraken: 'Kraken',
    OKX: 'OKX',
    Bybit: 'Bybit',
    FTX: 'FTX',
    Circle: 'Circle',
    Tether: 'Tether',
    Ripple: 'Ripple',
    BlackRock: 'BlackRock',
    'Ethereum Foundation': 'Ethereum Foundation',
    'Bitcoin Core': 'Bitcoin Core',
    Solana: 'Solana (?:Labs|Foundation)',
    Polygon: 'Polygon(?: Labs)?',
    Arbitrum: 'Arbitrum|Offchain Labs',
    Optimism: 'Optimism|OP Labs',
    Chainlink: 'Chainlink',
    Uniswap: 'Uniswap(?: Labs)?',
    Aave: 'Aave',
    MakerDAO: 'MakerDAO',
    Lido: 'Lido',
  }),
  ...known('social', {
    'Vitalik Buterin': 'Vitalik(?: Buterin)?|Buterin',
    'CZ (Binance)': 'CZ|Changpeng Zhao',
    'Michael Saylor': '(?:Michael )?Saylor',
    'Elon Musk': '(?:Elon )?Musk',
  }),
];

/** Publishers of information, as opposed to companies and chains people use. */
const PUBLISHER_TYPES = new Set<SourceType>(['media', 'research', 'government']);

/**
 * What follows a named party when the news is something it said or did, rather
 * than a mention ("open interest on Binance hits $7B"). Up to two words may sit
 * between ("CryptoQuant CEO warns"). Case-insensitive for title-case headlines.
 */
const ACTS =
  /^(?:['’]s)?(?:[^\S\n]+[\w'’.-]+){0,2}?[^\S\n]+(?:announc|sa(?:ys|id)\b|confirm|report(?:s|ed)\b|reveal|disclos|publish|unveil|introduc|launch|releas|warn|propos|approv|reject|finali[sz]|fil(?:es|ed)\b|su(?:es|ed)\b|charg(?:es|ed)\b|weighs?\b|plans?\b|commits?\b|committed|explor|expands?\b|expanded|tells?\b|told\b|sets?\b|gives?\b|lists?\b|delist|joins?\b|joined|tweet|post(?:s|ed)\b|wrote\b|writes\b|estimates?\b|estimated|finds?\b|found\b|flag|urges?\b|urged|freez|froze\b|halt(?:s|ed)\b|blocks\b|blocked|suspend|paus(?:es|ed)\b|starts?\b|started|to\s+(?:launch|open|end|list|delist|close|shut|exit|acquire|buy|sell|add|pay)\b)\w*/i;

/** "on Binance", "from Coinbase": a place where something happened. */
const AS_A_PLACE = /\b(?:on|from|via|at|into|through|in)\s+(?:the\s+)?$/i;

/** Compiled once per source: a mention of it, and a credit to it. */
const SOURCE_PATTERNS = KNOWN_SOURCES.map((source) => {
  const name = `(?:${source.match})(?![\\w-])`;
  const publisher = PUBLISHER_TYPES.has(source.type);
  return {
    source,
    exact: new RegExp(`^(?:the )?(?:${source.match})$`, 'i'),
    mention: new RegExp(`(?<![\\w-])${name}`, 'g'),
    // "per" and "via" introduce units and tools far more often than sources
    // ("per transaction", "via Scroll"), so they only count before a publisher.
    credit: publisher
      ? new RegExp(
          `(?<!\\w)(?:[Pp]er|[Vv]ia|[Tt]old|[Cc]iting|[Cc]ited by)\\s+(?:data from\\s+)?(?:the\\s+)?${name}` +
            // "WSJ: Hackers breached …" and "Hackers breached …: WSJ"
            `|^${name}\\s*:` +
            `|[:,]\\s+(?:${source.match})(?:\\s+[Rr]eports?)?\\s*$`,
          'm',
        )
      : null,
  };
});

/**
 * "According to Etherealize co-founder Danny Ryan": an explicit credit, with up
 * to four lowercase words of description before the name.
 */
const ACCORDING_TO =
  /\b(?:according to|(?:as |first )?reported by|(?:as )?(?:announced|disclosed|published|confirmed) by)\s+((?:[a-z][\w-]*\s+){0,4}?)((?:[A-Z]|[a-z][A-Z])[\w&.'’-]*(?:\s+(?:of\s+|and\s+)?(?:co-founder\s+)?[A-Z][\w&.'’-]*){0,4})/g;

/** "Per Luxor's hashprice estimate". The possessive rules out "per Asset". */
const PER_POSSESSIVE = /\bper\s+([A-Z][\w&.-]*(?:\s+[A-Z][\w&.-]*){0,2})['’]s\s/g;

/**
 * A named speaker in the description: "WalletConnect said it found no evidence".
 * Not applied to headlines, where every word is capitalised.
 */
const SPEAKER =
  /(?:^|[.,;]\s+|\s)([A-Z][\w&.-]*(?:\s+[A-Z][\w&.-]*){0,2})\s+(?:says|said|warns|warned|announced|confirmed|disclosed|told)\b/gm;

/** "据 Lookonchain 监测" (according to Lookonchain's monitoring), used by Chinese feeds. */
const CHINESE_CREDIT =
  /据\s*(?:链上分析师|链上分析平台|分析师)?\s*([^\s，。、的其此][^，。、]{1,20}?)\s*(?:监测|提供|报道|披露|统计|数据|消息|第)/g;

/** Capitalised in headlines or at the start of a sentence, but not a name. */
const NOT_A_NAME =
  /^(?:A|An|The|Analysts?|Data|Reports?|Sources?|Experts?|Officials?|Research(?:ers)?|Documents?|Filings?|Court|People|On-?[Cc]hain|New|Its?|His|Her|Their|This|One|Multiple|Several|Local|He|She|They|We|It|But|And|However|Meanwhile|Users?|Traders?|Miners?|Hackers?|Attackers?|Prosecutors?|Investigators?|Developers?|Regulators?|Lawmakers?|Investors?|Holders?|Judge|Police|Authorities|January|February|March|April|May|June|July|August|September|October|November|December)$/;

/** Hosts that publish first-hand information. */
const PRIMARY_HOSTS: Array<[RegExp, string, SourceType]> = [
  [/(?:^|\.)sec\.gov$/, 'SEC', 'government'],
  [/(?:^|\.)cftc\.gov$/, 'CFTC', 'government'],
  [/(?:^|\.)federalreserve\.gov$/, 'Federal Reserve', 'government'],
  [/(?:^|\.)treasury\.gov$/, 'US Treasury', 'government'],
  [/(?:^|\.)justice\.gov$/, 'DOJ', 'government'],
  [/(?:^|\.)europa\.eu$/, 'EU Regulators', 'government'],
  [/(?:^|\.)github\.com$/, 'GitHub', 'official'],
  [/^(?:www\.|mobile\.)?(?:x|twitter)\.com$/, 'X (Twitter)', 'social'],
  [/(?:^|\.)reddit\.com$/, 'Reddit', 'social'],
  [/^t\.me$/, 'Telegram', 'social'],
  [/(?:^|\.)(?:prnewswire|businesswire|globenewswire)\.com$/, 'Press release', 'press-release'],
];

/** "forum.arbitrum.foundation", "gov.uniswap.org", "snapshot.org". */
const GOVERNANCE_HOST = /^(?:forum|gov|governance|commonwealth|research)\.|(?:^|\.)(?:snapshot\.(?:org|box)|tally\.xyz)$/;
const BLOG_HOST = /^blog\.|(?:^|\.)(?:mirror\.xyz|medium\.com)$/;

const SOCIAL_CREDITS: Array<[RegExp, string]> = [
  [
    /X 平台发|\btweet(?:ed|s)?\b|\bon (?:X|Twitter)\b(?!\s+(?:Layer|Money))|\b(?:X|Twitter) (?:post|thread|account)\b/,
    'X (Twitter)',
  ],
  [/\b(?:on|in|via|to) (?:its |their |the |a )?(?:official )?Discord\b/, 'Discord'],
  [/\b(?:on|in|via|to) (?:its |their |the |a )?(?:official )?Telegram\b(?! wallet)/, 'Telegram'],
  [/\bon Reddit\b|\bsubreddit\b|(?<![\w/])r\/[A-Za-z]\w+/, 'Reddit'],
];

interface OriginalSourceResult {
  found: boolean;
  sources: OriginalSource[];
  article: NewsArticle;
}

function hostOf(link: string): string | null {
  try {
    return new URL(link).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Turn a cited name into a source, using the canonical name when it is known. */
function citedSource(description: string, rawName: string): Pick<OriginalSource, 'name' | 'type'> | null {
  const name = rawName
    .replace(/['’]s\b.*$/, '')
    .replace(/[.,'’]+$/, '')
    .trim();
  if (name.length < 2 || NOT_A_NAME.test(name.split(/\s+/)[0])) return null;
  const match = SOURCE_PATTERNS.find((p) => p.exact.test(name));
  if (match) return { name: match.source.name, type: match.source.type };
  if (/\b(?:analy|research|security|data|intelligence|report|study)/i.test(description)) {
    return { name, type: 'research' };
  }
  return { name, type: 'official' };
}

/**
 * Find where an article's news came from.
 *
 * @param story the multi-outlet story the article belongs to, if any
 */
function findOriginalSources(article: NewsArticle, story?: Story): OriginalSourceResult {
  const title = article.title ?? '';
  // One line each, so headline patterns can anchor to the start and the end.
  const text = `${title}\n${article.description || ''}`;
  const sources = new Map<string, OriginalSource>();
  const add = (source: OriginalSource) => {
    // An outlet's own name in its copy says nothing about where the news is from.
    if (source.method !== 'first-publisher' && source.name === article.source) return;
    if (!sources.has(source.name)) sources.set(source.name, source);
  };

  const origin = story?.originator;
  if (story && origin && story.confidence !== 'unattributed') {
    const isFirst = origin.sourceKey === article.sourceKey;
    add({
      name: origin.source,
      type: 'media',
      confidence: story.confidence,
      method: isFirst ? 'first-publisher' : 'cluster',
      matchedText: origin.title,
      link: origin.link,
    });
  }

  const host = hostOf(article.link);
  if (host) {
    const primary = PRIMARY_HOSTS.find(([pattern]) => pattern.test(host));
    if (primary) {
      add({ name: primary[1], type: primary[2], confidence: 'high', method: 'primary-link', matchedText: host });
    } else if (GOVERNANCE_HOST.test(host) || BLOG_HOST.test(host)) {
      sources.set(article.source, {
        name: article.source,
        type: GOVERNANCE_HOST.test(host) ? 'official' : 'blog',
        confidence: 'high',
        method: 'primary-link',
        matchedText: host,
      });
    }
  }

  for (const match of text.matchAll(ACCORDING_TO)) {
    const cited = citedSource(match[1], match[2]);
    if (cited) add({ ...cited, confidence: 'high', method: 'citation', matchedText: match[0] });
  }

  for (const match of text.matchAll(PER_POSSESSIVE)) {
    const cited = citedSource('data', match[1]);
    if (cited) add({ ...cited, confidence: 'high', method: 'citation', matchedText: match[0].trim() });
  }
  for (const match of text.matchAll(CHINESE_CREDIT)) {
    const cited = citedSource('data', match[1]);
    if (cited) add({ ...cited, confidence: 'high', method: 'citation', matchedText: match[0] });
  }

  for (const { source, mention, credit } of SOURCE_PATTERNS) {
    const credited = credit?.exec(text);
    if (credited) {
      add({
        name: source.name,
        type: source.type,
        confidence: 'high',
        method: 'citation',
        matchedText: credited[0].trim(),
      });
      continue;
    }
    for (const named of text.matchAll(mention)) {
      const before = text.slice(0, named.index);
      const acts = AS_A_PLACE.test(before) ? null : ACTS.exec(text.slice(named.index + named[0].length));
      // An agency in the headline is acting, whatever the verb is.
      const inHeadline = source.type === 'government' && named.index < title.length;
      if (!acts && !inHeadline) continue;
      add({
        name: source.name,
        type: source.type,
        confidence: acts ? 'medium' : 'low',
        method: 'statement',
        matchedText: named[0] + (acts?.[0] ?? ''),
      });
      break;
    }
  }

  for (const match of (article.description || '').matchAll(SPEAKER)) {
    const cited = citedSource('', match[1]);
    if (cited) add({ ...cited, confidence: 'medium', method: 'statement', matchedText: match[0].replace(/^[.,;\s]+/, '') });
  }

  for (const [pattern, name] of SOCIAL_CREDITS) {
    const match = pattern.exec(text);
    if (match) {
      add({ name, type: 'social', confidence: 'medium', method: 'citation', matchedText: match[0] });
    }
  }

  const blog = /\b(?:(?:official|company) blog|blog post)\b/i.exec(text);
  if (blog) {
    add({ name: 'Official Blog', type: 'blog', confidence: 'high', method: 'citation', matchedText: blog[0] });
  }

  // The generic answer, for announcements by a party not in the list above.
  if (sources.size === 0) {
    const release = /\b(?:press release|announce[sd]|unveil(?:s|ed)|introduce[sd]|launche[sd])\b/i.exec(text);
    if (release) {
      add({
        name: 'Company PR',
        type: 'press-release',
        confidence: /press release/i.test(release[0]) ? 'high' : 'low',
        method: 'statement',
        matchedText: release[0],
      });
    }
  }

  return { found: sources.size > 0, sources: [...sources.values()], article };
}

/**
 * Multi-outlet stories by member link. Text patterns still work without them,
 * so a failure here narrows the answer instead of failing the request.
 */
async function storiesByLink(): Promise<Map<string, Story>> {
  const byLink = new Map<string, Story>();
  try {
    const { stories } = await analyseProvenance();
    for (const story of stories) {
      for (const appearance of story.appearances) byLink.set(appearance.link, story);
    }
  } catch (error) {
    console.error('Origins: story clusters unavailable:', error);
  }
  return byLink;
}

/**
 * GET /api/origins - Find original sources for news articles
 * 
 * Query Parameters:
 * - limit: Number of articles to analyze (1-50)
 * - q: Search query to filter articles first
 * - source_type: Filter by source type (official, press-release, social, blog,
 *   government, media, research)
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const limit = intParam(searchParams, 'limit', { fallback: 20, min: 1, max: 50 });
    const query = searchParams.get('q') || '';
    const sourceType = searchParams.get('source_type') || '';
    
    // Fetch articles
    const [newsData, stories] = await Promise.all([
      // `perPage`, because getLatestNews clamps its first argument to 50.
      getLatestNews(CORPUS_SIZE, undefined, { perPage: CORPUS_SIZE }),
      storiesByLink(),
    ]);
    let articles: NewsArticle[] = newsData.articles.filter((a) => !isSyntheticPost(a));
    
    // Filter by search query if provided
    if (query) {
      const queryLower = query.toLowerCase();
      articles = articles.filter((a: NewsArticle) => 
        a.title.toLowerCase().includes(queryLower) ||
        (a.description?.toLowerCase().includes(queryLower))
      );
    }
    
    // Analyze each article for original sources
    const results: OriginalSourceResult[] = [];
    
    for (const article of articles.slice(0, limit)) {
      const result = findOriginalSources(article, stories.get(article.link));
      
      // Filter by source type if specified
      if (sourceType) {
        result.sources = result.sources.filter(s => s.type === sourceType);
        result.found = result.sources.length > 0;
      }
      
      results.push(result);
    }
    
    // Separate articles with and without found origins
    const withOrigins = results.filter(r => r.found);
    const withoutOrigins = results.filter(r => !r.found);
    
    // Aggregate source statistics
    const sourceStats: Record<string, { count: number; type: string }> = {};
    for (const result of withOrigins) {
      for (const source of result.sources) {
        if (!sourceStats[source.name]) {
          sourceStats[source.name] = { count: 0, type: source.type };
        }
        sourceStats[source.name].count++;
      }
    }
    
    const topSources = Object.entries(sourceStats)
      .map(([name, data]) => ({ name, ...data }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
    
    return NextResponse.json({
      success: true,
      analyzed: results.length,
      summary: {
        withOriginsFound: withOrigins.length,
        withoutOriginsFound: withoutOrigins.length,
        percentageTracked: results.length
          ? Math.round((withOrigins.length / results.length) * 100)
          : 0,
      },
      topOriginalSources: topSources,
      articles: withOrigins.map(r => ({
        title: r.article.title,
        aggregatorSource: r.article.source,
        link: r.article.link,
        pubDate: r.article.pubDate,
        originalSources: r.sources
      })),
      untracked: withoutOrigins.slice(0, 10).map(r => ({
        title: r.article.title,
        source: r.article.source,
        link: r.article.link,
        reason: 'No identifiable original source pattern found'
      }))
    });
    
  } catch (error) {
    console.error('Origins API error:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to analyze origins',
    }, { status: 500 });
  }
}

/**
 * POST /api/origins - Analyze a specific article URL
 * 
 * Body:
 * {
 *   "title": "Article title",
 *   "description": "Article description or content"
 * }
 */
export async function POST(request: NextRequest) {
  try {
    const jsonBody = await readJsonBody(request);
    if (!jsonBody.ok) return jsonBody.response;
    const body = jsonBody.body;
    const { title, description } = body;
    
    if (!title) {
      return NextResponse.json({
        success: false,
        error: 'Missing title'
      }, { status: 400 });
    }
    
    const article = {
      title,
      description: description || '',
      link: '',
      pubDate: new Date().toISOString(),
      source: 'Custom',
      sourceKey: 'custom',
      category: 'general',
      timeAgo: 'just now'
    } as NewsArticle;

    const result = findOriginalSources(article);
    
    return NextResponse.json({
      success: true,
      found: result.found,
      originalSources: result.sources,
      tips: result.found ? null : [
        'No original source detected. The article may be:',
        '• Original reporting by the aggregator',
        '• Based on anonymous sources',
        '• Compiled from multiple sources',
        '• Missing attribution in the excerpt'
      ]
    });
    
  } catch (error) {
    console.error('origins route error:', error);
    return NextResponse.json({
      success: false,
      error: 'Analysis failed',
    }, { status: 500 });
  }
}
