# Historical Archive

> 662,047 crypto news articles from September 2017 onward, through one endpoint: `GET /api/archive`.

The first 662,047 articles were imported from two collections: CryptoPanic (346,031, mostly English) and Odaily (316,016, Chinese). Every answer states the dates the archive covers in `archiveRange`.

```bash
# One month
curl "https://cryptocurrency.cv/api/archive?start_date=2024-01-01&end_date=2024-01-31"

# One coin
curl "https://cryptocurrency.cv/api/archive?start_date=2024-01-01&end_date=2024-01-31&ticker=BTC&limit=100"

# Words in the text
curl "https://cryptocurrency.cv/api/archive?start_date=2024-01-01&end_date=2024-01-31&q=bitcoin%20etf"
```

Without a key the archive allows 120 requests an hour per IP.

## Parameters

| Parameter | Example | Description |
| --------- | ------- | ----------- |
| `start_date`, `end_date` | `2025-01-01` | First and last day. When one is missing, a 30-day window is used, so set both |
| `ticker` | `BTC` | Ticker found in the article |
| `q` | `bitcoin etf` | Text search |
| `source` | `coindesk` | Source |
| `sentiment` | `positive` | `positive`, `negative` or `neutral` |
| `tags` | `institutional,price` | Comma-separated tags |
| `lang` | `es` | Translate the results |
| `format` | `minimal` | `full` (default), `simple` (the fields of `/api/news`) or `minimal` |
| `limit` | `100` | 1 to 200, default 50 |
| `offset` | `200` | Results to skip, for paging |

Four parameters return something other than articles:

| Request | Returns |
| ------- | ------- |
| `?stats=true` | Totals, dates and counts by source |
| `?index=true&type=by-date` | An index: `by-date`, `by-source` or `by-ticker` |
| `?trending=true&hours=24` | Most mentioned tickers in the last 1 to 72 hours |
| `?market=2026-01` | Prices and Fear & Greed values saved during a month |

`GET /api/archive/status` reports the size and health of the archive.

## Paging through a month

```python
import requests

URL = "https://cryptocurrency.cv/api/archive"
params = {"start_date": "2024-01-01", "end_date": "2024-01-31", "ticker": "BTC", "limit": 200, "offset": 0}
articles = []

while True:
    response = requests.get(URL, params=params, timeout=30)
    response.raise_for_status()
    page = response.json()["articles"]
    articles += page
    if len(page) < params["limit"]:
        break
    params["offset"] += params["limit"]

print(len(articles))
```

## Article fields

```json
{
  "id": "a1b2c3d4e5f6g7h8",
  "schema_version": "2.0.0",
  "title": "...",
  "link": "https://...",
  "canonical_link": "https://...",
  "description": "...",
  "source": "CoinTelegraph",
  "source_key": "cointelegraph",
  "category": "bitcoin",
  "pub_date": "2026-01-08T18:05:00.000Z",
  "first_seen": "2026-01-08T18:10:00.000Z",
  "last_seen": "2026-01-08T23:05:00.000Z",
  "fetch_count": 5,
  "tickers": ["BTC"],
  "entities": { "people": [], "companies": ["BlackRock"], "protocols": ["Bitcoin"] },
  "tags": ["institutional", "price"],
  "sentiment": { "score": 0.65, "label": "positive", "confidence": 0.85 },
  "market_context": { "btc_price": 94500, "eth_price": 3200, "fear_greed_index": 65 },
  "content_hash": "h8g7f6e5d4c3b2a1",
  "meta": { "word_count": 23, "has_numbers": true, "is_breaking": false, "is_opinion": false }
}
```

`pub_date` and `market_context` can be `null`. Many imported articles have no recorded source; those with a link are attributed to its site.

## Storage

The published archive is a set of files on the `archive-data` branch of the repository:

```
articles/2024-01.jsonl      one article per line, one file per month
market/2026-01.jsonl        prices and Fear & Greed
snapshots/2026/01/11/08.json  what was trending in an hour
indexes/by-date.json        by-source.json, by-ticker.json
meta/stats.json             totals
```

The site can read it from another address (`ARCHIVE_BASE_URL`), or from Postgres when `DATABASE_URL` is set. It also saves the articles it collects on the server (`ARTICLE_STORE_DIR`). To collect your own copy, see the scripts in [`scripts/archive/`](https://github.com/nirholas/cryptocurrency.cv/tree/main/scripts/archive).

Tutorial: [Archive and export](../tutorials/archive-export.md).
