# International news

Read crypto news from more than 70 outlets that publish in other languages, with optional English translation.

`GET /api/news/international`

| Parameter | Values |
|-----------|--------|
| `language` | `ko`, `zh`, `ja`, `es`, `pt`, `de`, `fr`, `ru`, `tr`, `it`, `nl`, `pl`, `id`, `vi`, `th`, `ar` or `all` (default) |
| `region` | `asia`, `europe`, `latam`, `mena`, `sea` or `all` (default) |
| `translate` | `true` adds English titles and descriptions |
| `limit` | 1-100, default 20 |
| `sources` | `true` returns the list of outlets instead of articles |

Without a key the route allows 120 requests an hour per IP.

---

## Fetch by language

=== "Python"

    ```python
    import requests

    BASE_URL = "https://cryptocurrency.cv"


    def international_news(**params):
        response = requests.get(
            f"{BASE_URL}/api/news/international", params=params, timeout=60
        )
        response.raise_for_status()
        return response.json()


    data = international_news(language="ko", translate="true", limit=5)
    for article in data["articles"]:
        print(article["title"])
        if "titleEnglish" in article:
            print(f"  {article['titleEnglish']}")
        print(f"  {article['source']} ({article['language']}, {article['region']})")
    ```

=== "JavaScript"

    ```javascript
    const params = new URLSearchParams({ language: "ko", translate: "true", limit: "5" });
    const response = await fetch(`https://cryptocurrency.cv/api/news/international?${params}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const { articles } = await response.json();
    for (const article of articles) {
      console.log(article.title);
      if (article.titleEnglish) console.log(`  ${article.titleEnglish}`);
      console.log(`  ${article.source} (${article.language}, ${article.region})`);
    }
    ```

=== "cURL"

    ```bash
    # Japanese news in Japanese
    curl "https://cryptocurrency.cv/api/news/international?language=ja&limit=10"

    # German news with English titles
    curl "https://cryptocurrency.cv/api/news/international?language=de&translate=true"

    # Everything from Latin America
    curl "https://cryptocurrency.cv/api/news/international?region=latam"
    ```

## Response

```json
{
  "articles": [
    {
      "id": "cointelegraphde-mw4an1",
      "title": "Das geschah heute in der Krypto-Welt",
      "titleEnglish": "What happened in crypto today",
      "description": "Sie möchten wissen, was heute passiert ist?",
      "descriptionEnglish": "Want to know what happened today?",
      "link": "https://cointelegraph.de/...",
      "source": "Cointelegraph Deutsch",
      "sourceKey": "cointelegraphde",
      "language": "de",
      "region": "europe",
      "category": "general",
      "pubDate": "2026-12-28T06:00:00.000Z",
      "timeAgo": "18m ago"
    }
  ],
  "meta": {
    "total": 65,
    "languages": ["de"],
    "regions": ["europe"],
    "translationEnabled": true,
    "translationAvailable": true,
    "translated": true
  }
}
```

`titleEnglish` and `descriptionEnglish` appear only with `translate=true`. When the translation service does not answer, the articles come back untranslated, so treat both fields as optional.

---

## List the outlets

```python
from collections import Counter

import requests

response = requests.get(
    "https://cryptocurrency.cv/api/news/international",
    params={"sources": "true"},
    timeout=60,
)
response.raise_for_status()
data = response.json()

print(f"{len(data['sources'])} outlets")
for language, count in Counter(s["language"] for s in data["sources"]).most_common():
    print(f"  {language}: {count}")
print("Regions:", ", ".join(data["availableRegions"]))
```

---

## Translate the main feed instead

`/api/news`, `/api/bitcoin`, `/api/defi`, `/api/breaking` and `/api/search` take `lang`, which translates titles and descriptions from the main feed into that language:

```bash
curl "https://cryptocurrency.cv/api/news?lang=es"
curl "https://cryptocurrency.cv/api/breaking?lang=ja"
```

Every news response lists the accepted codes in `availableLanguages`. `lang` in the response is `en` when no translation was available.

---

## Next steps

- [News basics](news-basics.md)
- [Search and filtering](search-filtering.md)
- [International sources](../reference/international-sources.md)
