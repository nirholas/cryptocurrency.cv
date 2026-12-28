/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import OrderBook from "@/components/OrderBook";

const level = (price: number) => ({ price, quantity: 1, valueUsd: price });

function renderBook(body: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));
  return render(<OrderBook coinId="BTC" />);
}

const OVERLAP_NOTE = /bids and asks overlap/i;

describe("OrderBook spread", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows the merged spread when the book is not crossed", async () => {
    const { container } = renderBook({ bids: [level(99.5)], asks: [level(100.5)] });
    expect((await screen.findAllByText("$1.00")).length).toBe(2);
    expect(container.textContent).toContain("(1.000%)");
    expect(screen.queryByText(OVERLAP_NOTE)).toBeNull();
  });

  it("shows the best single-exchange spread when exchanges overlap", async () => {
    const { container } = renderBook({
      bids: [level(48337.7)],
      asks: [level(48292.3)],
      spread: -45.4,
      spreadPercent: -0.094,
      crossedBook: true,
      bestValidSpread: {
        exchange: "coinbase",
        bid: 48300,
        ask: 48302.5,
        spread: 2.5,
        spreadPercent: 0.00518,
      },
    });
    expect((await screen.findAllByText("$2.50")).length).toBe(2);
    expect(container.textContent).toContain("(0.005%) on coinbase");
    expect(container.textContent).not.toContain("-45");
    expect(screen.getByText(OVERLAP_NOTE)).toBeTruthy();
  });

  it("rounds a spread below one dollar", async () => {
    renderBook({
      bids: [level(48412.67)],
      asks: [level(48406.17)],
      bestValidSpread: { exchange: "binance", spread: 0.009990150002, spreadPercent: 0.0000206 },
    });
    expect((await screen.findAllByText("$0.01")).length).toBe(2);
  });

  it("never shows a negative spread when no single exchange has a valid one", async () => {
    const { container } = renderBook({
      bids: [level(101)],
      asks: [level(100)],
      spread: -1,
      bestValidSpread: null,
    });
    expect(await screen.findByText("n/a")).toBeTruthy();
    expect(container.textContent).not.toContain("Spread:");
  });

  it("shows no spread when one side of the book is empty", async () => {
    const { container } = renderBook({ bids: [level(100)], asks: [], spread: -100 });
    expect(await screen.findByText("n/a")).toBeTruthy();
    expect(container.textContent).not.toContain("-100");
    expect(screen.queryByText(OVERLAP_NOTE)).toBeNull();
  });
});
