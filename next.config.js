/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

const createNextIntlPlugin = require('next-intl/plugin');

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

/** @type {import('next').NextConfig} */
// Regenerate src/i18n/translated-locales.generated.ts from messages/*.json on every
// build and dev start so hreflang, the sitemap, and SSG locales never drift from the
// translation files that actually exist.
require('./scripts/lib/translated-locales').writeTranslatedLocalesModule();

const nextConfig = {
  // Enable standalone output only for Docker builds; Vercel ignores it but it
  // increases build time and conflicts with edge routes.
  ...(process.env.DOCKER_BUILD === '1' ? { output: 'standalone' } : {}),
  // Compress responses
  compress: true,

  // The oldest prerendered copy anyone is served, in seconds. Next's default is a
  // year: the first visitor after a quiet spell got prices from hours or days ago
  // while the page refreshed behind them. Past this age they wait for the refresh.
  expireTime: 3600,

  // Security headers
  async headers() {
    return [
      {
        // Apply to all routes except /embed/*
        source: '/:path((?!embed).*)',
        headers: [
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-Frame-Options',
            value: 'SAMEORIGIN', // Changed from DENY to allow PWA features
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
          // CSP is set dynamically by middleware (nonce-based).
          // Do NOT add a static Content-Security-Policy header here — it
          // would conflict with the per-request nonce generated in middleware.ts.
        ],
      },
      {
        // Embed widgets — allow cross-origin iframing
        source: '/embed/:path*',
        headers: [
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Access-Control-Allow-Origin',
            value: '*',
          },
          {
            key: 'Content-Security-Policy',
            value: 'frame-ancestors *',
          },
        ],
      },
      // API responses are data, never search results. Googlebot may fetch them while
      // rendering pages (see src/app/robots.ts) but must not index them.
      {
        source: '/api/:path*',
        headers: [{ key: 'X-Robots-Tag', value: 'noindex' }],
      },
      // ================================================================
      // AI Discoverability — llms.txt, robots.txt, .well-known, ai.txt
      // ================================================================
      {
        source: '/llms.txt',
        headers: [
          { key: 'Content-Type', value: 'text/plain; charset=utf-8' },
          {
            key: 'Cache-Control',
            value: 'public, max-age=3600, stale-while-revalidate=86400',
          },
          { key: 'Access-Control-Allow-Origin', value: '*' },
          { key: 'X-Robots-Tag', value: 'noindex' },
        ],
      },
      {
        source: '/llms-full.txt',
        headers: [
          { key: 'Content-Type', value: 'text/plain; charset=utf-8' },
          {
            key: 'Cache-Control',
            value: 'public, max-age=3600, stale-while-revalidate=86400',
          },
          { key: 'Access-Control-Allow-Origin', value: '*' },
          { key: 'X-Robots-Tag', value: 'noindex' },
        ],
      },
      {
        source: '/robots.txt',
        headers: [
          { key: 'Content-Type', value: 'text/plain; charset=utf-8' },
          { key: 'Cache-Control', value: 'public, max-age=86400' },
        ],
      },
      {
        source: '/ai.txt',
        headers: [
          { key: 'Content-Type', value: 'text/plain; charset=utf-8' },
          { key: 'Cache-Control', value: 'public, max-age=86400' },
          { key: 'Access-Control-Allow-Origin', value: '*' },
        ],
      },
      {
        // RFC 9116 requires text/plain with an explicit UTF-8 charset
        source: '/.well-known/security.txt',
        headers: [{ key: 'Content-Type', value: 'text/plain; charset=utf-8' }],
      },
      {
        // x402 sets its own: it must not be cached while payments are off.
        source: '/.well-known/:file((?!x402$).*)',
        headers: [
          { key: 'Access-Control-Allow-Origin', value: '*' },
          { key: 'Cache-Control', value: 'public, max-age=3600' },
        ],
      },
      {
        // Service Worker headers
        source: '/sw.js',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=0, must-revalidate',
          },
          {
            key: 'Service-Worker-Allowed',
            value: '/',
          },
        ],
      },
      {
        // Manifest headers
        source: '/manifest.json',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400',
          },
          {
            key: 'Content-Type',
            value: 'application/manifest+json',
          },
        ],
      },
      {
        // PWA assets headers
        source: '/icons/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        // Splash screen headers
        source: '/splash/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        // API routes - CORS and caching
        source: '/api/:path*',
        headers: [
          {
            key: 'Access-Control-Allow-Origin',
            value: '*', // Public API — allow all origins including AI agents (GPTBot, ClaudeBot, etc.)
          },
          {
            key: 'Access-Control-Allow-Methods',
            value: 'GET, POST, OPTIONS',
          },
          {
            key: 'Access-Control-Allow-Headers',
            value:
              'Content-Type, Authorization, x-api-key, payment-signature, x-payment, x-speraxos-signature, x-speraxos-timestamp, x-speraxos-nonce, x-speraxos-key-id, x-speraxos-body-hash',
          },
          {
            key: 'Access-Control-Max-Age',
            value: '86400',
          },
          {
            key: 'X-RateLimit-Policy',
            value: 'fair-use',
          },
        ],
      },
      // Account answers belong to one person: no shared cache may keep them.
      ...['/api/auth/:path*', '/api/dashboard/:path*', '/api/notifications/preferences'].map(
        (source) => ({
          source,
          headers: [{ key: 'Cache-Control', value: 'private, no-store' }],
        }),
      ),
      {
        // Fallback static files — served when all upstreams are down
        source: '/fallback/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=60, stale-while-revalidate=86400',
          },
          { key: 'Access-Control-Allow-Origin', value: '*' },
          { key: 'Content-Type', value: 'application/json' },
          { key: 'X-Fallback', value: '1' },
        ],
      },
    ];
  },
  // ================================================================
  // Redirects
  // ================================================================
  async redirects() {
    return [
      // The interactive Swagger reference lives on this site at /api-reference. This
      // rule must precede the /docs/:path* catch-all below or the external docs site
      // shadows it.
      {
        source: '/docs/api',
        destination: '/api-reference',
        permanent: true,
      },
      {
        source: '/:locale/docs/api',
        destination: '/api-reference',
        permanent: true,
      },
      // /docs is served by this app from the markdown under docs/. It used to
      // 301 to docs.cryptocurrency.cv, which stopped resolving, so every
      // documentation link on the site ended in a DNS failure.
      // Fix double-dashboard paths (e.g. /dashboard/dashboard/keys → /dashboard/keys)
      {
        source: '/dashboard/dashboard',
        destination: '/dashboard',
        permanent: true,
      },
      {
        source: '/dashboard/dashboard/:path*',
        destination: '/dashboard/:path*',
        permanent: true,
      },
      // Locale-prefixed double-dashboard
      {
        source: '/:locale/dashboard/dashboard',
        destination: '/:locale/dashboard',
        permanent: true,
      },
      {
        source: '/:locale/dashboard/dashboard/:path*',
        destination: '/:locale/dashboard/:path*',
        permanent: true,
      },
      // Common misrouted API paths → correct endpoints (permanent redirects)
      {
        source: '/api/ai/sentiment',
        destination: '/api/sentiment',
        permanent: true,
      },
      {
        source: '/api/news/latest',
        destination: '/api/news',
        permanent: true,
      },
      {
        source: '/api/market/fear-greed',
        destination: '/api/fear-greed',
        permanent: true,
      },
      {
        source: '/api/v1/posts',
        destination: '/api/v1/news',
        permanent: true,
      },
    ];
  },

  // ================================================================
  // Rewrites. /llms-full.txt, /.well-known/agent.json and ai-plugin.json are
  // not here: the files in public/ are served as they are.
  // ================================================================
  async rewrites() {
    return {
      // beforeFiles: runs before Next.js checks public/ static files,
      // so the API route wins over a public/ file of the same name.
      beforeFiles: [
        {
          source: '/openapi.json',
          destination: '/api/openapi.json',
        },
        {
          source: '/.well-known/x402',
          destination: '/api/.well-known/x402',
        },
        {
          source: '/.well-known/agents.json',
          destination: '/api/well-known/agents',
        },
        // Common convenience aliases
        {
          source: '/rss',
          destination: '/api/rss',
        },
        {
          source: '/api/ethereum',
          destination: '/api/news?category=ethereum',
        },
      ],
      afterFiles: [],
      fallback: [],
    };
  },

  // Skip type-checking during build — run `bun run typecheck` separately
  typescript: {
    ignoreBuildErrors: true,
  },

  // Disable x-powered-by header
  poweredByHeader: false,

  // Enable React strict mode
  reactStrictMode: true,

  // Optimize images
  images: {
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 60 * 60 * 24 * 30, // 30 days
    remotePatterns: [
      // Allow all HTTPS images — this aggregator pulls from 100+ RSS feed
      // domains whose image CDNs cannot be exhaustively enumerated.
      { protocol: 'https', hostname: '**' },
      // Some feeds still publish plain-http image URLs (atlanticcouncil.org
      // among them) and the optimizer answered 400 for every one, leaving
      // broken thumbnails on the affected articles. The fetch happens
      // server-side and the result is re-served from our own https origin, so
      // nothing plaintext ever reaches the browser.
      { protocol: 'http', hostname: '**' },
    ],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384, 640],
  },

  // Exclude large directories from output file tracing (Vercel build size)
  outputFileTracingExcludes: {
    '*': [
      './archive/**',
      './docs/**',
      './e2e/**',
      './stories/**',
      './scripts/**',
      './playwright-report/**',
    ],
  },

  // Keep heavy server-only packages out of the client bundle (top-level in Next.js 15+)
  serverExternalPackages: [
    'pino',
    'pino-pretty',
    'sharp',
    'redis',
    'sanitize-html',
    'dompurify',
    'ws',
    // safe-fetch's pinned-address dispatcher; load the real package, not a bundled copy
    'undici',
    '@opentelemetry/api',
    '@opentelemetry/sdk-node',
    '@opentelemetry/sdk-trace-node',
    '@opentelemetry/exporter-trace-otlp-http',
  ],

  // Experimental features for better performance
  experimental: {
    // Enable optimized loading of CSS
    optimizeCss: true,
    // Client-side router cache: RSC payloads for dynamic routes survive 30 s,
    // static routes survive 3 min — reduces redundant network round-trips on navigation.
    staleTimes: {
      dynamic: 60,
      static: 300,
    },
  },

  // Reduce bundle size via tree-shakeable per-member imports
  // Note: recharts is intentionally excluded — its /es6/ subpath is not
  // resolvable by Turbopack; import directly from 'recharts' instead.
  modularizeImports: {
    'lucide-react': {
      transform: 'lucide-react/dist/esm/icons/{{kebabCase member}}',
    },
  },
};

module.exports = withNextIntl(nextConfig);
