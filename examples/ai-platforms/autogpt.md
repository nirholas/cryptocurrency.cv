# AutoGPT

The old plugin system (`auto_gpt_plugin_template`, `ALLOWLISTED_PLUGINS`) and the `@command` decorator belong to AutoGPT Classic. On the current [AutoGPT Platform](https://agpt.co/docs), use the **MCP Tool** block. No custom code is needed.

## Set up

1. In the builder, add the **MCP Tool** block.
2. Set the server URL to `https://cryptocurrency.cv/api/mcp`. No credentials are needed.
3. Pick a tool. The block then shows that tool's arguments as inputs.
4. Connect `result` to the next block and `error` to whatever handles failures.

Reference: [MCP Tool block](https://agpt.co/docs/integrations/block-integrations/block).

## Useful tools

| Tool | Arguments | Returns |
|------|-----------|---------|
| `get_crypto_news` | `limit`, `category`, `source` | Latest headlines |
| `search_crypto_news` | `keywords`, `limit` | Matching articles |
| `get_fear_greed_index` | `days` | Current index and history |
| `get_ai_sentiment` | `asset`, for example `BTC` | News sentiment for one asset |
| `get_crypto_prices` | `coins`, for example `bitcoin,ethereum` | USD prices and 24h change |
| `get_trending_topics` | `limit`, `hours` | Topics with mention counts |
| `get_whale_alerts` | `limit`, `min_usd`, `coin` | Large transfers |
| `get_portfolio_news` | `coins`, `limit`, `prices` | News for a list of holdings |

`list_endpoints` returns the rest.

## Example: daily briefing agent

1. A schedule starts the agent each morning.
2. Three MCP Tool blocks run `get_fear_greed_index`, `get_trending_topics` with `limit` 8, and `search_crypto_news` with your topic.
3. An AI text block receives the three results with this prompt:

   ```
   Write a crypto briefing of at most 200 words from the data below.
   Link every headline you mention. Leave out anything the data does not support.
   Do not give financial advice.
   ```

4. An email or chat block sends the output.

## Limits

Agents on AutoGPT Cloud call from shared IP addresses, so the anonymous allowance may already be used up. See [Limits](README.md#limits).
