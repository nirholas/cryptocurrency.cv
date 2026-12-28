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
import { Color, Icon, Image, List } from "@raycast/api";
import { ArticleItem, EmptyState, NewsResponse, useApi } from "./api";

/** Searches are limited per hour, so wait until the user stops typing. */
const DEBOUNCE_MS = 500;
const MIN_QUERY_LENGTH = 2;

const categoryIcons: Record<string, Image.ImageLike> = {
  bitcoin: { source: Icon.Coins, tintColor: Color.Orange },
  ethereum: { source: Icon.Coins, tintColor: Color.Blue },
  defi: { source: Icon.Link, tintColor: Color.Purple },
  nft: { source: Icon.Image, tintColor: Color.Magenta },
  security: { source: Icon.Shield, tintColor: Color.Red },
  solana: { source: Icon.Coins, tintColor: Color.Green },
};

export default function SearchNews() {
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim().slice(0, 500)), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const ready = query.length >= MIN_QUERY_LENGTH;
  const { data, error, isLoading, revalidate } = useApi<NewsResponse>("/search", { q: query, limit: 20 }, ready);
  const articles = ready ? (data?.articles ?? []) : [];
  const total = data?.total ?? articles.length;

  return (
    <List isLoading={isLoading} onSearchTextChange={setText} searchBarPlaceholder="Search crypto news…">
      {ready ? (
        <EmptyState
          error={error}
          title={isLoading ? "Searching…" : "No recent articles match"}
          description={isLoading ? undefined : "Try fewer or broader words."}
          retry={revalidate}
        />
      ) : (
        <EmptyState title="Type to search crypto news" />
      )}
      <List.Section title="Results" subtitle={`${articles.length} of ${total}`}>
        {articles.map((article) => (
          <ArticleItem
            key={article.link}
            article={article}
            icon={categoryIcons[article.category ?? ""] ?? Icon.Document}
          />
        ))}
      </List.Section>
    </List>
  );
}
