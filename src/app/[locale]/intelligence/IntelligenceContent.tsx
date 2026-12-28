/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 */

"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Skeleton } from "@/components/ui/Skeleton";
import { Link } from "@/i18n/navigation";
import {
  Brain,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  Zap,
  Activity,
  BarChart3,
  Eye,
  Clock,
  ArrowRight,
  Shield,
  Globe,
  Layers,
  Sparkles,
  Target,
  Waves,
} from "lucide-react";

/* ------------------------------------------------------------------ */
/*  API responses (only the fields used here)                          */
/* ------------------------------------------------------------------ */

type Tone = "bullish" | "bearish" | "neutral";

interface Signal {
  ticker: string;
  signal: "strong_buy" | "buy" | "hold" | "sell" | "strong_sell";
  confidence: number;
  timeframe: string;
  reasoning: string;
  riskLevel: string;
}

interface WhaleAlert {
  id: string;
  symbol: string;
  amountUsd: number;
  from: { address: string; owner?: string };
  to: { address: string; owner?: string };
  timestamp: number;
  transactionType: "exchange_deposit" | "exchange_withdrawal" | "whale_transfer" | "unknown";
}

interface Narrative {
  id: string;
  name: string;
  description: string;
  sentiment: Tone;
  strength: number;
  emerging: boolean;
  /** The AI answers with a list or a comma-separated string */
  relatedTickers?: string[] | string;
}

interface MarketAlert {
  id: string;
  type?: string;
  kind?: string;
  severity: "critical" | "high" | "medium" | "info";
  title: string;
  message: string;
  triggeredAt: string;
  data: { symbol?: string; changePercent24h?: number };
}

interface FearGreed {
  current: { value: number; valueClassification: string };
  trend: { change7d: number; averageValue7d: number; averageValue30d: number };
}

interface NewsSentiment {
  market: { overall: string; score: number; summary: string };
}

/* ------------------------------------------------------------------ */
/*  Loading                                                            */
/* ------------------------------------------------------------------ */

type Loaded<T> = { state: "loading" } | { state: "failed" } | { state: "ready"; data: T };

/** Each section loads on its own, so a slow or failing source only affects itself. */
function useApi<T>(url: string, select: (body: unknown) => T | undefined): Loaded<T> {
  const [result, setResult] = useState<Loaded<T>>({ state: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = select(await res.json());
        if (data === undefined) throw new Error("unexpected response");
        setResult({ state: "ready", data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ state: "failed" });
      });
    return () => controller.abort();
    // `select` is a module-level function
  }, [url, select]);

  return result;
}

const selectSignals = (body: unknown) => (body as { signals?: Signal[] }).signals;
const selectWhales = (body: unknown) => (body as { alerts?: WhaleAlert[] }).alerts;
const selectNarratives = (body: unknown) => (body as { narratives?: Narrative[] }).narratives;
/** The endpoint also carries news alerts, and user rules when there are any. */
const selectMovers = (body: unknown) =>
  (body as { alerts?: MarketAlert[] }).alerts?.filter(
    (a) => a.type === "market_auto" && a.kind === "price_move",
  );
const selectFearGreed = (body: unknown) =>
  (body as Partial<FearGreed>).current && (body as FearGreed);
