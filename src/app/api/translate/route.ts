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
 * Real-time Content Translation API
 * POST /api/translate
 *
 * Translates content on-the-fly for dynamic content
 */

import { type NextRequest, NextResponse } from 'next/server';
import { type Locale, locales, localeNames } from '@/i18n/config';

import { readJsonBody } from '@/lib/json-body';
import { callGroq, isGroqConfigured } from '@/lib/groq';

export async function POST(request: NextRequest) {
  try {
    const jsonBody = await readJsonBody(request);
    if (!jsonBody.ok) return jsonBody.response;
    const body = jsonBody.body;
    const { text, texts, targetLocale, context = 'cryptocurrency news' } = body;

    // Validate target locale
    if (!targetLocale || !locales.includes(targetLocale as Locale)) {
      return NextResponse.json(
        { error: 'Invalid target locale', supportedLocales: locales },
        { status: 400 },
      );
    }

    // Groq first, then the free provider chain (see callGroq).
    if (!isGroqConfigured()) {
      return NextResponse.json({ error: 'Translation service not configured' }, { status: 503 });
    }

    const targetLanguage = localeNames[targetLocale as Locale] || targetLocale;

    // Single text translation
    if (text && typeof text === 'string') {
      const translation = await translateText(text, targetLanguage, context);
      return NextResponse.json({
        original: text,
        translation,
        locale: targetLocale,
        language: targetLanguage,
      });
    }

    // Batch translation
    if (texts && Array.isArray(texts)) {
      const translations = await Promise.all(
        texts.map((t: string) => translateText(t, targetLanguage, context)),
      );

      return NextResponse.json({
        translations,
        locale: targetLocale,
        language: targetLanguage,
        count: translations.length,
      });
    }

    return NextResponse.json(
      { error: 'Either "text" or "texts" field is required' },
      { status: 400 },
    );
  } catch (error) {
    console.error('Translation API error:', error);
    return NextResponse.json({ error: 'Translation failed' }, { status: 500 });
  }
}

/**
 * Translate one text: Groq first, then the free provider chain (see callGroq).
 * Returns the original text when no provider can answer, so a translation
 * request never fails outright.
 */
async function translateText(text: string, targetLanguage: string, context: string): Promise<string> {
  if (!text.trim()) return text;

  const prompt = `Translate the following text to ${targetLanguage}.
Context: ${context}
Preserve all formatting, markdown, and special characters.
Only return the translation, no explanations or additional text.

Text:
${text}`;

  try {
    const response = await callGroq(
      [
        {
          role: 'system',
          content: 'You are a professional translator specializing in cryptocurrency and financial news.',
        },
        { role: 'user', content: prompt },
      ],
      // Room for longer translations, capped so one huge text cannot ask for an unbounded budget.
      { temperature: 0.3, maxTokens: Math.min(text.length * 3 + 64, 8192) },
    );
    return response.content.trim() || text;
  } catch (error) {
    console.error('AI translation failed:', (error as Error).message);
    return text; // Return original on error
  }
}

export async function GET() {
  // Return available locales
  return NextResponse.json({
    availableLocales: locales,
    localeNames,
    totalLanguages: locales.length,
    usage: {
      endpoint: '/api/translate',
      method: 'POST',
      body: {
        text: 'Single text to translate',
        texts: ['Array', 'of', 'texts'],
        targetLocale: 'Language code (e.g., "es", "zh-CN")',
        context: 'Optional context for better translations',
      },
    },
  });
}
