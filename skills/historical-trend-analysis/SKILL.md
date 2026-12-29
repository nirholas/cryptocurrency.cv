---
name: historical-trend-analysis
description: Analyze historical cryptocurrency news patterns, market narratives, and past cycle behavior using the free-crypto-news archive to identify recurring patterns, validate current theses, and provide context for current market conditions. Use when the user wants to understand how crypto history might rhyme with today.
license: Proprietary. All rights reserved, see LICENSE
metadata:
  category: analysis
  difficulty: advanced
  author: free-crypto-news
  tags: [history, archive, trends, patterns, cycles, macro, backtesting]
---

# Historical Trend Analysis

## When to use this skill

Use when the user asks about:
- Has this happened before in crypto? What happened next?
- How did the market react to [type of event] historically?
- What did BTC do after the last halving?
- Show me the narrative timeline for [coin/sector]
- Is this cycle different from previous ones?
- What were people saying about [coin] in [year]?
- When was the last time sentiment was this low/high?

## Data Sources

News, prices, market data and the last 30 days of the archive answer without a key, within limits per IP address and hour: 120 requests to the news, prices, market, archive, trending, unlocks and Fear & Greed routes, 20 to the others. AI answers, sentiment, narratives, signals and older archive dates may answer HTTP 402 with a price: leave that part out and say so. Never pay, or start a payment, unless the user asked for it. Without a key `/api/news` returns at most 3 articles per call; search, breaking news and the archive are not cut. On HTTP 429 wait instead of retrying, since repeated 429s block the address for an hour. A key from https://cryptocurrency.cv/keys, sent as `X-API-Key`, raises the limits.

If the `free-crypto-news` MCP server is connected, prefer its tools: they call these same endpoints.

| Endpoint | Purpose |
|----------|---------|
| `GET https://cryptocurrency.cv/api/archive?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD` | Articles from a date range, newest first |
| `GET https://cryptocurrency.cv/api/archive?ticker={TICKER}` | Coverage of one coin |
| `GET https://cryptocurrency.cv/api/archive?q={words}` | Search in titles and descriptions |
| `GET https://cryptocurrency.cv/api/archive?stats=true` | Article counts, sources and the covered range |
| `GET https://cryptocurrency.cv/api/market/history/{id}?days=365` | Daily prices, by CoinGecko id |
| `GET https://cryptocurrency.cv/api/fear-greed?days=365` | Past Fear & Greed readings |

The filters combine. The archive starts in September 2017 and ends some time before today: every response states the exact range in `archiveRange`, so check it before saying that nothing was written. Many entries are Chinese-language newswire items; search for Chinese terms as well when coverage looks thin, and translate the titles you quote.

Additional parameters:
- `limit` — results per call (up to 200), with `offset` for the next page
- `source` — one outlet
- `sentiment` — `positive`, `negative` or `neutral`

## Analysis Framework

### 1. Define the Historical Question

Before querying, clarify what the user is actually asking:
- **Pattern match**: "Did X type of event ever happen before, and what followed?"
- **Narrative evolution**: "How did coverage of [coin/sector] change over time?"
- **Cycle positioning**: "Where are we in the current cycle vs historical cycles?"
- **Sentiment comparison**: "Was market sentiment ever this [fearful/greedy] before, and what happened?"
- **Event impact**: "How did the market react to [regulation type / hack / ETF / halving]?"

### 2. Historical Data Retrieval Strategy

Match the query type to the right archive call:

| Question Type | Best Endpoint |
|---------------|---------------|
| Past events on a specific coin | `/api/archive?ticker={TICKER}&start_date={start}&end_date={end}` |
| Regulatory history | `/api/archive?q=SEC&start_date=2021-01-01&end_date=2021-12-31` |
| Hack/exploit history | `/api/archive?q=exploit`, then `q=hack` |
| Halving narrative | `/api/archive?q=halving&ticker=BTC` |
| DeFi summer patterns | `/api/archive?q=yield&start_date=2020-05-01&end_date=2021-01-01` |
| Narrative emergence timing | `/api/archive?q={narrative}` one quarter at a time, from the oldest, until it first appears |

