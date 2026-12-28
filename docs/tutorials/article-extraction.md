# Article text and AI detection

Read what a single article says, summarize it, and estimate whether a text was written by an AI.

| Route | Returns | Without a key |
|-------|---------|---------------|
| `GET /api/article` | Metadata, excerpt and AI summary of one article | 120 requests an hour |
| `GET /api/extract` | Text, links and images of a page | 20 requests an hour |
| `POST /api/news/extract` | Text and metadata of a page | 120 requests an hour |
| `POST /api/detect/ai-content` | Estimate of AI authorship | 20 requests an hour |

---

## Read one article

`GET /api/article` takes `url`, the address of a public article: the `link` of any article from `/api/news` or `/api/archive`, for example.

=== "Python"

    ```python
    import requests

    BASE_URL = "https://cryptocurrency.cv"

    # Take the newest article and look at it more closely
    news = requests.get(f"{BASE_URL}/api/news", params={"limit": 1}, timeout=30).json()
    link = news["articles"][0]["link"]

    response = requests.get(f"{BASE_URL}/api/article", params={"url": link}, timeout=60)
    article = response.json()
    if not response.ok:
        print(f"Not readable: {article['error']} ({article['code']})")
    else:
        print(article["title"], "-", article["source"])
        print("Mode:", article["extractionMode"])
        print(article["summary"] or article["content"])
        for point in article["keyPoints"]:
            print(" *", point)
    ```

=== "JavaScript"

    ```javascript
    const BASE_URL = "https://cryptocurrency.cv";

    const news = await (await fetch(`${BASE_URL}/api/news?limit=1`)).json();
    const params = new URLSearchParams({ url: news.articles[0].link });

    const response = await fetch(`${BASE_URL}/api/article?${params}`);
    const article = await response.json();
    if (!response.ok) {
      console.log(`Not readable: ${article.error} (${article.code})`);
    } else {
      console.log(`${article.title} - ${article.source}`);
      console.log(article.summary || article.content);
    }
    ```

=== "cURL"

    ```bash
    curl -s -G "https://cryptocurrency.cv/api/article" \
      --data-urlencode "url=https://www.example.com/some-article" | jq '{title, summary, keyPoints, extractionMode}'
    ```

| Field | Meaning |
|-------|---------|
| `title`, `source`, `author`, `pubDate`, `imageUrl` | Metadata. `author`, `pubDate` and `imageUrl` can be missing |
| `content` | A short excerpt. The full text stays with the publisher |
| `sourceWords` | Length of the text that was read |
| `summary`, `keyPoints`, `sections`, `context`, `sentiment` | AI reading, empty when `aiSummary` is `false` |
| `summaryPending` | `true` when the summary is still being written. Ask again in a minute |
| `extractionMode` | `full`, or `metadata_fallback` / `rss_fallback` when the page could not be read in full. `contentWarning` says why |

Some publishers refuse automated readers. The answer is then `502` with a code such as `UPSTREAM_BLOCKED`, or `422` when the page has no article.

---

## Extract text from a page

Use `POST /api/news/extract` for text and metadata:

```python
import requests

response = requests.post(
    "https://cryptocurrency.cv/api/news/extract",
    json={"url": "https://en.wikipedia.org/wiki/Bitcoin"},
    timeout=60,
)
page = response.json()
if response.ok:
    print(page["title"], f"({page['word_count']} words, {page['reading_time_minutes']} min)")
    print(page["content"][:300])
else:
    print(page["error"])
```

`author`, `published_date`, `description` and `image` are included when the page states them.

`GET /api/extract?url=...` also returns the `links` and `images` of the page, with `textContent`, `excerpt`, `wordCount` and `readingTime`:

```bash
curl -s -G "https://cryptocurrency.cv/api/extract" \
  --data-urlencode "url=https://en.wikipedia.org/wiki/Bitcoin" | jq '{title, wordCount, links: (.links | length)}'
```

---

## Estimate whether a text is AI-written

`POST /api/detect/ai-content` measures the wording of a text. It does not call an AI model, and its answer is an estimate, not proof.

=== "Python"

    ```python
    import requests

    text = (
        "In conclusion, it is important to note that blockchain is a transformative "
        "technology that has the potential to revolutionize numerous industries."
    )

    response = requests.post(
        "https://cryptocurrency.cv/api/detect/ai-content", json={"text": text}, timeout=30
    )
    response.raise_for_status()
    result = response.json()

    print(f"Verdict: {result['verdict']}")
    print(f"Likely AI: {result['isLikelyAI']}, confidence {result['confidence']} of 100")
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/detect/ai-content", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text:
          "In conclusion, it is important to note that blockchain is a transformative " +
          "technology that has the potential to revolutionize numerous industries.",
      }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const { verdict, isLikelyAI, confidence } = await response.json();
    console.log(verdict, isLikelyAI, confidence);
    ```

- A single `text` needs at least 100 characters.
- Send `texts` (up to 50 strings) for a batch. The response has `results` and a `summary` with `likelyAI`, `likelyHuman` and `averageConfidence`.
- Add `"quick": true` for a faster, rougher check.

---

## Next steps

- [News basics](news-basics.md)
- [AI features](ai-features.md)
- [Search and filtering](search-filtering.md)
