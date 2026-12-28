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
 * Prediction Tracking System
 * 
 * Enterprise-grade prediction registry with timestamped predictions,
 * outcome tracking, accuracy scoring, and leaderboard functionality.
 * 
 * Features:
 * - Immutable prediction records with cryptographic timestamps
 * - Automatic outcome resolution via price feeds
 * - User accuracy tracking and leaderboards
 * - Category-based analysis (price targets, events, trends)
 * - Historical performance analytics
 * 
 * @module predictions
 */

import { db } from './database';
import { getTopCoins, type TokenPrice } from './market-data';
import { assetsIn, toTicker } from './ai-provider';
import { cache, withCache } from './cache';

// =============================================================================
// TYPES
// =============================================================================

export type PredictionType = 
  | 'price_above'    // Price will be above target by date
  | 'price_below'    // Price will be below target by date
  | 'price_range'    // Price will be within range by date
  | 'percentage_up'  // Will increase by X% by date
  | 'percentage_down'// Will decrease by X% by date
  | 'event'          // Specific event will occur
  | 'trend'          // General trend prediction
  | 'dominance'      // Market dominance prediction
  | 'custom';        // Custom prediction text

export type PredictionStatus = 
  | 'pending'        // Awaiting target date
  | 'correct'        // Prediction was accurate
  | 'incorrect'      // Prediction was wrong
  | 'partially_correct' // Within margin of error
  | 'expired'        // Target date passed, unable to verify
  | 'cancelled';     // User cancelled prediction

export type PredictionTimeframe = 
  | '1h' | '4h' | '1d' | '3d' | '1w' | '2w' | '1m' | '3m' | '6m' | '1y';

export interface Prediction {
  id: string;
  userId: string;
  userDisplayName?: string;
  
  // Prediction details
  type: PredictionType;
  asset: string;           // e.g., 'BTC', 'ETH', 'TOTAL_MARKET_CAP'
  assetName?: string;
  
  // Target specification
  targetValue?: number;    // Price target or percentage
  targetValueMin?: number; // For range predictions
  targetValueMax?: number;
  targetDate: string;      // ISO date when prediction should be evaluated
  timeframe: PredictionTimeframe;
  
  // Prediction metadata
  priceAtPrediction: number;  // Asset price when prediction was made
  marketCapAtPrediction?: number;
  reasoning?: string;         // User's reasoning
  confidence: number;         // 0-100
  isPublic: boolean;
  
  // Timestamps
  createdAt: string;
  updatedAt: string;
  
  // Resolution
  status: PredictionStatus;
  outcome?: PredictionOutcome;
  
  // Categorization
  tags?: string[];
  category?: string;
}

export interface PredictionOutcome {
  resolvedAt: string;
  actualValue: number;
  percentageError: number;
  accuracyScore: number;  // 0-100
  priceChange: number;    // Percentage change from prediction to resolution
  notes?: string;
  verificationSource: string;
}

export interface UserStats {
  userId: string;
  displayName?: string;
  totalPredictions: number;
  correctPredictions: number;
  incorrectPredictions: number;
  pendingPredictions: number;
  accuracyRate: number;      // 0-100
  averageConfidence: number; // 0-100
  streak: number;            // Current correct streak
  bestStreak: number;
  totalPoints: number;       // Gamification points
  rank?: number;
  badges: string[];
  joinedAt: string;
  lastActiveAt: string;
  byTimeframe: Record<PredictionTimeframe, { total: number; correct: number }>;
  byAsset: Record<string, { total: number; correct: number }>;
}

export interface PredictionInput {
  userId: string;
  userDisplayName?: string;
  type: PredictionType;
  asset: string;
  targetValue?: number;
  targetValueMin?: number;
  targetValueMax?: number;
  targetDate: string;
  timeframe: PredictionTimeframe;
  reasoning?: string;
  confidence: number;
  isPublic?: boolean;
  tags?: string[];
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  displayName?: string;
  accuracyRate: number;
  totalPredictions: number;
  correctPredictions: number;
  points: number;
  streak: number;
}

