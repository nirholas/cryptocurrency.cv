# News basics

Fetch, filter and page through crypto news from 300+ sources. No key is needed to start.

| Route | Returns | Parameters |
|-------|---------|------------|
| `GET /api/news` | Latest articles from all sources | `limit` (1-100, default 10), `page`, `per_page`, `source`, `category`, `from`, `to`, `lang`, `quality`, `contentType` |
| `GET /api/bitcoin` | Bitcoin news | `limit` (default 10), `lang` |
| `GET /api/defi` | DeFi news | `limit` (default 10), `lang` |
| `GET /api/breaking` | Articles from the last 2 hours | `limit` (1-50, default 10), `priority` (`high`, `critical`), `lang` |
| `GET /api/sources` | The source catalog | `category`, `tier`, `search`, `page`, `limit` |
| `GET /api/news/categories` | Category ids for `?category=` | none |

!!! note "What you get without a key"
    `/api/news` returns at most 3 articles per call and always page 1. `/api/news` and `/api/sources` allow 120 requests an hour per IP. `/api/bitcoin`, `/api/defi` and `/api/breaking` allow 20 (10 from a browser) and return as many articles as you ask for. A key from [cryptocurrency.cv/keys](https://cryptocurrency.cv/keys) in the `X-API-Key` header lifts the 3-article cap.

---

## Fetch the latest news

=== "Python"

    ```python
    import requests

    BASE_URL = "https://cryptocurrency.cv"


    def get_news(api_key=None, **params):
        headers = {"X-API-Key": api_key} if api_key else {}
        response = requests.get(
            f"{BASE_URL}/api/news", params=params, headers=headers, timeout=30
        )
        response.raise_for_status()
        return response.json()


    news = get_news(limit=3)
    for article in news["articles"]:
        print(article["title"])
        print(f"  {article['source']}, {article['timeAgo']}")
        print(f"  {article['link']}")
    ```

=== "JavaScript"

    ```javascript
    const BASE_URL = "https://cryptocurrency.cv";

    async function getNews(params = {}, apiKey) {
      const response = await fetch(`${BASE_URL}/api/news?${new URLSearchParams(params)}`, {
        headers: apiKey ? { "X-API-Key": apiKey } : {},
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    }

    const news = await getNews({ limit: 3 });
    for (const article of news.articles) {
      console.log(article.title);
      console.log(`  ${article.source}, ${article.timeAgo}`);
      console.log(`  ${article.link}`);
    }
    ```

=== "Go"

    ```go
    package main

    import (
    	"encoding/json"
    	"fmt"
    	"log"
    	"net/http"
    )

    type NewsResponse struct {
    	Articles []struct {
    		Title   string `json:"title"`
    		Link    string `json:"link"`
    		Source  string `json:"source"`
    		PubDate string `json:"pubDate"`
    	} `json:"articles"`
    }

    func main() {
    	resp, err := http.Get("https://cryptocurrency.cv/api/news?limit=3")
    	if err != nil {
    		log.Fatal(err)
    	}
    	defer resp.Body.Close()
    	if resp.StatusCode != http.StatusOK {
    		log.Fatalf("HTTP %d", resp.StatusCode)
    	}

    	var news NewsResponse
    	if err := json.NewDecoder(resp.Body).Decode(&news); err != nil {
    		log.Fatal(err)
    	}
    	for _, a := range news.Articles {
    		fmt.Printf("%s (%s)\n%s\n", a.Title, a.Source, a.Link)
    	}
    }
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/news?limit=3" | jq '.articles[] | {title, source, link}'
    ```

## Response

```json
{
  "articles": [
    {
      "title": "Bitcoin mining difficulty falls",
      "link": "https://www.coindesk.com/...",
      "description": "The network adjusted...",
      "imageUrl": "https://...",
      "pubDate": "2026-12-28T05:31:28.000Z",
      "source": "CoinDesk",
      "sourceKey": "coindesk",
      "category": "general",
      "timeAgo": "46m ago",
      "author": "Jane Doe",
      "contentType": "news",
      "tier": "tier2",
      "credibility": 0.95,
      "reputation": 90
    }
  ],
  "totalCount": 2197,
  "sources": ["CoinDesk", "The Block"],
  "fetchedAt": "2026-12-28T06:17:58.740Z",
  "pagination": { "page": 1, "perPage": 10, "totalPages": 220, "hasMore": true },
  "lang": "en"
}
```

- `description`, `imageUrl` and `author` can be missing.
- `category` on an article is the category of its source. `?category=bitcoin` also matches articles about Bitcoin from general outlets, so the two can differ.
- Without a key the response also has `free_tier`, `limited`, `maxResults` and `upgrade`.
- News articles carry no sentiment field. Use [`/api/sentiment`](ai-sentiment.md) for that.

---

## Filter

```bash
# One source. Keys come from /api/sources
curl "https://cryptocurrency.cv/api/news?source=coindesk"

# One category. Ids come from /api/news/categories
curl "https://cryptocurrency.cv/api/news?category=defi"

# Leading outlets only
curl "https://cryptocurrency.cv/api/news?sources=homepage"

# Published between two dates (recent news only)
curl "https://cryptocurrency.cv/api/news?from=2026-12-27&to=2026-12-28"

# Headlines translated to Spanish
curl "https://cryptocurrency.cv/api/news?lang=es"
```

`from` and `to` search only what the feeds currently hold, mostly the last few days. For older news use the [archive](archive-export.md).

## Topic feeds

```python
import requests

BASE_URL = "https://cryptocurrency.cv"

for topic in ("bitcoin", "defi", "breaking"):
    response = requests.get(f"{BASE_URL}/api/{topic}", params={"limit": 3}, timeout=30)
    response.raise_for_status()
    print(f"\n{topic}")
    for article in response.json()["articles"]:
        print(f"  {article['title']} ({article['source']})")
```

These routes return the same article fields as `/api/news`.

## Sources and categories

```python
import requests

BASE_URL = "https://cryptocurrency.cv"

sources = requests.get(
    f"{BASE_URL}/api/sources", params={"category": "defi", "limit": 5}, timeout=30
).json()
print(f"{sources['total']} DeFi sources")
for source in sources["sources"]:
    print(f"  {source['key']}: {source['name']}")

categories = requests.get(f"{BASE_URL}/api/news/categories", timeout=30).json()
for category in categories["categories"]:
    print(f"  {category['id']}: {category['sourceCount']} sources")
```

---

## Page through results

Paging needs a key, because calls without one always return the first 3 articles.

```python
import os

import requests

BASE_URL = "https://cryptocurrency.cv"
HEADERS = {"X-API-Key": os.environ["CRYPTO_NEWS_API_KEY"]}


def iter_news(max_pages=5, **params):
    for page in range(1, max_pages + 1):
        response = requests.get(
            f"{BASE_URL}/api/news",
            params={**params, "page": page, "per_page": 50},
            headers=HEADERS,
            timeout=30,
        )
        response.raise_for_status()
        data = response.json()
        yield from data["articles"]
        if not data["pagination"]["hasMore"]:
            break


for article in iter_news(category="bitcoin", max_pages=2):
    print(article["pubDate"], article["title"])
```

---

## Handle errors

| Status | Meaning |
|--------|---------|
| `400` | A parameter is invalid. The body says which one |
| `429` | Too many requests. Wait for the number of seconds in `Retry-After` |
| `403` with `REPEAT_RATE_LIMIT_ABUSE` | Too many `429` answers ignored. Blocked for an hour |
| `500`, `503` | Temporary. Try again later |

```python
import time

import requests


def get_json(url, params=None, attempts=3):
    for attempt in range(attempts):
        response = requests.get(url, params=params, timeout=30)
        if response.status_code == 429:
            wait = int(response.headers.get("Retry-After", 60))
            if wait > 120:
                raise RuntimeError(f"Rate limited for {wait} seconds")
            time.sleep(wait)
            continue
        if response.status_code >= 500:
            time.sleep(2 ** attempt)
            continue
        response.raise_for_status()
        return response.json()
    raise RuntimeError(f"No answer after {attempts} attempts")


print(len(get_json("https://cryptocurrency.cv/api/news", {"limit": 3})["articles"]))
```

---

## Next steps

- [Search and filtering](search-filtering.md)
- [Archive and export](archive-export.md)
- [Real-time streams](realtime-sse.md)
