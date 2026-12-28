/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AirdropCards from "@/components/AirdropCards";
import IntelligenceContent from "@/app/[locale]/intelligence/IntelligenceContent";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

/** Answer each path with its body; anything else fails like an outage. */
function serve(routes: Record<string, unknown>) {
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const path = String(input).split("?")[0];
    return path in routes ? Response.json(routes[path]) : new Response("", { status: 503 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-13T09:00:00Z") });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AirdropCards", () => {
  const airdrop = (name: string, extra: Record<string, unknown> = {}) => ({
    id: name,
    name,
    token: name.slice(0, 3).toUpperCase(),
    chain: "Solana",
    status: "active",
    difficulty: "easy",
    verified: true,
    description: `${name} terms`,
    link: "https://example.com",
    source: "https://example.org",
    lastVerified: "2027-01-10",
    ...extra,
  });

  it("puts each status in its own section", async () => {
    serve({
      "/api/airdrops": {
        airdrops: [
          airdrop("Openclaim", { claimDeadline: "2027-01-22" }),
          airdrop("Signup", {
            status: "upcoming",
            verified: false,
            registrationDeadline: "2027-02-27T00:00:00.000Z",
            registrationOpen: true,
          }),
          airdrop("Closed", { status: "expired", claimDeadline: "2026-12-10" }),
        ],
      },
    });
    render(<AirdropCards />);
    expect(await screen.findByText("Openclaim terms")).toBeInTheDocument();
    expect(screen.getByText("Claim by Jan 22, 2027")).toBeInTheDocument();
    // Open through the end of the deadline day: 22 Jan 23:59 is nine days away
    expect(await screen.findByText(/^9d 14h/)).toBeInTheDocument();
    expect(screen.getByText(/Register by Feb 27, 2027/)).toBeInTheDocument();
    expect(screen.getByText("Unconfirmed")).toBeInTheDocument();

    expect(screen.queryByText("Closed")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Past Airdrops/ }));
    expect(screen.getByText("Closed")).toBeInTheDocument();
    expect(screen.getByText("2026-12-10")).toBeInTheDocument();
  });

  it("says so when the data cannot be loaded", async () => {
    serve({});
    render(<AirdropCards />);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
  });
});

describe("IntelligenceContent", () => {
  it("shows live data, and only the failing section as unavailable", async () => {
    serve({
      "/api/signals": {
        signals: [
          { ticker: "BTC", signal: "strong_sell", confidence: 85, timeframe: "1-4 weeks", reasoning: "Support broke", riskLevel: "high" },
          { ticker: "SOL", signal: "buy", confidence: 60, timeframe: "1w", reasoning: "Volume rose", riskLevel: "medium" },
        ],
      },
      "/api/narratives": {
        narratives: [
          { id: "n", name: "Regulation", description: "SEC news", sentiment: "bearish", strength: 35, emerging: true, relatedTickers: "BTC, ETH" },
        ],
      },
      "/api/alerts": {
        alerts: [
          { id: "p", type: "market_auto", kind: "price_move", severity: "high", title: "SOL down 12.3% in 24h", message: "Solana fell", triggeredAt: new Date().toISOString(), data: { changePercent24h: -12.3 } },
          { id: "rule", name: "a user rule" },
        ],
      },
      "/api/fear-greed": {
        current: { value: 13, valueClassification: "Extreme Fear" },
        trend: { change7d: 1, averageValue7d: 14, averageValue30d: 11 },
      },
      "/api/sentiment": { market: { overall: "cautiously bearish", score: -25, summary: "Hacks weigh on the market" } },
    });
    render(<IntelligenceContent />);

    expect(await screen.findByText("Support broke")).toBeInTheDocument();
    expect(screen.getByText("strong sell")).toBeInTheDocument();
    expect(await screen.findByText("Extreme Fear")).toBeInTheDocument();
    expect(await screen.findByText("Hacks weigh on the market")).toBeInTheDocument();
    // Figures the page used to make up
    expect(screen.queryByText(/Golden Cross|Institutional Accumulation/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Big Movers ?\(1\)/ }));
    expect(screen.getByText("SOL down 12.3% in 24h")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Narratives/ }));
    expect(screen.getByText("ETH")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Whale Alerts/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("could not be loaded");
  });
});
