/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Detailed AI summaries of third-party articles.
 *
 * The summary is written in our own words and stays well under the original's
 * length (about 40%, between 150 and 700 words): long enough that a reader gets
 * every fact, short enough that it is a summary rather than a copy. Two checks
 * guard each result: every number in it must appear in the source, and it may
 * not repeat a long run of the source word for word.
 *
 * @module lib/article-summary
 */

export interface SummarySection {
  heading: string;
  body: string;
}

export interface DetailedSummary {
  /** Overview paragraphs, separated by blank lines. */
  summary: string;
  /** Themed sections covering the rest of the article's facts. */
  sections: SummarySection[];
  keyPoints: string[];
  /** Why the story matters, using only what the article says. */
  context: string;
  sentiment: 'bullish' | 'bearish' | 'neutral';
}

/** Word-for-word runs this long or longer count as copying. */
export const COPY_RUN_WORDS = 12;

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/** Target summary length for a source of `sourceWords` words. */
export function targetSummaryWords(sourceWords: number): number {
  return Math.min(700, Math.max(150, Math.round(sourceWords * 0.4)));
}

export function buildSummaryPrompt(input: {
  title: string;
  source: string;
  content: string;
}): { system: string; user: string; maxTokens: number } {
  const target = targetSummaryWords(countWords(input.content));
  const system =
    'You are a careful crypto news editor. You write detailed summaries in your own words, ' +
    'never copy sentences from the article, never add facts that are not in it, and respond only with valid JSON.';
  const user = `Write a detailed summary of the article below, about ${target} words in total.

Rules:
- Cover every fact in the article: all numbers, prices, amounts, percentages, dates, names, companies, tokens and what each person said. Missing a fact is a mistake.
- Use your own words and sentence structure. Do not copy any sentence or long phrase. Report what people said as indirect speech with attribution ("X said that...").
- Use only information in the article. No outside knowledge, no predictions, no advice.
- Write numbers exactly as the article does.
- "summary": 1-2 overview paragraphs separated by a blank line.
- "sections": 2-4 sections, each a short heading and 1-2 paragraphs, together covering the remaining details.
- "keyPoints": 3-6 one-sentence takeaways.
- "context": 1-2 sentences on why the story matters, based only on the article.
- "sentiment": bullish, bearish or neutral for the crypto market.

Article title: ${input.title}
Source: ${input.source}

Article:
${input.content}

Respond in exactly this JSON format:
{"summary": "...", "sections": [{"heading": "...", "body": "..."}], "keyPoints": ["..."], "context": "...", "sentiment": "neutral"}`;
  // Room for a model that overshoots the target (a cut-off reply is unreadable
  // JSON), capped for free-tier limits.
  const maxTokens = Math.min(3200, Math.round(target * 2.6) + 600);
  return { system, user, maxTokens };
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Parse a model's JSON reply into a summary, or null when it is unusable. */
export function parseSummary(raw: string): DetailedSummary | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      data = JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const summary = asText(d.summary);
  if (!summary) return null;
  const sections = Array.isArray(d.sections)
    ? d.sections
        .map((s) => {
          const o = (s ?? {}) as Record<string, unknown>;
          return { heading: asText(o.heading), body: asText(o.body) };
        })
        .filter((s) => s.heading && s.body)
        .slice(0, 6)
    : [];
  const keyPoints = Array.isArray(d.keyPoints)
    ? d.keyPoints.map(asText).filter(Boolean).slice(0, 8)
    : [];
  const sentiment = d.sentiment === 'bullish' || d.sentiment === 'bearish' ? d.sentiment : 'neutral';
  return { summary, sections, keyPoints, context: asText(d.context), sentiment };
}

export function summaryText(s: DetailedSummary): string {
  return [s.summary, ...s.sections.flatMap((x) => [x.heading, x.body]), ...s.keyPoints, s.context].join('\n');
}

/** "1,250.5" -> "1250.5"; "07" -> "7". */
function normalizeNumber(n: string): string {
  const plain = n.replace(/,/g, '');
  return plain.includes('.') ? plain.replace(/^0+(?=\d)/, '').replace(/\.?0+$/, '') : plain.replace(/^0+(?=\d)/, '');
}

function numbersIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/\d[\d,]*(?:\.\d+)?/g)) out.add(normalizeNumber(m[0]));
  return out;
}

/** Numbers in the summary that never appear in the source. */
export function unsupportedNumbers(summary: string, source: string): string[] {
  const known = numbersIn(source);
  return [...numbersIn(summary)].filter((n) => !known.has(n));
}

function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
}

