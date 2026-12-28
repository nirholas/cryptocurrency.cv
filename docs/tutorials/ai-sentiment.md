# Sentiment

Measure the mood of the crypto market from headlines, social posts and the Fear & Greed Index.

| Route | Returns | Parameters | Without a key |
|-------|---------|------------|---------------|
| `GET /api/sentiment` | Sentiment of recent news, per article and overall | `asset` (ticker such as `BTC`), `limit` (headlines to read) | 20 an hour |
| `GET /api/fear-greed` | Crypto Fear & Greed Index | `days` of history (1-365, default 30) | 120 an hour |
| `GET /api/social/sentiment` | Sentiment from StockTwits, Reddit and news | `coin` (symbol such as `btc`) | 20 an hour |
| `POST /api/ai` | Sentiment of a text you send | JSON body | 20 an hour |

---

## News sentiment

=== "Python"

    ```python
    import requests

    BASE_URL = "https://cryptocurrency.cv"


    def news_sentiment(asset=None, limit=20):
        params = {"limit": limit}
        if asset:
            params["asset"] = asset
        response = requests.get(f"{BASE_URL}/api/sentiment", params=params, timeout=60)
        response.raise_for_status()
        return response.json()


    data = news_sentiment("BTC")
    market = data["market"]
    print(f"{market['overall']} (score {market['score']}, confidence {market['confidence']})")
    print(market["summary"])
    for article in data["articles"][:5]:
        print(f"  {article['sentiment']}: {article['title']}")
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/sentiment?asset=BTC&limit=20");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const { market, articles, meta } = await response.json();
    console.log(`${market.overall} (score ${market.score}, confidence ${market.confidence})`);
    console.log(market.summary);
    for (const article of articles.slice(0, 5)) {
      console.log(`  ${article.sentiment}: ${article.title}`);
    }
    console.log(`Read by: ${meta.method ?? "AI model"}`);
    ```

=== "cURL"

    ```bash
    # Whole market
    curl -s "https://cryptocurrency.cv/api/sentiment" | jq '.market'

    # One asset
    curl -s "https://cryptocurrency.cv/api/sentiment?asset=ETH&limit=30" | jq '{market, distribution}'
    ```

### Response

```json
{
  "articles": [
    {
      "title": "...",
      "link": "https://...",
      "source": "CoinDesk",
      "sentiment": "bullish",
      "confidence": 60,
      "reasoning": "...",
      "impactLevel": "high",
      "timeHorizon": "short_term",
      "affectedAssets": ["BTC"]
    }
  ],
  "market": {
    "overall": "neutral",
    "score": 4,
    "confidence": 40,
    "summary": "...",
    "keyDrivers": []
  },
  "distribution": { "very_bullish": 0, "bullish": 1, "neutral": 7, "bearish": 1, "very_bearish": 0 },
  "highImpactNews": [],
  "meta": { "articlesAnalyzed": 20, "asset": "BTC", "method": "keyword" }
}
```

- `score` runs from -100 (very bearish) to 100 (very bullish).
- `meta.method` is `keyword` when no AI model was available and the reading comes from the wording of the headlines. Treat such a reading as rougher.
- The route reads the latest headlines. There is no time window parameter. For past dates, filter the [archive](archive-export.md) with `sentiment=positive` or `sentiment=negative`.

---

## Fear & Greed Index

```python
import requests

response = requests.get(
    "https://cryptocurrency.cv/api/fear-greed", params={"days": 30}, timeout=30
)
response.raise_for_status()
data = response.json()

current, trend = data["current"], data["trend"]
print(f"Now: {current['value']} ({current['valueClassification']})")
print(f"7 days: average {trend['averageValue7d']}, change {trend['change7d']}")
print(f"30 days: average {trend['averageValue30d']}, change {trend['change30d']}")
print(f"{len(data['historical'])} days of history")
```

0 is extreme fear and 100 is extreme greed. `historical` lists the newest day first.

---

## Social sentiment

```python
import requests

response = requests.get(
    "https://cryptocurrency.cv/api/social/sentiment", params={"coin": "btc"}, timeout=60
)
response.raise_for_status()
data = response.json()

coin = data["coin"]
print(f"{coin['name']}: {coin['sentimentLabel']} ({coin['sentimentScore']} of 5)")
print(f"{coin['mentions']} mentions, {coin['bullishSentiment']}% bullish")
print(f"Market: {data['market']['sentimentLabel']}")
print(f"Posts and articles read: {data['inputs']}")
```

`inputs` counts what each source contributed, so you can see when one of them returned nothing. More routes are in [Social data](social-intelligence.md).

---

## Sentiment of your own text

`POST /api/ai` with `action: "sentiment"` sends one article to an AI model. `content` is required, `title` helps.

```bash
curl -s -X POST "https://cryptocurrency.cv/api/ai" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "sentiment",
    "title": "Bitcoin ETF inflows reach a new weekly high",
    "content": "US spot Bitcoin funds took in more money this week than in any week before."
  }' | jq '.result'
```

`result` has `sentiment` (`bullish`, `bearish`, `neutral`), `confidence`, `reasoning`, `marketImpact` and `affectedAssets`. The route answers `503` when no AI provider is available.

For a quick reading without an AI model, send the text to `POST /api/social`. It returns the coins it mentions and a `score`, `label` and `confidence`:

```bash
curl -s -X POST "https://cryptocurrency.cv/api/social" \
  -H "Content-Type: application/json" \
  -d '{"text": "BTC and ETH look strong after the breakout"}' | jq '.data'
```

---

## Next steps

- [AI features](ai-features.md)
- [Trading data](trading-signals.md)
- [Social data](social-intelligence.md)
