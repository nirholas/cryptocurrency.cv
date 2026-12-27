/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

"use client";

import { useEffect, useState } from "react";

interface SummaryResponse {
  summary: string;
  sections?: { heading: string; body: string }[];
  keyPoints?: string[];
  context?: string;
  aiSummary?: boolean;
}

type State =
  | { status: "loading" }
  | { status: "ready"; data: SummaryResponse }
  | { status: "unavailable" };

function Paragraphs({ text, className }: { text: string; className?: string }) {
  return (
    <>
      {text
        .split(/\n\s*\n/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p, i) => (
          <p key={i} className={className}>
            {p}
          </p>
        ))}
    </>
  );
}

const SparkIcon = (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 text-blue-600 dark:text-blue-400" aria-hidden="true">
    <path d="M12 3l1.912 5.813a2 2 0 001.272 1.272L21 12l-5.813 1.912a2 2 0 00-1.272 1.272L12 21l-1.912-5.813a2 2 0 00-1.272-1.272L3 12l5.813-1.912a2 2 0 001.272-1.272z" />
  </svg>
);

/**
 * Detailed AI summary of the original article, written on demand by
 * /api/article. The feed's own description is shown while it loads and stays
 * if no summary can be written, so the server-rendered page always has text.
 */
export default function ArticleAISummary({
  url,
  title,
  source,
  fallback,
}: {
  url: string;
  title: string;
  source: string;
  fallback?: string;
}) {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    // Crawlers render pages too; a summary per crawled article would spend the
    // free AI quota the site's readers need. They get the feed description.
    if (!url || /bot|crawl|spider|slurp|preview|lighthouse|headless/i.test(navigator.userAgent)) {
      setState({ status: "unavailable" });
      return;
    }
    const controller = new AbortController();
    const params = new URLSearchParams({ url, title, source });
    fetch(`/api/article?${params}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: SummaryResponse | null) => {
        if (data?.aiSummary && data.summary) setState({ status: "ready", data });
        else setState({ status: "unavailable" });
      })
      .catch((err) => {
        if (err?.name !== "AbortError") setState({ status: "unavailable" });
      });
    return () => controller.abort();
  }, [url, title, source]);

  if (state.status !== "ready") {
    if (!fallback && state.status === "unavailable") return null;
    return (
      <div className="mb-8">
        {fallback && (
          <div className="prose dark:prose-invert prose-lg max-w-none">
            <p className="text-text-primary leading-relaxed text-lg">{fallback}</p>
          </div>
        )}
        {state.status === "loading" && (
          <p className="mt-4 flex items-center gap-2 text-sm text-text-tertiary" role="status">
            <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-blue-500" />
            Writing a detailed summary of the {source} article…
          </p>
        )}
      </div>
    );
  }

  const { data } = state;
  return (
    <section
      aria-label="AI summary"
      className="mb-8 p-6 md:p-8 rounded-xl border border-blue-200 bg-blue-50/60 dark:border-blue-800 dark:bg-blue-950/40"
    >
      <div className="flex items-center gap-2 mb-4">
        {SparkIcon}
        <span className="text-sm font-bold text-blue-700 dark:text-blue-300 uppercase tracking-wide">
          AI Summary
        </span>
      </div>

      <div className="space-y-4 text-text-primary leading-relaxed text-lg">
        <Paragraphs text={data.summary} />
      </div>

      {data.sections?.map((section, i) => (
        <div key={i} className="mt-6">
          <h2 className="font-serif text-xl font-bold text-text-primary mb-2">{section.heading}</h2>
          <div className="space-y-3 text-text-primary leading-relaxed">
            <Paragraphs text={section.body} />
          </div>
        </div>
      ))}

      {data.keyPoints && data.keyPoints.length > 0 && (
        <div className="mt-6">
          <h2 className="font-serif text-xl font-bold text-text-primary mb-2">Key points</h2>
          <ul className="list-disc pl-5 space-y-1.5 text-text-primary leading-relaxed">
            {data.keyPoints.map((point, i) => (
              <li key={i}>{point}</li>
            ))}
          </ul>
        </div>
      )}

      {data.context && (
        <div className="mt-6">
          <h2 className="font-serif text-xl font-bold text-text-primary mb-2">Why it matters</h2>
          <Paragraphs text={data.context} className="text-text-primary leading-relaxed" />
        </div>
      )}

      <p className="mt-6 text-xs text-text-tertiary">
        Summarized by AI from the original {source} article. It can contain mistakes; read the original for the full story.
      </p>
    </section>
  );
}