/** Each stretch of `runWords`+ consecutive words the summary shares with the source. */
export function copiedPassages(summary: string, source: string, runWords = COPY_RUN_WORDS): string[] {
  const src = words(source);
  if (src.length < runWords) return [];
  const grams = new Set<string>();
  for (let i = 0; i + runWords <= src.length; i++) grams.add(src.slice(i, i + runWords).join(' '));
  const sum = words(summary);
  const passages: string[] = [];
  for (let i = 0; i + runWords <= sum.length; i++) {
    if (!grams.has(sum.slice(i, i + runWords).join(' '))) continue;
    let end = i + runWords;
    while (end < sum.length && grams.has(sum.slice(end - runWords + 1, end + 1).join(' '))) end++;
    passages.push(sum.slice(i, end).join(' '));
    i = end - 1; // report each copied stretch once
  }
  return passages;
}

/** Number of copied stretches (see {@link copiedPassages}). */
export function copiedRuns(summary: string, source: string, runWords = COPY_RUN_WORDS): number {
  return copiedPassages(summary, source, runWords).length;
}

export interface SummaryProblems {
  unsupported: string[];
  copied: string[];
  words: number;
  /** Words in the source text. */
  sourceWords: number;
  target: number;
  /** More than 30% over the target length. */
  tooLong: boolean;
  /** 0 when the summary passed every check. */
  score: number;
}

export function summaryProblems(s: DetailedSummary, source: string): SummaryProblems {
  const text = summaryText(s);
  const unsupported = unsupportedNumbers(text, source);
  const copied = copiedPassages(text, source);
  const total = countWords(text);
  const sourceWords = countWords(source);
  const target = targetSummaryWords(sourceWords);
  const tooLong = total > target * 1.3;
  return { unsupported, copied, words: total, sourceWords, target, tooLong, score: unsupported.length + copied.length + (tooLong ? 1 : 0) };
}

/** Most copied passages a summary may keep and still be shown. */
export const MAX_COPIED_PASSAGES = 3;
/** Longest a shown summary may be, as a share of the original. */
export const MAX_LENGTH_SHARE = 0.6;

/**
 * Whether a summary may be shown at all: never with a number the article does
 * not contain, not when it still copies more than a few passages, and not when
 * it is so long it stands in for the original.
 */
export function isPublishable(p: SummaryProblems): boolean {
  return (
    p.unsupported.length === 0 &&
    p.copied.length <= MAX_COPIED_PASSAGES &&
    p.words <= Math.max(p.target, p.sourceWords * MAX_LENGTH_SHARE)
  );
}

/** Instructions appended to the prompt to fix a failed attempt. */
export function repairNote(p: SummaryProblems): string {
  const lines = ['Your previous attempt broke the rules. Write it again and fix these problems:'];
  if (p.copied.length) {
    lines.push('- These passages were copied word for word from the article. Rephrase them completely:');
    for (const c of p.copied.slice(0, 6)) lines.push(`  "${c}"`);
  }
  if (p.unsupported.length) {
    lines.push(`- These numbers do not appear in the article. Remove them or use the article's exact figures: ${p.unsupported.slice(0, 10).join(', ')}`);
  }
  if (p.tooLong) lines.push(`- It was ${p.words} words. Keep the total near ${p.target} words, without dropping facts.`);
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Page metadata
//
// Kept here rather than in `article-html.ts`: the Workers build swaps that
// module for `article-html.workers.ts`, and the two must export the same names.
// Nothing below needs a DOM, so one implementation serves both builds.
// ---------------------------------------------------------------------------

/** What a page says about itself in JSON-LD, OpenGraph and meta tags. */
export interface PageMetadata {
  title?: string;
  description?: string;
  /** JSON-LD `articleBody` (or a forum post's `text`), when the publisher includes it. */
  body?: string;
  siteName?: string;
  author?: string;
  publishedAt?: string;
  imageUrl?: string;
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
};

/** Decode HTML entities in one pass, so "&amp;lt;" becomes "&lt;", not "<". */
export function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,6}));/gi, (entity, dec, hex, name) => {
    if (name) return NAMED_ENTITIES[name.toLowerCase()] ?? entity;
    const code = dec ? Number(dec) : Number.parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });
}

