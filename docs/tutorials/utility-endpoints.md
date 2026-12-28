# Utility endpoints

What the API is, what it covers, and whether it is healthy. None of these need a key.

| Route | Returns | Limit without a key |
|-------|---------|---------------------|
| `/api/health` | Health of the API, its cache and its feeds | Not limited per hour |
| `/api/version` | Running commit and build time | Not limited per hour |
| `/api/openapi.json` | OpenAPI 3.1 specification | Not limited per hour |
| `/api/docs` | The same as an interactive page | Not limited per hour |
| `/api/llms.txt`, `/api/llms-full.txt` | API reference for language models | Not limited per hour |
| `/api/sample` | 2 headlines and 2 coins, with prices of the plans | Not limited per hour |
| `/api/sources` | All news sources | 120 an hour |
| `/api/sources/health` | Which feeds answer | 120 an hour |
| `/api/news/categories` | News categories | 120 an hour |
| `/api/stats` | Article counts of the last 24 hours | 20 an hour |
| `/api/feeds` | Every RSS, Atom and JSON feed address | 20 an hour |

---

## Health and version

=== "cURL"

    ```bash
    curl -s https://cryptocurrency.cv/api/health | jq
    curl -s https://cryptocurrency.cv/api/health | jq -r .status
    curl -s https://cryptocurrency.cv/api/version | jq '{commit, builtAt}'
    ```

=== "Python"

    ```python
    import requests

    BASE = "https://cryptocurrency.cv"

    health = requests.get(f"{BASE}/api/health", timeout=15).json()
    print(f"{health['status']}, up for {health['uptime']}s")
    for name, check in health["checks"].items():
        print(f"  {name}: {check['status']} {check.get('message', '')}")

    feeds = health["checks"]["feeds"]
    print(f"{feeds.get('articleCount')} cached articles, newest {feeds.get('newestAgeMinutes')} minutes old")

    version = requests.get(f"{BASE}/api/version", timeout=15).json()
    print(version["commit"], version["builtAt"])
    ```

=== "JavaScript"

    ```javascript
    const health = await (await fetch("https://cryptocurrency.cv/api/health")).json();
    console.log(health.status);
    for (const [name, check] of Object.entries(health.checks)) {
      console.log(`  ${name}: ${check.status}`);
    }
    ```

`status` is `healthy`, `degraded` or `unhealthy`. For monitoring:

- `feeds` tells you whether news is flowing. It is `degraded` just after a start, before the cache is filled, and when the newest article is more than 3 hours old.
- `cache` is `healthy` without Redis. The in-memory cache is a normal setup.
- `commit` and `builtAt` in `/api/version` show which build is running. On a development server they are `unknown`.

---

## News sources

=== "Python"

    ```python
    from collections import Counter

    import requests

    response = requests.get("https://cryptocurrency.cv/api/sources", timeout=30)
    response.raise_for_status()
    data = response.json()

    print(f"{data['total']} sources")
    for category, count in Counter(s["category"] for s in data["sources"]).most_common(5):
        print(f"  {category}: {count}")
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/sources");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const { sources, total } = await response.json();
    console.log(`${total} sources`);
    for (const { key, name } of sources.slice(0, 5)) console.log(key, name);
    ```

=== "cURL"

    ```bash
    curl -s https://cryptocurrency.cv/api/sources | jq '[.sources[] | select(.category == "defi") | .name]'
    curl -s "https://cryptocurrency.cv/api/sources/health?summary=true" | jq
    ```

One entry looks like this:

```json
{
  "key": "coindesk",
  "name": "CoinDesk",
  "url": "https://www.coindesk.com/arc/outboundfeeds/rss/",
  "category": "general",
  "tier": "tier2",
  "contentType": "editorial",
  "enabled": true,
  "status": "active",
  "lastCheckedAt": "2026-12-28T06:36:09.087Z"
}
```

Use `key` as `source` on `/api/news`, for example `/api/news?source=coindesk`.

---

## Categories

=== "Python"

    ```python
    import requests

    response = requests.get("https://cryptocurrency.cv/api/news/categories", timeout=30)
    response.raise_for_status()

    for category in response.json()["categories"]:
        print(f"{category['id']}: {category['description']} ({category['sourceCount']} sources)")
    ```

=== "cURL"

    ```bash
    curl -s https://cryptocurrency.cv/api/news/categories | jq -r '.categories[].id'
    curl -s "https://cryptocurrency.cv/api/news?category=institutional&limit=3" | jq -r '.articles[].title'
    ```

---

## Statistics

=== "Python"

    ```python
    import requests

    response = requests.get("https://cryptocurrency.cv/api/stats", timeout=30)
    response.raise_for_status()
    stats = response.json()

    summary = stats["summary"]
    print(f"{summary['totalArticles']} articles in {summary['timeRange']}")
    for entry in stats["bySource"][:10]:
        print(f"  {entry['source']}: {entry['articleCount']}")
    ```

=== "cURL"

    ```bash
    curl -s https://cryptocurrency.cv/api/stats | jq '.summary'
    curl -s https://cryptocurrency.cv/api/stats | jq '.hourlyDistribution | max_by(.count)'
    ```

The response also has `byCategory`. The breakdowns are based on the most recent articles, the summary on the whole day.

---

## Feeds

`/api/feeds` lists the feed addresses, one set for each category.

```bash
curl -s https://cryptocurrency.cv/api/feeds | jq -r '.feeds[].rss'
curl -s "https://cryptocurrency.cv/api/rss?feed=defi&limit=20"
curl -s https://cryptocurrency.cv/feed.xml
curl -s https://cryptocurrency.cv/feed.json
```

`/api/rss` and `/api/atom` accept `feed` (a `slug` from the list) and `limit` up to 50. `/feed.xml` (RSS) and `/feed.json` (JSON Feed) carry 50 articles.

---

## Specification

=== "Python"

    ```python
    import requests

    spec = requests.get("https://cryptocurrency.cv/api/openapi.json", timeout=30).json()

    print(spec["info"]["title"], spec["info"]["version"])
    print(len(spec["paths"]), "paths")
    ```

=== "cURL"

    ```bash
    curl -s https://cryptocurrency.cv/api/openapi.json | jq -r '.paths | keys[]'
    curl -s https://cryptocurrency.cv/api/llms-full.txt
    ```

To browse it, open <https://cryptocurrency.cv/api/docs>.

---

## A monitoring script

Exits with an error code when the API is not healthy, so a scheduler can act on it.

```python
import sys

import requests

health = requests.get("https://cryptocurrency.cv/api/health", timeout=15).json()
for name, check in health["checks"].items():
    print(f"{name}: {check['status']}")
sys.exit(0 if health["status"] == "healthy" else 1)
```

---

## Next steps

- [News basics](news-basics.md)
- [API reference](../API.md)
- [News sources](../SOURCES.md)