const selectSentiment = (body: unknown) =>
  (body as Partial<NewsSentiment>).market && (body as NewsSentiment);

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function formatUsd(v: number): string {
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(0)}K`;
  return `$${v.toFixed(0)}`;
}

function timeAgo(time: string | number): string {
  const mins = Math.floor((Date.now() - new Date(time).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function party({ address, owner }: { address: string; owner?: string }): string {
  if (owner) return owner;
  return address.startsWith("0x") ? `${address.slice(0, 6)}…${address.slice(-4)}` : address || "Unknown";
}

function signalTone(signal: Signal["signal"]): Tone {
  if (signal.endsWith("buy")) return "bullish";
  return signal.endsWith("sell") ? "bearish" : "neutral";
}

function tickers(value: Narrative["relatedTickers"]): string[] {
  const list = Array.isArray(value) ? value : (value ?? "").split(",");
  return list.map((t) => t.trim()).filter(Boolean).slice(0, 6);
}

function fearGreedColor(v: number): string {
  if (v <= 25) return "text-red-500";
  if (v <= 45) return "text-orange-500";
  if (v <= 55) return "text-yellow-500";
  if (v <= 75) return "text-emerald-500";
  return "text-green-600";
}

const TONES: Record<Tone, { icon: ReactNode; color: string; bg: string; border: string; bar: string }> = {
  bullish: { icon: <TrendingUp className="h-4 w-4" />, color: "text-emerald-500", bg: "bg-emerald-500/10", border: "border-emerald-500/20", bar: "bg-emerald-500" },
  bearish: { icon: <TrendingDown className="h-4 w-4" />, color: "text-red-500", bg: "bg-red-500/10", border: "border-red-500/20", bar: "bg-red-500" },
  neutral: { icon: <Activity className="h-4 w-4" />, color: "text-yellow-500", bg: "bg-yellow-500/10", border: "border-yellow-500/20", bar: "bg-yellow-500" },
};

/* ------------------------------------------------------------------ */
/*  Sub-components                                                     */
/* ------------------------------------------------------------------ */

/** Skeleton while loading, a plain message on failure or when the list is empty. */
function Section<T>({
  result,
  empty,
  children,
}: {
  result: Loaded<T[]>;
  empty: string;
  children: (items: T[]) => ReactNode;
}) {
  if (result.state === "loading") {
    return (
      <div className="space-y-4">
        {Array.from({ length: 4 }).map((_, i) => (<Skeleton key={i} className="h-28 w-full rounded-lg" />))}
      </div>
    );
  }
  if (result.state === "failed") {
    return (
      <p role="alert" className="text-sm text-text-secondary">
        This data could not be loaded. Please try again in a few minutes.
      </p>
    );
  }
  if (result.data.length === 0) return <p className="text-sm text-text-secondary">{empty}</p>;
  return <>{children(result.data)}</>;
}

function StatCard({ icon, label, value, detail, color }: {
  icon: ReactNode;
  label: string;
  /** Null while loading or unavailable */
  value: string | number | null;
  detail?: string;
  color?: string;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center gap-2 mb-2">
          {icon}
          <span className="text-xs font-medium text-text-secondary">{label}</span>
        </div>
        <div className={cn("text-2xl font-bold tabular-nums", value !== null && color)}>{value ?? "—"}</div>
        <span className="text-xs text-text-tertiary">{value === null ? "" : detail}</span>
      </CardContent>
    </Card>
  );
}

function SignalCard({ signal }: { signal: Signal }) {
  const tone = TONES[signalTone(signal.signal)];

  return (
    <div className={cn("rounded-lg border p-4 transition-all hover:shadow-md", tone.border, tone.bg)}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={tone.color}>{tone.icon}</span>
          <Badge className="text-[10px] px-1.5 py-0">{signal.ticker}</Badge>
          <span className={cn("text-xs font-bold uppercase tracking-wide", tone.color)}>{signal.signal.replace("_", " ")}</span>
        </div>
        <span className="text-[10px] tabular-nums text-text-tertiary">{signal.confidence}% confidence</span>
      </div>
      <p className="mt-2 text-sm text-text-secondary leading-relaxed">{signal.reasoning}</p>
      <div className="mt-3 flex items-center gap-2 text-[10px] text-text-tertiary">
        <span>{signal.timeframe}</span>
        <span>·</span>
        <span>{signal.riskLevel} risk</span>
      </div>
    </div>
  );
}

function WhaleAlertRow({ alert }: { alert: WhaleAlert }) {
  const typeConfig = {
    exchange_deposit: { icon: <AlertTriangle className="h-4 w-4" />, label: "Exchange Inflow", color: "text-red-400" },
    exchange_withdrawal: { icon: <Shield className="h-4 w-4" />, label: "Exchange Outflow", color: "text-emerald-400" },
    whale_transfer: { icon: <Waves className="h-4 w-4" />, label: "Transfer", color: "text-blue-400" },
    unknown: { icon: <Waves className="h-4 w-4" />, label: "Transfer", color: "text-blue-400" },
  };
  const config = typeConfig[alert.transactionType];

  return (
    <div className="flex items-center gap-3 py-3 border-b border-border last:border-b-0">
      <div className={cn("shrink-0", config.color)}>{config.icon}</div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold">{formatUsd(alert.amountUsd)}</span>
          <Badge className="text-[10px] px-1.5 py-0">{alert.symbol}</Badge>
          <span className={cn("text-[10px] font-medium", config.color)}>{config.label}</span>
        </div>
        <p className="text-xs text-text-tertiary mt-0.5 truncate">{party(alert.from)} → {party(alert.to)}</p>
      </div>
      <span className="text-[10px] text-text-tertiary shrink-0">{timeAgo(alert.timestamp)}</span>
    </div>
  );
}

function NarrativeRow({ narrative }: { narrative: Narrative }) {
  const tone = TONES[narrative.sentiment] ?? TONES.neutral;

  return (
    <div className="py-3 border-b border-border last:border-b-0">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className={tone.color}>{tone.icon}</span>
          <span className="text-sm font-semibold">{narrative.name}</span>
          {narrative.emerging && <Badge className="text-[10px] px-1.5 py-0">New</Badge>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div className="h-1.5 w-16 rounded-full bg-border overflow-hidden">
            <div className={cn("h-full rounded-full", tone.bar)} style={{ width: `${narrative.strength}%` }} />
          </div>
          <span className="text-[10px] tabular-nums text-text-tertiary">{narrative.strength}/100</span>
        </div>
      </div>
      <p className="mt-1 text-xs text-text-secondary">{narrative.description}</p>
      <div className="mt-2 flex flex-wrap gap-1">
        {tickers(narrative.relatedTickers).map((t) => (<Badge key={t} className="text-[10px] px-1.5 py-0">{t}</Badge>))}
      </div>
    </div>
  );
}

function MoverCard({ alert }: { alert: MarketAlert }) {
  const tone = TONES[(alert.data.changePercent24h ?? 0) >= 0 ? "bullish" : "bearish"];

  return (
    <div className={cn("rounded-lg border p-3", tone.border, tone.bg)}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className={tone.color}>{tone.icon}</span>
          <h4 className="text-sm font-semibold">{alert.title}</h4>
        </div>
        <span className="text-[10px] text-text-tertiary">{timeAgo(alert.triggeredAt)}</span>
      </div>
      <p className="mt-1 text-xs text-text-secondary leading-relaxed">{alert.message}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Main Component                                                     */
/* ------------------------------------------------------------------ */

export default function IntelligenceContent() {
  const signals = useApi("/api/signals", selectSignals);
  const whales = useApi("/api/whale-alerts?limit=20&minValue=1000000", selectWhales);
  const narratives = useApi("/api/narratives", selectNarratives);
  const movers = useApi("/api/alerts", selectMovers);
  const fearGreed = useApi("/api/fear-greed", selectFearGreed);
  const sentiment = useApi("/api/sentiment", selectSentiment);
  const [activeTab, setActiveTab] = useState<"signals" | "whales" | "narratives" | "movers">("signals");

  const count = (result: Loaded<unknown[]>) => (result.state === "ready" ? result.data.length : null);
  const tabs = [
    { key: "signals" as const, label: "News Signals", icon: <Zap className="h-4 w-4" />, count: count(signals) },
    { key: "whales" as const, label: "Whale Alerts", icon: <Eye className="h-4 w-4" />, count: count(whales) },
    { key: "narratives" as const, label: "Narratives", icon: <Globe className="h-4 w-4" />, count: count(narratives) },
    { key: "movers" as const, label: "Big Movers", icon: <BarChart3 className="h-4 w-4" />, count: count(movers) },
  ];

  const tones = signals.state === "ready" ? signals.data.map((s) => signalTone(s.signal)) : null;
  const toneCount = (tone: Tone) => tones && tones.filter((t) => t === tone).length;

  return (
    <div className="container-main py-8">
      {/* ── Header ────────────────────────────────────────────── */}
      <div className="mb-8 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent/10">
          <Brain className="h-5 w-5 text-accent" />
        </div>
        <div>
          <h1 className="text-2xl font-bold font-serif tracking-tight sm:text-3xl">Market Intelligence</h1>
          <p className="text-sm text-text-tertiary">Signals from the news, large transfers, market narratives and big price moves</p>
        </div>
      </div>

      {/* ── Overview Cards ───────────────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-8">
        <StatCard
          icon={<Sparkles className="h-4 w-4 text-accent" />}
          label="Fear & Greed"
          value={fearGreed.state === "ready" ? fearGreed.data.current.value : null}
          detail={fearGreed.state === "ready" ? fearGreed.data.current.valueClassification : undefined}
          color={fearGreed.state === "ready" ? fearGreedColor(fearGreed.data.current.value) : undefined}
        />
        <StatCard
          icon={<TrendingUp className="h-4 w-4 text-emerald-500" />}
          label="Bullish"
          value={toneCount("bullish")}
          detail={`of ${tones?.length} signals`}
          color="text-emerald-500"
        />
        <StatCard
          icon={<TrendingDown className="h-4 w-4 text-red-500" />}
          label="Bearish"
          value={toneCount("bearish")}
          detail={`of ${tones?.length} signals`}
          color="text-red-500"
        />
        <StatCard
          icon={<Eye className="h-4 w-4 text-blue-500" />}
          label="Whale Activity"
          value={whales.state === "ready" ? formatUsd(whales.data.reduce((sum, a) => sum + a.amountUsd, 0)) : null}
          detail={whales.state === "ready" ? `${whales.data.length} transfers in 24h` : undefined}
        />
      </div>

      {/* ── Main Grid ────────────────────────────────────────── */}
      <div className="grid gap-8 lg:grid-cols-[1fr_360px]">
        {/* Left — Tabbed */}
        <div>
          <div className="flex items-center gap-1 mb-6 p-1 rounded-lg bg-surface-secondary border border-border overflow-x-auto">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                aria-pressed={activeTab === tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-md transition-all whitespace-nowrap cursor-pointer",
                  activeTab === tab.key
                    ? "bg-(--color-surface) text-text-primary shadow-sm"
                    : "text-text-tertiary hover:text-text-secondary"
                )}
              >
                {tab.icon}
                {tab.label}
                {tab.count !== null && (
                  <span className="text-[10px] tabular-nums opacity-60">({tab.count})</span>
                )}
              </button>
            ))}
          </div>

          {activeTab === "signals" && (
            <Section result={signals} empty="No clear signals in the latest news.">
              {(items) => (
                <div className="space-y-4">{items.map((s) => (<SignalCard key={s.ticker} signal={s} />))}</div>
              )}
            </Section>
          )}
          {activeTab === "whales" && (
            <Section result={whales} empty="No transfers above $1M found in the last 24 hours.">
              {(items) => (
                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><Eye className="h-4 w-4 text-blue-500" />Large Transfers, Last 24 Hours</CardTitle></CardHeader>
                  <CardContent className="px-4 pb-4">{items.map((a) => (<WhaleAlertRow key={a.id} alert={a} />))}</CardContent>
                </Card>
              )}
            </Section>
          )}
          {activeTab === "narratives" && (
            <Section result={narratives} empty="No narratives stand out in the latest news.">
              {(items) => (
                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><Globe className="h-4 w-4 text-purple-500" />Trending Narratives</CardTitle></CardHeader>
                  <CardContent className="px-4 pb-4">{items.map((n) => (<NarrativeRow key={n.id} narrative={n} />))}</CardContent>
                </Card>
              )}
            </Section>
          )}
          {activeTab === "movers" && (
            <Section result={movers} empty="No large price moves right now.">
              {(items) => (
                <div className="space-y-4">{items.map((a) => (<MoverCard key={a.id} alert={a} />))}</div>
              )}
            </Section>
          )}
        </div>

        {/* Right — Sentiment + Links */}
        <aside className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Activity className="h-4 w-4 text-accent" />
                Sentiment
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              {sentiment.state === "loading" && <Skeleton className="h-20 w-full" />}
              {sentiment.state === "failed" && (
                <p className="text-text-secondary">News sentiment could not be loaded.</p>
              )}
              {sentiment.state === "ready" && (
                <div>
                  <p className="font-medium">
                    News: {sentiment.data.market.overall.replace(/_/g, " ")}{" "}
                    <span className="tabular-nums text-text-tertiary">
                      ({sentiment.data.market.score > 0 ? "+" : ""}{sentiment.data.market.score} on a scale of −100 to 100)
                    </span>
                  </p>
                  <p className="mt-1 text-xs text-text-secondary leading-relaxed">{sentiment.data.market.summary}</p>
                </div>
              )}
              {fearGreed.state === "ready" && (
                <dl className="grid grid-cols-2 gap-2 border-t border-border pt-3 text-xs">
                  <dt className="text-text-secondary">Fear &amp; Greed, 7-day average</dt>
                  <dd className="text-right font-bold tabular-nums">{fearGreed.data.trend.averageValue7d}</dd>
                  <dt className="text-text-secondary">30-day average</dt>
                  <dd className="text-right font-bold tabular-nums">{fearGreed.data.trend.averageValue30d}</dd>
                  <dt className="text-text-secondary">Change over 7 days</dt>
                  <dd className="text-right font-bold tabular-nums">
                    {fearGreed.data.trend.change7d > 0 ? "+" : ""}{fearGreed.data.trend.change7d}
                  </dd>
                </dl>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Related Tools</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {[
                { label: "Fear & Greed Index", href: "/fear-greed", icon: <Activity className="h-4 w-4" /> },
                { label: "Market Heatmap", href: "/heatmap", icon: <BarChart3 className="h-4 w-4" /> },
                { label: "Token Unlocks", href: "/unlocks", icon: <Clock className="h-4 w-4" /> },
                { label: "DeFi Dashboard", href: "/defi", icon: <Layers className="h-4 w-4" /> },
                { label: "Price Screener", href: "/screener", icon: <Target className="h-4 w-4" /> },
              ].map((item) => (
                <Link key={item.href} href={item.href} className="flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-surface-secondary transition-colors group">
                  <span className="text-text-tertiary group-hover:text-accent transition-colors">{item.icon}</span>
                  <span className="text-sm font-medium flex-1">{item.label}</span>
                  <ArrowRight className="h-3.5 w-3.5 text-text-tertiary opacity-0 group-hover:opacity-100 transition-opacity" />
                </Link>
              ))}
            </CardContent>
          </Card>

          <div className="rounded-lg border border-border p-4 bg-surface-secondary">
            <p className="text-[11px] text-text-tertiary leading-relaxed">
              <strong>Disclaimer:</strong> For information only, not financial advice. Signals, narratives and sentiment are generated automatically from news and can be wrong. Always do your own research.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