/** Plain text of an HTML fragment, whitespace collapsed. */
export function htmlToText(html: string): string {
  return decodeEntities(html.replace(/<[^<>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

const MAX_TAGS_SCANNED = 400;
const MAX_TAG_CHARS = 8_192;

/** Attributes of each `<name ...>` tag, with the offset just past the tag. */
function* scanTags(html: string, name: string): Generator<{ attributes: Map<string, string>; end: number }> {
  const opening = new RegExp(`<${name}(?=[\\s/>])`, 'gi');
  for (let seen = 0; seen < MAX_TAGS_SCANNED; seen++) {
    const start = opening.exec(html);
    if (!start) return;
    // A bounded slice keeps a page full of unterminated tags from costing quadratic time.
    const rest = html.slice(opening.lastIndex, opening.lastIndex + MAX_TAG_CHARS);
    const attribute = /[\s/]*([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/y;
    const attributes = new Map<string, string>();
    let position = 0;
    for (let match = attribute.exec(rest); match; match = attribute.exec(rest)) {
      const key = match[1].toLowerCase();
      if (!attributes.has(key)) attributes.set(key, match[2] ?? match[3] ?? match[4] ?? '');
      position = attribute.lastIndex;
    }
    yield { attributes, end: opening.lastIndex + position };
  }
}

function metaTags(html: string): Map<string, string> {
  const tags = new Map<string, string>();
  for (const { attributes } of scanTags(html, 'meta')) {
    const key = (attributes.get('property') ?? attributes.get('name') ?? '').toLowerCase();
    const content = htmlToText(attributes.get('content') ?? '');
    if (key && content && !tags.has(key)) tags.set(key, content);
  }
  return tags;
}

type JsonObject = Record<string, unknown>;

function parseJsonLd(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    try {
      // Publishers often leave raw line breaks inside strings, which JSON forbids.
      return JSON.parse(text.replace(/[\u0000-\u001f]+/g, ' '));
    } catch {
      return null;
    }
  }
}

function jsonLdObjects(value: unknown, depth = 0): JsonObject[] {
  if (depth > 4 || !value || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap((item) => jsonLdObjects(item, depth + 1));
  const object = value as JsonObject;
  return [object, ...jsonLdObjects(object['@graph'], depth + 1), ...jsonLdObjects(object.mainEntity, depth + 1)];
}

/** The JSON-LD object describing the article, e.g. a NewsArticle or BlogPosting. */
function jsonLdArticle(html: string): JsonObject | null {
  for (const { attributes, end } of scanTags(html, 'script')) {
    if (!/^application\/ld\+json/i.test(attributes.get('type') ?? '')) continue;
    const close = html.indexOf('</script', end);
    const open = html.indexOf('>', end);
    if (open === -1 || close <= open) continue;
    const article = jsonLdObjects(parseJsonLd(html.slice(open + 1, close))).find((object) =>
      [object['@type']].flat().some((type) => typeof type === 'string' && /(?:Article|Posting|Report)$/.test(type)),
    );
    if (article) return article;
  }
  return null;
}

/** Text of a JSON-LD value: a string, an object's `name` or `url`, or the first of a list. */
function jsonLdText(value: unknown, key: 'name' | 'url' = 'name'): string {
  const first = Array.isArray(value) ? value[0] : value;
  if (typeof first === 'string') return htmlToText(first);
  if (first && typeof first === 'object') return htmlToText(asText((first as JsonObject)[key]));
  return '';
}

/** Titles of bot checks and error pages, which describe the block and not the article. */
const INTERSTITIAL_TITLE =
  /^(?:just a moment|attention required|access (?:to this page has been )?denied|(?:\S+ )?security check(?:point)?\b|are you (?:a robot|human)|(?:please )?verify(?:ing)? (?:that )?you are|human verification|robot check|bot verification|(?:error )?(?:40[0-9]|42[0-9]|50[0-9])\b|forbidden|page not found|not found|service unavailable|too many requests|please enable js)/i;

/**
 * Read a page's own description of its article. Works on partial HTML, so a page
 * that needs JavaScript, or a refusal that still carries its share tags, gives a
 * title and description. Bot checks and error pages give nothing.
 *
 * `useTitleTag: false` ignores `<title>`, which on a refused request names the
 * refusal more often than the article.
 */
export function extractPageMetadata(html: string, options: { useTitleTag?: boolean } = {}): PageMetadata {
  const meta = metaTags(html);
  const article = jsonLdArticle(html) ?? {};
  const firstOf = (...candidates: Array<string | undefined>) => candidates.find(Boolean);

  const titleTag =
    options.useTitleTag === false ? undefined : htmlToText(html.match(/<title[^<>]*>([^<]{1,1000})/i)?.[1] ?? '');
  const title = firstOf(jsonLdText(article.headline), meta.get('og:title'), meta.get('twitter:title'), titleTag);
  if (title && INTERSTITIAL_TITLE.test(title)) return {};

  const published = firstOf(jsonLdText(article.datePublished), meta.get('article:published_time'));
  const publishedMs = published ? Date.parse(published) : Number.NaN;
  const image = firstOf(jsonLdText(article.image, 'url'), meta.get('og:image'), meta.get('twitter:image'));
  const author = firstOf(jsonLdText(article.author), meta.get('author'));

  return {
    title,
    description: firstOf(
      meta.get('og:description'),
      jsonLdText(article.description),
      meta.get('description'),
      meta.get('twitter:description'),
    ),
    body: firstOf(jsonLdText(article.articleBody), jsonLdText(article.text)),
    siteName: firstOf(meta.get('og:site_name'), jsonLdText(article.publisher)),
    author,
    publishedAt: Number.isNaN(publishedMs) ? undefined : new Date(publishedMs).toISOString(),
    imageUrl: image && /^https?:\/\//i.test(image) ? image : undefined,
  };
}
