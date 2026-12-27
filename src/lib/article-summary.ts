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
