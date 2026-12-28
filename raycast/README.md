# Free Crypto News: Raycast Extension

Crypto news, prices, gas fees, the Fear & Greed Index and a portfolio tracker in Raycast.

Uses the [cryptocurrency.cv](https://cryptocurrency.cv) API. It works without an API key, within the [anonymous limits](#access-and-limits).

## Commands

| Command | Description |
|---------|-------------|
| **Latest News** | Latest crypto news from 300+ sources |
| **Breaking News** | News from the last two hours |
| **Search News** | Search recent articles |
| **Crypto Prices** | Top 20 coins by market cap with 24h change |
| **Fear & Greed Index** | Current value, trend and the last 7 days |
| **Ethereum Gas** | Gas prices (slow / standard / fast) with the USD cost of a transfer |
| **Trending** | Most mentioned topics in the last 24 hours |
| **Portfolio** | Your holdings with live valuations |

## Installation

The extension is not in the Raycast Store. Run it from a clone:

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/raycast
npm install
npm run dev
```

`npm run dev` adds the commands to Raycast. They stay available after you stop it.

## Portfolio

Add a coin by symbol or name (`btc`, `bitcoin`) and an amount. Holdings are kept in Raycast's local storage on your machine. Only the coin ids are sent to the API to get their prices. It holds up to 25 coins.

## Configuration

| Preference | Default | Description |
|------------|---------|-------------|
| API Base URL | `https://cryptocurrency.cv/api` | Base URL of the API |
| API Key | empty | Optional, sent in the `X-API-Key` header |

## Access and Limits

Without an API key, per IP address:

- 120 requests per hour for Latest News, Crypto Prices, Fear & Greed Index, Trending and Portfolio
- 20 requests per hour for Breaking News, Search News and Ethereum Gas, which may ask for a key (HTTP 402)
- Latest News shows up to 3 articles

When a limit is reached, the command says so and when to try again. See [pricing](https://cryptocurrency.cv/pricing) for API keys.

## Privacy

- Only requests data from `cryptocurrency.cv`; coin logos load from the image hosts named in its answers
- The extension itself collects nothing

## License

Source-available, not open source. See [LICENSE](https://github.com/nirholas/cryptocurrency.cv/blob/main/LICENSE).

## Links

- [cryptocurrency.cv](https://cryptocurrency.cv)
- [API documentation](https://cryptocurrency.cv/developers)
- [GitHub repository](https://github.com/nirholas/cryptocurrency.cv)
