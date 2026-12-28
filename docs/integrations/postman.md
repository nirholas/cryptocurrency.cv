# Postman Collection

Explore the Free Crypto News API in Postman with ready-made requests.

## Import

1. In Postman, click **Import**.
2. Paste this URL:

    ```
    https://raw.githubusercontent.com/nirholas/cryptocurrency.cv/main/postman/Free_Crypto_News_API.postman_collection.json
    ```

Or download the file and drag it into the import window:

```bash
curl -O https://raw.githubusercontent.com/nirholas/cryptocurrency.cv/main/postman/Free_Crypto_News_API.postman_collection.json
```

## What is inside

| Folder | Covers |
|--------|--------|
| News | Latest, search, breaking, trending, categories, tags, sources, archive |
| Markets | Coins, prices, OHLC, Fear & Greed, global data, gainers and losers, exchanges |
| DeFi | TVL, yields, DEX volumes, bridges, stablecoins |
| Blockchain | Bitcoin network, Ethereum gas, layer 2, Solana, NFTs, airdrops, token unlocks |
| Social | Social and market sentiment, influencers, narratives, events |
| Trading | Arbitrage, signals, funding, options, liquidations, whale alerts, order books |
| Tools | AI answers and briefs, fact checks, entities, regulation, macro, glossary |
| Feeds | RSS, Atom, OPML, export, OpenAPI, health |

## Variables

Both are collection variables. Select the collection and open **Variables** to change them.

| Variable | Default | Use |
|----------|---------|-----|
| `baseUrl` | `https://cryptocurrency.cv` | Change it to test your own deployment, for example `http://localhost:3000` |
| `apiKey` | empty | Your API key. It is sent with every request as the `X-API-Key` header |

Most requests work without a key. The anonymous limits are 120 requests an hour per IP on the free-tier routes and 20 on the others, and `/api/news` returns at most 3 articles. See the [free tier](../X402.md#free-tier-no-payment-required) and [pricing](https://cryptocurrency.cv/pricing).

## Requests worth knowing

The API skips query parameters it does not know, so a misspelled name gives you unfiltered results instead of an error.

```http
GET {{baseUrl}}/api/news?limit=10&category=bitcoin
GET {{baseUrl}}/api/search?q=ethereum%20upgrade&limit=10
GET {{baseUrl}}/api/trending?limit=10&hours=24
GET {{baseUrl}}/api/news/international?language=ko&limit=10
GET {{baseUrl}}/api/prices?coins=bitcoin,ethereum
GET {{baseUrl}}/api/ohlc?coinId=bitcoin&days=7
GET {{baseUrl}}/api/sentiment?asset=BTC
GET {{baseUrl}}/api/signals?ticker=BTC
GET {{baseUrl}}/api/arbitrage?minSpread=0.5&limit=10
GET {{baseUrl}}/api/options?underlying=BTC
GET {{baseUrl}}/api/whale-alerts?minValue=5000000&blockchain=ethereum
GET {{baseUrl}}/api/archive?start_date=2025-01-01&end_date=2025-01-31&ticker=BTC
GET {{baseUrl}}/api/digest?period=24h
GET {{baseUrl}}/api/defi/summary
GET {{baseUrl}}/api/defi/yields?stable=true&limit=10
GET {{baseUrl}}/api/ask?q=What%20is%20happening%20with%20Bitcoin
```

In the collection, unticked parameters are optional ones you can switch on.

`/api/defi` returns DeFi news. Total value locked is in `/api/defi/summary`.

A news response looks like this:

```json
{
  "articles": [
    {
      "title": "Example headline",
      "link": "https://example.com/story",
      "description": "First lines of the story",
      "pubDate": "2026-12-28T09:30:00.000Z",
      "source": "CoinDesk",
      "sourceKey": "coindesk",
      "category": "general",
      "timeAgo": "12m ago"
    }
  ],
  "totalCount": 1,
  "fetchedAt": "2026-12-28T09:42:00.000Z"
}
```

`description` can be missing. Use `link` to identify an article; news articles have no `id`.

## Tests

One collection-level script checks every response for status 200, a response time under ten seconds and a `Content-Type`. To check the body as well, add this under **Scripts > Post-response** of a news request:

```javascript
pm.test("Articles have a title, link and source", function () {
    const { articles } = pm.response.json();
    pm.expect(articles).to.be.an("array");
    articles.forEach(function (article) {
        pm.expect(article).to.include.keys("title", "link", "source");
    });
});
```

## Running it with Newman

```bash
npm install -g newman
newman run Free_Crypto_News_API.postman_collection.json --folder Feeds
```

Run one folder at a time. The whole collection is larger than an hour's anonymous allowance, and repeated `429` answers block your IP for an hour. Against your own deployment, override the base URL:

```bash
newman run Free_Crypto_News_API.postman_collection.json --env-var "baseUrl=http://localhost:3000"
```

In GitHub Actions, from a checkout of the repository:

```yaml
- name: Check the API
  run: npx newman run postman/Free_Crypto_News_API.postman_collection.json --folder Feeds
```

## Troubleshooting

- **401 or 402:** the route needs a key or an [x402](../X402.md) payment. The body states the price.
- **429:** wait for the number of seconds in the `Retry-After` header.
- **Anything else:** check that `baseUrl` has no trailing slash, then try `GET {{baseUrl}}/api/health`.

## Related

- [Collection file](https://github.com/nirholas/cryptocurrency.cv/blob/main/postman/Free_Crypto_News_API.postman_collection.json)
- [API Reference](../API.md)
