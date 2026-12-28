# ChatGPT

Add cryptocurrency.cv to ChatGPT as a custom MCP server.

Custom GPTs, and the OpenAPI Actions inside them, reached their standard retirement date on December 11, 2026 ([OpenAI's notice](https://developers.openai.com/api/docs/actions/introduction)). Actions do not transfer to the new plugins, so use the MCP server instead.

## Set up

Your account or workspace must allow custom MCP servers.

1. On the web, open [ChatGPT Plugins](https://chatgpt.com/plugins).
2. Select the plus button, then **Add custom MCP server**.
3. Name it `Crypto News` and enter the **Server URL**: `https://cryptocurrency.cv/api/mcp`
4. For authentication choose **No authentication**.
5. Review the warning, select **I understand and want to continue**, then **Create as a plugin**.
6. Find the plugin in your personal plugins and install it.

These steps follow [OpenAI's guide](https://developers.openai.com/api/docs/guides/custom-mcp-server).

## Use it

In a chat, type `@` and pick the plugin. Naming the tool helps when several plugins overlap:

- "Use Crypto News `get_crypto_news` to show the latest headlines."
- "Call `search_crypto_news` for Ethereum ETF news and summarise it with links."
- "Use `get_fear_greed_index` and `get_ai_sentiment` for BTC. How is the market feeling?"
- "Call `get_trending_topics` and tell me what changed since yesterday."

Every tool is read-only and says so in its annotations.

## Instructions to paste

For a project or custom instructions:

```
For crypto questions, call the Crypto News tools before answering.
Cite the source and link of every headline you use.
Report numbers exactly as the tools return them, with the time they were fetched.
If a tool returns an error or an empty list, say so instead of filling the gap.
Do not give financial advice.
```

## Still have a working custom GPT?

If your workspace has a later retirement date, paste [chatgpt/openapi.yaml](../../chatgpt/openapi.yaml) into the Action's schema editor and set authentication to **None**.

## Troubleshooting

**The server cannot be added.** Check that it answers:

```bash
curl -X POST https://cryptocurrency.cv/api/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

**A tool reports HTTP 429 or "Payment required".** See [Limits](README.md#limits).
