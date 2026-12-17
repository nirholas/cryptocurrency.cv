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
 * Multimodal Chart Analysis Engine
 *
 * Uses vision-capable AI models (Gemini, Claude, GPT-4V) to analyze
 * cryptocurrency chart images and detect:
 * - Technical patterns (head & shoulders, double tops, triangles, etc.)
 * - Support/resistance levels
 * - Trend direction and strength
 * - Volume anomalies
 * - Key Fibonacci levels
 *
 * Can analyze:
 * - Uploaded chart screenshots
 * - TradingView chart URLs
 * - Programmatically rendered OHLC charts
 *
 * @module lib/ai-chart-analysis
 */

import { ANTHROPIC_MODEL } from './ai-models';
import {
  AIAllProvidersUnavailableError,
  AIProviderUnavailableError,
  aiComplete,
  aiVisionComplete,
  buildVisionChain,
  classifyGeminiError,
  getAIConfigOrNull,
  isAIUnavailableError,
  providerHttpError,
  type AIConfig,
} from './ai-provider';

/** Thrown when no AI provider able to run the requested analysis has a key. */
export class ChartAnalysisNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChartAnalysisNotConfiguredError';
  }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type PatternType =
  | 'head-and-shoulders'
  | 'inverse-head-and-shoulders'
  | 'double-top'
  | 'double-bottom'
  | 'triple-top'
  | 'triple-bottom'
  | 'ascending-triangle'
  | 'descending-triangle'
  | 'symmetrical-triangle'
  | 'bull-flag'
  | 'bear-flag'
  | 'rising-wedge'
  | 'falling-wedge'
  | 'cup-and-handle'
  | 'pennant'
  | 'channel-up'
  | 'channel-down'
  | 'broadening-formation'
  | 'rounding-bottom'
  | 'none-detected';

export type TrendDirection = 'strong-up' | 'up' | 'sideways' | 'down' | 'strong-down';
export type VolumeProfile = 'increasing' | 'decreasing' | 'spike' | 'dry' | 'normal';

export interface DetectedPattern {
  type: PatternType;
  confidence: number; // 0-100
  completion: number; // 0-100 (how formed is the pattern)
  target?: number; // projected price target
  invalidation?: number; // level that invalidates the pattern
  timeframe: string; // e.g., "4H", "1D"
  description: string;
}

export interface SupportResistanceLevel {
  level: number;
  type: 'support' | 'resistance';
  strength: 'weak' | 'moderate' | 'strong';
  touches: number; // how many times price tested this level
}

export interface ChartAnalysis {
  id: string;
  timestamp: string;
  symbol: string;
  timeframe: string;

  // Trend
  trend: {
    direction: TrendDirection;
    strength: number; // 0-100
    description: string;
  };

  // Patterns
  patterns: DetectedPattern[];

  // Key Levels
  levels: SupportResistanceLevel[];

  // Volume
  volume: {
    profile: VolumeProfile;
    trend: string;
    anomaly: boolean;
    description: string;
  };

  // Overall assessment
  bias: 'bullish' | 'bearish' | 'neutral';
  confidence: number;
  summary: string;
  actionableInsights: string[];

  // Fibonacci levels (if identifiable swing points)
  fibonacci?: {
    swing_low: number;
    swing_high: number;
    levels: { ratio: string; price: number }[];
  };

  // Risk/reward
  riskReward?: {
    entry: number;
    stopLoss: number;
    target1: number;
    target2?: number;
    ratio: number;
  };

  // Raw AI response for transparency
  rawAnalysis: string;
}

// ---------------------------------------------------------------------------
// Vision API Calls
// ---------------------------------------------------------------------------

async function analyzeWithGemini(
  imageBase64: string,
  mimeType: string,
  prompt: string,
  config: AIConfig
): Promise<string> {
  const { GoogleGenerativeAI } = await import('@google/generative-ai');
  const genAI = new GoogleGenerativeAI(config.apiKey);
  const model = genAI.getGenerativeModel({
    model: config.model || 'gemini-2.5-pro',
    generationConfig: {
      maxOutputTokens: 4000,
      temperature: 0.2,
      responseMimeType: 'application/json',
    },
  });

  try {
    const result = await model.generateContent([
      { text: prompt },
      {
        inlineData: {
          data: imageBase64,
          mimeType,
        },
      },
    ]);
    return result.response.text();
  } catch (err) {
    throw classifyGeminiError(err);
  }
}

