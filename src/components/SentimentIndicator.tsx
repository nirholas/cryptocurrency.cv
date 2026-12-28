/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 */

"use client";

import { cn } from "@/lib/utils";
import { useTranslations } from "next-intl";

/* ------------------------------------------------------------------ */
/*  Sentiment types & utilities                                       */
/* ------------------------------------------------------------------ */

export type SentimentLevel =
  | "very_positive"
  | "positive"
  | "neutral"
  | "negative"
  | "very_negative";

interface SentimentConfig {
  label: string;
  emoji: string;
  color: string;
  bgColor: string;
  barColor: string;
  score: number; // 0-100
}

const SENTIMENT_MAP: Record<SentimentLevel, SentimentConfig> = {
  very_positive: {
    label: "veryBullish",
    emoji: "🚀",
    color: "text-green-700 dark:text-green-300",
    bgColor: "bg-green-100 dark:bg-green-900/40",
    barColor: "bg-green-500",
    score: 90,
  },
  positive: {
    label: "bullish",
    emoji: "📈",
    color: "text-green-600 dark:text-green-400",
    bgColor: "bg-green-50 dark:bg-green-900/20",
    barColor: "bg-green-400",
    score: 70,
  },
  neutral: {
    label: "neutral",
    emoji: "➡️",
    color: "text-gray-600 dark:text-gray-400",
    bgColor: "bg-gray-100 dark:bg-gray-800/40",
    barColor: "bg-gray-400 dark:bg-gray-500",
    score: 50,
  },
  negative: {
    label: "bearish",
    emoji: "📉",
    color: "text-red-600 dark:text-red-400",
    bgColor: "bg-red-50 dark:bg-red-900/20",
    barColor: "bg-red-400",
    score: 30,
  },
  very_negative: {
    label: "veryBearish",
    emoji: "🔻",
    color: "text-red-700 dark:text-red-300",
    bgColor: "bg-red-100 dark:bg-red-900/40",
    barColor: "bg-red-500",
    score: 10,
  },
};

export function getSentimentConfig(level: string): SentimentConfig {
  return SENTIMENT_MAP[level as SentimentLevel] ?? SENTIMENT_MAP.neutral;
}

/* ------------------------------------------------------------------ */
/*  SentimentBadge — Compact badge                                    */
/* ------------------------------------------------------------------ */

export function SentimentBadge({
  sentiment,
  className,
}: {
  sentiment: string;
  className?: string;
}) {
  const config = getSentimentConfig(sentiment);
  const t = useTranslations("sentimentIndicator");

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full",
        config.color,
        config.bgColor,
        className,
      )}
    >
      <span aria-hidden="true">{config.emoji}</span>
      {t(config.label)}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/*  SentimentMeter — Visual bar meter for detailed views              */
/* ------------------------------------------------------------------ */

export function SentimentMeter({
  sentiment,
  confidence,
  score,
  className,
}: {
  sentiment: string;
  confidence?: number;
  /** 0 to 100, when known more exactly than the level. */
  score?: number;
  className?: string;
}) {
  const config = getSentimentConfig(sentiment);
  const t = useTranslations("sentimentIndicator");

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div className="flex items-center justify-between">
        <span className={cn("text-sm font-medium", config.color)}>
          {config.emoji} {t(config.label)}
        </span>
        {confidence != null && (
          <span className="text-[11px] text-text-tertiary">
            {Math.round(confidence * 100)}% confidence
          </span>
        )}
      </div>
      <div className="h-2 rounded-full bg-surface-tertiary overflow-hidden">
        <div
          className={cn("h-full rounded-full transition-all duration-500", config.barColor)}
          style={{ width: `${score ?? config.score}%` }}
        />
      </div>
      <div className="flex justify-between text-[10px] text-text-tertiary">
        <span>{t("bearish")}</span>
        <span>{t("neutral")}</span>
        <span>{t("bullish")}</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  SentimentDistribution — Pie/bar showing multi-article sentiment   */
/* ------------------------------------------------------------------ */

interface SentimentDistProps {
  counts: {
    very_positive?: number;
    positive?: number;
    neutral?: number;
    negative?: number;
    very_negative?: number;
  };
  className?: string;
}

/* ------------------------------------------------------------------ */
/*  SentimentBanner — Compact banner for homepage market mood          */
/* ------------------------------------------------------------------ */

/** `value` is the Fear & Greed Index, 0 to 100. */
export function SentimentBanner({ value, className }: { value: number; className?: string }) {
  const sentiment: SentimentLevel =
    value < 25
      ? "very_negative"
      : value < 45
        ? "negative"
        : value <= 55
          ? "neutral"
          : value <= 75
            ? "positive"
            : "very_positive";
  const config = getSentimentConfig(sentiment);
  const t = useTranslations("sentimentIndicator");

  return (
    <section className={cn("border-b border-border", className)}>
      <div className="container-main py-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold text-text-secondary">
              {t("marketMood")}
            </span>
            <span
              className={cn("px-2.5 py-0.5 rounded-full text-xs font-bold", config.bgColor, config.color)}
              title={`Fear & Greed Index: ${value}/100`}
            >
              {config.emoji} {t(config.label)} · {value}/100
            </span>
          </div>
          <SentimentMeter sentiment={sentiment} score={value} className="hidden sm:flex w-48" />
        </div>
      </div>
    </section>
  );
}

export function SentimentDistribution({ counts, className }: SentimentDistProps) {
  const t = useTranslations("sentimentIndicator");
  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  if (total === 0) return null;

  const bullish = (counts.very_positive ?? 0) + (counts.positive ?? 0);
  const bearish = (counts.very_negative ?? 0) + (counts.negative ?? 0);
  const neutral = counts.neutral ?? 0;

  const segments: { label: string; value: number; color: string }[] = [
    { label: t("bullish"), value: bullish, color: "bg-green-500" },
    { label: t("neutral"), value: neutral, color: "bg-gray-400 dark:bg-gray-500" },
    { label: t("bearish"), value: bearish, color: "bg-red-500" },
  ];

  return (
    <div className={cn("", className)}>
      {/* Stacked bar */}
      <div className="flex h-3 rounded-full overflow-hidden mb-2">
        {segments.map((seg) =>
          seg.value > 0 ? (
            <div
              key={seg.label}
              className={cn("transition-all duration-500", seg.color)}
              style={{ width: `${(seg.value / total) * 100}%` }}
              title={`${seg.label}: ${seg.value} articles`}
            />
          ) : null,
        )}
      </div>
      {/* Legend */}
      <div className="flex justify-between text-xs text-text-secondary">
        {segments.map((seg) => (
          <span key={seg.label} className="flex items-center gap-1">
            <span className={cn("inline-block h-2 w-2 rounded-full", seg.color)} />
            {seg.label} ({seg.value})
          </span>
        ))}
      </div>
    </div>
  );
}
