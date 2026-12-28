# Security Policy

> This is the detailed security architecture and policy document. The short, GitHub-recognized policy (how to report) is the root [SECURITY.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/SECURITY.md); both point at the same advisory process.

## Reporting a Vulnerability

Do not open a public GitHub issue. Email security@cryptocurrency.cv or open a private [GitHub Security Advisory](https://github.com/nirholas/cryptocurrency.cv/security/advisories/new), as the root policy describes.

---

## Security Architecture

A request passes these layers:

```
Caddy              TLS
nginx              shared cache for anonymous answers
Middleware         security headers, request checks, bot detection,
                   API keys, payments, rate limits
Route              checks its parameters and body, then answers
```

### Security headers

`src/middleware/security.ts` sets:

| Header | Value |
|--------|-------|
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` (removed for the `/embed` pages) |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), interest-cohort=()` |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` |

Pages also get a Content Security Policy with a new nonce for each request. It allows scripts from the site itself, analytics and TradingView widgets, and blocks plugins.

### CORS Configuration

Any website may read the public API. Preflight answers allow `GET`, `POST` and `OPTIONS`.

### Rate Limiting

| Caller | Limit |
|--------|-------|
| No key, free-tier routes (news, prices, archive, feeds and similar) | 120 requests/hour per IP |
| No key, every other route | 20 requests/hour per IP (10 for browsers) |
| Pro key | 50,000 requests/day |
| Enterprise key | 500,000 requests/day |

Answers carry `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`. Above the limit the API answers `429` with a `Retry-After` header. An address that keeps sending requests after that is blocked for a while.

---

## API Key Management

Keys are sold at [cryptocurrency.cv/keys](https://cryptocurrency.cv/keys) and shown once. The server stores only a SHA-256 hash, so a lost key cannot be recovered.

`/api/keys/rotate` replaces a key.

Send the key in a header:

```bash
curl -H "X-API-Key: YOUR_KEY" "https://cryptocurrency.cv/api/v1/news?limit=5"
```

An `api_key` query parameter also works, but URLs end up in logs and browser history, so avoid it. Never put a key in code that runs in a browser.

---

## Input Validation

The middleware rejects requests that look like attacks. Routes limit numbers to a range and some check their input with [Zod](https://zod.dev/) schemas:

```typescript
const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(10),
  q: z.string().max(200).optional(),
});
```

- Database queries go through Drizzle ORM with parameters.
- HTML from news feeds is sanitized before it is shown.
- Requests to addresses taken from users or feeds go through a fetch that refuses private network addresses.

---

## Data Privacy

See the [privacy page](https://cryptocurrency.cv/privacy).

---

## Dependency Security

| Tool | Purpose |
|------|---------|
| Dependabot | Dependency updates |
| CodeQL | Static analysis |
| Gitleaks | Secrets in commits |
| `pnpm audit` | Known vulnerabilities in packages |

---

## Best Practices for API Users

When using this API:

1. Use the `https://` address.
2. Send the key in the `X-API-Key` header.
3. Treat news text and links as untrusted input, above all before you give them to an AI agent.
4. Wait as long as `Retry-After` says after a `429`.

## Contact

- **Security issues**: security@cryptocurrency.cv
- **General questions**: [GitHub Discussions](https://github.com/nirholas/cryptocurrency.cv/discussions)

---

## Related Docs

- [Architecture](ARCHITECTURE.md) — system design and security layers
- [API Reference](API.md) — endpoint documentation
- [Deployment](DEPLOYMENT.md) — secure deployment configuration
- [Scaling](SCALING.md) — caching and rate limits
