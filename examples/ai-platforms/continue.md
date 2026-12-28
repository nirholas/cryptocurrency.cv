# Continue

Use cryptocurrency.cv in [Continue](https://github.com/continuedev/continue) for VS Code, JetBrains or the CLI.

Continue's repository is read-only and version 2.0.0 is its final release. The setup below follows the docs in that repository.

## MCP server

MCP tools work in **Agent** mode only. Create `.continue/mcpServers/crypto-news.yaml` in your workspace:

```yaml
name: Crypto News
version: 0.0.1
schema: v1
mcpServers:
  - name: crypto-news
    type: streamable-http
    url: https://cryptocurrency.cv/api/mcp
```

To run the server on your machine instead:

```yaml
name: Crypto News
version: 0.0.1
schema: v1
mcpServers:
  - name: crypto-news
    type: stdio
    command: npx
    args:
      - "-y"
      - "@nirholas/free-crypto-news-mcp"
```

For every workspace, put the `mcpServers` block in `~/.continue/config.yaml`.

Then ask, in Agent mode: "Use crypto-news to get the latest Bitcoin news."

## Slash command

Save this as `.continue/prompts/crypto-brief.md` and run it with `/`:

```markdown
---
name: Crypto brief
description: Short market brief from live data
invokable: true
---

Use the crypto-news tools: get_crypto_prices, get_fear_greed_index, get_trending_topics
and get_crypto_news. Write a brief of at most ten lines. Link every headline you cite and
give no trading advice.
```

Those are the hosted server's tool names. The npm package calls the first and last `get_coin_prices` and `get_latest_news`, and the index `get_fear_greed`.

## Troubleshooting

- **No tools listed:** switch to Agent mode, then check that the YAML has `name`, `version` and `schema`.
- **HTTP 429 or "Payment required":** see [Limits](README.md#limits).
