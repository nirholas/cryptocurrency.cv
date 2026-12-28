# Analytics and research

What the news is about, how well sources cover it, and what regulators are doing.

| Route | Returns | Parameters |
|-------|---------|------------|
| `GET /api/narratives` | Themes in recent headlines | `limit` (headlines to read), `emerging=true` |
| `GET /api/regulatory` | Regulation news, tagged | `action`, `jurisdiction`, `agency`, `impact`, `days` (1-30), `limit`, `offset` |
| `GET /api/analytics/credibility` | Reliability score per source | `source`, `sortBy` (`score`, `accuracy`, `timeliness`) |
| `GET /api/analytics/anomalies` | Unusual publishing patterns | `hours` (1-168), `severity` (`high`, `medium`, `low`) |
| `GET /api/analytics/headlines` | Headlines that were edited after publication | `hours`, `changesOnly=true` |
| `GET /api/coverage-gap` | Topics that get little coverage | `period=24h` |
| `GET /api/analytics/news-onchain` | News next to on-chain events | `hours` |
| `GET /api/ai/research` | AI research report | `topic` (required) |

Without a key, each of these allows 20 requests an hour per IP (10 from a browser). See [Limits and keys](index.md#limits-and-keys).

---

## Narratives

=== "Python"

    ```python
    import requests

    response = requests.get(
        "https://cryptocurrency.cv/api/narratives", params={"limit": 50}, timeout=60
    )
    response.raise_for_status()
    data = response.json()

    for narrative in data["narratives"]:
        print(f"{narrative['name']}: strength {narrative['strength']}, {narrative['sentiment']}")
        for article in narrative["articles"][:2]:
            print(f"  {article['title']} ({article['source']})")
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/narratives?limit=50");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const { narratives, summary } = await response.json();
    console.log(`Strongest: ${summary.dominantNarrative}`);
    for (const { name, strength, sentiment } of narratives) console.log(name, strength, sentiment);
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/narratives?limit=50" | jq '.narratives[] | {name, strength, sentiment}'
    ```

---

## Regulation

`action` selects the view: `events` (single stories), `summary`, `jurisdictions`, `agencies` or `deadlines`.

```python
import requests

response = requests.get(
    "https://cryptocurrency.cv/api/regulatory",
    params={"action": "events", "jurisdiction": "us", "days": 14, "limit": 10},
    timeout=60,
)
response.raise_for_status()

for event in response.json()["data"]["events"]:
    print(f"{event['publishedAt'][:10]} [{event['impactLevel']}] {event['title']}")
    print(f"  {event['agency']}, {event['actionType']}: {event['sourceUrl']}")
```

```bash
curl -s "https://cryptocurrency.cv/api/regulatory?action=summary" \
  | jq '.data | {globalRiskLevel, activeEvents, recentEnforcements, hotJurisdictions}'
```

The tags are assigned from keywords in the headline and summary, so read the linked story before you rely on one.

---

## Source credibility

```python
import requests

response = requests.get(
    "https://cryptocurrency.cv/api/analytics/credibility",
    params={"sortBy": "score"},
    timeout=60,
)
response.raise_for_status()

for source in response.json()["sources"][:10]:
    metrics = source["metrics"]
    print(
        f"{source['source']}: {source['overallScore']}"
        f" (accuracy {metrics['accuracy']}, timeliness {metrics['timeliness']},"
        f" {source['articleCount']} articles)"
    )
```

With `source=coindesk` you get one entry in `source` instead of a list. The scores are computed from recent articles; treat one that rests on a few articles as weak.

---

## Anomalies and edited headlines

```python
import requests

BASE = "https://cryptocurrency.cv"

anomalies = requests.get(f"{BASE}/api/analytics/anomalies", params={"hours": 24}, timeout=60)
anomalies.raise_for_status()
for anomaly in anomalies.json()["anomalies"]:
    print(f"[{anomaly['severity']}] {anomaly['type']}: {anomaly['description']}")

headlines = requests.get(
    f"{BASE}/api/analytics/headlines", params={"hours": 24, "changesOnly": "true"}, timeout=60
)
headlines.raise_for_status()
for item in headlines.json()["tracked"]:
    print(f"{item['source']}\n  was: {item['originalTitle']}\n  now: {item['currentTitle']}")
```

Both routes compare what the server has seen since it started, so the lists can be short or empty.

---

## Coverage gaps

```bash
curl -s "https://cryptocurrency.cv/api/coverage-gap?period=24h" | jq '.data.gaps[] | {topic, severity, description}'
```

---

## Research report

```python
import requests

response = requests.get(
    "https://cryptocurrency.cv/api/ai/research",
    params={"topic": "ethereum"},
    timeout=90,
)
response.raise_for_status()
data = response.json()

if data["success"]:
    report = data["report"]
    print(report["executiveSummary"])
    thesis = report["investmentThesis"]
    print("Bull case:", thesis["bullCase"])
    print("Bear case:", thesis["bearCase"])
else:
    print(data["error"], data["availableTopics"])
```

Use a short topic such as `bitcoin`, `defi` or `layer2`. If no recent news matches, `success` is `false` and `availableTopics` lists topics that work. When no AI model was available the report is built from headlines and the response has `degradedReason`.

For your own research over past years, start from [the archive](archive-export.md).

---

## Next steps

- [Sentiment](ai-sentiment.md)
- [Social data](social-intelligence.md)
- [Archive and export](archive-export.md)
