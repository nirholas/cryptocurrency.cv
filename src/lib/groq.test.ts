/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { callGroq, callGroqStream, flattenMessages, isGroqConfigured } from './groq';
import { resetAIProviderCooldowns } from './ai-provider';

const mockFetch = vi.fn();
global.fetch = mockFetch;

function chat(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }], usage: { total_tokens: 7 } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
const limited = () => new Response('{"error":{"message":"Rate limit reached"}}', { status: 429 });
const sent = () =>
  mockFetch.mock.calls.map(([url, init]) => ({
    host: new URL(String(url)).hostname,
    model: JSON.parse(String((init as RequestInit).body)).model as string,
    auth: ((init as RequestInit).headers as Record<string, string>).Authorization,
  }));

const ENV = ['GROQ_API_KEY', 'GROQ_FALLBACK_KEYS', 'GROQ_MODEL', 'AI_DISABLE_KEYLESS', 'OPENROUTER_API_KEY', 'NVIDIA_API_KEY', 'OPENAI_API_KEY'];
let saved: Record<string, string | undefined>;

beforeEach(() => {
  vi.clearAllMocks();
  resetAIProviderCooldowns();
  saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  for (const k of ENV) delete process.env[k];
});
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('callGroq', () => {
  it('answers from Groq when Groq answers', async () => {
    process.env.GROQ_API_KEY = 'gsk-a';
    mockFetch.mockResolvedValueOnce(chat('from groq'));
    const res = await callGroq([{ role: 'user', content: 'hi' }]);
    expect(res.content).toBe('from groq');
    expect(res.usage.totalTokens).toBe(7);
    expect(sent()[0].host).toBe('api.groq.com');
  });

  it('tries the next Groq model before the next key, since Groq meters each model separately', async () => {
    process.env.GROQ_API_KEY = 'gsk-a';
    process.env.GROQ_FALLBACK_KEYS = 'gsk-b';
    mockFetch.mockResolvedValueOnce(limited()).mockResolvedValueOnce(chat('second model'));
    await expect(callGroq([{ role: 'user', content: 'hi' }])).resolves.toMatchObject({ content: 'second model' });
    const calls = sent();
    expect(calls.map((c) => c.auth)).toEqual(['Bearer gsk-a', 'Bearer gsk-a']);
    expect(calls[0].model).not.toBe(calls[1].model);
  });

  it('moves to the next key when a key is refused', async () => {
    process.env.GROQ_API_KEY = 'gsk-revoked';
    process.env.GROQ_FALLBACK_KEYS = 'gsk-ok';
    mockFetch.mockResolvedValueOnce(new Response('{"error":"invalid key"}', { status: 401 })).mockResolvedValueOnce(chat('second key'));
    await expect(callGroq([{ role: 'user', content: 'hi' }])).resolves.toMatchObject({ content: 'second key' });
    expect(sent().map((c) => c.auth)).toEqual(['Bearer gsk-revoked', 'Bearer gsk-ok']);
  });

  it('falls back to the free chain, without Groq, when every Groq key and model is spent', async () => {
    process.env.GROQ_API_KEY = 'gsk-spent';
    mockFetch.mockImplementation((url: string) =>
      Promise.resolve(new URL(String(url)).hostname === 'api.groq.com' ? limited() : chat('from the chain')),
    );
    const res = await callGroq([
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'hi' },
    ]);
    expect(res.content).toBe('from the chain');
    const after = sent().filter((c) => c.host !== 'api.groq.com');
    expect(after).toHaveLength(1);
    expect(after[0].host).toBe('api.kilo.ai');
  });

  it('uses the free chain when no Groq key is set at all', async () => {
    mockFetch.mockResolvedValueOnce(chat('keyless answer'));
    await expect(callGroq([{ role: 'user', content: 'hi' }])).resolves.toMatchObject({ content: 'keyless answer' });
    expect(sent().map((c) => c.host)).toEqual(['api.kilo.ai']);
  });
});

describe('isGroqConfigured', () => {
  it('is true with keyless rungs even without a Groq key', () => {
    expect(isGroqConfigured()).toBe(true);
  });
  it('is false only when keyless rungs are off and no key is set', () => {
    process.env.AI_DISABLE_KEYLESS = '1';
    expect(isGroqConfigured()).toBe(false);
    process.env.GROQ_API_KEY = 'gsk-a';
    expect(isGroqConfigured()).toBe(true);
  });
});

describe('flattenMessages', () => {
  it('passes a single user message through and joins system messages', () => {
    expect(
      flattenMessages([
        { role: 'system', content: 'a' },
        { role: 'system', content: 'b' },
        { role: 'user', content: 'question' },
      ]),
    ).toEqual({ system: 'a\n\nb', user: 'question' });
  });
  it('keeps every turn of a longer conversation, labelled', () => {
    const { user } = flattenMessages([
      { role: 'user', content: 'q1' },
      { role: 'assistant', content: 'a1' },
      { role: 'user', content: 'q2' },
    ]);
    expect(user).toBe('User: q1\n\nAssistant: a1\n\nUser: q2');
  });
});

describe('callGroqStream', () => {
  it('streams over the chain in the same SSE format', async () => {
    const sse = ['data: {"choices":[{"delta":{"content":"ok"}}]}', 'data: [DONE]', ''].join('\n');
    mockFetch.mockResolvedValueOnce(new Response(sse, { status: 200 }));
    const text = await new Response(callGroqStream([{ role: 'user', content: 'hi' }]).pipeThrough(new TextEncoderStream())).text();
    expect(text).toBe('data: {"token":"ok"}\n\ndata: [DONE]\n\n');
  });
});
