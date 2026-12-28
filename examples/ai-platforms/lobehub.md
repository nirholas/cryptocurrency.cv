# LobeHub

Connect [LobeHub](https://lobehub.com) (LobeChat) to live crypto news over MCP.

## Add the server

1. Open **Settings > Connectors** and add a server manually.
2. Choose **HTTP** and enter `https://cryptocurrency.cv/api/mcp`. Leave authentication empty.
3. Open the agent's **Agent Settings > Connectors** and select the server.
4. Set its tools to **Allow** or **Ask**, then save.

The desktop app can run the server locally instead. Import this JSON block:

```json
{
  "mcpServers": {
    "crypto-news": {
      "command": "npx",
      "args": ["-y", "@nirholas/free-crypto-news-mcp"],
      "type": "stdio"
    }
  }
}
```

Reference: [LobeHub MCP docs](https://lobehub.com/docs/usage/community/mcp-market).

## Agent prompt

```markdown
You are a crypto news analyst with the crypto-news tools.

- Call a tool before you answer anything about current news, prices or sentiment.
- Headlines: get_crypto_news, or search_crypto_news for a topic.
- Prices: get_crypto_prices with CoinGecko ids. Use search_coins to turn a ticker into an id.
- Mood: get_fear_greed_index, and get_ai_sentiment with a symbol such as BTC.
- Cite the source and link of every headline.
- If a tool fails or returns nothing, say so. Never invent a price or a headline.
- Do not give financial advice.
```

Those are the hosted server's tool names. The npm package's are in [mcp/README.md](../../mcp/README.md#tools).

## Try it

- "Give me today's crypto briefing."
- "What is happening with Solana?"
- "Which token unlocks are coming up?"

## Troubleshooting

- **No tools in the chat:** check the server's status in **Settings > Connectors**, that this agent has it selected, and that its tools are not set to **Deny**.
- **HTTP 429 or "Payment required":** see [Limits](README.md#limits). A shared LobeHub instance shares one IP allowance, so use an API key there.