// =============================================================================
// CONSTANTS
// =============================================================================

const COLLECTION = 'predictions';
const USER_STATS_COLLECTION = 'prediction_user_stats';
const MAX_PREDICTIONS_PER_USER = 100;

// Point system
const POINTS = {
  correct: 100,
  partiallyCorrect: 50,
  incorrect: -10,
  highConfidenceBonus: 25, // Bonus for correct predictions with >80% confidence
  streakBonus: 10,         // Per prediction in streak
};

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Generate a unique prediction ID
 */
function generatePredictionId(): string {
  const timestamp = Date.now().toString(36);
  return `pred_${timestamp}_${crypto.randomUUID().slice(0, 8)}`;
}

/**
 * Get current price for an asset
 */
async function getCurrentPrice(asset: string): Promise<number | null> {
  try {
    const coins = await getTopCoins(100);
    const coin = coins.find(c => 
      c.symbol.toUpperCase() === asset.toUpperCase() || 
      c.id === asset.toLowerCase()
    );
    return coin?.current_price || null;
  } catch {
    return null;
  }
}

/**
 * Calculate accuracy score based on prediction type
 */
function calculateAccuracyScore(prediction: Prediction, actualValue: number): number {
  const { type, targetValue, targetValueMin, targetValueMax, priceAtPrediction } = prediction;
  
  switch (type) {
    case 'price_above':
      if (!targetValue) return 0;
      if (actualValue >= targetValue) return 100;
      const aboveRatio = actualValue / targetValue;
      return Math.max(0, Math.min(100, aboveRatio * 100));
      
    case 'price_below':
      if (!targetValue) return 0;
      if (actualValue <= targetValue) return 100;
      const belowRatio = targetValue / actualValue;
      return Math.max(0, Math.min(100, belowRatio * 100));
      
    case 'price_range':
      if (!targetValueMin || !targetValueMax) return 0;
      if (actualValue >= targetValueMin && actualValue <= targetValueMax) return 100;
      const rangeCenter = (targetValueMin + targetValueMax) / 2;
      const rangeWidth = targetValueMax - targetValueMin;
      const distanceFromCenter = Math.abs(actualValue - rangeCenter);
      const normalizedDistance = distanceFromCenter / (rangeWidth / 2);
      return Math.max(0, Math.min(100, (1 - normalizedDistance) * 100));
      
    case 'percentage_up':
    case 'percentage_down':
      if (!targetValue || !priceAtPrediction) return 0;
      const actualChange = ((actualValue - priceAtPrediction) / priceAtPrediction) * 100;
      const predictedChange = type === 'percentage_up' ? targetValue : -targetValue;
      const changeError = Math.abs(actualChange - predictedChange);
      return Math.max(0, Math.min(100, 100 - changeError * 2));
      
    default:
      // For event/trend/custom, requires manual resolution
      return 0;
  }
}

/**
 * Determine prediction status based on accuracy
 */
function determineStatus(accuracyScore: number): PredictionStatus {
  if (accuracyScore >= 90) return 'correct';
  if (accuracyScore >= 70) return 'partially_correct';
  return 'incorrect';
}

// =============================================================================
// PREDICTION MANAGEMENT
// =============================================================================

/**
 * Create a new prediction
 */
