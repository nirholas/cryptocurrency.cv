/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 */

import { setRequestLocale } from "next-intl/server";
import type { Metadata } from "next";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { generateSEOMetadata } from "@/lib/seo";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Link } from "@/i18n/navigation";
import { getLatestNews, type NewsArticle } from "@/lib/crypto-news";
import { BookOpen, Calendar, ArrowRight, Brain, Sparkles, Search } from "lucide-react";

export const revalidate = 300;

type Props = {
  params: Promise<{ locale: string }>;
};

// =============================================================================
// Data
// =============================================================================

/** Publishers of original research and on-chain analysis, by news source key. */
const RESEARCH_SOURCES = ["glassnode", "coin_metrics", "dune_blog", "intotheblock"];
const PER_SOURCE = 6;
const MAX_REPORTS = 12;

/** The publishers' newest pieces; one that does not answer is left out. */
async function getResearchReports(): Promise<NewsArticle[]> {
  const results = await Promise.allSettled(
    RESEARCH_SOURCES.map((source) => getLatestNews(PER_SOURCE, source)),
  );
  return results
    .flatMap((r) => (r.status === "fulfilled" ? r.value.articles : []))
    .filter((a) => !a.dateEstimated)
    .sort((a, b) => Date.parse(b.pubDate) - Date.parse(a.pubDate))
    .slice(0, MAX_REPORTS);
}

// =============================================================================
// Metadata
// =============================================================================

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  return generateSEOMetadata({
    title: "Crypto Research Hub — Market & On-Chain Analysis",
    description:
      "The latest cryptocurrency research and on-chain analysis from independent publishers such as Glassnode and Coin Metrics, in one place.",
    path: "/research",
    locale,
    tags: [
      "crypto research",
      "market analysis",
      "token review",
      "defi research",
      "crypto reports",
      "blockchain analysis",
    ],
  });
}

// =============================================================================
// Page Component
// =============================================================================

export default async function ResearchPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);

  const reports = await getResearchReports();

  return (
    <>
      <Header />
      <main className="container-main py-10">
        {/* Page Header */}
        <div className="mb-10">
          <div className="flex items-center gap-3 mb-2">
            <BookOpen className="h-8 w-8 text-accent" />
            <h1 className="font-serif text-3xl md:text-4xl font-bold text-text-primary">
              Research Hub
            </h1>
          </div>
          <p className="text-text-secondary max-w-2xl">
            The newest research and on-chain analysis from independent publishers. Each report
            opens on the publisher&apos;s own site.
          </p>
        </div>

        {/* AI-Powered Analysis CTA */}
        <section className="mb-10">
          <Card className="overflow-hidden border-accent/20 bg-gradient-to-br from-(--color-surface) to-surface-secondary">
            <CardContent className="p-6 md:p-8">
              <div className="flex flex-col md:flex-row md:items-center gap-6">
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-3">
                    <Sparkles className="h-5 w-5 text-accent" />
                    <span className="text-xs font-semibold uppercase tracking-wider text-accent">
                      AI-Powered
                    </span>
                  </div>
                  <h2 className="font-serif text-2xl font-bold text-text-primary mb-2">
                    Ask AI About Any Crypto Topic
                  </h2>
                  <p className="text-text-secondary text-sm leading-relaxed">
                    Get instant AI-generated analysis on any cryptocurrency, market trend, or
                    blockchain project. Powered by real-time news data and market intelligence.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row gap-3 shrink-0">
                  <Button asChild variant="default" size="lg">
                    <Link href="/predictions">
                      <Brain className="h-4 w-4 mr-2" />
                      View Predictions
                    </Link>
                  </Button>
                  <Button asChild variant="outline" size="lg">
                    <Link href="/search">
                      <Search className="h-4 w-4 mr-2" />
                      Search Research
                    </Link>
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </section>

        {/* Research Grid */}
        <section className="mb-12">
          {reports.length === 0 && (
            <p className="rounded-lg border border-border p-8 text-center text-sm text-text-tertiary">
              No research could be loaded right now. Please check back shortly.
            </p>
          )}
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {reports.map((report) => (
              <Card
                key={report.link}
                className="flex flex-col hover:shadow-lg transition-shadow group"
              >
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between mb-2">
                    <Badge variant="default">{report.source}</Badge>
                    <div className="flex items-center gap-1 text-xs text-text-tertiary">
                      <Calendar className="h-3 w-3" />
                      {new Date(report.pubDate).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </div>
                  </div>
                  <CardTitle className="text-lg leading-snug group-hover:text-accent transition-colors">
                    {report.title}
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex-1 flex flex-col justify-between">
                  <p className="text-sm text-text-secondary leading-relaxed line-clamp-3 mb-4">
                    {report.description}
                  </p>
                  <a
                    href={report.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                  >
                    Read on {report.source} <ArrowRight className="h-3 w-3" />
                  </a>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        {/* Topics Section */}
        <section>
          <h2 className="font-serif text-xl md:text-2xl font-bold text-text-primary mb-6">
            Popular Research Topics
          </h2>
          <div className="flex flex-wrap gap-2">
            {[
              "Bitcoin ETF",
              "Ethereum L2s",
              "DeFi Yields",
              "Solana Ecosystem",
              "RWA Tokenization",
              "AI & Crypto",
              "Stablecoin Regulation",
              "Liquid Staking",
              "Cross-Chain Bridges",
              "NFT Market",
              "Memecoins",
              "Layer 2 Scaling",
              "Bitcoin Halving",
              "Crypto Derivatives",
              "Macro & Crypto",
              "On-Chain Analytics",
            ].map((topic) => (
              <Link key={topic} href={`/search?q=${encodeURIComponent(topic)}`}>
                <Badge
                  variant="default"
                  className="px-3 py-1.5 text-sm hover:bg-surface-secondary transition-colors"
                >
                  {topic}
                </Badge>
              </Link>
            ))}
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
