/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 */

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpDown,
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Filter,
  Gift,
  Info,
  ShieldAlert,
  Sparkles,
  Timer,
  Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface Airdrop {
  id: string;
  name: string;
  token: string;
  chain: string;
  status: "active" | "upcoming" | "expired";
  allocation?: string;
  difficulty: "easy" | "medium" | "hard";
  /** Terms confirmed by the project itself */
  verified: boolean;
  /** A full day (YYYY-MM-DD) or an exact UTC time */
  claimDeadline?: string;
  registrationDeadline?: string;
  registrationOpen?: boolean;
  description: string;
  link: string;
  source: string;
  lastVerified: string;
}

type SortKey = "deadline" | "name";

/** Well-known distributions, with the day claims opened. */
const PAST_AIRDROPS: Array<{ name: string; token: string; chain: string; date: string }> = [
  { name: "Jito", token: "JTO", chain: "Solana", date: "2023-12-07" },
  { name: "Arbitrum", token: "ARB", chain: "Arbitrum", date: "2023-03-23" },
  { name: "Optimism", token: "OP", chain: "Optimism", date: "2022-05-31" },
  { name: "dYdX", token: "DYDX", chain: "Ethereum", date: "2021-09-08" },
  { name: "Uniswap", token: "UNI", chain: "Ethereum", date: "2020-09-17" },
];

const ELIGIBILITY_CRITERIA = [
  { id: "wallet-age", label: "Wallet age > 6 months", icon: Wallet },
  { id: "on-chain", label: "Active on-chain history", icon: Sparkles },
  { id: "token-holder", label: "Token holder", icon: Gift },
  { id: "bridge-user", label: "Bridge user", icon: ArrowUpDown },
  { id: "defi-user", label: "DeFi protocol user", icon: Filter },
];

/** The moment a deadline passes. A date without a time counts through the end of that day. */
function deadlineTime(deadline: string): number {
  return Date.parse(deadline.length === 10 ? `${deadline}T23:59:59.999Z` : deadline);
}

function formatDeadline(deadline: string): string {
  return new Date(deadline).toLocaleString("en-US", {
    dateStyle: "medium",
    ...(deadline.length > 10 && { timeStyle: "short" }),
    timeZone: "UTC",
  }) + (deadline.length > 10 ? " UTC" : "");
}

/** What a user has to act on next: claiming, or registering before it. */
function nextDeadline(a: Airdrop): string | undefined {
  return a.claimDeadline ?? a.registrationDeadline;
}

/* ------------------------------------------------------------------ */
/*  Countdown helper                                                   */
/* ------------------------------------------------------------------ */

function useCountdown(deadline?: string) {
  const [remaining, setRemaining] = useState("");

  useEffect(() => {
    if (!deadline) return;
    const tick = () => {
      const diff = deadlineTime(deadline) - Date.now();
      if (diff <= 0) {
        setRemaining("Expired");
        return;
      }
      const d = Math.floor(diff / 86400000);
      const h = Math.floor((diff % 86400000) / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      setRemaining(`${d}d ${h}h ${m}m`);
    };
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, [deadline]);

  return remaining;
}

function CountdownBadge({ deadline }: { deadline?: string }) {
  const remaining = useCountdown(deadline);
  if (!remaining) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
      <Timer className="h-3 w-3" />
      {remaining}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/*  Sub-components                                                     */
/* ------------------------------------------------------------------ */

function StatusBadge({ status }: { status: Airdrop["status"] }) {
  const map: Record<
    Airdrop["status"],
    { label: string; cls: string }
  > = {
    active: {
      label: "Active",
      cls: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300",
    },
    upcoming: {
      label: "Upcoming",
      cls: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
    },
    expired: {
      label: "Expired",
      cls: "bg-neutral-200 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400",
    },
  };
  const { label, cls } = map[status];
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-sm px-2 py-0.5 text-xs font-semibold uppercase tracking-wider",
        cls,
      )}
    >
      {label}
    </span>
  );
}

function DifficultyDot({ difficulty }: { difficulty: Airdrop["difficulty"] }) {
  const colors: Record<string, string> = {
    easy: "bg-green-500",
    medium: "bg-amber-500",
    hard: "bg-red-500",
  };
  return (
    <span className="inline-flex items-center gap-1 text-xs text-text-secondary">
      <span className={cn("h-2 w-2 rounded-full", colors[difficulty])} />
      {difficulty}
    </span>
  );
}

