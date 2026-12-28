# Archive and export

Query historical news from September 2017 to December 2025, and download current data as JSON, NDJSON or CSV.

| Route | Returns | Without a key |
|-------|---------|---------------|
| `GET /api/archive` | Historical articles | 120 requests an hour |
| `GET /api/export` | Current news or market data as a file | 20 requests an hour |

---

## Query the archive

| Parameter | Meaning |
|-----------|---------|
| `start_date`, `end_date` | `YYYY-MM-DD`. A missing date gives a 30-day window, so set both |
| `q` | Words in the title or description |
| `ticker` | Coin symbol, such as `BTC` |
| `source` | Source key, such as `coindesk` |
| `sentiment` | `positive`, `negative` or `neutral` |
| `tags` | Comma-separated tags |
| `limit`, `offset` | Up to 200 articles per call (default 50) |

=== "Python"

    ```python
    import requests

    BASE_URL = "https://cryptocurrency.cv"


    def archive(**params):
        response = requests.get(f"{BASE_URL}/api/archive", params=params, timeout=60)
        response.raise_for_status()
        return response.json()


    # What was written about Bitcoin when the US spot ETFs were approved?
    page = archive(
        start_date="2024-01-10", end_date="2024-01-11", ticker="BTC", limit=5
    )
    print(f"{page['total']} articles, archive covers {page['archiveRange']}")
    for article in page["articles"]:
        print(f"{article['pub_date'][:10]} {article['source']}: {article['title']}")
    ```

=== "JavaScript"

    ```javascript
    const params = new URLSearchParams({
      start_date: "2024-01-10",
      end_date: "2024-01-11",
      ticker: "BTC",
      limit: "5",
    });
    const response = await fetch(`https://cryptocurrency.cv/api/archive?${params}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const page = await response.json();
    console.log(`${page.total} articles`);
    for (const article of page.articles) {
      console.log(`${article.pub_date.slice(0, 10)} ${article.source}: ${article.title}`);
    }
    ```

=== "cURL"

    ```bash
    # By ticker
    curl "https://cryptocurrency.cv/api/archive?start_date=2024-01-10&end_date=2024-01-11&ticker=BTC&limit=5"

    # By words
    curl "https://cryptocurrency.cv/api/archive?start_date=2022-11-01&end_date=2022-11-30&q=FTX&limit=5"

    # One source, positive articles only
    curl "https://cryptocurrency.cv/api/archive?start_date=2024-01-01&end_date=2024-01-31&source=coindesk&sentiment=positive"
    ```

### Response

```json
{
  "success": true,
  "count": 1,
  "total": 193,
  "pagination": { "limit": 1, "offset": 0, "hasMore": true },
  "archiveRange": { "earliest": "2017-09-23", "latest": "2025-12-03" },
  "window": { "start_date": "2024-01-10", "end_date": "2024-01-11" },
  "articles": [
    {
      "id": "78566d5c1d542a58",
      "title": "...",
      "link": "https://...",
      "pub_date": "2024-01-11T23:45:56.000Z",
      "source": "Odaily",
      "source_key": "odaily",
      "category": "bitcoin",
      "tickers": ["BTC", "USDT"],
      "tags": ["stablecoin"],
      "sentiment": { "score": 0, "label": "neutral", "confidence": 0.5 }
    }
  ]
}
```

Field names differ from `/api/news`: the date is `pub_date` and the source key is `source_key`. `link` is missing on some older articles. Many entries are Chinese-language newswire items; add `source=` to stay with one outlet.

### Fetch a whole period

```python
import requests

BASE_URL = "https://cryptocurrency.cv"


def archive_all(max_articles=1000, **params):
    offset = 0
    while offset < max_articles:
        response = requests.get(
            f"{BASE_URL}/api/archive",
            params={**params, "limit": 200, "offset": offset},
            timeout=60,
        )
        response.raise_for_status()
        data = response.json()
        yield from data["articles"]
        if not data["pagination"]["hasMore"]:
            break
        offset += 200


articles = list(
    archive_all(start_date="2024-01-10", end_date="2024-01-11", ticker="BTC")
)
print(f"{len(articles)} articles")
```

### Totals

`GET /api/archive?stats=true` returns `stats.total_articles`, `stats.first_article_date`, `stats.last_article_date`, and counts per source and per ticker.

```bash
curl -s "https://cryptocurrency.cv/api/archive?stats=true" | jq '.stats | {total_articles, first_article_date, last_article_date}'
```

---

## Export current data

| Parameter | Values |
|-----------|--------|
| `type` | `news` (default), `market`, `predictions`, `social` |
| `format` | `json` (default), `ndjson`, `csv`, `sqlite` (SQL statements) |
| `limit` | Rows, default 100 |
| `from`, `to` | ISO dates, for `type=news` |
| `download` | `true` returns the file itself. Otherwise the file is a string in the `data` field, next to an `export` summary |

=== "Python"

    ```python
    import csv
    import io

    import requests

    response = requests.get(
        "https://cryptocurrency.cv/api/export",
        params={"type": "news", "format": "csv", "limit": 50, "download": "true"},
        timeout=60,
    )
    response.raise_for_status()

    with open("crypto_news.csv", "w", encoding="utf-8") as file:
        file.write(response.text)

    rows = list(csv.DictReader(io.StringIO(response.text)))
    print(f"{len(rows)} rows, columns: {', '.join(rows[0])}")
    ```

=== "JavaScript"

    ```javascript
    import { writeFile } from "node:fs/promises";

    const params = new URLSearchParams({
      type: "market",
      format: "ndjson",
      limit: "50",
      download: "true",
    });
    const response = await fetch(`https://cryptocurrency.cv/api/export?${params}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    await writeFile("market.ndjson", await response.text());
    console.log(`${response.headers.get("X-Row-Count")} rows saved`);
    ```

=== "cURL"

    ```bash
    curl -o crypto_news.csv "https://cryptocurrency.cv/api/export?type=news&format=csv&limit=50&download=true"
    ```

The export covers current news, not the archive. To export past articles, page through `/api/archive` as shown above.

---

## Next steps

- [Search and filtering](search-filtering.md)
- [Analytics and research](analytics-research.md)
- [How the archive is built](../reference/archive.md)
