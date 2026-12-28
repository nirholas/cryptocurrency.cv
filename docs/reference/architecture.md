# Architecture Reference

> Where the technical documents are, with the facts people ask for most.

| Question | Answer | More |
| -------- | ------ | ---- |
| What is it built with? | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4 | [Architecture](../ARCHITECTURE.md#stack) |
| Where does it run? | One Oracle Cloud server: Caddy, an nginx cache, several app containers and Valkey | [Architecture](../ARCHITECTURE.md#hosting) |
| How is it deployed? | New containers start beside the live ones and take over after they pass real requests | [deploy/oracle](https://github.com/nirholas/cryptocurrency.cv/blob/main/deploy/oracle/README.md) |
| How is data cached? | In each process, in Valkey, and in nginx for anonymous answers | [Architecture](../ARCHITECTURE.md#caching) |
| Does it need a database? | No. Postgres is optional | [Database](../DATABASE.md) |
| How many requests are allowed? | 120 or 20 an hour per IP without a key; 50,000 or 500,000 a day with one | [Architecture](../ARCHITECTURE.md#rate-limiting) |
| How do keys work? | `X-API-Key` header | [Security](../SECURITY.md#api-key-management) |
| How do payments work? | x402 with USDC on Arbitrum One, switched off at the moment | [X402.md](../X402.md) |
| How is it tested? | Vitest for units, Playwright for whole pages and accessibility | [Testing](../TESTING.md) |
| How does question answering work? | Search over the news, then an AI model writes the answer with citations | [RAG](../RAG.md) |
| How do I report a vulnerability? | Privately, as described in the security policy | [SECURITY.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/SECURITY.md) |

## Tests

```bash
pnpm test:run      # unit tests
pnpm test:coverage # with coverage
pnpm typecheck
pnpm lint
pnpm test:a11y     # accessibility, in a browser
```
