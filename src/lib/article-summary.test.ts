/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { describe, expect, it } from 'vitest';

import {
  buildSummaryPrompt,
  copiedPassages,
  copiedRuns,
  isPublishable,
  parseSummary,
  repairNote,
  summaryProblems,
  targetSummaryWords,
  unsupportedNumbers,
} from './article-summary';

describe('targetSummaryWords', () => {
  it('aims at 40% of the source, between 150 and 700 words', () => {
    expect(targetSummaryWords(100)).toBe(150);
    expect(targetSummaryWords(1000)).toBe(400);
    expect(targetSummaryWords(5000)).toBe(700);
  });
});

describe('buildSummaryPrompt', () => {
  it('asks for the target length and keeps output tokens bounded', () => {
    const p = buildSummaryPrompt({ title: 'T', source: 'S', content: 'word '.repeat(1000) });
    expect(p.user).toContain('about 400 words');
    expect(p.maxTokens).toBeLessThanOrEqual(3200);
  });
});

describe('parseSummary', () => {
  it('reads a full reply', () => {
    const s = parseSummary(
      JSON.stringify({
        summary: 'Overview.',
        sections: [{ heading: 'H', body: 'B' }, { heading: '', body: 'dropped' }],
        keyPoints: ['a', '', 'b'],
        context: 'Why.',
        sentiment: 'bullish',
      }),
    );
    expect(s).toEqual({
      summary: 'Overview.',
      sections: [{ heading: 'H', body: 'B' }],
      keyPoints: ['a', 'b'],
      context: 'Why.',
      sentiment: 'bullish',
    });
  });

  it('finds JSON wrapped in prose and defaults odd sentiment to neutral', () => {
    const s = parseSummary('Here you go: {"summary": "x", "sentiment": "moon"} thanks');
    expect(s?.summary).toBe('x');
    expect(s?.sentiment).toBe('neutral');
    expect(s?.sections).toEqual([]);
  });

  it('rejects replies without a summary', () => {
    expect(parseSummary('not json')).toBeNull();
    expect(parseSummary('{"keyPoints": ["a"]}')).toBeNull();
  });
});

describe('unsupportedNumbers', () => {
  const source = 'Bitcoin rose 4.50% to $97,250 on 12 December, with 1,200 BTC moved.';

  it('accepts numbers written the same way or without separators', () => {
    expect(unsupportedNumbers('It rose 4.5% to 97250 dollars on 12 December; 1200 BTC moved.', source)).toEqual([]);
  });

  it('flags numbers the source never states', () => {
    expect(unsupportedNumbers('It rose 5% to $98,000.', source)).toEqual(['5', '98000']);
  });
});

describe('copiedRuns', () => {
  const source =
    'The exchange said on Friday that it would pause withdrawals for all customers while engineers investigate the unusual activity in its hot wallets.';

  it('counts a long word-for-word run once', () => {
    const copy = 'Reportedly the exchange said on Friday that it would pause withdrawals for all customers while engineers investigate.';
    expect(copiedRuns(copy, source)).toBe(1);
  });

  it('allows short shared phrases and paraphrase', () => {
    const own = 'On Friday the exchange announced a halt to customer withdrawals so its engineers could look into odd hot-wallet activity.';
    expect(copiedRuns(own, source)).toBe(0);
  });

  it('returns the whole copied stretch', () => {
    const copy = 'They said the exchange said on Friday that it would pause withdrawals for all customers while engineers investigate the unusual activity.';
    expect(copiedPassages(copy, source)).toEqual([
      'the exchange said on friday that it would pause withdrawals for all customers while engineers investigate the unusual activity',
    ]);
  });

  it('adds every check into one score and turns it into repair instructions', () => {
    const s = parseSummary(JSON.stringify({ summary: 'A 99% drop.' }))!;
    const p = summaryProblems(s, source);
    expect(p).toMatchObject({ unsupported: ['99'], copied: [], tooLong: false, score: 1 });
    expect(repairNote(p)).toContain('99');
  });

  it('flags a summary far over its target length', () => {
    const long = parseSummary(JSON.stringify({ summary: 'word '.repeat(400) }))!;
    const p = summaryProblems(long, 'word '.repeat(500));
    expect(p.target).toBe(200);
    expect(p.tooLong).toBe(true);
    expect(repairNote(p)).toContain('near 200 words');
  });

  it('never publishes invented numbers or heavy copying', () => {
    const base = { unsupported: [], copied: [], words: 300, sourceWords: 750, target: 300, tooLong: false, score: 0 };
    expect(isPublishable(base)).toBe(true);
    expect(isPublishable({ ...base, tooLong: true, score: 1 })).toBe(true);
    expect(isPublishable({ ...base, copied: ['a', 'b', 'c'], score: 3 })).toBe(true);
    expect(isPublishable({ ...base, copied: ['a', 'b', 'c', 'd'], score: 4 })).toBe(false);
    expect(isPublishable({ ...base, unsupported: ['42'], score: 1 })).toBe(false);
    // 1,082 words from a 1,527-word article is a stand-in, not a summary.
    expect(isPublishable({ ...base, words: 1082, sourceWords: 1527, target: 611, tooLong: true, score: 1 })).toBe(false);
    // Short sources may reach the 150-word floor even past 60%.
    expect(isPublishable({ ...base, words: 150, sourceWords: 200, target: 150 })).toBe(true);
  });
});
