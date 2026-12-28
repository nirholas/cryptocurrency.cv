# Real-time streams

Server-Sent Events (SSE) push news, prices and alerts over one open HTTP connection. Browsers support SSE natively with `EventSource`.

| Route | Sends | Parameters |
|-------|-------|------------|
| `GET /api/sse` | New articles and breaking news | `categories` (comma-separated), `sources` (one source key), `breaking=false` to skip breaking news |
| `GET /api/news/stream` | New articles | `categories`, `limit` |
| `GET /api/prices/stream` | Prices, about every 5 seconds | `symbols` (comma-separated coin ids) |
| `GET /api/alerts/stream` | Events from [alert rules](user-alerts.md) | `user_id` |

No key is needed. `/api/sse` does not count against the hourly limit; opening one of the other streams counts as one request.

---

## News events

`/api/sse` checks for new articles once a minute and sends these events:

| Event | Data |
|-------|------|
| `connected` | Sent once, when the stream opens |
| `news` | `{type, articles, timestamp}` with up to 5 new articles |
| `breaking` | Breaking news |
| `heartbeat` | Keeps the connection open |
| `error` | The server could not fetch news. The stream stays open |
| `close` | The server ends the stream after a time limit. Reconnect |

When the server has too many open streams it answers `503` with the code `SSE_CAPACITY`. Wait and try again.

### In the browser

```html
<ul id="news"></ul>
<script>
  const list = document.getElementById("news");
  const stream = new EventSource("https://cryptocurrency.cv/api/sse?categories=bitcoin,defi");

  stream.addEventListener("news", (event) => {
    for (const article of JSON.parse(event.data).articles) {
      const item = document.createElement("li");
      item.textContent = `${article.title} (${article.source})`;
      list.prepend(item);
    }
  });
</script>
```

`EventSource` reconnects by itself, also after a `close` event.

### In Python

Install the one dependency with `pip install requests`.

```python
import json
import time

import requests


def read_events(url, params=None):
    """Yield (event name, data) pairs from one SSE connection."""
    with requests.get(url, params=params, stream=True, timeout=(10, 120)) as response:
        response.raise_for_status()
        response.encoding = "utf-8"
        name, data = "message", []
        for line in response.iter_lines(decode_unicode=True):
            if line.startswith("event:"):
                name = line[6:].strip()
            elif line.startswith("data:"):
                data.append(line[5:].strip())
            elif not line and data:
                yield name, json.loads("\n".join(data))
                name, data = "message", []


while True:
    try:
        for name, data in read_events("https://cryptocurrency.cv/api/sse"):
            if name == "news":
                for article in data["articles"]:
                    print(f"{article['title']} ({article['source']})")
    except requests.RequestException as error:
        print("Connection lost:", error)
    time.sleep(5)
```

### In Node.js

Node 18 or later, no packages.

```javascript
async function* readEvents(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop();
    for (const block of blocks) {
      const lines = block.split("\n");
      const name = lines.find((line) => line.startsWith("event:"))?.slice(6).trim() ?? "message";
      const data = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5)).join("\n");
      if (data) yield { name, data: JSON.parse(data) };
    }
  }
}

while (true) {
  try {
    for await (const { name, data } of readEvents("https://cryptocurrency.cv/api/sse")) {
      if (name !== "news") continue;
      for (const article of data.articles) console.log(`${article.title} (${article.source})`);
    }
  } catch (error) {
    console.error("Connection lost:", error.message);
  }
  await new Promise((resolve) => setTimeout(resolve, 5000));
}
```

### With cURL

```bash
curl -N "https://cryptocurrency.cv/api/sse?categories=bitcoin"
```

---

## Live prices

```javascript
// In the browser
const prices = new EventSource(
  "https://cryptocurrency.cv/api/prices/stream?symbols=bitcoin,ethereum",
);
prices.addEventListener("price", (event) => {
  for (const { symbol, price, change24h } of JSON.parse(event.data)) {
    console.log(symbol, price, change24h);
  }
});
```

In Python, reuse `read_events` from above:

```python
params = {"symbols": "bitcoin,ethereum"}
for name, data in read_events("https://cryptocurrency.cv/api/prices/stream", params):
    if name == "price":
        for quote in data:
            print(quote["symbol"], quote["price"], quote["change24h"])
```

---

## WebSocket

The hosted API has no WebSocket endpoint. If you host the app yourself you can run the WebSocket server in the repository; see [WebSocket server](../WEBSOCKET.md).

---

## Next steps

- [Alert rules](user-alerts.md)
- [News basics](news-basics.md)
