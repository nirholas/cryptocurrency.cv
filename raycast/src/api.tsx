/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import {
  Action,
  ActionPanel,
  Icon,
  List,
  getPreferenceValues,
  openExtensionPreferences,
} from "@raycast/api";
import { useFetch } from "@raycast/utils";

export const SITE = "https://cryptocurrency.cv";

interface Preferences {
  apiBaseUrl?: string;
  apiKey?: string;
}

type Params = Record<string, string | number>;

const preferences = getPreferenceValues<Preferences>();
const API_BASE = (preferences.apiBaseUrl?.trim() || `${SITE}/api`).replace(/\/+$/, "");
const HEADERS: Record<string, string> = {
  Accept: "application/json",
  ...(preferences.apiKey?.trim() && { "X-API-Key": preferences.apiKey.trim() }),
};

function apiUrl(path: string, params: Params): string {
  const url = new URL(`${API_BASE}${path}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, String(value));
  return url.toString();
}

/** Parses an API answer, or throws an error whose message can be shown as it is. */
async function parseResponse<T>(response: Response): Promise<T> {
  if (response.ok) return (await response.json()) as T;

  const body = ((await response.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const seconds = Number(body.retryAfter ?? response.headers.get("retry-after"));
  const wait = seconds > 0 ? ` Try again in ${Math.ceil(seconds / 60)} min.` : "";
  const detail = String(body.message ?? body.error ?? "").replace(/\.$/, "");
  switch (response.status) {
    case 429:
      throw new Error(`Rate limit reached.${wait} An API key raises the limit.`);
    case 402:
      throw new Error("This command needs an API key. Add one in the extension preferences.");
    default:
      throw new Error(`${detail || `The API answered with status ${response.status}`}.${wait}`);
  }
}

export async function fetchApi<T>(path: string, params: Params = {}): Promise<T> {
  return parseResponse<T>(await fetch(apiUrl(path, params), { headers: HEADERS }));
}

/** Cached request that re-runs when its URL changes. Raycast shows a toast when it fails. */
export function useApi<T>(path: string, params: Params = {}, execute = true) {
  return useFetch<T>(apiUrl(path, params), {
    headers: HEADERS,
    parseResponse: (response) => parseResponse<T>(response),
    keepPreviousData: true,
    execute,
  });
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export function formatUsd(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "N/A";
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    ...(Math.abs(value) >= 1 || value === 0
      ? { maximumFractionDigits: 2 }
      : { maximumSignificantDigits: 4 }),
  });
}

export function formatPercent(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function timeAgo(article: Article): string {
  if (article.timeAgo) return article.timeAgo;
  const minutes = Math.round((Date.now() - Date.parse(article.pubDate ?? "")) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 60) return `${Math.max(minutes, 1)}m ago`;
  return minutes < 48 * 60 ? `${Math.round(minutes / 60)}h ago` : `${Math.round(minutes / 1440)}d ago`;
}

// ---------------------------------------------------------------------------
// Shared views
// ---------------------------------------------------------------------------

export interface Article {
  title: string;
  link: string;
  source: string;
  description?: string | null;
  pubDate?: string;
  timeAgo?: string;
  category?: string;
}

/** Answer of /news, /breaking and /search. */
export interface NewsResponse {
  articles: Article[];
  total?: number;
  /** Set when an answer without an API key was cut short. */
  limited?: boolean;
  maxResults?: number;
}

/** What a list shows without items: the error, or that there is nothing. */
export function EmptyState(props: { error?: Error; title: string; description?: string; retry?: () => void }) {
  const { error, retry } = props;
  return (
    <List.EmptyView
      icon={error ? Icon.Warning : Icon.Document}
      title={error ? "Could not load" : props.title}
      description={error ? error.message : props.description}
      actions={
        <ActionPanel>
          {retry && <Action title="Retry" icon={Icon.ArrowClockwise} onAction={retry} />}
          <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
        </ActionPanel>
      }
    />
  );
}

export function ArticleItem(props: { article: Article; icon: List.Item.Props["icon"]; refresh?: () => void }) {
  const { article, icon, refresh } = props;
  return (
    <List.Item
      icon={icon}
      title={article.title}
      subtitle={article.source}
      accessories={[{ text: timeAgo(article), icon: Icon.Clock }]}
      actions={
        <ActionPanel>
          <Action.OpenInBrowser url={article.link} />
          <Action.CopyToClipboard title="Copy Link" content={article.link} shortcut={{ modifiers: ["cmd"], key: "c" }} />
          <Action.CopyToClipboard
            title="Copy Title"
            content={article.title}
            shortcut={{ modifiers: ["cmd", "shift"], key: "c" }}
          />
          {article.description && (
            <Action.CopyToClipboard
              title="Copy Summary"
              content={article.description}
              shortcut={{ modifiers: ["cmd", "opt"], key: "c" }}
            />
          )}
          {refresh && (
            <Action
              title="Refresh"
              icon={Icon.ArrowClockwise}
              shortcut={{ modifiers: ["cmd"], key: "r" }}
              onAction={refresh}
            />
          )}
        </ActionPanel>
      }
    />
  );
}
