# ChatGPT Custom GPT Integration

Use the cryptocurrency.cv API as Actions in a Custom GPT.

`openapi.yaml` describes 30 operations, the most a GPT accepts in one action. It covers the endpoints that are useful in a chat, not the whole API.

## Setup

1. Go to [ChatGPT](https://chatgpt.com) → **Explore GPTs** → **Create**
2. Open **Configure** → **Actions** → **Create new action**
3. Paste the contents of [`openapi.yaml`](openapi.yaml) into the schema editor
4. Set **Authentication**:
   - **None** to use the anonymous limits
   - **API Key**, auth type **Custom**, header name `X-API-Key`, to use your own key
5. Set the privacy policy URL to `https://cryptocurrency.cv/privacy` (required to share the GPT)
6. Test an action with its **Test** button and save

## Access and Limits

Without an API key, per IP address:

- 120 requests per hour for news, prices, coins, exchanges, sources, trending topics and the Fear & Greed Index
- 20 requests per hour for the other actions, some of which may answer 402 (API key or payment needed)
- `getLatestNews` returns up to 3 articles and `getCryptoPrices` up to 3 coins

GPT requests come from OpenAI's servers, so other GPTs can use up the same allowance. Use an API key for a GPT that you share. See [pricing](https://cryptocurrency.cv/pricing).

## Example GPT Instructions

```
You are a crypto news and market data assistant. Use the actions for anything recent. Do not answer prices or news from memory.

Choosing an action:
- Latest headlines: getLatestNews. About a topic, coin or company: searchNews. Last two hours: getBreakingNews.
- Price of named coins: getCryptoPrices. It takes CoinGecko ids (bitcoin, ethereum, solana, ripple, binancecoin), not ticker symbols, and up to 3 coins without an API key. For more coins, or to find an id, use getTopCoins.
- State of the market: getMarketOverview with getTopGainers, getTopLosers and getFearGreedIndex.
- Mood around a coin: getMarketSentiment with its ticker symbol.
- Law and regulators: getRegulatoryNews.
- Futures: getFundingRates and getLiquidations. Yields: getDefiYields with min_tvl=1000000.
- "What are the odds of ...": getPredictionMarkets. These are betting market odds. Do not present them as a forecast of your own.
- Definitions: getCryptoGlossary. Open questions about recent events: askCryptoQuestion.

Rules:
- Ask for 10 results or fewer unless the user wants more.
- List news as headline, source, time and link.
- An empty list means nothing was found. Say so and do not fill the gap.
- On a 429 answer, tell the user when to try again (retryAfter is in seconds) and do not repeat the request.
- On a 402 answer, tell the user that this data needs an API key.
- Nothing here is financial advice.
```

## Actions

### News

| Action | Endpoint | Description |
|--------|----------|-------------|
| `getLatestNews` | `/api/news` | Get the latest crypto news |
| `searchNews` | `/api/search` | Search recent news |
| `getBreakingNews` | `/api/breaking` | Get breaking news |
| `getDefiNews` | `/api/defi` | Get DeFi news |
| `getRegulatoryNews` | `/api/regulatory` | Get regulatory news |
| `getTrendingTopics` | `/api/trending` | Get trending topics |
| `getNewsSources` | `/api/sources` | List news sources |

### Market data

| Action | Endpoint | Description |
|--------|----------|-------------|
| `getCryptoPrices` | `/api/prices` | Get live coin prices |
| `getTopCoins` | `/api/market/coins` | Get top coins by market cap |
| `getTopGainers` | `/api/market/gainers` | Get top gainers |
| `getTopLosers` | `/api/market/losers` | Get top losers |
| `getMarketOverview` | `/api/global` | Get global market overview |
| `getFearGreedIndex` | `/api/fear-greed` | Get the Fear & Greed Index |
| `getMarketSentiment` | `/api/sentiment` | Get news sentiment |
| `getGasPrices` | `/api/gas` | Get Ethereum gas prices |
| `getStablecoinData` | `/api/stablecoins` | Get stablecoin data |
| `getExchangeData` | `/api/exchanges` | Get exchange rankings |

### Trading and derivatives

| Action | Endpoint | Description |
|--------|----------|-------------|
| `getFundingRates` | `/api/funding` | Get perpetual funding rates |
| `getLiquidations` | `/api/liquidations` | Get recent liquidations |
| `getArbitrageOpportunities` | `/api/trading/arbitrage` | Get cross-exchange price gaps |
| `getPredictionMarkets` | `/api/predictions` | Get prediction markets |

### DeFi and on-chain

| Action | Endpoint | Description |
|--------|----------|-------------|
| `getDefiYields` | `/api/defi/yields` | Get DeFi yields |
| `getL2Data` | `/api/l2` | Get Layer 2 data |
| `getWhaleAlerts` | `/api/whales` | Get whale transactions |
| `getNftData` | `/api/nft` | Get NFT news and market data |
| `getAirdrops` | `/api/airdrops` | Get airdrops |

### Reference

| Action | Endpoint | Description |
|--------|----------|-------------|
| `getEventsCalendar` | `/api/events` | Get the crypto events calendar |
| `getMacroData` | `/api/macro` | Get macroeconomic indicators |
| `getCryptoGlossary` | `/api/glossary` | Look up crypto terms |
| `askCryptoQuestion` | `POST /api/ask` | Ask a question about crypto news |

## Test Prompts

- "What's the latest crypto news?" (`getLatestNews`)
- "Any news about an Ethereum ETF?" (`searchNews`)
- "Show me SEC news from the last two weeks" (`getRegulatoryNews`)
- "What are the Bitcoin and Solana prices?" (`getCryptoPrices`)
- "How is the market today?" (`getMarketOverview`, `getTopGainers`, `getFearGreedIndex`)
- "Show me BTC funding rates by exchange" (`getFundingRates`)
- "Best stablecoin yields on Ethereum above $10M TVL?" (`getDefiYields`)
- "What crypto events are coming up this month?" (`getEventsCalendar`)
- "What does impermanent loss mean?" (`getCryptoGlossary`)
- "What happened to Bitcoin this week?" (`askCryptoQuestion`)

## License

Source-available, not open source. See [LICENSE](https://github.com/nirholas/cryptocurrency.cv/blob/main/LICENSE).
