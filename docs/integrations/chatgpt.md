# ChatGPT

Use live crypto news, prices and market data in ChatGPT through the cryptocurrency.cv [MCP server](mcp.md).

Earlier versions of this page described a store plugin and custom GPT Actions. OpenAI has retired both: custom GPTs reached their standard retirement date on December 11, 2026.

## Set up

Your account or workspace must allow custom MCP servers.

1. On the web, open [ChatGPT Plugins](https://chatgpt.com/plugins).
2. Select the plus button, then **Add custom MCP server**.
3. Enter a name and this **Server URL**:

    ```
    https://cryptocurrency.cv/api/mcp
    ```

4. For authentication choose **No authentication**.
5. Review the warning, select **I understand and want to continue**, then **Create as a plugin**.
6. Find it in your personal plugins and install it.

These steps follow [OpenAI's guide](https://developers.openai.com/api/docs/guides/custom-mcp-server).

## Use it

Type `@` in a chat and pick the plugin, then ask:

| You ask | Tool it should use |
|---------|--------------------|
| "Get me the latest crypto news" | `get_crypto_news` |
| "Search for Ethereum ETF news" | `search_crypto_news` |
| "Any breaking news?" | `get_breaking_news` |
| "What is trending in crypto?" | `get_trending_topics` |
| "What are BTC and SOL trading at?" | `get_crypto_prices` |
| "How does the market feel about Bitcoin?" | `get_ai_sentiment`, `get_fear_greed_index` |
| "Where are stablecoin yields highest?" | `get_defi_yields` |

If ChatGPT answers from memory, name the tool: "Call `get_crypto_news` and show me the headlines with links."

Every tool is read-only. The server never receives your chat, only the arguments of each tool call.

## Using the OpenAI API

The Responses API can call the same server with its [MCP tool](https://developers.openai.com/api/docs/guides/tools-connectors-mcp):

```bash
curl https://api.openai.com/v1/responses \
  -H "Authorization: Bearer $OPENAI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-6.3-astra",
    "tools": [{
      "type": "mcp",
      "server_label": "crypto_news",
      "server_url": "https://cryptocurrency.cv/api/mcp",
      "allowed_tools": ["get_crypto_news", "search_crypto_news"],
      "require_approval": "never"
    }],
    "input": "What is the latest Bitcoin ETF news? Include links."
  }'
```

## Troubleshooting

**The server cannot be added.** Run the `curl` handshake in [MCP Server troubleshooting](mcp.md#troubleshooting). If it answers, check with your workspace administrator that custom MCP servers are allowed.

**A tool reports HTTP 429.** ChatGPT calls from shared addresses, and anonymous limits are per IP. Wait for the time in the message, or run your own calls with an [API key](https://cryptocurrency.cv/pricing).

## Related

- [MCP Server](mcp.md)
- [AI Platforms](../examples/ai-platforms.md)
