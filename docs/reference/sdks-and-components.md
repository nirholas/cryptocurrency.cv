# SDKs, Components and Query Parameters

> Client libraries, the tools in the repository, and the query parameters you will use most.

## SDKs

`@nirholas/crypto-news` is on npm. The other clients are source code in the repository: copy the file or build the package from a clone.

| Language | Source | Install |
|----------|--------|---------|
| TypeScript | [`sdk/typescript`](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/typescript) | `npm install @nirholas/crypto-news` |
| JavaScript | [`sdk/javascript`](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/javascript) | copy `crypto-news.js` |
| React | [`sdk/react`](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/react) | build from a clone |
| Python | [`sdk/python`](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/python) | copy `crypto_news.py`, or `pip install ./sdk/python` |
| Go | [`sdk/go`](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/go) | `go get github.com/nirholas/cryptocurrency.cv/sdk/go` |
| PHP | [`sdk/php`](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/php) | copy `CryptoNews.php` |
| Rust | [`sdk/rust`](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/rust) | Git or path dependency |
| Ruby | [`sdk/ruby`](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/ruby) | build the gem |
| Swift | [`sdk/swift`](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/swift) | Swift Package Manager, local path |
| Kotlin | [`sdk/kotlin`](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/kotlin) | Gradle, local module |
| Java | [`sdk/java`](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/java) | Maven, local module |
| C# | [`sdk/csharp`](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/csharp) | project reference |
| R | [`sdk/r`](https://github.com/nirholas/cryptocurrency.cv/tree/main/sdk/r) | `devtools::install_local("sdk/r")` |

Guides: [SDKs](../sdks/index.md). Small programs without an SDK: [`examples/`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/README.md).

## Tools in the repository

| Tool | What it is |
| ---- | ---------- |
| [MCP server](../integrations/mcp.md) | News and market tools for AI assistants: 69 over the hosted endpoint, 59 in the local package |
| [CLI](../integrations/cli.md) and [terminal dashboard](../integrations/terminal.md) | News and prices in a terminal |
| [Widgets](../integrations/widgets.md) | Ticker, news list, coin card, chart and gauge for any website |
| [Browser extension](../integrations/extension.md) | Headlines and prices in the toolbar |
| [Raycast](../integrations/raycast.md) and [Alfred](../integrations/alfred.md) | News from the launcher on a Mac |
| [Copilot extension](../integrations/copilot-extension.md) | News in the VS Code chat |
| [Mobile app](../integrations/mobile.md) | React Native source |
| [Postman collection](../integrations/postman.md) | Ready-made requests |
| [Agent skills](https://github.com/nirholas/cryptocurrency.cv/tree/main/skills) | Task instructions for AI agents, such as a market briefing or coin research |

The React components of the website are described in [Components](../COMPONENTS.md).

## Common parameters

| Parameter | Used by | Values |
| --------- | ------- | ------ |
| `limit` | Most lists | Number of results. `/api/news` gives at most 3 without a key |
| `page`, `per_page` | `/api/news` | Paging |
| `source` | `/api/news` | A `key` from `/api/sources` |
| `category` | `/api/news` | A category from `/api/news/categories` |
| `from`, `to` | `/api/news` | Dates, ISO 8601. For past years use the [archive](archive.md) |
| `lang` | `/api/news`, `/api/search`, `/api/breaking`, `/api/bitcoin`, `/api/defi`, `/api/archive` | Language code for translated results |
| `q` | `/api/search`, `/api/ask`, `/api/archive` | Search words or a question |
| `hours` | `/api/trending` | Time window |
| `topic`, `sentiment` | `/api/analyze` | Topic; `bullish`, `bearish` or `neutral` |
| `feed` | `/api/rss`, `/api/atom` | A slug from `/api/feeds` |
| `asset` | `/api/sentiment` | Ticker, such as `BTC` |
| `style` | `/api/summarize` | `brief`, `detailed` or `bullet` |
| `period` | `/api/digest` | `6h`, `12h` or `24h` |
| `date` | `/api/ai/brief` | `YYYY-MM-DD` |
| `threshold` | `/api/clickbait` | Lowest clickbait score, 0 to 100 |
| `min_confidence` | `/api/signals` | 0 to 100 |

Parameters of every main route: [API Endpoints](endpoints.md).

## More data routes

```bash
# People, companies and protocols, and how they are linked
curl "https://cryptocurrency.cv/api/knowledge-graph?entity=Bitcoin&depth=2"

# Search by meaning
curl "https://cryptocurrency.cv/api/vector-search?q=institutional+adoption&sources=coindesk&topK=20"

# Unusual patterns in the news
curl "https://cryptocurrency.cv/api/anomalies"
curl "https://cryptocurrency.cv/api/anomalies?action=history&signal=news-velocity&limit=20"

# Script of an audio news briefing: flash, deep-dive, market-open or weekly-recap
curl "https://cryptocurrency.cv/api/podcast?format=flash&audio=false"

# Blockchain games, Hyperliquid
curl "https://cryptocurrency.cv/api/gaming"
curl "https://cryptocurrency.cv/api/hyperliquid"
```

Without `audio=false` the podcast route returns an MP3 file when the server has a text-to-speech key, and the script when it has not.