async function analyzeWithClaude(
  imageBase64: string,
  mimeType: string,
  prompt: string,
  config: AIConfig
): Promise<string> {
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 4000,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: {
                type: 'base64',
                media_type: mimeType,
                data: imageBase64,
              },
            },
            { type: 'text', text: prompt },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    throw providerHttpError('anthropic', response.status, 'Claude vision');
  }

  const data = (await response.json()) as { content?: { type?: string; text?: unknown }[] };
  const text = data.content?.find((block) => block.type === 'text')?.text;
  if (typeof text !== 'string' || !text) {
    throw new AIProviderUnavailableError('anthropic', 502, 'Claude vision returned no text');
  }
  return text;
}

async function analyzeWithOpenAI(
  imageBase64: string,
  mimeType: string,
  prompt: string,
  config: AIConfig
): Promise<string> {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image_url',
              image_url: {
                url: `data:${mimeType};base64,${imageBase64}`,
                detail: 'high',
              },
            },
            { type: 'text', text: prompt },
          ],
        },
      ],
      max_tokens: 4000,
      temperature: 0.2,
      response_format: { type: 'json_object' },
    }),
  });

  if (!response.ok) {
    throw providerHttpError('openai', response.status, 'OpenAI vision');
  }

  const data = (await response.json()) as { choices?: { message?: { content?: unknown } }[] };
  const text = data.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text) {
    throw new AIProviderUnavailableError('openai', 502, 'OpenAI vision returned no text');
  }
  return text;
}

// ---------------------------------------------------------------------------
// Chart Analysis Prompt
// ---------------------------------------------------------------------------

function buildChartPrompt(symbol?: string, timeframe?: string): string {
  return `You are an expert technical analyst examining a cryptocurrency price chart.

Analyze this chart image and provide a detailed technical analysis.

${symbol ? `Symbol: ${symbol}` : ''}
${timeframe ? `Timeframe: ${timeframe}` : ''}

OUTPUT: Respond with a JSON object with these fields:
{
  "symbol": "detected or provided symbol",
  "timeframe": "detected or provided timeframe",
  "trend": {
    "direction": "strong-up"|"up"|"sideways"|"down"|"strong-down",
    "strength": 0-100,
    "description": "Brief trend description"
  },
  "patterns": [
    {
      "type": "pattern name from: head-and-shoulders, inverse-head-and-shoulders, double-top, double-bottom, triple-top, triple-bottom, ascending-triangle, descending-triangle, symmetrical-triangle, bull-flag, bear-flag, rising-wedge, falling-wedge, cup-and-handle, pennant, channel-up, channel-down, broadening-formation, rounding-bottom, none-detected",
      "confidence": 0-100,
      "completion": 0-100,
      "target": price_target_number_or_null,
      "invalidation": invalidation_level_or_null,
      "timeframe": "timeframe of the pattern",
      "description": "Pattern description"
    }
  ],
  "levels": [
    {
      "level": price_number,
      "type": "support"|"resistance",
      "strength": "weak"|"moderate"|"strong",
      "touches": number_of_touches
    }
  ],
  "volume": {
    "profile": "increasing"|"decreasing"|"spike"|"dry"|"normal",
    "trend": "Brief volume trend description",
    "anomaly": true|false,
    "description": "Volume analysis"
  },
  "fibonacci": {
    "swing_low": number_or_null,
    "swing_high": number_or_null,
    "levels": [{"ratio": "0.236", "price": number}, ...]
  },
  "riskReward": {
    "entry": suggested_entry,
    "stopLoss": stop_loss_level,
    "target1": first_target,
    "target2": second_target_or_null,
    "ratio": risk_reward_ratio
  },
  "bias": "bullish"|"bearish"|"neutral",
  "confidence": 0-100,
  "summary": "2-3 sentence executive summary of the chart",
  "actionableInsights": ["insight1", "insight2", "insight3"]
}

ANALYSIS RULES:
- Be precise with price levels — use the actual numbers visible on the chart
- Only report patterns you can genuinely identify, not speculate
- If no clear pattern exists, use "none-detected"
- Confidence should reflect how clearly the pattern/level is visible
- Include at least 2 support/resistance levels
- Actionable insights should be specific trades or levels to watch
- Respond ONLY with valid JSON`;
}

// ---------------------------------------------------------------------------
// Main Analysis Function
// ---------------------------------------------------------------------------

