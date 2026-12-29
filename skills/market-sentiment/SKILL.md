---
name: market-sentiment
description: Synthesize crypto market sentiment by combining the Fear & Greed index, trending coins, narrative momentum, whale activity and trading signals into a single actionable market read. Use when the user wants to know if the market is bullish, bearish, or transitioning. Powered by the free-crypto-news API.
license: Proprietary. All rights reserved, see LICENSE
metadata:
  category: analysis
  difficulty: intermediate
  author: free-crypto-news
  tags: [sentiment, fear-greed, trending, narratives, market, signals, onchain]
---

# Market Sentiment Analysis

## When to use this skill

Use when the user asks about:
- Is now a good time to buy or sell?
- What is current market sentiment?
- Is the market fearful or greedy?
- What are whales doing right now?
- Is there a narrative shift happening?
- What signals are flashing in the market today?

## Data Sources

News, prices, market data and the last 30 days of the archive answer without a key, within limits per IP address and hour: 120 requests to the news, prices, market, archive, trending, unlocks and Fear & Greed routes, 20 to the others. AI answers, sentiment, narratives, signals and older archive dates may answer HTTP 402 with a price: leave that part out and say so. Never pay, or start a payment, unless the user asked for it. Without a key `/api/news` returns at most 3 articles per call; search, breaking news and the archive are not cut. On HTTP 429 wait instead of retrying, since repeated 429s block the address for an hour. A key from https://cryptocurrency.cv/keys, sent as `X-API-Key`, raises the limits.

If the `free-crypto-news` MCP server is connected, prefer its tools: they call these same endpoints.

| Endpoint | Purpose |
|----------|---------|
| `GET https://cryptocurrency.cv/api/fear-greed` | Fear & Greed index + trend |
| `GET https://cryptocurrency.cv/api/trending` | Topics trending in news volume, with sentiment |
| `GET https://cryptocurrency.cv/api/narratives` | Market narratives and sentiment |
| `GET https://cryptocurrency.cv/api/signals` | News-derived trading signals |
| `GET https://cryptocurrency.cv/api/whales` | Large ETH, USDT, USDC and BTC transfers of the last few minutes |
| `GET https://cryptocurrency.cv/api/flows?coin=BTC` | Exchange balance and market read for one coin |
| `GET https://cryptocurrency.cv/api/ai/brief` | Summary of the day: sentiment, key metrics, top stories, risks |

## Sentiment Framework

### 1. Fear & Greed Index Interpretation

Fetch from `/api/fear-greed`. Interpret the score:

| Score | Label | Interpretation |
|-------|-------|----------------|
| 0–24 | Extreme Fear | Historically a long-term accumulation zone — crowd is capitulating |
| 25–49 | Fear | Caution warranted; opportunities may exist for patient buyers |
| 50 | Neutral | Market balanced; no strong edge in either direction |
| 51–74 | Greed | Optimism building; consider trimming winners |
| 75–100 | Extreme Greed | Euphoria; historically precedes corrections |

**Trend matters more than the current number**: A rising score from 20→40 is more bullish than a flat score at 55. Note the 7d and 30d direction.

### 2. Narrative Sentiment Layer

Fetch from `/api/narratives`:
- **Dominant narrative**: What single theme is receiving the most coverage?
- **Narrative sentiment**: Are the top narratives bullish, bearish, or mixed?
- **Emerging narratives**: Topics gaining momentum — early signals of the next rotation
- **Fading narratives**: Topics losing steam — potential exit signals for related assets

Narrative lifecycle: New → Growing → Peak → Declining → Dead

When a narrative is at Peak coverage, the easy money is often already gone.

### 3. Trending Topics Signal

Fetch from `/api/trending`:
- **Positive attention**: Topics trending due to upgrades, adoption, or positive fundamentals
- **Negative attention**: Topics trending due to hacks, controversy, or regulatory issues
- **Sector clustering**: Do the trending topics belong to one sector? (signals rotation)
- **Volume vs narrative**: Is price action confirming the news attention?

Divergence signal: A coin trending heavily in news but not moving in price often precedes a large move.

### 4. Whale Activity Analysis

Fetch from `/api/whales`:
- **Exchange deposits** (`exchangeDeposits` in the summary): coins sent to exchanges = potential sell pressure
- **Exchange withdrawals** (`exchangeWithdrawals`): coins leaving exchanges = accumulation
- `coin` narrows the list to eth, usdt, usdc or btc; `min_usd` sets the smallest transfer

The list covers minutes, not days, so it shows what is moving now and cannot prove a trend. For the daily picture use exchange net flow (`get_exchange_flows` on the MCP server).

Interpretation guide:
- Sustained exchange outflows + flat price = coiled spring (bullish)
- Sustained exchange inflows + rising price = distribution phase (caution)

### 5. Trading Signals

Fetch from `/api/signals`:
- Review the signals with their confidence scores and the headlines behind them
- Note consensus vs divergence across signals — agreement = higher confidence
- `_fallback: "heuristic"` means a keyword reading of headlines rather than an AI analysis; give it little weight

### 6. Full Intelligence Synthesis

Fetch from `/api/ai/brief` for a pre-synthesized summary:
- `executiveSummary`: the day in a paragraph
- `marketOverview`: sentiment, BTC trend, Fear & Greed, BTC dominance, total market cap
- `topStories`, `sectorsInFocus` and `riskAlerts`

Use this as a quick calibration, then apply your own judgment from the individual signal layers. The market regime in the output format below is your own conclusion; no endpoint returns it.

### 7. Contrarian Framework

Extreme readings are often the most actionable:
- When Fear & Greed > 85 AND social volume is spiking: trim exposure, not a buy signal
- When Fear & Greed < 20 AND coins are leaving exchanges: high conviction accumulation zone
- When narratives are uniformly bullish across all categories: healthy skepticism warranted
- When nobody is talking about a sector: potential early entry opportunity

**The crowd is right in the middle of a trend, and wrong at the extremes.**

### 8. Output Format

---

**Market Sentiment Snapshot — [Date]**

**Fear & Greed**: [score] — [label] — [trend: ↑/↓/→]

**Market Regime**: [accumulation / markup / distribution / markdown / ranging]

**Narrative Signal**:
- Dominant: [narrative name] — [bullish/bearish/neutral]
- Rising: [narrative] — gaining momentum
- Fading: [narrative] — losing steam

**Whale Activity**: [Accumulating / Neutral / Distributing] — [supporting data point]

**Key Signals**: [top 2-3 signals firing, with direction]

**Contrarian Take**: [what the crowd might be getting wrong]

**Actionable Read**: [one clear, specific takeaway suited to the user's stated goals]

**Confidence**: High / Medium / Low — [based on signal agreement across layers]

---

## Notes for Agent Use

- Combine with `crypto-news-briefing` skill for a complete market picture
- The Fear & Greed index changes once a day; there is no need to poll it more often
- `/api/fear-greed?days=365` returns past readings for comparison
- Say which layers were unavailable or keyword-only, and lower the confidence accordingly
- This is a market read, not financial advice
