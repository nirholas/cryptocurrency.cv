# Alfred Workflow

Crypto news from cryptocurrency.cv in [Alfred](https://www.alfredapp.com/) on your Mac: latest and breaking headlines, Bitcoin and DeFi news, search and trending topics.

## Requirements

- macOS with [Alfred 5](https://www.alfredapp.com/) and the Powerpack

## Installation

There is no prebuilt download yet. Build the workflow from a clone and open it:

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/alfred
zip Free-Crypto-News.alfredworkflow info.plist icon.png crypto-news.sh render.js
open Free-Crypto-News.alfredworkflow
```

Click **Import** in Alfred.

## Commands

| Type in Alfred | Result | Endpoint |
|----------------|--------|----------|
| `cn` | Latest news | `/api/news` |
| `cn breaking` | News from the last two hours | `/api/breaking` |
| `cn bitcoin` | Bitcoin news | `/api/bitcoin` |
| `cn defi` | DeFi news | `/api/defi` |
| `cn search ethereum ETF` | Articles that match a query | `/api/search` |
| `cn trending` | Most mentioned topics | `/api/trending` |

On a result:

| Key | Action |
|-----|--------|
| `↵` | Open the article in the browser |
| `⌘C` | Copy the link |
| `⌘↵` | Look the headline up on cryptocurrency.cv |

## Configuration

Open the workflow in Alfred Preferences and click **Configure Workflow**:

| Field | Variable | Default | Description |
|-------|----------|---------|-------------|
| API key | `api_key` | empty | Optional, sent in the `X-API-Key` header |
| Results | `news_limit` | `10` | Number of results to ask for (1-50) |

Without an API key, each IP address gets 120 requests per hour for `cn` and `cn trending` and 20 per hour for the other commands, and `cn` returns up to 3 articles. Alfred reuses an answer for five minutes.

## Command Line

The script behind the workflow prints [Alfred Script Filter JSON](https://www.alfredapp.com/help/workflows/inputs/script-filter/json/) and also runs in a terminal. Outside macOS it needs `node`. A number as the last argument is the limit:

```bash
cd alfred
./crypto-news.sh news 10
./crypto-news.sh breaking 5
./crypto-news.sh search "bitcoin etf" 10
./crypto-news.sh trending 10
```

## Troubleshooting

The workflow shows the reason when there is nothing to list:

- **Rate limit reached**: wait for the time shown, or add an API key.
- **This command needs an API key**: add one under **Configure Workflow**.
- **Could not reach cryptocurrency.cv**: check the connection with `curl https://cryptocurrency.cv/api/health`.

For anything else, open the workflow in Alfred Preferences and turn on the debugger (the bug icon) to see the script output.

## Updates and Removal

To update, pull the repository, build the workflow again and import it. To remove it, right-click **Free Crypto News** under Alfred Preferences → Workflows and choose **Delete**.

## Source Code

[alfred/](https://github.com/nirholas/cryptocurrency.cv/tree/main/alfred)
