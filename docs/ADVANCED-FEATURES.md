# Advanced Features

Less common parts of cryptocurrency.cv.

## Command line

`fcn` shows news, prices and market data in a terminal. It needs Node.js 22.20 or newer and no key.

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/cli
node index.js news
node index.js prices
node index.js fear-greed
node index.js watch eth
```

See [cli/README.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/cli/README.md) for every command.

## 📊 Trading Strategy Backtester

Replays a trading strategy over published history: the daily Fear & Greed Index against Binance daily candles.

**Endpoint:** `GET /api/backtest`

| Strategy | Description | Backtest |
|----------|-------------|----------|
| fear_greed_contrarian | Buy fear, sell greed | Yes, from 2018-02-01 |
| sentiment_momentum | Trade with sentiment swings | No history of the signal |
| breaking_news_scalp | Quick trades on breaking news | No history of the signal |
| whale_follow | Follow large wallet movements | No history of the signal |
| narrative_momentum | Ride trending narratives | No history of the signal |

A strategy without history answers `422`. The response states the fee and execution assumptions.

```bash
# List strategies
curl "https://cryptocurrency.cv/api/backtest?action=strategies"

# Results over the last year
curl "https://cryptocurrency.cv/api/backtest?action=performance"

# Choose the asset and period
curl -X POST https://cryptocurrency.cv/api/backtest \
  -H "Content-Type: application/json" \
  -d '{"asset": "ETH", "startDate": "2024-01-01", "endDate": "2025-12-31"}'
```

## 🖼️ Farcaster Frames

Interactive frames for the Farcaster social network.

**Endpoint:** `GET /api/frames`

The frame shows the latest headlines and market sentiment, with buttons to move between them.

## 🤖 GitHub Copilot Extension

Get crypto news directly in VS Code through Copilot Chat.

**Installation:** Not on the Marketplace yet. Build the `.vsix` from a clone: `cd copilot-extension && npm install && npm run compile && npx vsce package`, then `code --install-extension crypto-news-copilot-*.vsix`. See [Copilot Extension](integrations/copilot-extension.md).

**Usage:**
```
@cryptonews /breaking
@cryptonews /market
@cryptonews /prices
@cryptonews /feargreed
@cryptonews /whale
@cryptonews /trending
```

## 📦 IPFS Archive

Pins articles to IPFS. It is for people who host their own copy: set `NFT_STORAGE_API_KEY` or `PINATA_JWT`, otherwise `POST` answers `503`.

**Endpoint:** `GET /api/archive/ipfs` (list), `POST /api/archive/ipfs` (admin key required)

```bash
# Archive an article
curl -X POST http://localhost:3000/api/archive/ipfs \
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"action": "archive", "url": "https://example.com/article", "title": "Example"}'

# Pin the published archive for the month of a date
curl -X POST http://localhost:3000/api/archive/ipfs \
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"action": "snapshot", "date": "2025-10-30"}'
```

The list of pinned items is kept in memory and is empty after a restart.

## ⛓️ Chainlink Oracle

Sentiment data in the format of a Chainlink external adapter. A contract sees it only if a Chainlink node job reads this route.

**Endpoint:** `GET /api/oracle/chainlink`

**Formats:**
- `?format=standard` - Full JSON response
- `?format=packed` - Single uint256 for gas efficiency
- `?format=abi` - ABI-encoded bytes

**Smart Contract:** See `contracts/CryptoNewsOracle.sol`

**Available Data:**
- Sentiment score (0-100)
- Fear & Greed index
- Breaking news count
- Market narrative (BULLISH/NEUTRAL/BEARISH)

## 📡 Nostr

Publishes news to Nostr relays (notes and NIP-23 articles) and answers NIP-05 checks. It is for people who host their own copy: set `NOSTR_PRIVATE_KEY` and `NOSTR_PUBKEY`. Publishing needs `ADMIN_TOKEN`.

**Endpoint:** `GET /api/nostr`, `POST /api/nostr`

```bash
# Relays in use
curl "https://cryptocurrency.cv/api/nostr?action=relays"
```

## 🎬 AI News Anchor

Writes a read-aloud news script from the latest headlines, in a professional, casual or energetic style. Video generation is not available: `"action": "generate"` answers 501.

**Endpoint:** `GET /api/ai-anchor`, `POST /api/ai-anchor`

```bash
curl -X POST https://cryptocurrency.cv/api/ai-anchor \
  -H "Content-Type: application/json" \
  -d '{"action": "preview", "style": "professional"}'
```

## 🐋 Whale Transfers

Large Bitcoin and Ethereum transfers, read from both chains. Known exchange addresses are named.

**Endpoint:** `GET /api/whales`

| Parameter | Default | Description |
|-----------|---------|-------------|
| `coin` | both | `BTC` or `ETH` |
| `min_usd` | 1000000 | Smallest transfer in US dollars |
| `limit` | 10 | 1 to 100 |

```bash
curl "https://cryptocurrency.cv/api/whales?coin=BTC&min_usd=10000000&limit=20"
```

`/api/whale-alerts` returns the same transfers with full addresses.

## 🌐 Browser Extension

A toolbar popup with prices, the latest headlines and notifications for breaking news. Load it unpacked in Chrome or Edge; see [extension/README.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/extension/README.md).

## 🔊 Alexa Voice Skill

The backend of an Alexa skill. The route answers requests that Alexa sends.

**Endpoint:** `POST /api/alexa`

**Example Phrases:**
- "Alexa, open Crypto News"
- "Alexa, ask Crypto News for Bitcoin updates"
- "Alexa, ask Crypto News about market sentiment"
- "Alexa, ask Crypto News for the Fear and Greed Index"
- "Alexa, ask Crypto News for the price of Ethereum"

---

## API Summary

| Feature | Endpoint | Method |
|---------|----------|--------|
| Backtester | `/api/backtest` | GET/POST |
| Farcaster Frames | `/api/frames` | GET/POST |
| Chainlink Oracle | `/api/oracle/chainlink` | GET/POST |
| Nostr | `/api/nostr` | GET/POST |
| AI Anchor | `/api/ai-anchor` | GET/POST |
| IPFS Archive | `/api/archive/ipfs` | GET/POST |
| Whale transfers | `/api/whales` | GET |
| Alexa Skill | `/api/alexa` | GET/POST |
