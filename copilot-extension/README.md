# Crypto News for GitHub Copilot

Query crypto news, prices, gas fees, the Fear & Greed Index and more from GitHub Copilot Chat.

Uses the [cryptocurrency.cv](https://cryptocurrency.cv) API. It works without an API key, within the [anonymous limits](#access-and-limits).

## Features

- 📰 **Latest news**: headlines from 300+ sources
- 🚨 **Breaking news**: headlines from the last two hours
- 💰 **Prices**: price, 24h change, market cap and volume, by coin name or ticker
- 📊 **Market overview**: top coins, Fear & Greed Index and news sentiment in one view
- 🧠 **Sentiment**: overall mood, key drivers and the headlines that name a coin
- 🔍 **Search**: search recent articles
- ⛽ **Gas prices**: Ethereum gas (slow / standard / fast) with the USD cost of a transfer
- 😱 **Fear & Greed**: current value, trend and factor breakdown
- 💡 **Trending explainer**: why a topic is trending, or its glossary entry when AI is unavailable
- 🔬 **Research**: a report with the bull case, bear case, risks and themes for a topic

## Installation

The extension is not on the VS Code Marketplace. Build and install it from a clone:

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/copilot-extension
npm install
npm run package                                      # writes crypto-news-copilot-<version>.vsix
code --install-extension crypto-news-copilot-*.vsix
```

GitHub Copilot Chat must be installed and enabled. Reload the VS Code window afterwards.

## Usage

Open **Copilot Chat** and type `@crypto` followed by a command:

| Command             | Description                                       | Example                         |
| ------------------- | ------------------------------------------------- | ------------------------------- |
| `/breaking`         | News from the last two hours                      | `@crypto /breaking`             |
| `/news`             | Latest headlines                                  | `@crypto /news`                 |
| `/price <coin>`     | Price, 24h change, market cap, volume (1-3 coins) | `@crypto /price btc, ethereum`  |
| `/market`           | Top coins, Fear & Greed and news sentiment        | `@crypto /market`               |
| `/sentiment <coin>` | News sentiment for a coin                         | `@crypto /sentiment BTC`        |
| `/search <query>`   | Search recent articles                            | `@crypto /search ethereum ETF`  |
| `/gas`              | Ethereum gas prices                               | `@crypto /gas`                  |
| `/fear-greed`       | Fear & Greed Index with trend and breakdown       | `@crypto /fear-greed`           |
| `/explain <topic>`  | Why is a topic trending?                          | `@crypto /explain staking`      |
| `/research <topic>` | Research report on a topic                        | `@crypto /research Solana`      |

Text without a command is searched for in the news:

```
@crypto what's happening with Solana?
```

From the Command Palette, **Crypto: Open Crypto Dashboard** opens a page with the Fear & Greed Index, top coins and latest news. **Crypto: Refresh Crypto Data** reloads it.

## Configuration

Access via **Settings → Extensions → Crypto News**:

| Setting                | Default                     | Description                                          |
| ---------------------- | --------------------------- | ---------------------------------------------------- |
| `crypto.apiUrl`        | `https://cryptocurrency.cv` | API origin                                           |
| `crypto.apiKey`        | empty                       | Optional API key, sent in the `X-API-Key` header     |
| `crypto.defaultLimit`  | `10`                        | Articles to ask for (1-50)                           |
| `crypto.showSentiment` | `true`                      | Mark articles that carry a sentiment with its colour |

## Access and limits

Without an API key, per IP address:

- 120 requests per hour for `/news`, `/price`, `/fear-greed` and the coin table of `/market`
- 20 requests per hour for the other commands, some of which may ask for a key or a payment (HTTP 402)
- `/news` returns up to 3 articles

When a limit is reached the extension says so and when to try again. See [pricing](https://cryptocurrency.cv/pricing) for API keys and the [API docs](https://cryptocurrency.cv/developers) for the endpoints.

## Development

```bash
cd copilot-extension
npm install
npm run watch      # compile in watch mode, then press F5 for an Extension Development Host
npm run compile    # one-time build
```

## License

Source-available, not open source. See [LICENSE](https://github.com/nirholas/cryptocurrency.cv/blob/main/LICENSE).