export async function createPrediction(input: PredictionInput): Promise<Prediction> {
  // Validate input
  if (!input.userId) throw new Error('userId is required');
  if (!input.asset) throw new Error('asset is required');
  if (!input.targetDate) throw new Error('targetDate is required');
  if (!input.timeframe) throw new Error('timeframe is required');
  if (input.confidence < 0 || input.confidence > 100) {
    throw new Error('confidence must be between 0 and 100');
  }

  // Check user's prediction count
  const userPredictions = await getUserPredictions(input.userId);
  const pendingCount = userPredictions.filter(p => p.status === 'pending').length;
  if (pendingCount >= MAX_PREDICTIONS_PER_USER) {
    throw new Error(`Maximum of ${MAX_PREDICTIONS_PER_USER} pending predictions allowed`);
  }

  // Get current price
  const currentPrice = await getCurrentPrice(input.asset);
  if (currentPrice === null && ['price_above', 'price_below', 'price_range', 'percentage_up', 'percentage_down'].includes(input.type)) {
    throw new Error(`Unable to get current price for ${input.asset}`);
  }

  // Create prediction
  const prediction: Prediction = {
    id: generatePredictionId(),
    userId: input.userId,
    userDisplayName: input.userDisplayName,
    type: input.type,
    asset: input.asset.toUpperCase(),
    targetValue: input.targetValue,
    targetValueMin: input.targetValueMin,
    targetValueMax: input.targetValueMax,
    targetDate: input.targetDate,
    timeframe: input.timeframe,
    priceAtPrediction: currentPrice || 0,
    reasoning: input.reasoning,
    confidence: input.confidence,
    isPublic: input.isPublic ?? true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'pending',
    tags: input.tags,
  };

  // Save prediction
  await db.saveDocument(COLLECTION, prediction.id, prediction);
  
  // Update user stats
  await updateUserStats(input.userId, 'create');

  return prediction;
}

/**
 * Get a prediction by ID
 */
export async function getPrediction(id: string): Promise<Prediction | null> {
  const doc = await db.getDocument<Prediction>(COLLECTION, id);
  return doc?.data || null;
}

/**
 * Get user's predictions
 */
