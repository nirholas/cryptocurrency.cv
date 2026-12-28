/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { Action, ActionPanel, Color, Icon, List } from "@raycast/api";
import { EmptyState, SITE, formatPercent, formatUsd, useApi } from "./api";

/** /market/coins lists coins by market cap; /prices returns 3 coins without an API key. */
interface TopCoinsResponse {
  coins: {
    id: string;
    symbol: string;
    name: string;
    image?: string;
    current_price: number;
    price_change_percentage_24h: number | null;
  }[];
}

export default function Prices() {
  const { data, error, isLoading, revalidate } = useApi<TopCoinsResponse>("/market/coins", { type: "top", limit: 20 });

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Filter coins…">
      <EmptyState error={error} title="No prices found" retry={revalidate} />
      <List.Section title="Top Coins by Market Cap">
        {data?.coins?.map((coin) => {
          const change = coin.price_change_percentage_24h;
          return (
            <List.Item
              key={coin.id}
              icon={coin.image ? { source: coin.image, fallback: Icon.Coins } : Icon.Coins}
              title={coin.name}
              subtitle={coin.symbol.toUpperCase()}
              accessories={[
                { text: formatUsd(coin.current_price) },
                ...(change == null
                  ? []
                  : [{ tag: { value: formatPercent(change), color: change >= 0 ? Color.Green : Color.Red } }]),
              ]}
              actions={
                <ActionPanel>
                  <Action.OpenInBrowser
                    title="Open on cryptocurrency.cv"
                    url={`${SITE}/coin/${encodeURIComponent(coin.id)}`}
                  />
                  <Action.CopyToClipboard
                    title="Copy Price"
                    content={formatUsd(coin.current_price)}
                    shortcut={{ modifiers: ["cmd"], key: "c" }}
                  />
                  <Action
                    title="Refresh"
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