For broad cycle analysis, read a sample of each year with `start_date` and `end_date`:
1. 2018 — the bear market after the ICO boom
2. 2020 and 2021 — DeFi summer, bull peak and first crash
3. 2022 — bear market and exchange failures
4. 2023 — recovery and consolidation
5. 2024 and 2025 — ETF approvals and the cycle that followed

### 3. Pattern Recognition

When analyzing historical data, look for:

**Narrative Cycles**:
- When did a narrative first appear in news coverage?
- How long did it take from first mention to mainstream peak coverage?
- What triggered the narrative to fade?
- What replaced it?

**Event Templates** (common patterns that repeat):
- *Pre-halving accumulation* → narrative builds 12 months before → price runs → post-halving sell-the-news
- *Regulatory FUD* → immediate sharp drop → gradual recovery if enforcement is limited
- *Protocol exploit* → immediate -20% to -80% → recovery depends on team response time and compensation
- *ETF speculation* → multi-month accumulation on rumor → volatility on approval/denial
- *Airdrop season* → usage spikes → mercenary capital departs → consolidation

**Sentiment Extremes**:
- Pull historical Fear & Greed data (`/api/fear-greed?days=365`) for comparable readings
- What was happening in the news when the index last hit this level?
- Did the market bottom/top within weeks of the extreme reading?

### 4. Cycle Positioning Analysis

Use price history + narrative timeline to identify cycle phase:

| Phase | Narrative Pattern | News Tone | Price Action |
|-------|------------------|-----------|--------------|
| Accumulation | Mostly negative, "crypto is dead" | Bearish, disinterested | Flat to slowly rising |
| Early markup | First positive narratives re-emerge | Cautiously optimistic | Steady uptrend, low attention |
| Acceleration | Dominant narrative forms | Bullish, mainstream coverage grows | Parabolic starts |
| Distribution | Euphoric narratives, everyone is bullish | Extreme greed, price targets escalating | Choppy at highs |
| Markdown | Narratives collapse, blame game | Panic, capitulation language | Sharp decline |
| Deep bear | No narrative, disillusionment | Silent, abandoned, "it's over" | Flat at lows, low volume |

Compare today's narrative tone to these historical phases to estimate positioning.

### 5. Coin-Specific History

For a specific coin, build a timeline:
1. First significant news coverage — what was the original narrative?
2. First major price milestone — what drove it?
3. Major inflection points (exploit, upgrade, regulatory event) — what happened to price?
4. Narrative evolution — has the thesis changed, and is the new thesis stronger or weaker?
5. Community evolution — is the developer/holder community growing or shrinking over time?

### 6. Contrarian Historical Insight

The most valuable historical patterns are the ones the crowd ignores:
- Most people remember the peaks and crashes — focus on what happened *between* them
- "This time is different" is almost always wrong — identify which historical pattern the current setup most resembles
- Projects that survived a full bear cycle typically emerged stronger — look for those that kept building
- Narratives that failed once often succeed on the second or third attempt (DeFi, NFTs, L2s all had false starts)

### 7. Output Format

---

**Historical Analysis: [Topic/Coin/Question]**

**Time Range Analyzed**: [start] to [end]

**Historical Parallels Found**:
1. [Date range] — [Similar situation] — [What followed]: [price/narrative outcome]
2. [Date range] — [Similar situation] — [What followed]

**Narrative Timeline** *(for coin or sector research)*:
- [Year-Month]: [Narrative emerged / peaked / faded]
- [Year-Month]: [Key event and its impact on coverage]

**Pattern Match**: [Current situation most resembles [historical period] based on [evidence]]

**Key Differences**: [What is different this time — this determines if the pattern holds]

**Historical Precedent**: [What happened after the most similar historical setup]

**Confidence in Analogy**: High / Medium / Low — [why]

**Actionable Insight**: [What the historical context suggests about current positioning or risk management]

---

## Notes for Agent Use

- The archive is the deepest data source — use it for due diligence, not just news consumption
- Combine with `coin-research` skill for a complete fundamental + historical picture
- For macro questions, combine archive news with `/api/market/history/{coinId}` price data
- When comparing cycle phases, use BTC as the baseline reference — altcoins typically lag BTC by weeks
- Historical patterns are probabilistic, not deterministic — present ranges of outcomes, not single predictions
