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
import { EmptyState, SITE, useApi } from "./api";

interface TrendingResponse {
  trending: {
    topic: string;
    count: number;
    sentiment: "bullish" | "bearish" | "neutral";
    recentHeadlines?: string[];
  }[];
  timeWindow?: string;
}

const sentimentColors: Record<string, Color> = {
  bullish: Color.Green,
  neutral: Color.SecondaryText,
  bearish: Color.Red,
};

export default function Trending() {
  const { data, error, isLoading, revalidate } = useApi<TrendingResponse>("/trending", { limit: 20, hours: 24 });

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Filter trending topics…">
      <EmptyState error={error} title="No trending topics" retry={revalidate} />
      <List.Section title="Trending Topics" subtitle={data?.timeWindow && `last ${data.timeWindow}`}>
        {data?.trending?.map((topic) => (
          <List.Item
            key={topic.topic}
            icon={{ source: Icon.Hashtag, tintColor: sentimentColors[topic.sentiment] ?? Color.SecondaryText }}
            title={topic.topic}
            subtitle={topic.recentHeadlines?.[0]}
            accessories={[{ text: `${topic.count} mentions` }, { tag: topic.sentiment }]}
            actions={
              <ActionPanel>
                <Action.OpenInBrowser url={`${SITE}/search?q=${encodeURIComponent(topic.topic)}`} />
                <Action.CopyToClipboard
                  title="Copy Topic"
                  content={topic.topic}
                  shortcut={{ modifiers: ["cmd"], key: "c" }}
                />
                {topic.recentHeadlines && topic.recentHeadlines.length > 0 && (
                  <Action.CopyToClipboard
                    title="Copy Recent Headlines"
                    content={topic.recentHeadlines.join("\n")}
                    shortcut={{ modifiers: ["cmd", "shift"], key: "c" }}
                  />
                )}
                <Action
                  title="Refresh"
                  icon={Icon.ArrowClockwise}
                  shortcut={{ modifiers: ["cmd"], key: "r" }}
                  onAction={revalidate}
                />
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
    </List>
  );
}
