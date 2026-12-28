/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * AI: analysis of news text. Answers 503 when no AI provider is available.
 *
 * Run: node ai.js
 */

const BASE_URL = process.env.CRYPTO_NEWS_URL || 'https://cryptocurrency.cv';
// Optional. Raises the limits; sold at https://cryptocurrency.cv/keys
const API_KEY = process.env.CRYPTO_NEWS_API_KEY;

async function request(method, path, values = {}) {
  const url = new URL(path, BASE_URL);
  const headers = API_KEY ? { 'X-API-Key': API_KEY } : {};
  let body;
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(values);
  } else {
    for (const [name, value] of Object.entries(values)) {
      if (value !== undefined) url.searchParams.set(name, value);
    }
  }
  const response = await fetch(url, { method, headers, body });
  if (!response.ok) {
    throw new Error(`${response.status} ${url.pathname}: ${await response.text()}`);
  }
  const type = response.headers.get('content-type') || '';
  return type.includes('json') ? response.json() : response.text();
}

/**
 * One analysis of an article. Actions: summarize, sentiment, facts, factcheck, questions,
 * categorize, translate. Options: options.
 */
function analyzeArticle(action, title, content, options = {}) {
  return request('POST', '/api/ai', { action, title, content, ...options });
}

/**
 * Sentiment of recent news. asset (a ticker) filters articles and distribution; market always
 * covers all the news. Options: asset, limit.
 */
function getSentiment(options = {}) {
  return request('GET', '/api/sentiment', options);
}

/**
 * Summaries of the latest articles. Styles: brief, detailed, bullet. Options: limit, source,
 * style.
 */
function summarizeNews(options = {}) {
  return request('GET', '/api/summarize', options);
}

/** Summary of a text or a page. Types: sentence, paragraph, bullets. Options: text, url, type. */
function summarizeText(options = {}) {
  return request('POST', '/api/ai/summarize', options);
}

/** Answer to a question about crypto news. */
function askQuestion(q) {
  return request('GET', '/api/ask', { q });
}

/** Briefing for a day (YYYY-MM-DD). Options: date, format. */
function getMarketBrief(options = {}) {
  return request('GET', '/api/ai/brief', options);
}

/** Bull and bear case for a topic. */
function debate(topic) {
  return request('POST', '/api/ai/debate', { topic });
}

/** Counter-arguments to a claim. Options: context. */
function getCounterArguments(claim, options = {}) {
  return request('POST', '/api/ai/counter', { claim, ...options });
}

/** Plain explanation of a crypto topic. Options: includePrice. */
function explainTopic(topic, options = {}) {
  return request('GET', '/api/ai/explain', { topic, ...options });
}

/** Longer research on a topic. Options: mode. */
function researchTopic(topic, options = {}) {
  return request('GET', '/api/ai/research', { topic, ...options });
}

/** People, companies and coins named in a text. Options: types. */
function extractEntities(text, options = {}) {
  return request('POST', '/api/ai/entities', { text, ...options });
}

/** Entities mentioned most in recent news. Options: type, min_mentions, limit. */
function getEntities(options = {}) {
  return request('GET', '/api/entities', options);
}

/** Who did what to whom, read from recent news. Options: action, actor_type, sentiment, limit. */
function getRelationships(options = {}) {
  return request('GET', '/api/relationships', options);
}

/** Market narratives in recent coverage. Options: limit, emerging. */
function getNarratives(options = {}) {
  return request('GET', '/api/narratives', options);
}

/** Claims an article makes. */
function extractClaims(title, content) {
  return request('POST', '/api/claims', { title, content });
}

/** Kind of event an article reports. */
function classifyEvent(title, content) {
  return request('POST', '/api/classify', { title, content });
}

/** Clickbait scores for recent headlines. Options: limit, threshold. */
function detectClickbait(options = {}) {
  return request('GET', '/api/clickbait', options);
}

/** Claims found in recent headlines, with a confidence level. Options: limit, type, confidence. */
function getFactChecks(options = {}) {
  return request('GET', '/api/factcheck', options);
}

/** Whether a text looks AI-written. Options: quick. */
function detectAiContent(text, options = {}) {
  return request('POST', '/api/detect/ai-content', { text, ...options });
}

/** Translation of a text. */
function translateText(text, targetLocale) {
  return request('POST', '/api/translate', { text, targetLocale });
}

/** Where recent stories came from. Options: q, source_type, limit. */
function getOrigins(options = {}) {
  return request('GET', '/api/origins', options);
}

module.exports = {
  analyzeArticle,
  getSentiment,
  summarizeNews,
  summarizeText,
  askQuestion,
  getMarketBrief,
  debate,
  getCounterArguments,
  explainTopic,
  researchTopic,
  extractEntities,
  getEntities,
  getRelationships,
  getNarratives,
  extractClaims,
  classifyEvent,
  detectClickbait,
  getFactChecks,
  detectAiContent,
  translateText,
  getOrigins,
};

async function main() {
  const { market, distribution } = await getSentiment({ asset: 'BTC' });
  console.log(`Market: ${market.overall}. ${market.summary}`);
  console.log(`BTC articles: ${distribution.bullish} bullish, ${distribution.bearish} bearish`);

  const { answer, citations } = await askQuestion('What happened to Bitcoin this week?');
  console.log(answer);
  for (const c of citations) console.log(`  ${c.source}: ${c.title}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
