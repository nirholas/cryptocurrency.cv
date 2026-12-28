# Social data

Mentions, sentiment and trending topics from news, Reddit and StockTwits.

| Route | Returns | Parameters |
|-------|---------|------------|
| `GET /api/social/coins` | Mentions and sentiment for the main coins | none |
| `GET /api/social/coins/[symbol]` | The same for one coin | none |
| `GET /api/social/topics/trending` | Most mentioned topics | none |
| `GET /api/social/trending-narratives` | Themes, with the coins they concern | none |
| `GET /api/social/influencers` | Active StockTwits accounts | none |
| `GET /api/social/sentiment/market` | Mood of the whole market | none |
| `POST /api/social` | Tickers and sentiment in a text you send | body: `text` |

Without a key, each of these allows 20 requests an hour per IP (10 from a browser). See [Limits and keys](index.md#limits-and-keys).

---

## Mentions per coin

=== "Python"

    ```python
    import requests

    response = requests.get("https://cryptocurrency.cv/api/social/coins", timeout=60)
    response.raise_for_status()

    coins = sorted(response.json(), key=lambda coin: coin["mentions"], reverse=True)
    for coin in coins[:10]:
        print(
            f"{coin['symbol']}: {coin['mentions']} mentions, {coin['sentimentLabel']}"
            f" ({coin['newsArticles']} articles, {coin['redditPosts']} Reddit,"
            f" {coin['stocktwitsPosts']} StockTwits)"
        )
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/social/coins");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    for (const { symbol, mentions, sentimentLabel } of await response.json()) {
      console.log(symbol, mentions, sentimentLabel);
    }
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/social/coins/BTC" | jq
    ```

`sentimentScore` runs from 1 (bearish) to 5 (bullish). `bullishSentiment` and `bearishSentiment` are percentages of the posts read.

---

## Trending topics

```python
import requests

BASE = "https://cryptocurrency.cv/api/social"

topics = requests.get(f"{BASE}/topics/trending", timeout=60)
topics.raise_for_status()
for topic in topics.json()[:10]:
    print(f"{topic['topic']}: {topic['mentions']} mentions, coins {topic['relatedCoins']}")

narratives = requests.get(f"{BASE}/trending-narratives", timeout=60)
narratives.raise_for_status()
for narrative in narratives.json()["narratives"]:
    print(f"{narrative['label']} ({narrative['article_count']} articles)")
```

---

## StockTwits accounts

```python
import requests

response = requests.get("https://cryptocurrency.cv/api/social/influencers", timeout=60)
response.raise_for_status()

for account in response.json()[:10]:
    print(f"{account['displayName']}: {account['followers']} followers, {account['topMentions']}")
```

---

## Score a text

=== "Python"

    ```python
    import requests

    response = requests.post(
        "https://cryptocurrency.cv/api/social",
        json={"text": "$BTC breaking out, very bullish into the weekend. $ETH lagging."},
        timeout=60,
    )
    response.raise_for_status()
    data = response.json()["data"]

    print("Tickers:", data["tickers"])
    print("Sentiment:", data["sentiment"]["label"], data["sentiment"]["score"])
    ```

=== "cURL"

    ```bash
    curl -s -X POST "https://cryptocurrency.cv/api/social" \
      -H "Content-Type: application/json" \
      -d '{"text": "$BTC breaking out, very bullish into the weekend."}' | jq '.data'
    ```

This route matches keywords and needs no AI model. For a reasoned analysis, use [`POST /api/ai`](ai-features.md#analyze-your-own-text).

---

## Next steps

- [Sentiment](ai-sentiment.md)
- [Analytics and research](analytics-research.md)
