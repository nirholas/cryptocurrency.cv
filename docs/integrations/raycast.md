# Raycast Extension

Crypto news, prices, gas fees, the Fear & Greed Index and a portfolio tracker in [Raycast](https://www.raycast.com/).

## Installation

The extension is not in the Raycast Store. Run it from a clone:

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/raycast
npm install
npm run dev
```

`npm run dev` adds the commands to Raycast. They stay available after you stop it.

## Commands

| Command | Description | Endpoint |
|---------|-------------|----------|
| **Latest News** | Latest crypto headlines | `/api/news` |
| **Breaking News** | News from the last two hours | `/api/breaking` |
| **Search News** | Search recent articles | `/api/search` |
| **Crypto Prices** | Top 20 coins by market cap with 24h change | `/api/market/coins` |
| **Fear & Greed Index** | Current value, trend and the last 7 days | `/api/fear-greed` |
| **Ethereum Gas** | Gas prices with the USD cost of a transfer | `/api/gas` |
| **Trending** | Most mentioned topics in the last 24 hours | `/api/trending` |
| **Portfolio** | Your holdings with live valuations | `/api/market/search`, `/api/market/compare` |

To open a command with a keyboard shortcut, assign one in Raycast Settings → Extensions.

## Actions

| Where | Action | Shortcut |
|-------|--------|----------|
| All | Open in browser | `↵` |
| All except Search News | Refresh | `⌘R` |
| News | Copy link / title / summary | `⌘C` / `⌘⇧C` / `⌘⌥C` |
| Prices, Fear & Greed, Gas | Copy value | `⌘C` |
| Trending | Copy topic / recent headlines | `⌘C` / `⌘⇧C` |
| Portfolio | Add / remove holding | `⌘N` / `⌃X` |

## Portfolio

Add a coin by symbol or name (`btc`, `bitcoin`) and an amount. Holdings are kept in Raycast's local storage on your Mac. Only the coin ids are sent to the API to get their prices. It holds up to 25 coins.

## Preferences

Open Raycast Settings → Extensions → Free Crypto News:

| Preference | Default | Description |
|------------|---------|-------------|
| API Base URL | `https://cryptocurrency.cv/api` | Base URL of the API |
| API Key | empty | Optional, sent in the `X-API-Key` header |

Without an API key, each IP address gets 120 requests per hour for Latest News, Crypto Prices, Fear & Greed Index, Trending and Portfolio, and 20 per hour for Breaking News, Search News and Ethereum Gas. Latest News then shows up to 3 articles.

## Project Structure

```
raycast/
├── package.json          # Commands and preferences
├── assets/
│   └── extension-icon.png
└── src/
    ├── api.tsx           # Requests, error messages and shared views
    ├── latest.tsx
    ├── breaking.tsx
    ├── search-news.tsx
    ├── prices.tsx
    ├── fear-greed.tsx
    ├── gas.tsx
    ├── trending.tsx
    └── portfolio.tsx
```

`npm run dev` reloads the extension on every change. `npm run build` type-checks and builds it.

## Troubleshooting

- **Rate limit reached**: wait for the time shown, or add an API key in the preferences.
- **This command needs an API key**: the endpoint asked for a payment (HTTP 402). Add a key in the preferences.
- **Nothing loads**: check the API with `curl https://cryptocurrency.cv/api/health`.

## Source Code

[raycast/](https://github.com/nirholas/cryptocurrency.cv/tree/main/raycast)
