# AI features

Digests, summaries, answers and debates written from current crypto news.

| Route | Returns | Parameters or body |
|-------|---------|--------------------|
| `GET /api/digest` | The main stories of the last hours | `period` (`6h`, `12h`, `24h`), `format` (`full`, `brief`, `newsletter`, `ai-digest`, `html`) |
| `GET /api/ai/brief` | Market brief for one day | `date` (`YYYY-MM-DD`), `format` (`full`, `summary`) |
| `GET /api/summarize` | Summaries of the latest articles | `limit`, `source`, `style` (`brief`, `detailed`, `bullet`) |
| `GET /api/ask` | Answer to a question, with sources | `q` (required), `stream=true` |
| `POST /api/ai/debate` | Bull and bear case | `topic`, or `article` with `title` and `content` |
| `POST /api/ai/counter` | Counter-arguments to a claim | `claim` (required), `context` |
| `POST /api/ai` | One analysis of a text you send | `action`, `content`, `title`, `options` |

Without a key, each of these allows 20 requests an hour per IP (10 from a browser). A key raises that limit; see [Limits and keys](index.md#limits-and-keys).

!!! note "When no AI model answers"
    The digest, brief, summary and question routes then build a simpler answer from the headlines themselves, and say so with `degradedReason`. The debate, counter and `/api/ai` routes answer `503` or `500` instead. Check for both.

---

## Daily digest

=== "Python"

    ```python
    import requests

    response = requests.get(
        "https://cryptocurrency.cv/api/digest",
        params={"period": "24h", "format": "full"},
        timeout=90,
    )
    response.raise_for_status()
    data = response.json()

    digest = data["digest"]
    print(digest["headline"])
    print(digest["tldr"])
    print(f"Market: {digest['marketSentiment']['overall']}")
    for section in digest["sections"]:
        print(f"\n{section['title']}\n{section['summary']}")
    print("\nMust read:")
    for story in digest["mustRead"]:
        print(f"  {story['title']} ({story['source']})")
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/digest?period=24h&format=brief");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const { digest, meta } = await response.json();
    console.log(digest.headline);
    console.log(digest.tldr);
    for (const { symbol, mentions } of digest.tickers) {
      console.log(`  ${symbol}: ${mentions} mentions`);
    }
    console.log(`${meta.articlesAnalyzed} articles read`);
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/digest?period=12h&format=brief" | jq '.digest | {headline, tldr}'
    ```

`format=brief` leaves `sections` empty, `format=html` returns a finished email page, and `format=ai-digest` returns stories grouped by topic as `{date, sections}`.

---

## Market brief

```python
import requests

response = requests.get(
    "https://cryptocurrency.cv/api/ai/brief", params={"format": "summary"}, timeout=90
)
response.raise_for_status()
brief = response.json()["brief"]

print(brief["date"])
print(brief["executiveSummary"])

overview = brief["marketOverview"]
print(f"Sentiment: {overview['sentiment']}, BTC trend: {overview['btcTrend']}")
for story in brief["topStories"]:
    print(f"  [{story['impact']}] {story['headline']}")
for risk in brief["riskAlerts"]:
    print(f"  Risk: {risk}")
```

---

## Article summaries

`/api/summarize` summarizes the latest articles, optionally from one source.

```python
import requests

response = requests.get(
    "https://cryptocurrency.cv/api/summarize",
    params={"limit": 3, "source": "coindesk", "style": "brief"},
    timeout=90,
)
response.raise_for_status()

for item in response.json()["summaries"]:
    print(item["title"])
    print(f"  {item['summary']}")
    print(f"  {item['sentiment']} {' '.join(item['tickers'])}")
```

To summarize one article by its address, use [`/api/article?url=...`](article-extraction.md#read-one-article). To summarize your own text, use `POST /api/ai` below.

---

## Ask a question

=== "Python"

    ```python
    import requests

    response = requests.get(
        "https://cryptocurrency.cv/api/ask",
        params={"q": "What happened to Bitcoin this week?"},
        timeout=90,
    )
    response.raise_for_status()
    data = response.json()

    print(data["answer"])
    print("\nSources:")
    for source in data["citations"]:
        print(f"  {source['title']} ({source['source']})\n  {source['link']}")
    ```

=== "JavaScript"

    ```javascript
    const params = new URLSearchParams({ q: "What happened to Bitcoin this week?" });
    const response = await fetch(`https://cryptocurrency.cv/api/ask?${params}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const { answer, citations } = await response.json();
    console.log(answer);
    for (const { title, link } of citations) console.log(`  ${title}\n  ${link}`);
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/ask?q=What%20happened%20to%20Bitcoin%20this%20week%3F" | jq -r '.answer'
    ```

Answers come from recent news only. For questions about past years, see [the archive](archive-export.md).

---

## Bull and bear debate

=== "Python"

    ```python
    import requests

    response = requests.post(
        "https://cryptocurrency.cv/api/ai/debate",
        json={"topic": "Bitcoin will reach a new high in 2027"},
        timeout=90,
    )
    if response.ok:
        debate = response.json()["debate"]
        for side in ("bullCase", "bearCase"):
            print(f"{side}: {debate[side]['thesis']}")
            for argument in debate[side]["arguments"]:
                print(f"  {argument}")
        print("Watch:", "; ".join(debate["neutralAnalysis"]["whatToWatch"]))
    else:
        print(response.status_code, response.json()["error"])
    ```

=== "cURL"

    ```bash
    curl -s -X POST "https://cryptocurrency.cv/api/ai/debate" \
      -H "Content-Type: application/json" \
      -d '{"topic": "Bitcoin will reach a new high in 2027"}' \
      | jq '.debate | {bull: .bullCase.thesis, bear: .bearCase.thesis}'
    ```

To debate an article instead of a topic, send `{"article": {"title": "...", "content": "..."}}`.

## Counter-arguments

```python
import requests

response = requests.post(
    "https://cryptocurrency.cv/api/ai/counter",
    json={"claim": "Bitcoin will replace the US dollar by 2030"},
    timeout=90,
)
if response.ok:
    counter = response.json()["counter"]
    for item in counter["counterArguments"]:
        print(f"[{item['strength']}] {item['argument']}")
    print("Main weakness:", counter["overallAssessment"]["mainVulnerability"])
else:
    print(response.status_code, response.json()["error"])
```

---

## Analyze your own text

`POST /api/ai` runs one `action` on `content`:

| `action` | What `result` contains |
|----------|------------------------|
| `summarize` | A summary. `options.length` is `short`, `medium` or `long` |
| `sentiment` | `sentiment`, `confidence`, `reasoning`, `marketImpact`, `affectedAssets` |
| `facts` | `keyPoints`, `entities`, `numbers`, `dates` |
| `factcheck` | `claims`, `overallCredibility`, `warnings` |
| `questions` | Follow-up questions |
| `categorize` | Category and tags |
| `translate` | A translation. `options.targetLanguage` is required |

```python
import requests


def analyze(action, content, title="", **options):
    response = requests.post(
        "https://cryptocurrency.cv/api/ai",
        json={"action": action, "title": title, "content": content, "options": options},
        timeout=90,
    )
    if not response.ok:
        return f"{response.status_code}: {response.json()['error']}"
    return response.json()["result"]


text = "US spot Bitcoin funds took in more money this week than in any week before."
print(analyze("sentiment", text, title="ETF inflows hit a record"))
print(analyze("translate", text, targetLanguage="Spanish"))
```

`GET /api/ai` lists the actions and says in `configured` whether an AI provider is set up.

---

## Next steps

- [Sentiment](ai-sentiment.md)
- [Analytics and research](analytics-research.md)
- [All AI routes](../AI-FEATURES.md)
