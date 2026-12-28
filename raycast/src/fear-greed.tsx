/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { Action, ActionPanel, Detail, Icon } from "@raycast/api";
import { SITE, useApi } from "./api";

interface FearGreedValue {
  value: number;
  valueClassification: string;
  /** Milliseconds since the epoch. */
  timestamp: number;
}

interface FearGreedResponse {
  current: FearGreedValue;
  /** One entry per day, newest first. */
  historical?: FearGreedValue[];
  trend?: { direction: string; change7d: number; change30d: number };
  lastUpdated?: string;
}

function gaugeEmoji(value: number): string {
  if (value < 25) return "😱";
  if (value < 45) return "😨";
  if (value <= 55) return "😐";
  if (value <= 75) return "😀";
  return "🤑";
}

const signed = (value: number) => `${value > 0 ? "+" : ""}${value}`;

function buildMarkdown({ current, historical, trend }: FearGreedResponse): string {
  const filled = Math.min(Math.max(Math.round(current.value / 5), 0), 20);
  const lines = [
    `# ${gaugeEmoji(current.value)} Fear & Greed Index`,
    `## ${current.value}: ${current.valueClassification}`,
    `\`${"█".repeat(filled)}${"░".repeat(20 - filled)}\` ${current.value}/100`,
  ];
  if (trend) {
    lines.push(`**Trend:** ${trend.direction} (7 days ${signed(trend.change7d)}, 30 days ${signed(trend.change30d)})`);
  }
  if (historical?.length) {
    const rows = historical
      .slice(0, 7)
      .map((h) => `| ${new Date(h.timestamp).toISOString().slice(0, 10)} | ${h.value} | ${h.valueClassification} |`);
    lines.push("### Last 7 Days", ["| Date | Value | Label |", "|------|-------|-------|", ...rows].join("\n"));
  }
  return lines.join("\n\n");
}

export default function FearGreed() {
  const { data, error, isLoading, revalidate } = useApi<FearGreedResponse>("/fear-greed", { days: 30 });
  const current = data?.current;

  return (
    <Detail
      isLoading={isLoading}
      markdown={
        data?.current
          ? buildMarkdown(data)
          : error
            ? `# Could not load the index\n\n${error.message}`
            : isLoading
              ? "Loading Fear & Greed Index…"
              : "The index is not available right now."
      }
      actions={
        <ActionPanel>
          <Action.OpenInBrowser title="Open on cryptocurrency.cv" url={`${SITE}/fear-greed`} />
          {current && (
            <Action.CopyToClipboard
              title="Copy Value"
              content={`${current.value} (${current.valueClassification})`}
              shortcut={{ modifiers: ["cmd"], key: "c" }}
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
  );
}
