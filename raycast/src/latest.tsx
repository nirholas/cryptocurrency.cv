/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { Icon, List } from "@raycast/api";
import { ArticleItem, EmptyState, NewsResponse, useApi } from "./api";

export default function LatestNews() {
  const { data, error, isLoading, revalidate } = useApi<NewsResponse>("/news", { limit: 20 });

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Filter news...">
      <EmptyState error={error} title="No news found" retry={revalidate} />
      <List.Section
        title="Latest News"
        subtitle={data?.limited ? `Up to ${data.maxResults ?? 3} articles without an API key` : undefined}
      >
        {data?.articles?.map((article) => (
          <ArticleItem key={article.link} article={article} icon={Icon.Document} refresh={revalidate} />
        ))}
      </List.Section>
    </List>
  );
}
