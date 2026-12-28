# C# Example

A client in one file, [`Program.cs`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/csharp/Program.cs), with a short demo. It needs the .NET 8 SDK.

## Run

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/examples/csharp
dotnet run          # headlines, prices, Fear & Greed, large transfers
dotnet run stream   # new articles as they arrive
```

| Variable | Use |
| -------- | --- |
| `CRYPTO_NEWS_API_KEY` | Your key. Without one, `/api/news` returns at most 3 articles and `/api/prices` 3 coins |
| `CRYPTO_NEWS_URL` | Your own server, for example `http://localhost:3000` |

## Use the client

```csharp
using var client = new CryptoNewsClient();

foreach (var article in await client.GetNewsAsync(limit: 3, category: "bitcoin"))
    Console.WriteLine($"{article.Source}: {article.Title}");

var prices = await client.GetPricesAsync("bitcoin", "ethereum");
Console.WriteLine(prices["bitcoin"].Usd);

var mood = await client.GetFearGreedAsync();
Console.WriteLine($"{mood.Value} {mood.ValueClassification}");

// Any other route
var gas = await client.GetAsync<JsonElement>("/api/gas");
```

| Method | Route |
| ------ | ----- |
| `GetNewsAsync` | `/api/news` |
| `SearchAsync` | `/api/search` |
| `GetTrendingAsync` | `/api/trending` |
| `GetPricesAsync` | `/api/prices` |
| `GetFearGreedAsync` | `/api/fear-greed` |
| `GetSignalsAsync` | `/api/signals` |
| `GetWhaleAlertsAsync` | `/api/whale-alerts` |
| `AskAsync` | `/api/ask` |
| `StreamNewsAsync` | `/api/sse` |

`StreamNewsAsync` reads the event stream. The server looks for new articles every 60 seconds and closes long connections, so call it again when it returns. There is no hosted WebSocket.

## Other routes and limits

The client covers the most used routes. For any other, use its general `GetAsync` method with a path from the [endpoint list](../reference/endpoints.md).

Without a key an IP address gets 120 requests an hour on news, prices, signals and trending topics, and 20 an hour on search, transfers and questions. Keys: https://cryptocurrency.cv/keys. A failed request throws `HttpRequestException` with the status code.

Other languages: [Examples](index.md) and [SDKs](../sdks/index.md).