function ChainBadge({ chain }: { chain: string }) {
  return (
    <Badge className="text-[10px]">{chain}</Badge>
  );
}

/* ------------------------------------------------------------------ */
/*  Airdrop Card                                                       */
/* ------------------------------------------------------------------ */

function ConfirmedBadge({ verified }: { verified: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-sm px-2 py-0.5 text-[10px] font-semibold uppercase",
        verified
          ? "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-400"
          : "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/40 dark:text-yellow-400",
      )}
    >
      {verified ? "Confirmed by project" : "Unconfirmed"}
    </span>
  );
}

function AirdropDetails({ airdrop }: { airdrop: Airdrop }) {
  return (
    <>
      <p className="text-text-secondary">{airdrop.description}</p>
      {airdrop.allocation && (
        <p className="flex items-center gap-2 text-text-primary">
          <Gift className="h-3.5 w-3.5 text-accent" />
          Allocation: {airdrop.allocation}
        </p>
      )}
      {airdrop.claimDeadline && (
        <p className="flex items-center gap-2 text-text-secondary">
          <Clock className="h-3.5 w-3.5" />
          Claim by {formatDeadline(airdrop.claimDeadline)}
        </p>
      )}
      {airdrop.registrationDeadline && (
        <p className="flex items-center gap-2 text-text-secondary">
          <Clock className="h-3.5 w-3.5" />
          {airdrop.registrationOpen ? "Register by" : "Registration closed"}{" "}
          {formatDeadline(airdrop.registrationDeadline)}
        </p>
      )}
    </>
  );
}

function AirdropLinks({ airdrop }: { airdrop: Airdrop }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <a
        href={airdrop.link}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
      >
        Learn More <ExternalLink className="h-3.5 w-3.5" />
      </a>
      {airdrop.source !== airdrop.link && (
        <a
          href={airdrop.source}
          target="_blank"
          rel="noopener noreferrer"
          className="text-text-secondary hover:underline"
        >
          Source
        </a>
      )}
      <span className="text-xs text-text-tertiary">Checked {formatDeadline(airdrop.lastVerified)}</span>
    </div>
  );
}

