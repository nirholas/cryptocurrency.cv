# Well-Known Endpoints

Standard `.well-known` endpoints for AI agent discovery, payment protocols, and API specifications.

---

## Overview

Endpoints that agents and other clients read to find out what the API offers.

| Endpoint | Purpose | Standard |
|----------|---------|----------|
| `/.well-known/x402` | x402 payment discovery | [x402 Protocol](https://x402.org) |
| `/.well-known/agent.json` | Agent card | A2A / agent discovery |
| `/.well-known/agents.json` | Skills, prices, limits and MCP servers | Agent discovery |
| `/.well-known/ai-plugin.json` | AI plugin manifest | ChatGPT plugins |
| `/api/openapi.json` | OpenAPI 3.1 specification (also what ChatGPT Actions imports) | [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.0) |
| `/api/docs` | Interactive API docs | Swagger UI |
| `/api/llms.txt`, `/api/llms-full.txt` | LLM-oriented API reference | [llms.txt](https://llmstxt.org) |
| `/api/version` | Running commit and build time | — |
| `/api/health` | Health status with per-subsystem checks | — |

Every one of these is exempt from rate limiting and from x402 payment: an agent
must be able to read the manual without paying for it, and without pretending to
be a browser. cURL, wget, GPTBot, ClaudeBot and PerplexityBot are all allowed.

---

## x402 Discovery

`GET /.well-known/x402` lists every endpoint that takes payment, with its price, network and
schemas. While no receiving wallet is configured, as now, it answers 503 and lists nothing:

```json
{
  "x402Version": 1,
  "error": "PAYMENTS_NOT_CONFIGURED",
  "message": "x402 payments are disabled until X402_PAY_TO is set to a valid non-zero EVM address",
  "resources": []
}
```

With a wallet configured, each resource looks like this:

```jsonc
{
  "x402Version": 2,
  "resources": [
    {
      "resource": "https://cryptocurrency.cv/api/v1/sentiment",
      "type": "http",
      "x402Version": 2,
      "accepts": [
        {
          "scheme": "exact",
          "network": "eip155:8453",
          "maxAmountRequired": "10000",  // $0.01 of 6-decimal USDC
          "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
          "payTo": "0x...",
          "maxTimeoutSeconds": 300,
          "extra": { "name": "USD Coin", "version": "2" },
          "outputSchema": { "input": { /* ... */ }, "output": { /* ... */ } }
        }
      ],
      "metadata": { "price": "$0.01", "path": "/api/v1/sentiment", "method": "GET" }
    }
  ]
}
```

```bash
curl -s https://cryptocurrency.cv/.well-known/x402 | jq '.error, (.resources | length)'
```

See [x402 payments](X402.md) for clients.

---

## OpenAPI Specification

`GET /api/openapi.json` (also at `/openapi.json`) describes the API in OpenAPI 3.1. It is generated
from the route list, so it follows the code. Operations are tagged by category, carry their
parameters and schemas, and paid ones carry `x-payment-info` with the price.

```bash
# How many paths
curl -s https://cryptocurrency.cv/api/openapi.json | jq '.paths | length'

# Generate a client
npx @openapitools/openapi-generator-cli generate \
  -i https://cryptocurrency.cv/api/openapi.json \
  -g typescript-axios \
  -o ./sdk
```

---

## Interactive API Docs

[`/api/docs`](https://cryptocurrency.cv/api/docs) shows the specification in Swagger UI, where you
can try requests in the browser.

---

## Plugin Manifest

`/.well-known/ai-plugin.json` points at the OpenAPI document and says that no authentication is
needed:

```json
{
  "schema_version": "v1",
  "name_for_model": "free_crypto_news",
  "name_for_human": "Crypto Vision News",
  "auth": { "type": "none" },
  "api": {
    "type": "openapi",
    "url": "https://cryptocurrency.cv/api/openapi.json"
  }
}
```

ChatGPT Actions import `/api/openapi.json` directly. See
[ChatGPT integration](integrations/chatgpt.md).

---

## Agent Discovery Patterns

### From a script

```python
import requests

BASE = "https://cryptocurrency.cv"

spec = requests.get(f"{BASE}/api/openapi.json", timeout=60).json()
paid = [p for p, ops in spec["paths"].items() if any("x-payment-info" in op for op in ops.values())]
print(f"{len(spec['paths'])} paths, {len(paid)} of them with a price")

news = requests.get(f"{BASE}/api/news", params={"limit": 3}, timeout=60).json()
print(news["articles"][0]["title"])
```

### MCP Server Discovery

The MCP (Model Context Protocol) server can be discovered via:

| Method | URL or command | Tools |
|--------|----------------|-------|
| **Streamable HTTP (hosted)** | `https://cryptocurrency.cv/api/mcp` | 69 (+2 resources, 3 prompts) |
| **Local stdio** | `npx -y @nirholas/free-crypto-news-mcp` | 59 (+6 resources, 3 prompts) |
| **Local stdio, from source** | `node mcp/dist/index.js` (after `npm run build`) | 59 |

See [MCP Server Integration](integrations/mcp.md) for details.

---

## Checking them

```bash
curl -s https://cryptocurrency.cv/api/openapi.json | jq -r '.info.title'
curl -s https://cryptocurrency.cv/.well-known/ai-plugin.json | jq -r '.name_for_human'
curl -s https://cryptocurrency.cv/.well-known/agents.json | jq '.payment'
curl -s https://cryptocurrency.cv/api/version | jq -r '.version'
curl -s https://cryptocurrency.cv/api/health | jq -r '.status'   # healthy, degraded or unhealthy
```

---

## See Also

- [x402 Payments](X402.md) - Micropayments documentation
- [API Reference](API.md) - Complete API documentation
- [MCP Server](integrations/mcp.md) - Model Context Protocol integration
- [ChatGPT Plugin](integrations/chatgpt.md) - ChatGPT integration
