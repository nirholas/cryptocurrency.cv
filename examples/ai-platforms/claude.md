# Claude

Use cryptocurrency.cv from Claude Code, Claude Desktop, claude.ai and the Claude API.

## Claude Code

```bash
claude mcp add --transport http crypto-news https://cryptocurrency.cv/api/mcp
```

With an API key:

```bash
claude mcp add --transport http crypto-news https://cryptocurrency.cv/api/mcp \
  --header "X-API-Key: your-key"
```

Check the connection with `claude mcp list`.

## Claude Desktop and claude.ai

Open **Settings > Connectors**, add a custom connector, and enter `https://cryptocurrency.cv/api/mcp`. No authentication is needed.

The Desktop config file is only for local servers. To run one instead, edit:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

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

Quit and reopen Claude Desktop afterwards. It needs Node 22.20+ or 24.5+ on your `PATH`.

## Things to ask

- "Get the latest crypto news and group it by theme."
- "Search for Ethereum staking news and summarise it with links."
- "Get news with prices for BTC, ETH and SOL."
- "Compare Bitcoin's price with the Fear & Greed Index over the last month."

Both servers also ship prompts: `daily_brief`, `coin_deep_dive` and `defi_yield_scan`.

## Claude API

### Let Claude call the tools

The [MCP connector](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector) runs the tool calls for you. The allowlist keeps the prompt small; drop `default_config` and `configs` to enable every tool.

```python
import anthropic

TOOLS = ["get_crypto_news", "search_crypto_news", "get_fear_greed_index", "get_crypto_prices"]

client = anthropic.Anthropic()  # reads ANTHROPIC_API_KEY

response = client.beta.messages.create(
    model="claude-opus-5-6",
    max_tokens=4000,
    messages=[{"role": "user", "content": "Give me a short crypto market brief with sources."}],
    mcp_servers=[{"type": "url", "url": "https://cryptocurrency.cv/api/mcp", "name": "crypto-news"}],
    tools=[{
        "type": "mcp_toolset",
        "mcp_server_name": "crypto-news",
        "default_config": {"enabled": False},
        "configs": {name: {"enabled": True} for name in TOOLS},
    }],
    betas=["mcp-client-2025-11-20"],
)

print("".join(block.text for block in response.content if block.type == "text"))
```

### Fetch first, then ask

When you already know what data you need, one plain request is cheaper.

```python
import anthropic
import requests


def get_articles(query, limit=10):
    response = requests.get(
        "https://cryptocurrency.cv/api/search",
        params={"q": query, "limit": limit},
        timeout=20,
    )
    response.raise_for_status()
    return response.json()["articles"]


def analyse(articles):
    text = "\n\n".join(
        f"{a['title']} ({a['source']}, {a['pubDate']})\n{a.get('description') or ''}\n{a['link']}"
        for a in articles
    )
    message = anthropic.Anthropic().messages.create(
        model="claude-sonnet-5-6",
        max_tokens=4000,
        messages=[{
            "role": "user",
            "content": f"Summarise the themes, sentiment and risks in these articles, citing links:\n\n{text}",
        }],
    )
    return "".join(block.text for block in message.content if block.type == "text")


if __name__ == "__main__":
    print(analyse(get_articles("bitcoin etf")))
```

## Troubleshooting

**Desktop shows no tools.** Look in `~/Library/Logs/Claude/mcp*.log` on macOS, and run `npx -y @nirholas/free-crypto-news-mcp` in a terminal: it should start and wait for input.

**A tool reports HTTP 429 or "Payment required".** See [Limits](README.md#limits).
