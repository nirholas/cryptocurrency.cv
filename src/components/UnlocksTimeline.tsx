/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 */

"use client";

import { useEffect, useState, useCallback } from "react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/Badge";
import { Card, CardContent } from "@/components/ui/Card";
import { Skeleton } from "@/components/ui/Skeleton";
import { Button } from "@/components/ui/Button";
import { Lock, Unlock, AlertTriangle, Calendar, DollarSign, Percent, Coins } from "lucide-react";

/* ---------- Types -------------------------------------------------------- */

interface TokenUnlock {
  id: string;
  token: string;
  symbol: string;
  unlockDate: string;
  /** Null when the API only knows the date. */
  amount: number | null;
  valueUsd: number | null;
  circulatingSupplyPercent: number | null;
}

/** The part of `GET /api/unlocks?calendar=true` this page uses. */
interface UnlockCalendarResponse {
  calendar?: Array<{
    date: string;
    projects: Array<{
      name: string;
      symbol: string;
      amount: number | null;
      valueUsd: number | null;
      percentCirculating: number | null;
    }>;
  }>;
  note?: string;
}

type SeverityLevel = "critical" | "warning" | "safe" | "unknown";

/* ---------- Helpers ------------------------------------------------------- */

function getSeverity(percent: number | null): SeverityLevel {
  if (percent === null) return "unknown";
  if (percent > 5) return "critical";
  if (percent >= 2) return "warning";
  return "safe";
}

const severityConfig: Record<
  SeverityLevel,
  { dot: string; bg: string; border: string; label: string }
> = {
  critical: {
    dot: "bg-red-500",
    bg: "bg-red-500/10",
    border: "border-red-500/30",
    label: "High Impact",
  },
  warning: {
    dot: "bg-amber-500",
    bg: "bg-amber-500/10",
    border: "border-amber-500/30",
    label: "Medium Impact",
  },
  safe: {
    dot: "bg-green-500",
    bg: "bg-green-500/10",
    border: "border-green-500/30",
    label: "Low Impact",
  },
  unknown: {
    dot: "bg-text-tertiary",
    bg: "bg-surface-secondary",
    border: "border-border",
    label: "Size Unknown",
  },
};

function formatUsd(v: number | null): string {
  if (v === null) return "—";
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

function formatPercent(v: number | null): string {
  if (v === null) return "—";
  return v > 0 && v < 0.1 ? "<0.1%" : `${v.toFixed(1)}%`;
}

function formatAmount(v: number | null): string {
  if (v === null) return "—";
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return v.toLocaleString();
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    // Unlock dates are calendar days at midnight UTC
    timeZone: "UTC",
  });
}

/** Whole UTC days from today, 0 for today. */
function daysUntil(dateStr: string): number {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  return Math.round((Date.parse(dateStr) - today.getTime()) / 86_400_000);
}

function isThisWeek(dateStr: string): boolean {
  const days = daysUntil(dateStr);
  return days >= 0 && days <= 7;
}

/* ---------- Data --------------------------------------------------------- */

/** Below this an unlock is too small to list; the API has every one. */
const MIN_VALUE_USD = 1_000_000;

export function toUnlocks(response: UnlockCalendarResponse): TokenUnlock[] {
  return (response.calendar ?? []).flatMap(({ date, projects }) =>
    projects
      .filter((p) => p.valueUsd === null || p.valueUsd >= MIN_VALUE_USD)
      .map((p) => ({
        id: `${p.name}-${date}`,
        token: p.name,
        symbol: p.symbol,
        unlockDate: date,
        amount: p.amount,
        valueUsd: p.valueUsd,
        circulatingSupplyPercent: p.percentCirculating,
      })),
  );
}

/* ---------- Component ---------------------------------------------------- */