/**
 * Analyze a chart image using multimodal AI.
 *
 * @param imageBase64 - Base64 encoded chart image
 * @param mimeType - Image MIME type (image/png, image/jpeg, image/webp)
 * @param symbol - Optional trading pair symbol
 * @param timeframe - Optional chart timeframe
 */
export async function analyzeChart(
  imageBase64: string,
  mimeType: string,
  symbol?: string,
  timeframe?: string
): Promise<ChartAnalysis> {
  // Vision providers in order: Gemini when keyed, then the free vision chain
  // (OpenRouter ':free' and Kilo's keyless pool), then the paid ones when keyed.
  const geminiConfig = getVisionConfig('gemini');
  const anthropicConfig = getVisionConfig('anthropic');
  const openaiConfig = getVisionConfig('openai');
  const hasFreeVision = buildVisionChain().length > 0;

  type VisionStep = { name: string; run: () => Promise<string> };
  const prompt = buildChartPrompt(symbol, timeframe);
  const steps: VisionStep[] = [
    ...(geminiConfig ? [{ name: 'gemini', run: () => analyzeWithGemini(imageBase64, mimeType, prompt, geminiConfig) }] : []),
    ...(hasFreeVision
      ? [{ name: 'free vision chain', run: () => aiVisionComplete(prompt, { mimeType, base64: imageBase64 }, { maxTokens: 4000, temperature: 0.2 }) }]
      : []),
    ...(anthropicConfig ? [{ name: 'anthropic', run: () => analyzeWithClaude(imageBase64, mimeType, prompt, anthropicConfig) }] : []),
    ...(openaiConfig ? [{ name: 'openai', run: () => analyzeWithOpenAI(imageBase64, mimeType, prompt, openaiConfig) }] : []),
  ];

  if (steps.length === 0) {
    throw new ChartAnalysisNotConfiguredError(
      'No vision-capable AI provider available. Set OPENROUTER_API_KEY (":free" models), GEMINI_API_KEY, or allow the keyless providers (unset AI_DISABLE_KEYLESS).'
    );
  }

  let rawAnalysis = '';
  const failures: unknown[] = [];

  // Try each provider until one succeeds
  for (const step of steps) {
    try {
      rawAnalysis = stripJsonFences(await step.run());
      break; // success
    } catch (err) {
      failures.push(err);
      console.warn(`[Chart Analysis] ${step.name} failed:`, err);
    }
  }

  if (!rawAnalysis) {
    // Quota, billing, auth and outages on every provider are a 503, not a bug.
    // Anything else is rethrown so it surfaces as a server error.
    const unexpected = failures.find((err) => !isAIUnavailableError(err));
    if (unexpected) throw unexpected;
    throw new AIAllProvidersUnavailableError(failures.map((err) => (err as Error).message));
  }

  // Parse the JSON response
  try {
    const parsed = JSON.parse(rawAnalysis);
    return {
      id: `chart-${Date.now()}`,
      timestamp: new Date().toISOString(),
      symbol: parsed.symbol || symbol || 'UNKNOWN',
      timeframe: parsed.timeframe || timeframe || 'unknown',
      trend: parsed.trend || { direction: 'sideways', strength: 50, description: '' },
      patterns: (parsed.patterns || []).map((p: Record<string, unknown>) => ({
        type: p.type || 'none-detected',
        confidence: typeof p.confidence === 'number' ? p.confidence : 50,
        completion: typeof p.completion === 'number' ? p.completion : 50,
        target: typeof p.target === 'number' ? p.target : undefined,
        invalidation: typeof p.invalidation === 'number' ? p.invalidation : undefined,
        timeframe: p.timeframe || timeframe || '',
        description: p.description || '',
      })),
      levels: (parsed.levels || []).map((l: Record<string, unknown>) => ({
        level: typeof l.level === 'number' ? l.level : 0,
        type: l.type || 'support',
        strength: l.strength || 'moderate',
        touches: typeof l.touches === 'number' ? l.touches : 1,
      })),
      volume: parsed.volume || {
        profile: 'normal',
        trend: '',
        anomaly: false,
        description: '',
      },
      bias: parsed.bias || 'neutral',
      confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 50,
      summary: parsed.summary || '',
      actionableInsights: Array.isArray(parsed.actionableInsights) ? parsed.actionableInsights : [],
      fibonacci: parsed.fibonacci || undefined,
      riskReward: parsed.riskReward || undefined,
      rawAnalysis,
    };
  } catch {
    // If JSON parsing fails, still return what we can
    return {
      id: `chart-${Date.now()}`,
      timestamp: new Date().toISOString(),
      symbol: symbol || 'UNKNOWN',
      timeframe: timeframe || 'unknown',
      trend: { direction: 'sideways', strength: 50, description: '' },
      patterns: [],
      levels: [],
      volume: { profile: 'normal', trend: '', anomaly: false, description: '' },
      bias: 'neutral',
      confidence: 0,
      summary: 'Failed to parse analysis. Raw response included.',
      actionableInsights: [],
      rawAnalysis,
    };
  }
}

