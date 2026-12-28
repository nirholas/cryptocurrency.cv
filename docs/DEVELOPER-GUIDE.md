# Developer Guide

Technical documentation for developers working on or extending cryptocurrency.cv.

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [Project Structure](#project-structure)
- [Core Components](#core-components)
- [Providers & Context](#providers-context)
- [Utilities](#utilities)
- [API Routes](#api-routes)
- [Scripts & Automation](#scripts-automation)
- [Styling](#styling)
- [Testing](#testing)
- [Extending the App](#extending-the-app)

---

## 🏗️ Architecture Overview

cryptocurrency.cv is built with:

| Technology | Version | Purpose |
|------------|---------|---------|
| **Next.js** | 16.x | React framework with App Router |
| **React** | 19.x | UI library |
| **TypeScript** | 6.x | Type safety |
| **Tailwind CSS** | 4.x | Utility-first styling |
| **Drizzle ORM** | 0.45 | Postgres access (optional) |
| **Redis or Valkey** | - | Shared cache and rate limits (optional) |
| **next-intl** | - | Internationalization |
| **Zod** | 4.x | Runtime schema validation |
| **Pino** | - | JSON logging |
| **OpenTelemetry** | - | Tracing |
| **Inngest** | 4.x | Background jobs (optional) |

See [Architecture](ARCHITECTURE.md) for how the parts fit together.

### Key Patterns

- **Server Components** - Default for data fetching
- **Client Components** - Interactive features (`'use client'`)
- **API Routes** - One `route.ts` per path in `src/app/api`
- **Providers** - Context for global state

---

## 📁 Project Structure

```
src/
├── proxy.ts                     # Middleware pipeline
├── middleware/                  # Its steps: keys, x402, rate limits, CORS
├── app/
│   ├── [locale]/                # User-facing pages
│   ├── embed/                   # Embeddable views
│   └── api/                     # API routes
├── components/                  # React components
├── hooks/                       # React hooks
├── i18n/                        # Locale list and routing
├── types/                       # TypeScript types
├── __tests__/                   # Unit tests (others sit next to their code)
└── lib/                         # Library modules
    ├── crypto-news.ts           # Source list, feed fetching, aggregation
    ├── distributed-cache.ts     # Cache with stale-while-revalidate
    ├── archive-v2.ts            # Archive queries
    ├── ai-provider.ts           # AI provider chain
    ├── db/                      # Drizzle schema and migrations
    ├── openapi/                 # OpenAPI document
    ├── x402/                    # Payment gate and prices
    └── ...

mcp/                             # Local MCP server package
sdk/                             # Client libraries
widget/                          # Embeddable widgets
examples/                        # Example programs
scripts/                         # Build and maintenance scripts
messages/                        # UI translations, one JSON file per locale
e2e/                             # Playwright tests
deploy/oracle/                   # Scripts for the server
docs/                            # Documentation (MkDocs)
```

---

## 🧩 Core Components

### NewsCard

The article card, in four variants.

```tsx
import NewsCard from '@/components/NewsCard';

<NewsCard article={article} variant="default" />
```

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `article` | `NewsArticle` | required | Article to show |
| `variant` | `'featured' \| 'default' \| 'compact' \| 'headline'` | `'default'` | Layout |

---

### ReadingProgress

A bar that shows how far down an article page the reader is.

```tsx
import { ReadingProgressBar } from '@/components/ReadingProgress';

<ReadingProgressBar />
```

---

### BreakingNewsBanner

A banner for urgent news. The page passes the articles in.

```tsx
import BreakingNewsBanner from '@/components/BreakingNewsBanner';

<BreakingNewsBanner articles={breakingArticles} />
```

---

### BookmarkButton

Adds an article to the reader's bookmarks or removes it. Needs `BookmarksProvider` above it.

```tsx
import { BookmarkButton } from '@/components/BookmarkButton';

<BookmarkButton article={article} />
```

`article` needs `link`, `title`, `source` and `category`; `imageUrl` is optional.

---

### Keyboard shortcuts

`KeyboardShortcutsProvider` (in `src/components/KeyboardShortcuts.tsx`) registers:

| Key | Action |
|-----|--------|
| `Ctrl`/`Cmd` + `K` or `/` | Open search |
| `j` / `k` | Scroll down / up |
| `r` | Refresh the page |
| `t` | Toggle theme |
| `g h` | Home |
| `g m` | Markets |
| `g d` | DeFi |
| `g s` | Sources |
| `g a` | Alerts |
| `g b` | Bookmarks |
| `g p` | Portfolio |
| `g c` | Calculator |
| `g l` | Learn |
| `?` | Show all shortcuts |

See [Components](COMPONENTS.md) for the rest.

---

## 🔌 Providers & Context

### ThemeProvider

Manages dark and light mode.

```tsx
import { useTheme } from '@/components/ThemeProvider';
```

---

### BookmarksProvider

Keeps bookmarked articles in the browser (localStorage). Articles are identified by their `link`.

```tsx
// layout.tsx
import { BookmarksProvider } from '@/components/BookmarksProvider';

<BookmarksProvider>
  {children}
</BookmarksProvider>
```

**Usage in components:**

```tsx
import { useBookmarks } from '@/components/BookmarksProvider';

const { bookmarks, addBookmark, removeBookmark, isBookmarked, clearAll } = useBookmarks();
```

---

### KeyboardShortcutsProvider

Registers global keyboard shortcuts.

```tsx
import { KeyboardShortcutsProvider } from '@/components/KeyboardShortcuts';

<KeyboardShortcutsProvider>
  {children}
</KeyboardShortcutsProvider>
```

---

## 🛠️ Utilities

### reading-time.ts

Reading times for article cards and pages.

```typescript
import {
  calculateReadingTime,
  estimateReadingTime,
  getReadingTimeBadgeColor,
} from '@/lib/reading-time';

// From the full text
const { minutes, text, words } = calculateReadingTime(articleContent);

// Estimate from title and description
const estimate = estimateReadingTime(title, description);
// estimate.text => '~3 min read'

// Tailwind classes for the badge
const className = getReadingTimeBadgeColor(minutes);
```

See [Libraries](LIBRARIES.md) for other modules.

---

## 🌐 Environment Variables

Copy `.env.example` to `.env.local` and configure:

| Variable | Required | Description |
|----------|----------|-------------|
| `REDIS_URL` | No | Redis or Valkey connection |
| `KV_REST_API_URL` | No | KV REST store (API keys, cache) |
| `KV_REST_API_TOKEN` | No | Token for that store |
| `DATABASE_URL` | No | Postgres connection string |
| `GROQ_API_KEY` | No | Groq (has a free tier) |
| `OPENAI_API_KEY` | No | OpenAI GPT models |
| `ANTHROPIC_API_KEY` | No | Anthropic Claude models |
| `GEMINI_API_KEY` | No | Google Gemini |
| `INNGEST_EVENT_KEY` | No | Background job orchestration |
| `SENTRY_DSN` | No | Error monitoring |
| `VAPID_PUBLIC_KEY` | No | Web push notifications |
| `VAPID_PRIVATE_KEY` | No | Web push notifications |

> **Tip:** The app starts without any environment variables. Without Redis it caches in memory, without a database it reads the published archive, and without AI keys the AI routes may answer with an error.

---

## 🛣️ API Routes

All API routes are in `src/app/api/`. The [API Reference](API.md) lists every one; the main ones are below. Limits for callers without a key are in [Architecture](ARCHITECTURE.md).

### Core

| Route | Method | Description |
|-------|--------|-------------|
| `/api/news` | GET | Latest news feed |
| `/api/search` | GET | Full-text search |
| `/api/article` | GET | Article text and summary |
| `/api/breaking` | GET | Breaking news |
| `/api/trending` | GET | Trending topics |
| `/api/digest` | GET | AI-generated daily digest |
| `/api/sources` | GET | Available news sources |
| `/api/health` | GET | System health check |

### Topic-Specific

| Route | Method | Description |
|-------|--------|-------------|
| `/api/bitcoin` | GET | Bitcoin news |
| `/api/defi` | GET | DeFi news |
| `/api/solana` | GET | Solana ecosystem |
| `/api/nft` | GET | NFT news |
| `/api/gaming` | GET | Web3 gaming |
| `/api/regulatory` | GET | Regulation & policy |

### Market Data

| Route | Method | Description |
|-------|--------|-------------|
| `/api/prices` | GET | Current prices |
| `/api/market/coins` | GET | Top coins by market cap |
| `/api/fear-greed` | GET | Fear & Greed Index |
| `/api/charts` | GET | Price charts |
| `/api/ohlc` | GET | OHLC candle data |
| `/api/derivatives` | GET | Derivatives data |
| `/api/liquidations` | GET | Liquidation data |

### AI & Analysis

| Route | Method | Description |
|-------|--------|-------------|
| `/api/ai` | GET, POST | Several AI actions |
| `/api/sentiment` | GET | Market sentiment analysis |
| `/api/summarize` | GET | Article summaries |
| `/api/extract` | GET | Entity extraction |
| `/api/factcheck` | GET | Fact checking |
| `/api/forecast` | GET, POST | AI market forecasts |
| `/api/rag` | GET, POST | Answers drawn from news articles |

### On-Chain

| Route | Method | Description |
|-------|--------|-------------|
| `/api/whale-alerts` | GET | Large Bitcoin and Ethereum transfers |
| `/api/gas` | GET | Gas prices |
| `/api/flows` | GET | Exchange flows |

### Feeds & Export

| Route | Method | Description |
|-------|--------|-------------|
| `/api/rss` | GET | RSS feed |
| `/api/atom` | GET | Atom feed |
| `/api/opml` | GET | OPML subscription list |
| `/api/export` | GET | Data export |
| `/api/openapi.json` | GET | OpenAPI specification |

### Adding a New Endpoint

```typescript
// src/app/api/my-endpoint/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const limit = parseInt(searchParams.get('limit') || '10');
  
  // Your logic here
  const data = await fetchData(limit);
  
  return NextResponse.json({ data, timestamp: new Date().toISOString() });
}
```

Then run `pnpm run docs:generate` to refresh the endpoint list and API reference, decide whether it belongs in the free tier (`src/middleware/config.ts`), and add a test.

---

## 🎨 Styling

### Tailwind Configuration

Custom colors and extensions in `tailwind.config.js`.

### Dark Mode

Use `dark:` prefix for dark mode styles:

```tsx
<div className="bg-white dark:bg-gray-900 text-gray-900 dark:text-white">
  Content
</div>
```

### Common Patterns

```tsx
// Card with hover
<div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm hover:shadow-lg transition-shadow">

// Gradient text
<span className="bg-gradient-to-r from-blue-600 to-purple-600 bg-clip-text text-transparent">

// Focus ring (keyboard nav)
<a className="focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2">
```

---

## 🔧 Scripts & Automation

The `scripts/` directory contains utilities for development, testing, and maintenance.

### Changelog Automation

Keep CHANGELOG.md in sync with git history:

```bash
# Generate changelog from commits
./scripts/generate-changelog.sh --unreleased

# Check if commits are documented
node scripts/analyze-commits.js --check

# Auto-update CHANGELOG.md with missing entries
node scripts/analyze-commits.js --update

# View commit statistics
node scripts/commit-stats.js
```

📚 **Full documentation:** [scripts/CHANGELOG-AUTOMATION.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/scripts/CHANGELOG-AUTOMATION.md)

### Accessibility Audits

```bash
# Run accessibility audit
node scripts/a11y-audit.js

# Check color contrast
node scripts/contrast-audit.js
```

### Internationalization

```bash
# Translate the interface text of one locale
GOOGLE_API_KEYS=your-key bun run scripts/i18n/translate.ts --locale=es

# Validate translations
npx tsx scripts/i18n/validate.ts
```

### Archive Management

```bash
# Collect today's news
node scripts/archive/collect.js

# View archive stats
node scripts/archive/stats.js
```

📚 **All scripts:** [scripts/README.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/scripts/README.md)

---

## 🐛 Debugging Tips

### Common development issues

**Port 3000 already in use:**
```bash
lsof -i :3000          # Find the process
kill -9 <PID>          # Kill it
# Or use a different port:
PORT=3001 bun run dev
```

**Redis connection errors:**
The app works without Redis — it falls back to in-memory caching. To silence Redis warnings, remove `REDIS_URL` from `.env.local`.

**AI endpoints returning errors:**
Set at least one AI provider key in `.env.local`. [Groq](https://console.groq.com) has a free tier.

**Empty news feed on a fresh install:**
The first request to `/api/news` fetches the feeds, which takes some seconds. `/api/health` shows the state of the feeds.

**TypeScript errors after pulling:**
```bash
pnpm install            # Install any new dependencies
bun run typecheck       # Verify types
```

### Useful debug commands

```bash
bun run lint            # Run ESLint
bun run typecheck       # Run TypeScript compiler check
bun run test            # Run unit tests (Vitest)
bun run test:e2e        # Run E2E tests (Playwright)
bun run analyze         # Bundle size analysis
bun run audit:unused    # Find unused exports (Knip)
bun run audit:a11y      # Accessibility audit
bun run archive:stats   # View archive statistics
```

---

## 🧪 Testing

### Running Tests

```bash
# Unit tests (Vitest)
bun run test

# Unit tests with coverage
bun run test:coverage

# E2E tests (Playwright)
bun run test:e2e

# Lint
bun run lint

# Type checking
bun run typecheck
```

### Writing Tests

```typescript
// src/__tests__/example.test.ts
import { describe, it, expect } from 'vitest';

describe('MyFunction', () => {
  it('should do something', () => {
    expect(myFunction()).toBe(expected);
  });
});
```

### Testing strategies

| Layer | Tool | Location |
|-------|------|----------|
| Unit tests | Vitest | `src/__tests__/` |
| Component tests | Vitest + Testing Library | `src/components/__tests__/` |
| E2E tests | Playwright | `e2e/` |
| API tests | Vitest | `__tests__/` next to the routes |

> See [Testing Guide](TESTING.md) for comprehensive testing documentation.

---

## 🔧 Extending the App

### Adding a New Page

1. Create a folder in `src/app/[locale]/`:

```bash
mkdir -p 'src/app/[locale]/my-page'
```

2. Create `page.tsx`:

```tsx
// src/app/[locale]/my-page/page.tsx
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'My Page',
  description: 'Description here',
};

export default async function MyPage() {
  const data = await fetchData();
  
  return (
    <main className="container mx-auto px-4 py-8">
      <h1>My Page</h1>
      {/* Content */}
    </main>
  );
}
```

---

### Adding a New Component

1. Create component file:

```tsx
// src/components/MyComponent.tsx
'use client';

import { useState } from 'react';

interface MyComponentProps {
  title: string;
  onAction?: () => void;
}

/**
 * MyComponent - Brief description
 * 
 * @param title - The title to display
 * @param onAction - Callback when action is triggered
 */
export function MyComponent({ title, onAction }: MyComponentProps) {
  const [state, setState] = useState(false);
  
  return (
    <div className="p-4 bg-white dark:bg-gray-800 rounded-lg">
      <h2>{title}</h2>
      <button onClick={onAction}>Action</button>
    </div>
  );
}
```

2. Export from component index (if using barrel exports).

---

### Adding a New SDK

See the libraries in `sdk/` for patterns:

C#, Go, Java, JavaScript, Kotlin, PHP, Python, R, React, Ruby, Rust, Swift and TypeScript.

To add a new SDK:

1. Create folder: `sdk/my-language/`
2. Implement a client class for the main routes: `/api/news`, `/api/search`, `/api/breaking`, `/api/bitcoin`, `/api/defi`, `/api/prices` and `/api/fear-greed`. Let the caller set the base URL and an API key (sent as `X-API-Key`).
3. Add a `README.md` with:
   - Installation instructions
   - Quick start example
   - Method reference table
   - Error handling examples
4. Add tests
5. Update `docs/README.md` to list the new SDK
6. Update the main `README.md` SDK section

---

### Adding a New Data Source

To add a new RSS/Atom news source:

1. Add an entry to `RSS_SOURCES` in `src/lib/crypto-news.ts`:

```typescript
mysource: {
  name: 'My Source',
  url: 'https://example.com/rss',
  category: 'bitcoin',   // one of the categories in /api/sources
},
```

2. Test the feed: `curl -s https://example.com/rss | head -50`
3. Start the dev server and check `/api/news?source=mysource`

See [Sources](SOURCES.md).

---

### Adding Background Jobs

Work that must run on the public server is a route in `src/app/api/cron/`, called by a systemd timer that `deploy/oracle/up.sh` installs.

Event-driven jobs use [Inngest](https://www.inngest.com/). Add the function in `src/lib/inngest/functions/` and export it from `index.ts` there; `/api/inngest` serves all of them:

```typescript
import { inngest } from '../client';

export const myJob = inngest.createFunction(
  { id: 'my-job', name: 'My job', triggers: { cron: '0 * * * *' } },
  async ({ step, logger }) => {
    // Your job here
  },
);
```

---

## 📚 Additional Resources

### Project documentation

- [Architecture](ARCHITECTURE.md) — System design, data flow, storage
- [API Reference](API.md) — Endpoint catalogue
- [Testing Guide](TESTING.md) — Unit, component, and E2E testing
- [Database](DATABASE.md) — Storage backends, Drizzle ORM, migrations
- [Deployment](DEPLOYMENT.md) — Hosting options and configuration
- [Real-Time](REALTIME.md) — SSE, WebSocket, push notifications
- [AI Features](AI-FEATURES.md) — Summarisation, sentiment, RAG
- [Scaling](SCALING.md) — Caching, replicas, load tests
- [Security](SECURITY.md) — Security policy and architecture

### External documentation

- [Next.js Documentation](https://nextjs.org/docs)
- [React Documentation](https://react.dev)
- [Tailwind CSS Documentation](https://tailwindcss.com/docs)
- [TypeScript Handbook](https://www.typescriptlang.org/docs/)
- [Drizzle ORM Documentation](https://orm.drizzle.team/docs/overview)
- [Vitest Documentation](https://vitest.dev/)
- [Playwright Documentation](https://playwright.dev/)

---

## 🤝 Contributing

See the root [CONTRIBUTING.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/CONTRIBUTING.md) for the code of conduct, PR workflow, coverage ratchet, and migration rules.

### Local setup checklist

Prerequisites:

- **Node.js 22.20 or newer** (22.x, or 24.5 and later): [Download](https://nodejs.org/)
- **pnpm**: `npm install -g pnpm` (package manager)
- **Bun**: `curl -fsSL https://bun.sh/install | bash` (script runner; `npm run` works too)
- **Git**: [Download](https://git-scm.com/)

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv
pnpm install
cp .env.example .env.local   # optional
bun run dev                  # or: npm run dev
# open http://localhost:3000
```

Redis, the database and AI keys are optional.

Before opening a PR:

```bash
bun run build        # Verify build succeeds
bun run lint         # Check code style
bun run typecheck    # Check TypeScript types
bun run test         # Run unit tests
```

The directories are described under [Project Structure](#project-structure).
