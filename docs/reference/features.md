# Platform Features

> Blog, feeds, trending topics, original sources, browser notifications, the smart contract and widgets. Real-time delivery has its own page: [Real-time](../REALTIME.md).

## Blog

Posts are Markdown files in [`content/blog/`](https://github.com/nirholas/cryptocurrency.cv/tree/main/content/blog). Front matter sets the title, date, category and tags; adding a file adds a page at `/blog/<slug>`.

| Page | Shows |
|------|-------|
| [`/blog`](https://cryptocurrency.cv/blog) | All posts |
| `/blog/category/<category>` | Posts in one category; empty categories get no page |
| [`/blog/feed.xml`](https://cryptocurrency.cv/blog/feed.xml) | The blog as RSS |

## Feeds

```
https://cryptocurrency.cv/api/rss
https://cryptocurrency.cv/api/rss?feed=defi
https://cryptocurrency.cv/api/atom?feed=bitcoin
```

`/api/feeds` lists every value of `feed`. `/api/opml` exports the source feeds for a feed reader.

## Trending and labelled news

```bash
# Topics with mention counts and sentiment
curl "https://cryptocurrency.cv/api/trending?hours=24"

# News with topic and sentiment labels
curl "https://cryptocurrency.cv/api/analyze?topic=DeFi&sentiment=bullish"

# Articles per source, hour and category
curl "https://cryptocurrency.cv/api/stats"
```

## Original sources

`/api/origins` looks for where a story started: a regulator, a company, a person or another outlet.

```bash
curl "https://cryptocurrency.cv/api/origins?limit=20"
curl "https://cryptocurrency.cv/api/origins?source_type=government"
curl "https://cryptocurrency.cv/api/origins?q=SEC"
```

`source_type` is `official`, `press-release`, `social`, `blog`, `government`, `media` or `research`.

## Browser notifications

`GET /api/push` returns the public key for Web Push and `POST /api/push` stores a subscription. Both need VAPID keys on the server; without them `GET` answers 503.

```javascript
const { publicKey } = await fetch('/api/push').then((r) => r.json());

const registration = await navigator.serviceWorker.ready;
const subscription = await registration.pushManager.subscribe({
  userVisibleOnly: true,
  applicationServerKey: publicKey,
});

await fetch('/api/push', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ subscription, topics: ['bitcoin', 'breaking'] }),
});
```

Topics: `bitcoin`, `ethereum`, `defi`, `nft`, `regulation`, `exchange`, `altcoin`, `breaking`, `all`. `DELETE` with `{"endpoint": "..."}` removes a subscription.

## Status

- [`/status`](https://cryptocurrency.cv/status) shows the state of the site.
- `/api/health` returns `healthy` or `degraded`, with the checks behind it.
- `/api/sources/health` returns the last result of every feed.
- `/api/version` names the commit that is running.

## Smart contract

[`contracts/CryptoNewsOracle.sol`](https://github.com/nirholas/cryptocurrency.cv/blob/main/contracts/CryptoNewsOracle.sol) is an example contract that asks a Chainlink node for the sentiment data of `/api/oracle/chainlink`. We do not run a Chainlink node: you deploy the contract and set the oracle address and job yourself. See [Smart Contracts](../integrations/smart-contracts.md).

## Widgets

```html
<script src="https://cryptocurrency.cv/widget/embed.js" data-type="news" data-theme="dark" data-count="10"></script>
```

`data-type` is `ticker`, `news`, `coin`, `market`, `fear-greed` or `chart`. See [Embeddable Widgets](../integrations/widgets.md).