function AirdropCard({ airdrop }: { airdrop: Airdrop }) {
  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1">
            <CardTitle className="text-base font-semibold leading-snug">{airdrop.name}</CardTitle>
            <p className="text-xs text-text-tertiary">${airdrop.token}</p>
          </div>
          <StatusBadge status={airdrop.status} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <ChainBadge chain={airdrop.chain} />
          <DifficultyDot difficulty={airdrop.difficulty} />
          <ConfirmedBadge verified={airdrop.verified} />
          {airdrop.claimDeadline && <CountdownBadge deadline={airdrop.claimDeadline} />}
        </div>
      </CardHeader>

      <CardContent className="flex-1 space-y-3 text-sm">
        <AirdropDetails airdrop={airdrop} />
      </CardContent>

      <CardFooter className="pt-0">
        <AirdropLinks airdrop={airdrop} />
      </CardFooter>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/*  Main export                                                        */
/* ------------------------------------------------------------------ */

export default function AirdropCards() {
  const [airdrops, setAirdrops] = useState<Airdrop[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("deadline");
  const [filterChain, setFilterChain] = useState("all");
  const [filterStatus, setFilterStatus] = useState("all");
  const [showPast, setShowPast] = useState(false);
  const [checkedCriteria, setCheckedCriteria] = useState<Set<string>>(
    new Set(),
  );

  /* Fetch ---------------------------------------------------------- */
  useEffect(() => {
    async function load() {
      try {
        const res = await fetch("/api/airdrops");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: { airdrops?: Airdrop[] } = await res.json();
        setAirdrops(data.airdrops ?? []);
      } catch {
        setFailed(true);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  /* Derived data --------------------------------------------------- */
  const chains = useMemo(
    () => ["all", ...new Set(airdrops.map((a) => a.chain))],
    [airdrops],
  );

  const sorted = useMemo(() => {
    let list = [...airdrops];

    if (filterChain !== "all")
      list = list.filter((a) => a.chain === filterChain);
    if (filterStatus !== "all")
      list = list.filter((a) => a.status === filterStatus);

    switch (sortKey) {
      case "deadline":
        list.sort((a, b) => {
          const time = (x: Airdrop) => {
            const deadline = nextDeadline(x);
            return deadline ? deadlineTime(deadline) : Number.MAX_SAFE_INTEGER;
          };
          return time(a) - time(b);
        });
        break;
      case "name":
        list.sort((a, b) => a.name.localeCompare(b.name));
        break;
    }
    return list;
  }, [airdrops, sortKey, filterChain, filterStatus]);

  const active = useMemo(
    () => sorted.filter((a) => a.status === "active"),
    [sorted],
  );
  const upcoming = useMemo(
    () => sorted.filter((a) => a.status === "upcoming"),
    [sorted],
  );
  // Newest first, together with the well-known older ones
  const past = useMemo(
    () =>
      [
        ...airdrops
          .filter((a) => a.status === "expired")
          .map((a) => ({
            name: a.name,
            token: a.token,
            chain: a.chain,
            date: a.claimDeadline?.slice(0, 10) ?? "",
          })),
        ...PAST_AIRDROPS,
      ].sort((a, b) => b.date.localeCompare(a.date)),
    [airdrops],
  );

  const toggleCriteria = useCallback((id: string) => {
    setCheckedCriteria((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  /* Loading state -------------------------------------------------- */
  if (loading) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <Card key={i}>
            <CardContent className="pt-6 space-y-3">
              <div className="skeleton h-5 w-32" />
              <div className="skeleton h-4 w-20" />
              <div className="skeleton h-4 w-full" />
              <div className="skeleton h-4 w-3/4" />
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  if (failed) {
    return (
      <p role="alert" className="text-sm text-text-secondary">
        Airdrops could not be loaded. Please try again in a few minutes.
      </p>
    );
  }

  /* ---------------------------------------------------------------- */
  return (
    <div className="space-y-12">
      {/* Controls */}
      <div className="flex flex-wrap items-center gap-3">
        {/* Sort */}
        <div className="flex items-center gap-2 text-sm text-text-secondary">
          <ArrowUpDown className="h-4 w-4" />
          <span className="font-medium">Sort:</span>
          {(["deadline", "name"] as SortKey[]).map((k) => (
            <Button
              key={k}
              variant={sortKey === k ? "primary" : "outline"}
              size="sm"
              onClick={() => setSortKey(k)}
            >
              {k === "deadline" ? "Deadline" : "Name"}
            </Button>
          ))}
        </div>

        {/* Chain filter */}
        <div className="flex items-center gap-2 text-sm text-text-secondary">
          <Filter className="h-4 w-4" />
          <select
            value={filterChain}
            onChange={(e) => setFilterChain(e.target.value)}
            className="rounded-md border border-border bg-(--color-surface) px-2 py-1 text-sm text-text-primary"
          >
            {chains.map((c) => (
              <option key={c} value={c}>
                {c === "all" ? "All Chains" : c}
              </option>
            ))}
          </select>
        </div>

        {/* Status filter */}
        <div className="flex items-center gap-2 text-sm text-text-secondary">
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="rounded-md border border-border bg-(--color-surface) px-2 py-1 text-sm text-text-primary"
          >
            <option value="all">All Status</option>
            <option value="active">Active</option>
            <option value="upcoming">Upcoming</option>
          </select>
        </div>
      </div>

      {/* ============================================================ */}
      {/*  Section 1 — Active Airdrops                                  */}
      {/* ============================================================ */}
      <section>
        <h2 className="font-serif text-2xl font-bold mb-4 flex items-center gap-2 text-text-primary">
          <Sparkles className="h-5 w-5 text-green-500" />
          Active Airdrops
        </h2>
        {active.length === 0 ? (
          <p className="text-sm text-text-secondary">
            No active airdrops match your filters.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {active.map((a) => (
              <AirdropCard key={a.id} airdrop={a} />
            ))}
          </div>
        )}
      </section>

      {/* ============================================================ */}
      {/*  Section 2 — Upcoming Airdrops (Timeline)                     */}
      {/* ============================================================ */}
      <section>
        <h2 className="font-serif text-2xl font-bold mb-4 flex items-center gap-2 text-text-primary">
          <Calendar className="h-5 w-5 text-blue-500" />
          Upcoming Airdrops
        </h2>

        {upcoming.length === 0 ? (
          <p className="text-sm text-text-secondary">
            No upcoming airdrops match your filters.
          </p>
        ) : (
          <div className="relative border-l-2 border-border pl-6 space-y-8">
            {upcoming.map((a) => {
              return (
                <div key={a.id} className="relative">
                  {/* Timeline dot */}
                  <span className="absolute -left-[31px] top-1 flex h-4 w-4 items-center justify-center rounded-full border-2 border-border bg-(--color-surface)">
                    <span className="h-2 w-2 rounded-full bg-blue-500" />
                  </span>

                  <Card>
                    <CardHeader className="pb-2">
                      <div className="flex items-start justify-between gap-2">
                        <CardTitle className="text-base font-semibold">
                          {a.name}
                        </CardTitle>
                        <div className="flex items-center gap-2">
                          <ChainBadge chain={a.chain} />
                          <ConfirmedBadge verified={a.verified} />
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="text-sm space-y-2">
                      <AirdropDetails airdrop={a} />
                      <AirdropLinks airdrop={a} />
                    </CardContent>
                  </Card>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ============================================================ */}
      {/*  Section 3 — Past Airdrops (Collapsed)                        */}
      {/* ============================================================ */}
      <section>
        <button
          onClick={() => setShowPast((p) => !p)}
          className="flex items-center gap-2 font-serif text-2xl font-bold text-text-primary hover:text-accent transition-colors"
        >
          <Clock className="h-5 w-5 text-neutral-500" />
          Past Airdrops
          {showPast ? (
            <ChevronUp className="h-5 w-5" />
          ) : (
            <ChevronDown className="h-5 w-5" />
          )}
        </button>

        {showPast && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-text-tertiary">
                  <th className="pb-2 pr-4">Project</th>
                  <th className="pb-2 pr-4">Token</th>
                  <th className="pb-2 pr-4">Chain</th>
                  <th className="pb-2">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {past.map((a) => (
                  <tr key={`${a.name}-${a.date}`}>
                    <td className="py-2 pr-4 font-medium text-text-primary">
                      {a.name}
                    </td>
                    <td className="py-2 pr-4 text-text-secondary">
                      ${a.token}
                    </td>
                    <td className="py-2 pr-4">
                      <ChainBadge chain={a.chain} />
                    </td>
                    <td className="py-2 text-text-secondary">
                      {a.date}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ============================================================ */}
      {/*  Section 4 — Eligibility Checker                              */}
      {/* ============================================================ */}
      <section>
        <h2 className="font-serif text-2xl font-bold mb-4 flex items-center gap-2 text-text-primary">
          <Info className="h-5 w-5 text-accent" />
          Eligibility Checker
        </h2>
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-text-secondary mb-4">
              Most airdrops share common eligibility criteria. Check off items
              below to see how well you might qualify.
            </p>
            <div className="space-y-3">
              {ELIGIBILITY_CRITERIA.map(({ id, label, icon: Icon }) => (
                <label
                  key={id}
                  className="flex cursor-pointer items-center gap-3 rounded-md border border-border px-4 py-3 transition-colors hover:bg-surface-secondary"
                >
                  <input
                    type="checkbox"
                    checked={checkedCriteria.has(id)}
                    onChange={() => toggleCriteria(id)}
                    className="h-4 w-4 rounded border-border accent-accent"
                  />
                  <Icon className="h-4 w-4 text-text-secondary" />
                  <span className="text-sm text-text-primary">
                    {label}
                  </span>
                </label>
              ))}
            </div>
            <p className="mt-4 text-xs text-text-tertiary">
              {checkedCriteria.size} / {ELIGIBILITY_CRITERIA.length} criteria
              met — This is purely informational and does not guarantee
              eligibility.
            </p>
          </CardContent>
        </Card>
      </section>

      {/* ============================================================ */}
      {/*  Section 5 — Safety Disclaimer                                */}
      {/* ============================================================ */}
      <Card className="border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30">
        <CardContent className="pt-6 flex items-start gap-3">
          <ShieldAlert className="h-6 w-6 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="space-y-1">
            <p className="font-semibold text-amber-800 dark:text-amber-300">
              Safety Warning
            </p>
            <p className="text-sm text-amber-700 dark:text-amber-400">
              Never share your private keys or seed phrases. Legitimate airdrops
              will never ask for your seed phrase, private key, or require you to
              send funds first. Always verify airdrop announcements through
              official project channels.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