/**
 * Analyze an OHLC dataset directly (without image).
 * Converts price data to a text description for analysis.
 */
export async function analyzeOHLCData(
  candles: { open: number; high: number; low: number; close: number; volume?: number; timestamp: number }[],
  symbol: string,
  timeframe: string
): Promise<ChartAnalysis> {
  if (!getAIConfigOrNull()) {
    throw new ChartAnalysisNotConfiguredError('No AI provider configured');
  }

  // Build a text representation of the OHLC data
  const recent = candles.slice(-30); // last 30 candles
  const priceRange = {
    high: Math.max(...recent.map(c => c.high)),
    low: Math.min(...recent.map(c => c.low)),
    currentClose: recent[recent.length - 1]?.close ?? 0,
    previousClose: recent[recent.length - 2]?.close ?? 0,
  };

  const ohlcText = recent
    .map(c => {
      const date = new Date(c.timestamp).toISOString().split('T')[0];
      return `${date}: O=${c.open.toFixed(2)} H=${c.high.toFixed(2)} L=${c.low.toFixed(2)} C=${c.close.toFixed(2)}${c.volume ? ` V=${c.volume}` : ''}`;
    })
    .join('\n');

  const prompt = `Analyze this ${symbol} ${timeframe} OHLC price data as a technical analyst.

PRICE RANGE: $${priceRange.low.toFixed(2)} — $${priceRange.high.toFixed(2)}
CURRENT: $${priceRange.currentClose.toFixed(2)}
CHANGE: ${priceRange.previousClose ? `${(((priceRange.currentClose - priceRange.previousClose) / priceRange.previousClose) * 100).toFixed(2)}%` : 'n/a'}

OHLC DATA (last ${recent.length} candles):
${ohlcText}

${buildChartPrompt(symbol, timeframe)}`;

  const rawAnalysis = await aiComplete(
    'You are an expert crypto technical analyst.',
    prompt,
    { maxTokens: 4000, temperature: 0.2, jsonMode: true }
  );

  // A SyntaxError here means the model ignored JSON mode; callers map it to a 502.
  const parsed = JSON.parse(rawAnalysis);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new SyntaxError('AI analysis is not a JSON object');
  }

  return {
    id: `ohlc-${Date.now()}`,
    timestamp: new Date().toISOString(),
    symbol,
    timeframe,
    trend: parsed.trend || { direction: 'sideways', strength: 50, description: '' },
    patterns: parsed.patterns || [],
    levels: parsed.levels || [],
    volume: parsed.volume || { profile: 'normal', trend: '', anomaly: false, description: '' },
    bias: parsed.bias || 'neutral',
    confidence: parsed.confidence || 50,
    summary: parsed.summary || '',
    actionableInsights: parsed.actionableInsights || [],
    fibonacci: parsed.fibonacci,
    riskReward: parsed.riskReward,
    rawAnalysis,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Remove a markdown code fence some models wrap their JSON in. */
function stripJsonFences(text: string): string {
  const fenced = text.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1] : text.trim();
}

function getVisionConfig(provider: string): AIConfig | null {
  switch (provider) {
    case 'gemini': {
      const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY;
      return key ? { provider: 'gemini', model: 'gemini-2.5-pro', apiKey: key } : null;
    }
    case 'anthropic': {
      const key = process.env.ANTHROPIC_API_KEY;
      return key ? { provider: 'anthropic', model: ANTHROPIC_MODEL, apiKey: key } : null;
    }
    case 'openai': {
      const key = process.env.OPENAI_API_KEY;
      return key ? { provider: 'openai', model: 'gpt-4o', apiKey: key } : null;
    }
    default:
      return null;
  }
}
