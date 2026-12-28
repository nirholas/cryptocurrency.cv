/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 */

"use client";

import { useState, useCallback } from "react";
import { NewsCardDefault } from "@/components/NewsCard";
import { Button } from "@/components/ui/Button";
import type { NewsArticle } from "@/lib/crypto-news";

const PAGE_SIZE = 20;
/** Pages read per click while they hold nothing but articles already shown */
const MAX_PAGES_PER_CLICK = 5;

interface LoadMoreButtonProps {
  /** Category to page through; the homepage selection when left out */
  slug?: string;
  initialPage?: number;
  /** Links the page already shows */
  shown?: string[];
}

export function LoadMoreButton({ slug, initialPage = 2, shown }: LoadMoreButtonProps) {
  const [articles, setArticles] = useState<NewsArticle[]>([]);
  const [page, setPage] = useState(initialPage);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);

  const loadMore = useCallback(async () => {
    setLoading(true);
    const filter = slug ? `category=${encodeURIComponent(slug)}` : "sources=homepage";
    const seen = new Set([...(shown ?? []), ...articles.map((a) => a.link)]);
    const found: NewsArticle[] = [];
    let next = page;
    let more = true;
    try {
      // New articles push older ones down, so a page can repeat what is shown
      for (let i = 0; i < MAX_PAGES_PER_CLICK && more && found.length === 0; i++) {
        const res = await fetch(`/api/news?${filter}&page=${next}&limit=${PAGE_SIZE}`);
        if (!res.ok) {
          more = false;
          break;
        }
        const data = await res.json();
        const received: NewsArticle[] = data.articles ?? [];
        for (const article of received) {
          if (seen.has(article.link)) continue;
          seen.add(article.link);
          found.push(article);
        }
        next++;
        more = received.length >= PAGE_SIZE;
      }
    } catch {
      more = false;
    } finally {
      setArticles((prev) => [...prev, ...found]);
      setPage(next);
      setHasMore(more);
      setLoading(false);
    }
  }, [slug, page, shown, articles]);

  return (
    <div className="w-full">
      {articles.length > 0 && (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 mb-10">
          {articles.map((article) => (
            <NewsCardDefault key={article.link} article={article} />
          ))}
        </div>
      )}

      {hasMore && (
        <div className="flex justify-center">
          <Button
            variant="outline"
            size="lg"
            onClick={loadMore}
            disabled={loading}
          >
            {loading ? "Loading…" : "Load More"}
          </Button>
        </div>
      )}
    </div>
  );
}
