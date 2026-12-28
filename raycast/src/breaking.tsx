/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { Color, Icon, List } from "@raycast/api";
import { ArticleItem, EmptyState, NewsResponse, useApi } from "./api";

export default function BreakingNews() {
  const { data, error, isLoading, revalidate } = useApi<NewsResponse>("/breaking", { limit: 20 });

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Filter breaking news...">
      <EmptyState
        error={error}
        title="No breaking news"
        description="Nothing was published in the last two hours."
        retry={revalidate}
      />
      <List.Section title="Breaking News">
        {data?.articles?.map((article) => (
          <ArticleItem
            key={article.link}
            article={article}
            icon={{ source: Icon.ExclamationMark, tintColor: Color.Red }}
            refresh={revalidate}
          />
        ))}
      </List.Section>
    </List>
  );
}
