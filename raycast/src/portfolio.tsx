/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { useEffect, useState } from "react";
import { Action, ActionPanel, Color, Form, Icon, List, LocalStorage, Toast, showToast, useNavigation } from "@raycast/api";
import { EmptyState, SITE, fetchApi, formatPercent, formatUsd, useApi } from "./api";

const STORAGE_KEY = "crypto-portfolio";
/** What /market/compare takes in one request. */
const MAX_COINS = 25;

interface Coin {
  /** CoinGecko id, which is what the price endpoints take. */
  id: string;
  symbol: string;
  name: string;
}

interface Holding extends Coin {
  amount: number;
}

/** Holdings saved by version 1 have a ticker and no id. */
type StoredHolding = Partial<Coin> & { symbol: string; amount: number };

interface CoinSearchResponse {
  coins: (Coin & { market_cap_rank: number | null })[];
}

/** /market/compare leaves out the ids it does not know. */
interface CompareResponse {
  coins: { id: string; current_price: number; price_change_percentage_24h: number | null }[];
}

/** Finds the coin meant by a ticker, name or id. Among equal tickers the largest coin wins. */
async function findCoin(text: string): Promise<Coin> {
  const wanted = text.trim().replace(/^\$/, "").toLowerCase();
  if (wanted.length < 2) throw new Error("Enter a coin symbol or name.");
  const { coins } = await fetchApi<CoinSearchResponse>("/market/search", { q: wanted });
  const rank = (coin: { market_cap_rank: number | null }) => coin.market_cap_rank ?? Infinity;
  const match = coins
    .filter((coin) => [coin.id, coin.symbol, coin.name].some((value) => value.toLowerCase() === wanted))
    .sort((a, b) => rank(a) - rank(b))[0];
  if (!match) throw new Error(`No coin has the symbol or name "${text.trim()}".`);
  return { id: match.id, symbol: match.symbol, name: match.name };
}

function mergeHolding(holdings: Holding[], added: Holding): Holding[] {
  return holdings.some((h) => h.id === added.id)
    ? holdings.map((h) => (h.id === added.id ? { ...h, amount: h.amount + added.amount } : h))
    : [...holdings, added];
}

async function loadHoldings(): Promise<Holding[]> {
  const raw = await LocalStorage.getItem<string>(STORAGE_KEY);
  if (!raw) return [];
  const saved = JSON.parse(raw) as StoredHolding[];
  let holdings: Holding[] = [];
  for (const stored of saved) {
    const coin: Coin = stored.id ? (stored as Holding) : await findCoin(stored.symbol);
    holdings = mergeHolding(holdings, { id: coin.id, symbol: coin.symbol, name: coin.name, amount: stored.amount });
  }
  if (saved.some((stored) => !stored.id)) await LocalStorage.setItem(STORAGE_KEY, JSON.stringify(holdings));
  return holdings;
}

function AddHoldingForm(props: { onAdd: (holding: Holding) => Promise<void> }) {
  const { pop } = useNavigation();
  const [isLoading, setIsLoading] = useState(false);

  async function submit(values: { coin: string; amount: string }) {
    const amount = Number(values.amount.trim().replace(",", "."));
    if (!(amount > 0) || !Number.isFinite(amount)) {
      await showToast(Toast.Style.Failure, "Invalid amount", "Enter a number above zero, for example 0.5");
      return;
    }
    setIsLoading(true);
    try {
      const coin = await findCoin(values.coin);
      await props.onAdd({ ...coin, amount });
      await showToast(Toast.Style.Success, `Added ${amount} ${coin.symbol.toUpperCase()}`, coin.name);
      pop();
    } catch (error) {
      await showToast(Toast.Style.Failure, "Could not add the coin", (error as Error).message);
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <Form
      isLoading={isLoading}
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Add Holding" onSubmit={submit} />
        </ActionPanel>
      }
    >
      <Form.TextField id="coin" title="Coin" placeholder="Symbol or name, e.g. btc or bitcoin" />
      <Form.TextField id="amount" title="Amount" placeholder="e.g. 0.5" />
    </Form>
  );
}

export default function Portfolio() {
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [loadError, setLoadError] = useState<Error>();
  const [isReading, setIsReading] = useState(true);

  useEffect(() => {
    loadHoldings()
      .then(setHoldings, setLoadError)
      .finally(() => setIsReading(false));
  }, []);

  const ids = holdings
    .map((h) => h.id)
    .sort()
    .slice(0, MAX_COINS)
    .join(",");
  const { data, isLoading: isPricing, revalidate } = useApi<CompareResponse>("/market/compare", { ids }, ids !== "");
  const prices = new Map(data?.coins?.map((coin) => [coin.id, coin]));
  const isLoading = isReading || isPricing;

  const save = async (next: Holding[]) => {
    await LocalStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    setHoldings(next);
  };

  // Holdings that could not be read are still in storage, so nothing may overwrite them.
  const addAction = !loadError && !isReading && holdings.length < MAX_COINS && (
    <Action.Push
      title="Add Holding"
      icon={Icon.Plus}
      shortcut={{ modifiers: ["cmd"], key: "n" }}
      target={<AddHoldingForm onAdd={(holding) => save(mergeHolding(holdings, holding))} />}
    />
  );

  if (holdings.length === 0) {
    return (
      <List isLoading={isLoading}>
        {loadError ? (
          <EmptyState error={loadError} title="Could not read the portfolio" />
        ) : (
          <List.EmptyView
            icon={Icon.Coins}
            title={isReading ? "Loading portfolio…" : "No holdings yet"}
            description={isReading ? undefined : "Press ⌘N to add your first coin."}
            actions={<ActionPanel>{addAction}</ActionPanel>}
          />
        )}
      </List>
    );
  }

  const rows = holdings
    .map((holding) => {
      const price = prices.get(holding.id);
      return { ...holding, price, value: price && holding.amount * price.current_price };
    })
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  const total = rows.reduce((sum, row) => sum + (row.value ?? 0), 0);
  const unpriced = rows.filter((row) => row.value === undefined).length;

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Filter holdings…">
      <List.Section
        title={`Portfolio: ${unpriced === rows.length ? "N/A" : formatUsd(total)}`}
        subtitle={unpriced > 0 && !isLoading ? `${unpriced} without a price` : undefined}
      >
        {rows.map((row) => {
          const change = row.price?.price_change_percentage_24h;
          return (
            <List.Item
              key={row.id}
              icon={Icon.Coins}
              title={row.name}
              subtitle={`${row.amount} ${row.symbol.toUpperCase()}`}
              accessories={[
                { text: formatUsd(row.value) },
                ...(change == null
                  ? []
                  : [{ tag: { value: formatPercent(change), color: change >= 0 ? Color.Green : Color.Red } }]),
              ]}
              actions={
                <ActionPanel>
                  <Action.OpenInBrowser title="View Coin" url={`${SITE}/coin/${encodeURIComponent(row.id)}`} />
                  {addAction}
                  <Action
                    title="Remove Holding"
                    icon={Icon.Trash}
                    style={Action.Style.Destructive}
                    shortcut={{ modifiers: ["ctrl"], key: "x" }}
                    onAction={() => save(holdings.filter((h) => h.id !== row.id))}
                  />
                  <Action
                    title="Refresh Prices"
                    icon={Icon.ArrowClockwise}
                    shortcut={{ modifiers: ["cmd"], key: "r" }}
                    onAction={revalidate}
                  />
                </ActionPanel>
              }
            />
          );
        })}
      </List.Section>
    </List>
  );
}