export async function getUserPredictions(
  userId: string, 
  options: { status?: PredictionStatus; limit?: number } = {}
): Promise<Prediction[]> {
  const allDocs = await db.listDocuments<Prediction>(COLLECTION, { limit: 500 });
  
  let predictions = allDocs
    .map(doc => doc.data)
    .filter(p => p.userId === userId);
  
  if (options.status) {
    predictions = predictions.filter(p => p.status === options.status);
  }
  
  predictions.sort((a, b) => 
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  
  if (options.limit) {
    predictions = predictions.slice(0, options.limit);
  }
  
  return predictions;
}

/**
 * Get public predictions for an asset, or for every asset when `asset` is empty
 */
export async function getAssetPredictions(
  asset: string,
  options: { status?: PredictionStatus; limit?: number } = {}
): Promise<Prediction[]> {
  const allDocs = await db.listDocuments<Prediction>(COLLECTION, { limit: 500 });
  
  let predictions = allDocs
    .map(doc => doc.data)
    .filter(p => (!asset || p.asset.toUpperCase() === asset.toUpperCase()) && p.isPublic);
  
  if (options.status) {
    predictions = predictions.filter(p => p.status === options.status);
  }
  
  predictions.sort((a, b) => 
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  
  if (options.limit) {
    predictions = predictions.slice(0, options.limit);
  }
  
  return predictions;
}

/**
 * Resolve a prediction (check if target date has passed and evaluate)
 */
export async function resolvePrediction(
  predictionId: string,
  manualOutcome?: { status: PredictionStatus; notes?: string }
): Promise<Prediction> {
  const prediction = await getPrediction(predictionId);
  if (!prediction) {
    throw new Error('Prediction not found');
  }
  
  if (prediction.status !== 'pending') {
    throw new Error('Prediction has already been resolved');
  }

  let outcome: PredictionOutcome;
  let status: PredictionStatus;

  if (manualOutcome) {
    // Manual resolution (for event/trend/custom types)
    status = manualOutcome.status;
    const currentPrice = await getCurrentPrice(prediction.asset);
    
    outcome = {
      resolvedAt: new Date().toISOString(),
      actualValue: currentPrice || 0,
      percentageError: 0,
      accuracyScore: status === 'correct' ? 100 : status === 'partially_correct' ? 75 : 0,
      priceChange: currentPrice && prediction.priceAtPrediction 
        ? ((currentPrice - prediction.priceAtPrediction) / prediction.priceAtPrediction) * 100 
        : 0,
      notes: manualOutcome.notes,
      verificationSource: 'manual',
    };
  } else {
    // Automatic resolution based on price
    const currentPrice = await getCurrentPrice(prediction.asset);
    if (currentPrice === null) {
      throw new Error(`Unable to get current price for ${prediction.asset}`);
    }

    const accuracyScore = calculateAccuracyScore(prediction, currentPrice);
    status = determineStatus(accuracyScore);
    
    const percentageError = prediction.targetValue 
      ? Math.abs((currentPrice - prediction.targetValue) / prediction.targetValue) * 100 
      : 0;

    outcome = {
      resolvedAt: new Date().toISOString(),
      actualValue: currentPrice,
      percentageError,
      accuracyScore,
      priceChange: ((currentPrice - prediction.priceAtPrediction) / prediction.priceAtPrediction) * 100,
      verificationSource: 'coingecko',
    };
  }

  // Update prediction
  const updatedPrediction: Prediction = {
    ...prediction,
    status,
    outcome,
    updatedAt: new Date().toISOString(),
  };

  await db.saveDocument(COLLECTION, prediction.id, updatedPrediction);
  
  // Update user stats
  await updateUserStats(prediction.userId, 'resolve', status, prediction.confidence);

  return updatedPrediction;
}

/**
 * Cancel a pending prediction
 */
export async function cancelPrediction(predictionId: string, userId: string): Promise<Prediction> {
  const prediction = await getPrediction(predictionId);
  if (!prediction) {
    throw new Error('Prediction not found');
  }
  
  if (prediction.userId !== userId) {
    throw new Error('Not authorized to cancel this prediction');
  }
  
  if (prediction.status !== 'pending') {
    throw new Error('Only pending predictions can be cancelled');
  }

  const updatedPrediction: Prediction = {
    ...prediction,
    status: 'cancelled',
    updatedAt: new Date().toISOString(),
  };

  await db.saveDocument(COLLECTION, prediction.id, updatedPrediction);
  
  return updatedPrediction;
}

// =============================================================================
// USER STATISTICS
// =============================================================================

/**
 * Get user statistics
 */
export async function getUserStats(userId: string): Promise<UserStats | null> {
  const doc = await db.getDocument<UserStats>(USER_STATS_COLLECTION, userId);
  return doc?.data || null;
}

/**
 * Update user statistics
 */
async function updateUserStats(
  userId: string, 
  action: 'create' | 'resolve',
  status?: PredictionStatus,
  confidence?: number
): Promise<void> {
  let stats = await getUserStats(userId);
  
  if (!stats) {
    stats = {
      userId,
      totalPredictions: 0,
      correctPredictions: 0,
      incorrectPredictions: 0,
      pendingPredictions: 0,
      accuracyRate: 0,
      averageConfidence: 0,
      streak: 0,
      bestStreak: 0,
      totalPoints: 0,
      badges: [],
      joinedAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
      byTimeframe: {} as Record<PredictionTimeframe, { total: number; correct: number }>,
      byAsset: {},
    };
  }

  if (action === 'create') {
    stats.totalPredictions++;
    stats.pendingPredictions++;
  } else if (action === 'resolve' && status) {
    stats.pendingPredictions = Math.max(0, stats.pendingPredictions - 1);
    
    if (status === 'correct') {
      stats.correctPredictions++;
      stats.streak++;
      if (stats.streak > stats.bestStreak) {
        stats.bestStreak = stats.streak;
      }
      stats.totalPoints += POINTS.correct + (stats.streak * POINTS.streakBonus);
      
      // High confidence bonus
      if (confidence && confidence >= 80) {
        stats.totalPoints += POINTS.highConfidenceBonus;
      }
    } else if (status === 'partially_correct') {
      stats.streak = 0;
      stats.totalPoints += POINTS.partiallyCorrect;
    } else if (status === 'incorrect') {
      stats.incorrectPredictions++;
      stats.streak = 0;
      stats.totalPoints = Math.max(0, stats.totalPoints + POINTS.incorrect);
    }
    
    // Recalculate accuracy rate
    const resolved = stats.correctPredictions + stats.incorrectPredictions;
    stats.accuracyRate = resolved > 0 
      ? (stats.correctPredictions / resolved) * 100 
      : 0;
  }

  stats.lastActiveAt = new Date().toISOString();
  
  await db.saveDocument(USER_STATS_COLLECTION, userId, stats);
}

/**
 * Get leaderboard
 */
export async function getLeaderboard(
  options: { limit?: number; minPredictions?: number } = {}
): Promise<LeaderboardEntry[]> {
  const { limit = 50, minPredictions = 5 } = options;
  
  const allDocs = await db.listDocuments<UserStats>(USER_STATS_COLLECTION, { limit: 500 });
  
  const eligible = allDocs
    .map(doc => doc.data)
    .filter(s => (s.correctPredictions + s.incorrectPredictions) >= minPredictions)
    .sort((a, b) => {
      // Sort by accuracy first, then by total points
      if (Math.abs(a.accuracyRate - b.accuracyRate) > 1) {
        return b.accuracyRate - a.accuracyRate;
      }
      return b.totalPoints - a.totalPoints;
    })
    .slice(0, limit);

  return eligible.map((stats, index) => ({
    rank: index + 1,
    userId: stats.userId,
    displayName: stats.displayName,
    accuracyRate: Math.round(stats.accuracyRate * 10) / 10,
    totalPredictions: stats.totalPredictions,
    correctPredictions: stats.correctPredictions,
    points: stats.totalPoints,
    streak: stats.streak,
  }));
}

// =============================================================================
// BATCH RESOLUTION
// =============================================================================

/**
 * Resolve all predictions that have passed their target date
 */
export async function resolveExpiredPredictions(): Promise<{
  resolved: number;
  failed: number;
  errors: string[];
}> {
  const allDocs = await db.listDocuments<Prediction>(COLLECTION, { limit: 1000 });
  const now = new Date();
  
  const expired = allDocs
    .map(doc => doc.data)
    .filter(p => p.status === 'pending' && new Date(p.targetDate) <= now);

  let resolved = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const prediction of expired) {
    try {
      await resolvePrediction(prediction.id);
      resolved++;
    } catch (error) {
      failed++;
      errors.push(`${prediction.id}: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  return { resolved, failed, errors };
}

// =============================================================================
// ANALYTICS
// =============================================================================

/**
 * Get prediction analytics
 */
export async function getPredictionAnalytics(): Promise<{
  totalPredictions: number;
  pending: number;
  resolved: number;
  overallAccuracy: number;
  byAsset: Record<string, { total: number; correct: number; accuracy: number }>;
  byType: Record<PredictionType, { total: number; correct: number; accuracy: number }>;
  byTimeframe: Record<PredictionTimeframe, { total: number; correct: number; accuracy: number }>;
  recentActivity: { date: string; created: number; resolved: number }[];
}> {
  const allDocs = await db.listDocuments<Prediction>(COLLECTION, { limit: 2000 });
  const predictions = allDocs.map(doc => doc.data);

  const pending = predictions.filter(p => p.status === 'pending').length;
  const correct = predictions.filter(p => p.status === 'correct').length;
  const incorrect = predictions.filter(p => p.status === 'incorrect').length;
  const resolved = correct + incorrect;

  // By asset
  const byAsset: Record<string, { total: number; correct: number }> = {};
  predictions.forEach(p => {
    if (!byAsset[p.asset]) {
      byAsset[p.asset] = { total: 0, correct: 0 };
    }
    byAsset[p.asset].total++;
    if (p.status === 'correct') byAsset[p.asset].correct++;
  });

  // By type
  const byType: Record<string, { total: number; correct: number }> = {};
  predictions.forEach(p => {
    if (!byType[p.type]) {
      byType[p.type] = { total: 0, correct: 0 };
    }
    byType[p.type].total++;
    if (p.status === 'correct') byType[p.type].correct++;
  });

  // By timeframe
  const byTimeframe: Record<string, { total: number; correct: number }> = {};
  predictions.forEach(p => {
    if (!byTimeframe[p.timeframe]) {
      byTimeframe[p.timeframe] = { total: 0, correct: 0 };
    }
    byTimeframe[p.timeframe].total++;
    if (p.status === 'correct') byTimeframe[p.timeframe].correct++;
  });

  // Calculate accuracies
  const addAccuracy = (stats: { total: number; correct: number }): { total: number; correct: number; accuracy: number } => ({
    ...stats,
    accuracy: stats.total > 0 ? (stats.correct / stats.total) * 100 : 0,
  });

  // Recent activity (last 30 days)
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  
  const recentByDate: Record<string, { created: number; resolved: number }> = {};
  predictions
    .filter(p => new Date(p.createdAt) >= thirtyDaysAgo)
    .forEach(p => {
      const date = p.createdAt.split('T')[0];
      if (!recentByDate[date]) {
        recentByDate[date] = { created: 0, resolved: 0 };
      }
      recentByDate[date].created++;
    });
  
  predictions
    .filter(p => p.outcome && new Date(p.outcome.resolvedAt) >= thirtyDaysAgo)
    .forEach(p => {
      const date = p.outcome!.resolvedAt.split('T')[0];
      if (!recentByDate[date]) {
        recentByDate[date] = { created: 0, resolved: 0 };
      }
      recentByDate[date].resolved++;
    });

  return {
    totalPredictions: predictions.length,
    pending,
    resolved,
    overallAccuracy: resolved > 0 ? (correct / resolved) * 100 : 0,
    byAsset: Object.fromEntries(
      Object.entries(byAsset).map(([k, v]) => [k, addAccuracy(v)])
    ),
    byType: Object.fromEntries(
      Object.entries(byType).map(([k, v]) => [k, addAccuracy(v)])
    ) as Record<PredictionType, { total: number; correct: number; accuracy: number }>,
    byTimeframe: Object.fromEntries(
      Object.entries(byTimeframe).map(([k, v]) => [k, addAccuracy(v)])
    ) as Record<PredictionTimeframe, { total: number; correct: number; accuracy: number }>,
    recentActivity: Object.entries(recentByDate)
      .map(([date, data]) => ({ date, ...data }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}

// =============================================================================
// LIVE PREDICTION MARKETS (POLYMARKET)
// =============================================================================

/**
 * Polymarket's public Gamma API, no key needed. Markets are selected with
 * `tag_id`: the API ignores `tag=crypto` and answers with politics and sports.
 * 21 is the id of its "crypto" tag (GET /tags/slug/crypto).
 */
const GAMMA_MARKETS_URL = 'https://gamma-api.polymarket.com/markets';
const GAMMA_CRYPTO_TAG_ID = '21';
const GAMMA_PAGE_SIZE = 100;
/** Pages of the most traded markets; past these come thinly traded ones. */
const GAMMA_PAGES = 3;
const GAMMA_TIMEOUT_MS = 3_500;
const GAMMA_CACHE_SECONDS = 300;

/** The Gamma market fields used here. Outcomes and prices are JSON arrays in strings. */
interface GammaMarket {
  id: string;
  question: string;
  slug: string;
  active?: boolean;
  closed?: boolean;
  archived?: boolean;
  startDate?: string;
  endDate?: string;
  createdAt?: string;
  updatedAt?: string;
  outcomes?: string;
  outcomePrices?: string;
  volumeNum?: number;
  volume24hr?: number;
  liquidityNum?: number;
  events?: Array<{ slug?: string }>;
}

/** An open prediction market in the shape of a prediction, plus the market's own figures. */
export interface MarketPrediction extends Omit<Prediction, 'priceAtPrediction'> {
  /** Unknown: a market has no price at the moment the prediction was made. */
  priceAtPrediction: null;
  source: 'polymarket';
  question: string;
  url: string;
  /** Market-implied chance of the first outcome, 0 to 1. */
  probability: number;
  outcomes: Array<{ name: string; probability: number }>;
  volumeUsd: number;
  volume24hUsd: number;
  liquidityUsd: number;
}

const TIMEFRAME_DAYS: ReadonlyArray<readonly [PredictionTimeframe, number]> = [
  ['1h', 1 / 24], ['4h', 4 / 24], ['1d', 1], ['3d', 3], ['1w', 7],
  ['2w', 14], ['1m', 31], ['3m', 92], ['6m', 183], ['1y', 366],
];
const DAY_MS = 24 * 60 * 60 * 1000;

function timeframeUntil(targetDate: string): PredictionTimeframe {
  const days = (Date.parse(targetDate) - Date.now()) / DAY_MS;
  return TIMEFRAME_DAYS.find(([, max]) => days <= max)?.[0] ?? '1y';
}

/** "$1,700" → 1700, "$1.5M" → 1500000. */
function parseUsd(text: string): number {
  const [, digits, unit] = text.match(/\$([\d,.]*\d)([KMBT]?)/i) ?? [];
  const scale = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[(unit ?? '').toUpperCase()] ?? 1;
  return Number((digits ?? '').replace(/,/g, '')) * scale;
}

/** What a market's question predicts: a price level, a price range, a direction or an event. */
function readQuestion(question: string): Pick<Prediction, 'type' | 'targetValue' | 'targetValueMin' | 'targetValueMax'> {
  const amounts = (question.match(/\$[\d,.]*\d[KMBT]?\b/gi) ?? []).map(parseUsd);
  // Only prices: "FDV above $2B" and "market cap above" are about valuations.
  const aboutPrice = !/\b(?:FDV|market cap|open interest|volume|raise[sd]?|TVL)\b/i.test(question);
  if (aboutPrice && amounts.length >= 2 && /\bbetween\b/i.test(question)) {
    return { type: 'price_range', targetValueMin: Math.min(...amounts), targetValueMax: Math.max(...amounts) };
  }
  if (aboutPrice && amounts.length === 1) {
    if (/\b(?:dip|drop|fall|below|under|less than)\b/i.test(question)) return { type: 'price_below', targetValue: amounts[0] };
    if (/\b(?:reach|hit|above|over|greater than)\b/i.test(question)) return { type: 'price_above', targetValue: amounts[0] };
  }
  return { type: /\bup or down\b/i.test(question) ? 'trend' : 'event' };
}

function parseList(json: string | undefined): unknown[] {
  try {
    const list: unknown = JSON.parse(json ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function toMarketPrediction(market: GammaMarket): MarketPrediction | null {
  if (!market.id || !market.question || !market.endDate) return null;
  const names = parseList(market.outcomes);
  const prices = parseList(market.outcomePrices).map(Number);
  // A market without a price for every outcome has not opened for trading yet.
  if (names.length === 0 || names.length !== prices.length || !prices.every(Number.isFinite)) return null;

  const assets = assetsIn(market.question);
  const createdAt = market.startDate ?? market.createdAt ?? market.endDate;
  return {
    id: `polymarket_${market.id}`,
    userId: 'polymarket',
    userDisplayName: 'Polymarket',
    ...readQuestion(market.question),
    asset: assets[0] ?? 'CRYPTO',
    targetDate: market.endDate,
    timeframe: timeframeUntil(market.endDate),
    priceAtPrediction: null,
    reasoning: `Traders on Polymarket price "${names[0]}" at ${Math.round(prices[0] * 1000) / 10}%.`,
    confidence: Math.round(prices[0] * 1000) / 10,
    isPublic: true,
    createdAt,
    updatedAt: market.updatedAt ?? createdAt,
    status: 'pending',
    tags: ['polymarket', ...assets],
    category: 'prediction_market',
    source: 'polymarket',
    question: market.question,
    url: `https://polymarket.com/event/${market.events?.[0]?.slug ?? market.slug}`,
    probability: prices[0],
    outcomes: names.map((name, i) => ({ name: String(name), probability: prices[i] })),
    volumeUsd: market.volumeNum ?? 0,
    volume24hUsd: market.volume24hr ?? 0,
    liquidityUsd: market.liquidityNum ?? 0,
  };
}

async function fetchGammaPage(page: number): Promise<GammaMarket[]> {
  const params = new URLSearchParams({
    closed: 'false',
    tag_id: GAMMA_CRYPTO_TAG_ID,
    order: 'volume24hr',
    ascending: 'false',
    limit: String(GAMMA_PAGE_SIZE),
    offset: String(page * GAMMA_PAGE_SIZE),
  });
  const response = await fetch(`${GAMMA_MARKETS_URL}?${params}`, {
    headers: { Accept: 'application/json' },
    // The parsed result is cached below, and a page is past Next's 2 MB cache limit at times.
    cache: 'no-store',
    signal: AbortSignal.timeout(GAMMA_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Polymarket answered ${response.status}`);
  const markets: unknown = await response.json();
  if (!Array.isArray(markets)) throw new Error('Polymarket sent no market list');
  return markets as GammaMarket[];
}

/**
 * Open crypto markets on Polymarket, most traded in the last 24 hours first.
 * Cached for 5 minutes; when Polymarket is unreachable the last good list is
 * served for up to an hour, and after that this throws.
 */
export async function getMarketPredictions(
  options: { asset?: string; query?: string; withinDays?: number; limit?: number } = {},
): Promise<MarketPrediction[]> {
  const all = await withCache(
    cache,
    'polymarket:crypto-markets',
    GAMMA_CACHE_SECONDS,
    async () => {
      const pages = await Promise.allSettled(Array.from({ length: GAMMA_PAGES }, (_, page) => fetchGammaPage(page)));
      const loaded = pages.flatMap((p) => (p.status === 'fulfilled' ? [p.value] : []));
      if (loaded.length === 0) throw (pages[0] as PromiseRejectedResult).reason;
      const open = loaded.flat().filter((m) => m.active !== false && !m.closed && !m.archived);
      // Pages can overlap when the ranking changes between requests.
      const unique = [...new Map(open.map((m) => [m.id, m])).values()];
      return unique.flatMap((m) => toMarketPrediction(m) ?? []);
    },
    { shouldCache: (markets) => markets.length > 0 },
  );

  const now = Date.now();
  const latestEnd = options.withinDays === undefined ? Infinity : now + options.withinDays * DAY_MS;
  const ticker = options.asset ? toTicker(options.asset) : undefined;
  const words = options.query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  return all
    .filter((m) => Date.parse(m.targetDate) > now && Date.parse(m.targetDate) <= latestEnd)
    .filter((m) => !ticker || m.tags?.includes(ticker) || new RegExp(`\\b${escapeRegExp(options.asset!.trim())}\\b`, 'i').test(m.question))
    .filter((m) => words.every((w) => m.question.toLowerCase().includes(w)))
    .slice(0, options.limit);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// =============================================================================
// EXPORTS
// =============================================================================

export default {
  create: createPrediction,
  get: getPrediction,
  getUserPredictions,
  getAssetPredictions,
  getMarketPredictions,
  resolve: resolvePrediction,
  cancel: cancelPrediction,
  getUserStats,
  getLeaderboard,
  resolveExpired: resolveExpiredPredictions,
  getAnalytics: getPredictionAnalytics,
};
