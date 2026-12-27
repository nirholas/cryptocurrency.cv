/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * robots.txt must name every search and AI crawler the site wants to be read by.
 * A crawler with no group of its own falls back to `*`, which disallows /api/ and
 * /*.json, so it could not read the agent card or the OpenAPI spec.
 */

import { describe, it, expect } from 'vitest';
import robots from '@/app/robots';

const AI_AND_SEARCH_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'PerplexityBot',
  'Perplexity-User',
  'Google-Extended',
  'Applebot-Extended',
  'CCBot',
];

function rules() {
  const raw = robots().rules;
  return Array.isArray(raw) ? raw : [raw];
}

describe('robots', () => {
  it.each(AI_AND_SEARCH_CRAWLERS)('has a group for %s', (agent) => {
    const names = rules().flatMap((r) => (Array.isArray(r.userAgent) ? r.userAgent : [r.userAgent]));
    expect(names).toContain(agent);
  });

  const SEARCH_ENGINES = ['Googlebot', 'Bingbot'];

  it('never disallows anything for a named AI crawler', () => {
    for (const rule of rules()) {
      if (rule.userAgent === '*' || SEARCH_ENGINES.includes(String(rule.userAgent))) continue;
      expect(rule.disallow ?? []).toEqual([]);
    }
  });

  it('keeps private paths blocked for search engines, whose own group replaces the * rules', () => {
    for (const name of SEARCH_ENGINES) {
      const rule = rules().find((r) => r.userAgent === name);
      expect(rule?.disallow).toEqual(expect.arrayContaining(['/admin/', '/private/']));
    }
  });

  it('never blocks the /_next/ assets search engines need to render pages', () => {
    for (const rule of rules()) {
      expect(([] as string[]).concat(rule.disallow ?? [])).not.toContain('/_next/');
    }
  });

  it('lets generic crawlers read the discovery files that the /*.json and /api/ rules would block', () => {
    const star = rules().find((r) => r.userAgent === '*');
    const allow = Array.isArray(star?.allow) ? star.allow : [star?.allow];
    expect(allow).toContain('/.well-known/');
    expect(allow).toContain('/api/openapi.json');
  });

  it('names the sitemaps', () => {
    const sitemaps = ([] as string[]).concat(robots().sitemap ?? []);
    expect(sitemaps.some((s) => s.endsWith('/sitemap.xml'))).toBe(true);
  });
});
