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
import { SITE, formatUsd, useApi } from "./api";

interface GasResponse {
  /** Prices in gwei. */
  slow: number;
  standard: number;
  fast: number;
  baseFee?: number;
  /** USD cost of a plain ETH transfer at each speed. */
  low?: { usd: number | null };
  medium?: { usd: number | null };
  high?: { usd: number | null };
  lastBlock?: number;
  lastUpdated?: string;
}

const gwei = (value: number) => value.toLocaleString("en-US", { maximumSignificantDigits: 3 });

function buildMarkdown(gas: GasResponse): string {
  const lines = [
    "# ⛽ Ethereum Gas Prices",
    [
      "| Speed | Gwei | Est. transfer cost |",
      "|-------|------|--------------------|",
      `| 🐢 Slow | ${gwei(gas.slow)} | ${formatUsd(gas.low?.usd)} |`,
      `| 🚶 Standard | ${gwei(gas.standard)} | ${formatUsd(gas.medium?.usd)} |`,
      `| 🚀 Fast | ${gwei(gas.fast)} | ${formatUsd(gas.high?.usd)} |`,
    ].join("\n"),
  ];
  if (gas.baseFee != null) lines.push(`**Base fee:** ${gwei(gas.baseFee)} gwei`);
  if (gas.lastBlock != null) lines.push(`**Block:** #${gas.lastBlock.toLocaleString("en-US")}`);
  if (gas.lastUpdated) lines.push(`*Updated: ${new Date(gas.lastUpdated).toLocaleTimeString()}*`);
  return lines.join("\n\n");
}

export default function Gas() {
  const { data, error, isLoading, revalidate } = useApi<GasResponse>("/gas");

  return (
    <Detail
      isLoading={isLoading}
      markdown={
        data
          ? buildMarkdown(data)
          : error
            ? `# Could not load gas prices\n\n${error.message}`
            : "Loading gas prices…"
      }
      actions={
        <ActionPanel>
          <Action.OpenInBrowser title="Open on cryptocurrency.cv" url={`${SITE}/gas`} />
          {data && (
            <Action.CopyToClipboard
              title="Copy Gas Prices"
              content={`Slow: ${gwei(data.slow)} gwei | Standard: ${gwei(data.standard)} gwei | Fast: ${gwei(data.fast)} gwei`}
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