export default function UnlocksTimeline() {
  const [unlocks, setUnlocks] = useState<TokenUnlock[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);

  const fetchUnlocks = useCallback(async () => {
    try {
      const res = await fetch("/api/unlocks?calendar=true&days=30&limit=50");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: UnlockCalendarResponse = await res.json();
      setUnlocks(toUnlocks(data));
      setNote(data.note ?? null);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchUnlocks();
  }, [fetchUnlocks]);

  const sortedUnlocks = [...unlocks].sort(
    (a, b) =>
      a.unlockDate.localeCompare(b.unlockDate) || (b.valueUsd ?? 0) - (a.valueUsd ?? 0)
  );

  const thisWeek = sortedUnlocks.filter((u) => isThisWeek(u.unlockDate));
  const largestThisWeek = [...thisWeek]
    .sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0))
    .slice(0, 2);
  const totalWeekValue = thisWeek.reduce((s, u) => s + (u.valueUsd ?? 0), 0);

  if (loading) {
    return (
      <div className="space-y-8">
        {/* Week summary skeleton */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[...Array(3)].map((_, i) => (
            <Card key={i}>
              <CardContent className="p-5">
                <Skeleton className="mb-2 h-4 w-24" />
                <Skeleton className="h-8 w-36" />
              </CardContent>
            </Card>
          ))}
        </div>
        {/* Timeline skeleton */}
        <div className="space-y-4">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="flex gap-4">
              <Skeleton className="h-12 w-12 shrink-0 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-5 w-48" />
                <Skeleton className="h-4 w-64" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (failed) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 rounded-lg border border-border bg-(--color-surface) py-16">
        <AlertTriangle className="h-10 w-10 text-amber-500" />
        <p className="text-text-secondary">Unlock data could not be loaded.</p>
        <Button variant="outline" size="sm" onClick={fetchUnlocks}>
          Try Again
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {/* ── This Week's Unlocks ───────────────────────────────────── */}
      <section>
        <h2 className="mb-5 font-serif text-2xl font-bold tracking-tight">
          This Week&apos;s Unlocks
        </h2>

        {thisWeek.length === 0 ? (
          <p className="text-text-secondary">
            No major token unlocks scheduled this week.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {/* Summary card */}
            <Card className="border-accent/30 bg-accent/5">
              <CardContent className="p-5">
                <div className="mb-1 flex items-center gap-2 text-sm text-text-secondary">
                  <Calendar className="h-4 w-4" />
                  This Week Total
                </div>
                <p className="text-2xl font-bold">{formatUsd(totalWeekValue || null)}</p>
                <p className="mt-1 text-sm text-text-tertiary">
                  {thisWeek.length} unlock{thisWeek.length !== 1 ? "s" : ""}
                </p>
              </CardContent>
            </Card>

            {/* The largest unlocks of the week */}
            {largestThisWeek.map((u) => {
              const severity = getSeverity(u.circulatingSupplyPercent);
              const cfg = severityConfig[severity];
              return (
                <Card key={u.id} className={cn("border", cfg.border)}>
                  <CardContent className="p-5">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="font-semibold">
                        {u.token}{" "}
                        <span className="text-text-tertiary">
                          {u.symbol}
                        </span>
                      </span>
                      <Badge
                        className={cn(
                          "text-xs",
                          severity === "critical" && "bg-red-500/10 text-red-500",
                          severity === "warning" && "bg-amber-500/10 text-amber-500",
                          severity === "safe" && "bg-green-500/10 text-green-500"
                        )}
                      >
                        {cfg.label}
                      </Badge>
                    </div>
                    <p className="text-xl font-bold">{formatUsd(u.valueUsd)}</p>
                    <p className="mt-1 text-sm text-text-secondary">
                      {formatAmount(u.amount)} {u.symbol} ·{" "}
                      {formatPercent(u.circulatingSupplyPercent)} of supply
                    </p>
                    <p className="mt-1 text-xs text-text-tertiary">
                      {formatDate(u.unlockDate)}
                    </p>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* ── Upcoming Unlocks Timeline ─────────────────────────────── */}
      <section>
        <h2 className="mb-5 font-serif text-2xl font-bold tracking-tight">
          Upcoming Unlocks — Next 30 Days
        </h2>
        <p className="mb-5 text-sm text-text-secondary">
          Unlocks worth $1M or more at the current price.{note ? ` ${note}` : ""}
        </p>
        {sortedUnlocks.length === 0 && (
          <p className="text-text-secondary">
            No unlocks of this size in the next 30 days.
          </p>
        )}

        <div className="relative pl-8">
          {/* Vertical line */}
          <div className="absolute left-3.5 top-0 bottom-0 w-px bg-border" />

          <div className="space-y-6">
            {sortedUnlocks.map((u) => {
              const severity = getSeverity(u.circulatingSupplyPercent);
              const cfg = severityConfig[severity];
              const days = daysUntil(u.unlockDate);

              return (
                <div key={u.id} className="relative">
                  {/* Dot on timeline */}
                  <div
                    className={cn(
                      "absolute -left-8 top-1.5 h-3 w-3 rounded-full border-2 border-(--color-surface)",
                      cfg.dot
                    )}
                  />

                  <Card
                    className={cn(
                      "transition-colors hover:bg-surface-secondary"
                    )}
                  >
                    <CardContent className="p-4 sm:p-5">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        {/* Left: token info */}
                        <div className="flex items-center gap-3">
                          <div
                            className={cn(
                              "flex h-10 w-10 shrink-0 items-center justify-center rounded-full",
                              cfg.bg
                            )}
                          >
                            {days <= 0 ? (
                              <Unlock className="h-5 w-5" />
                            ) : (
                              <Lock className="h-5 w-5" />
                            )}
                          </div>
                          <div>
                            <p className="font-semibold">
                              {u.token}{" "}
                              <span className="text-text-tertiary">
                                {u.symbol}
                              </span>
                            </p>
                            <p className="text-sm text-text-secondary">
                              {formatDate(u.unlockDate)}{" "}
                              <span className="text-text-tertiary">
                                ({days > 0 ? `in ${days}d` : "today"})
                              </span>
                            </p>
                          </div>
                        </div>

                        {/* Right: metrics */}
                        <div className="flex flex-wrap items-center gap-4 text-sm">
                          <div className="flex items-center gap-1.5">
                            <DollarSign className="h-4 w-4 text-text-tertiary" />
                            <span className="font-medium">
                              {formatUsd(u.valueUsd)}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <Coins className="h-4 w-4 text-text-tertiary" />
                            <span>
                              {formatAmount(u.amount)} {u.symbol}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <Percent className="h-4 w-4 text-text-tertiary" />
                            <span
                              className={cn(
                                "font-medium",
                                severity === "critical" && "text-red-500",
                                severity === "warning" && "text-amber-500",
                                severity === "safe" && "text-green-500"
                              )}
                            >
                              {formatPercent(u.circulatingSupplyPercent)} of supply
                            </span>
                          </div>

                          <Badge
                            className={cn(
                              "text-xs",
                              severity === "critical" && "bg-red-500/10 text-red-500",
                              severity === "warning" && "bg-amber-500/10 text-amber-500",
                              severity === "safe" && "bg-green-500/10 text-green-500"
                            )}
                          >
                            {cfg.label}
                          </Badge>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── Legend ─────────────────────────────────────────────────── */}
      <div className="flex flex-wrap gap-4 text-xs text-text-secondary">
        {(["critical", "warning", "safe"] as const).map((level) => {
          const cfg = severityConfig[level];
          return (
            <div key={level} className="flex items-center gap-1.5">
              <span className={cn("inline-block h-2.5 w-2.5 rounded-full", cfg.dot)} />
              {level === "critical" && ">5% of supply (High Impact)"}
              {level === "warning" && "2–5% of supply (Medium Impact)"}
              {level === "safe" && "<2% of supply (Low Impact)"}
            </div>
          );
        })}
      </div>
    </div>
  );
}
