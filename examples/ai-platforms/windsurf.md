# Windsurf (Devin Desktop)

Windsurf was renamed Devin Desktop on June 2, 2026. The setup below is for its Devin Local agent, which also reads your existing Windsurf rules.

## MCP server

Create `.devin/mcp_config.json` in your project, or `~/.config/devin/mcp_config.json` for every project (`%APPDATA%\devin\mcp_config.json` on Windows):

```json
{
  "mcpServers": {
    "crypto-news": {
      "url": "https://cryptocurrency.cv/api/mcp"
    }
  }
}
```

With the Devin CLI, this does the same for all your projects:

```bash
devin mcp add -s user crypto-news https://cryptocurrency.cv/api/mcp
```

With an API key, add `"headers": { "X-API-Key": "your-key" }` next to `url`, and keep that file out of git by using `.devin/mcp_config.local.json`.

To run the server on your machine instead:

```json
{
  "mcpServers": {
    "crypto-news": {
      "command": "npx",
      "args": ["-y", "@nirholas/free-crypto-news-mcp"]
    }
  }
}
```

The server appears under **Customize > MCPs** in the Agents window. The agent asks before each MCP call until you allow the server. Format reference: [MCP configuration](https://docs.devin.ai/cli/extensibility/mcp/configuration).

## Use it

- "Use crypto-news to get the latest Bitcoin headlines with links."
- "Call `list_endpoints` with filter `defi`, then write a typed client for the summary endpoint."
- "Get `get_ai_sentiment` for ETH and explain which headlines drove it."

## Writing code against the API

Paste the endpoint list from [cursor.md](cursor.md#project-rule) into a `.windsurfrules` file at the workspace root so generated code uses real endpoints and fields. The [React example](cursor.md#example-a-market-panel) works in any editor.

## Troubleshooting

- **No tools listed:** run `devin mcp list` and `devin mcp get crypto-news`.
- **HTTP 429 or "Payment required":** see [Limits](README.md#limits).
