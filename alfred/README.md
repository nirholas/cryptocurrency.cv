# Free Crypto News Alfred Workflow

Crypto news from [cryptocurrency.cv](https://cryptocurrency.cv) in Alfred.

## Requirements

- macOS with [Alfred 5](https://www.alfredapp.com/) and the Powerpack

The scripts use only what macOS ships with (`bash`, `curl`, `osascript`).

## Installation

There is no prebuilt download. Build the workflow from a clone:

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/alfred
zip Free-Crypto-News.alfredworkflow info.plist icon.png crypto-news.sh render.js
open Free-Crypto-News.alfredworkflow
```

## Commands

| Keyword | Description |
|---------|-------------|
| `cn` | Latest crypto news |
| `cn breaking` | News from the last two hours |
| `cn bitcoin` | Bitcoin news |
| `cn defi` | DeFi news |
| `cn search [query]` | Search recent articles |
| `cn trending` | Most mentioned topics |

## Actions

- **Enter**: open the article in the browser
- **Cmd+C**: copy the article link
- **Cmd+Enter**: look the headline up on cryptocurrency.cv

## Configuration

Open the workflow in Alfred Preferences and click **Configure Workflow**:

| Field | Default | Description |
|-------|---------|-------------|
| API key | empty | Optional, sent in the `X-API-Key` header |
| Results | `10` | Number of results to ask for (1-50) |

Without an API key, each IP address gets 120 requests per hour for `cn` and `cn trending` and 20 per hour for the other commands, and `cn` returns up to 3 articles. The workflow says so when a limit is reached. Alfred reuses an answer for five minutes.

## Command Line

`crypto-news.sh` prints Alfred Script Filter JSON and can be run on its own (outside macOS it needs `node`):

```bash
./crypto-news.sh news 10
./crypto-news.sh search "ethereum ETF" 5
api_key=YOUR_KEY ./crypto-news.sh breaking
```

## Privacy

- Only requests data from `cryptocurrency.cv`
- The workflow itself collects nothing

## License

Source-available, not open source. See [LICENSE](https://github.com/nirholas/cryptocurrency.cv/blob/main/LICENSE).
