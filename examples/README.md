# Examples

Small programs that call the [cryptocurrency.cv](https://cryptocurrency.cv) API. Copy what you need.

The examples in the language folders read two environment variables:

| Variable | Use |
| -------- | --- |
| `CRYPTO_NEWS_API_KEY` | Optional [key](https://cryptocurrency.cv/keys) that raises the limits |
| `CRYPTO_NEWS_URL` | Your own server, for example `http://localhost:3000` |

Without a key an IP address gets 120 requests an hour on news, prices and market routes and 20 an hour on most others. `/api/news` returns at most 3 articles and `/api/prices` at most 3 coins.

## By language

| Folder | Contents | Run |
| ------ | -------- | --- |
| [python](python/) | One file per topic, async requests, and `crypto_news_sdk.py`, a client in one file | `pip install -r requirements.txt && python news.py` |
| [javascript](javascript/) | One file per topic for Node.js, no packages needed | `node news.js` |
| [typescript](typescript/) | A typed client in one file | `npm install && npm run build && npm start` |
| [react](react/README.md) | Components and a demo page | `npm install && npm run dev` |
| [go](go/client.go) | A client with the standard library only | `go run client.go` |
| [rust](rust/README.md) | Five programs that share a client | `cargo run --bin basic` |
| [csharp](csharp/README.md) | A client in one file | `dotnet run` |
| [kotlin](kotlin/README.md) | A client for the JVM and Android | `gradle run` |
| [swift](swift/README.md) | A client with Foundation only | `swift run` |
| [curl.sh](curl.sh), [curl/all-endpoints.sh](curl/all-endpoints.sh) | A short tour, and example requests in groups | `bash curl.sh` |

Run each command inside its folder.

## By task

| File | Does |
| ---- | ---- |
| [ai-analysis.py](ai-analysis.py) | Analyses an article and asks a question |
| [sentiment-analysis.py](sentiment-analysis.py) | News sentiment per coin, from the API or measured on your computer |
| [realtime-stream.js](realtime-stream.js) | New articles over Server-Sent Events |
| [websocket-client.js](websocket-client.js) | Client for `ws-server.js`, which you run yourself. The hosted API has no WebSocket |
| [x402-client.ts](x402-client.ts), [x402-client.py](x402-client.py), [x402-client.go](x402-client.go) | Pays for a request with x402. Payments are [switched off](../docs/X402.md) at the moment |

## AI agents and chat bots

| Path | Contents |
| ---- | -------- |
| [agents](agents/README.md) | Agents for research, alerts, digests and sentiment |
| [ai-platforms](ai-platforms/README.md) | Set-up for Claude, ChatGPT, Cursor and other AI tools |
| [langchain-tool.py](langchain-tool.py) | LangChain tools |
| [slack-bot.js](slack-bot.js), [discord-bot.js](discord-bot.js) | Chat bots in JavaScript |
| [telegram-bot.py](telegram-bot.py), [telegram-digest.py](telegram-digest.py) | Chat bots in Python |

## Quick start

```python
import requests

response = requests.get("https://cryptocurrency.cv/api/news", params={"limit": 3}, timeout=30)
response.raise_for_status()

for article in response.json()["articles"]:
    print(article["source"], article["title"], article["link"])
```

## More

- [Tutorials](../docs/tutorials/index.md)
- [API endpoints](../docs/reference/endpoints.md) and the [full reference](../docs/API.md)
- [SDKs](../sdk)
