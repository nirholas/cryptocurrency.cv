# Search and filtering

Search recent headlines, see what is trending and browse news by tag.

| Route | Returns | Parameters |
|-------|---------|------------|
| `GET /api/search` | Articles matching a query | `q` (required), `limit` (1-100, default 10), `type` (`news`, `coins`, `all`), `lang`, `semantic=true` |
| `GET /api/trending` | Topics in the news now | `limit` (default 10), `hours` (1-72, default 24) |
| `GET /api/tags` | All tags | `category`, `slug`, `sort=score` |
| `GET /api/tags/[slug]` | One tag and its articles | none |

Without a key, `/api/trending` allows 120 requests an hour per IP. The search and tag routes allow 20 (10 from a browser).

---

## Search

=== "Python"

    ```python
    import requests

    BASE_URL = "https://cryptocurrency.cv"


    def search(query, limit=10, **params):
        response = requests.get(
            f"{BASE_URL}/api/search",
            params={"q": query, "limit": limit, **params},
            timeout=30,
        )
        response.raise_for_status()
        return response.json()


    results = search("ethereum etf", limit=5)
    print(f"{results['total']} matches for {results['query']}")
    for article in results["articles"]:
        print(f"  {article['title']} ({article['source']}, {article['timeAgo']})")
    ```

=== "JavaScript"

    ```javascript
    const params = new URLSearchParams({ q: "ethereum etf", limit: "5" });
    const response = await fetch(`https://cryptocurrency.cv/api/search?${params}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const results = await response.json();
    console.log(`${results.total} matches for ${results.query}`);
    for (const article of results.articles) {
      console.log(`  ${article.title} (${article.source}, ${article.timeAgo})`);
    }
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/search?q=ethereum%20etf&limit=5" | jq -r '.articles[].title'
    ```

The response has `query`, `articles` (the same fields as [`/api/news`](news-basics.md#response)), `total`, `search_type` and `match`.

Good to know:

- Search covers recent headlines and descriptions. There are no operators such as `AND` or `NOT`.
- There is no date or source filter. To search the past, use `/api/archive?q=...` with `start_date` and `end_date`, shown in [Archive and export](archive-export.md).
- `semantic=true` ranks by meaning instead of matching words.

## Trending topics

```python
import requests

response = requests.get(
    "https://cryptocurrency.cv/api/trending", params={"limit": 5, "hours": 24}, timeout=30
)
response.raise_for_status()

for topic in response.json()["trending"]:
    print(f"{topic['topic']}: {topic['count']} articles, {topic['sentiment']}")
    for headline in topic["recentHeadlines"]:
        print(f"  {headline}")
```

---

## Browse by tag

`/api/tags` lists the tags. `category` can be `asset`, `topic`, `event`, `technology`, `entity` or `sentiment`.

=== "Python"

    ```python
    import requests

    BASE_URL = "https://cryptocurrency.cv"

    topics = requests.get(f"{BASE_URL}/api/tags", params={"category": "topic"}, timeout=30).json()
    print(f"{topics['count']} topic tags")
    for tag in topics["tags"][:5]:
        print(f"  {tag['slug']}: {tag['name']}")

    defi = requests.get(f"{BASE_URL}/api/tags/defi", timeout=30).json()
    print(f"\n{defi['tag']['name']}: {defi['articleCount']} articles")
    for article in defi["articles"][:5]:
        print(f"  {article['title']} ({article['source']})")
    print("Related:", ", ".join(tag["slug"] for tag in defi["relatedTags"]))
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/tags/defi");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const { tag, articles, articleCount } = await response.json();
    console.log(`${tag.name}: ${articleCount} articles`);
    for (const article of articles.slice(0, 5)) {
      console.log(`  ${article.title} (${article.source})`);
    }
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/tags?category=topic" | jq -r '.tags[].slug'
    curl -s "https://cryptocurrency.cv/api/tags/defi" | jq -r '.articles[].title'
    ```

An unknown tag answers `404`.

---

## Next steps

- [News basics](news-basics.md)
- [Archive and export](archive-export.md)
- [Sentiment](ai-sentiment.md)
