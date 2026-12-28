# Integration Examples

> Short examples in Python, JavaScript and cURL, and where to find each integration.

Requests without a key are limited per IP: 120 an hour on news, prices and market routes, 20 on the others. `/api/news` returns at most 3 articles. A key from [cryptocurrency.cv/keys](https://cryptocurrency.cv/keys), sent as `X-API-Key`, raises the limits.

## Python

Copy [`crypto_news.py`](https://github.com/nirholas/cryptocurrency.cv/blob/main/sdk/python/crypto_news.py), or call the API directly:

```python
import requests

BASE_URL = "https://cryptocurrency.cv"

news = requests.get(f"{BASE_URL}/api/news", params={"limit": 3}, timeout=30).json()
for article in news["articles"]:
    print(f"{article['title']} ({article['source']})")

results = requests.get(f"{BASE_URL}/api/search", params={"q": "ethereum etf", "limit": 5}, timeout=30).json()
for article in results["articles"]:
    print(article["link"])
```

## TypeScript and JavaScript

```bash
npm install @nirholas/crypto-news
```

```typescript
import { CryptoNews } from '@nirholas/crypto-news';

const client = new CryptoNews();
const articles = await client.getLatest(10);
const results = await client.search('ethereum etf');
```

Without a package:

```javascript
const response = await fetch('https://cryptocurrency.cv/api/news?limit=3');
const { articles } = await response.json();
console.log(articles[0].title, articles[0].link);
```

More languages: [SDKs](sdks-and-components.md#sdks).

## Terminal

```bash
# Titles only
curl -s "https://cryptocurrency.cv/api/news" | jq -r '.articles[] | "\(.title) (\(.source))"'

# Search
curl -s "https://cryptocurrency.cv/api/search?q=bitcoin+etf&limit=5" | jq '.articles[].link'
```

There is also a [command line tool](../integrations/cli.md).

## MCP: Claude, Cursor, ChatGPT and others

The hosted endpoint needs no install and no key. It has 69 tools and 3 prompts:

```bash
claude mcp add --transport http crypto-news https://cryptocurrency.cv/api/mcp
```

The local package has 59 tools, 6 resources and 3 prompts:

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

| Tool | Returns |
| ---- | ------- |
| `get_crypto_news` | Latest news |
| `search_crypto_news` | News that matches keywords |
| `get_breaking_news` | News from the last hours |
| `get_crypto_prices` | Prices |
| `get_fear_greed_index` | Fear & Greed index |
| `get_archive` | News from past years |

Set-up for each client: [MCP Server](../integrations/mcp.md) and [ChatGPT](../integrations/chatgpt.md). All tools: [`mcp/README.md`](https://github.com/nirholas/cryptocurrency.cv/blob/main/mcp/README.md).

## LangChain

```python
import requests
from langchain_core.tools import tool

BASE_URL = "https://cryptocurrency.cv"


@tool
def search_crypto_news(query: str) -> str:
    """Search recent cryptocurrency news by keyword."""
    response = requests.get(f"{BASE_URL}/api/search", params={"q": query, "limit": 5}, timeout=30)
    response.raise_for_status()
    return "\n".join(f"{a['title']} - {a['link']}" for a in response.json()["articles"])
```

Full versions: [`examples/langchain-tool.py`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/langchain-tool.py) and the [agents](../examples/agents.md).

## Chat bots

Code to run with your own bot token:

- [Discord](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/discord-bot.js) (JavaScript)
- [Slack](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/slack-bot.js) (JavaScript)
- [Telegram](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/telegram-bot.py) (Python)

## Website widget

```html
<script src="https://cryptocurrency.cv/widget/embed.js" data-type="news" data-theme="dark" data-count="10"></script>
```

See [Embeddable Widgets](../integrations/widgets.md).
