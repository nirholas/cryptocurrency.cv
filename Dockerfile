# Multi-stage build for the free-crypto-news Next.js app (standalone output).
# Build:  docker build -t cryptocurrency-cv .
# Run:    docker run -p 3000:3000 cryptocurrency-cv

FROM node:24-alpine AS builder

WORKDIR /app

RUN npm install -g pnpm@10

# patch-next-*.js are required by the postinstall hook
COPY package.json pnpm-lock.yaml .npmrc patch-next-write-atomic.js patch-next-middleware-rewrite.js ./
RUN pnpm install --frozen-lockfile

COPY . .

# Build identity, surfaced by /api/version and /api/health
ARG GIT_SHA=unknown
ARG BUILD_TIME=unknown
# Public origin of this deployment, e.g. https://news.example.com. Next.js writes
# it into the pages, so it has to be known now. No default on purpose: an empty
# string would be used as the origin, an unset one falls back to the code's own.
ARG NEXT_PUBLIC_APP_URL
# Node heap for the build; lower it on a machine with little memory.
ARG BUILD_HEAP_MB=8192

# DOCKER_BUILD=1 switches next.config.js to standalone output
ENV GIT_SHA=$GIT_SHA \
    BUILD_TIME=$BUILD_TIME \
    DOCKER_BUILD=1 \
    CI=true \
    NEXT_TELEMETRY_DISABLED=1 \
    NODE_OPTIONS=--max-old-space-size=$BUILD_HEAP_MB
RUN pnpm exec next build

FROM node:24-alpine AS runner

WORKDIR /app

ARG GIT_SHA=unknown
ARG BUILD_TIME=unknown

ENV NODE_ENV=production \
    GIT_SHA=$GIT_SHA \
    BUILD_TIME=$BUILD_TIME \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1

RUN apk --no-cache add wget && \
    addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# Standalone output includes server.js, traced node_modules, public/ and content/
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/content ./content
COPY --from=builder --chown=nextjs:nodejs /app/messages ./messages
# The /docs pages render these at request time (src/lib/docs.ts); output
# tracing excludes them, so they are copied explicitly.
COPY --from=builder --chown=nextjs:nodejs /app/docs ./docs
COPY --from=builder --chown=nextjs:nodejs /app/mkdocs.yml ./mkdocs.yml

# Mount points for ARTICLE_STORE_DIR and DATABASE_FILE; a new volume takes over this ownership
RUN mkdir -p /data/archive /data/db && chown nextjs:nodejs /data/archive /data/db

USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -T 4 -O /dev/null http://localhost:3000/api/version || exit 1

CMD ["node", "server.js"]
