# Kotlin Example

A client in one file, [`CryptoNews.kt`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/kotlin/CryptoNews.kt), with a short demo. It uses only `HttpURLConnection` and kotlinx.serialization, so it works on the JVM and on Android. It needs Gradle and JDK 17 or newer.

## Run

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/examples/kotlin
gradle run                 # headlines, prices, Fear & Greed, large transfers
gradle run --args=stream   # new articles as they arrive
```

| Variable | Use |
| -------- | --- |
| `CRYPTO_NEWS_API_KEY` | Your key. Without one, `/api/news` returns at most 3 articles and `/api/prices` 3 coins |
| `CRYPTO_NEWS_URL` | Your own server, for example `http://localhost:3000` |

## Use the client

```kotlin
val client = CryptoNewsClient()

client.news(limit = 3, category = "bitcoin").forEach { println("${it.source}: ${it.title}") }

println(client.prices("bitcoin", "ethereum")["bitcoin"]?.usd)

val mood = client.fearGreed()
println("${mood.value} ${mood.valueClassification}")

// Any other route
val gas = client.get("/api/gas")
```

| Method | Route |
| ------ | ----- |
| `news` | `/api/news` |
| `search` | `/api/search` |
| `trending` | `/api/trending` |
| `prices` | `/api/prices` |
| `fearGreed` | `/api/fear-greed` |
| `signals` | `/api/signals` |
| `whaleAlerts` | `/api/whale-alerts` |
| `ask` | `/api/ask` |
| `streamNews` | `/api/sse` |

`streamNews` reads the event stream. The server looks for new articles every 60 seconds and closes long connections, so call it again when it returns. There is no hosted WebSocket.

## Other routes and limits

The client covers the most used routes. For any other, use its general `get` method with a path from the [endpoint list](../reference/endpoints.md).

Without a key an IP address gets 120 requests an hour on news, prices, signals and trending topics, and 20 an hour on search, transfers and questions. Keys: https://cryptocurrency.cv/keys. A failed request throws `IOException`.

Calls block. On Android run them in `withContext(Dispatchers.IO)`. Do not put a key in an app you give to others: call the API from your own server instead.

Other languages: [Examples](index.md) and [SDKs](../sdks/index.md).
