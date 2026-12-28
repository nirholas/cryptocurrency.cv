// Copyright 2024-2026 nirholas. All rights reserved.
// SPDX-License-Identifier: SEE LICENSE IN LICENSE
// https://github.com/nirholas/cryptocurrency.cv
//
// This file is part of free-crypto-news.
// Unauthorized copying, modification, or distribution is strictly prohibited.
// For licensing inquiries: nirholas@users.noreply.github.com

// A small client for the cryptocurrency.cv API and a short demo. Run: dotnet run

using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.ServerSentEvents;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace FreeCryptoNews;

public record Article(
    string Title,
    string Link,
    string Source,
    string Category,
    string PubDate,
    string TimeAgo,
    string? Description = null);

public record Topic([property: JsonPropertyName("topic")] string Name, int Count, string Sentiment);

public record Price(
    [property: JsonPropertyName("usd")] decimal Usd,
    [property: JsonPropertyName("usd_24h_change")] double? Change24h,
    [property: JsonPropertyName("usd_market_cap")] double? MarketCap);

public record FearGreed(int Value, string ValueClassification);

public record Signal(
    string Ticker,
    [property: JsonPropertyName("signal")] string Direction,
    double Confidence,
    string Timeframe,
    string Reasoning);

public record Party(string Address, string? OwnerType);

public record WhaleAlert(string Symbol, double Amount, double AmountUsd, Party From, Party To);

public record Answer(string Question, [property: JsonPropertyName("answer")] string Text);

/// <summary>
/// Every endpoint without its own method is reachable with GetAsync. The full list is at
/// https://cryptocurrency.cv/llms-full.txt
/// </summary>
public sealed class CryptoNewsClient : IDisposable
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly HttpClient _http;

    /// <param name="apiKey">Optional. Keys are sold at https://cryptocurrency.cv/keys</param>
    /// <param name="baseUrl">Your own server, if you run one.</param>
    public CryptoNewsClient(string? apiKey = null, string baseUrl = "https://cryptocurrency.cv")
    {
        _http = new HttpClient { BaseAddress = new Uri(baseUrl), Timeout = TimeSpan.FromSeconds(60) };
        if (!string.IsNullOrEmpty(apiKey)) _http.DefaultRequestHeaders.Add("X-API-Key", apiKey);
    }

    /// <summary>GET any endpoint, for example GetAsync&lt;JsonElement&gt;("/api/gas").</summary>
    public async Task<T> GetAsync<T>(string path, CancellationToken cancel = default)
    {
        using var response = await _http.GetAsync(path, cancel);
        if (!response.IsSuccessStatusCode)
        {
            var body = await response.Content.ReadAsStringAsync(cancel);
            throw new HttpRequestException($"{(int)response.StatusCode} {path}: {body}", null, response.StatusCode);
        }
        return (await response.Content.ReadFromJsonAsync<T>(Json, cancel))!;
    }

    private async Task<T> GetFieldAsync<T>(string path, string field) =>
        (await GetAsync<JsonElement>(path)).GetProperty(field).Deserialize<T>(Json)!;

    /// <summary>Latest articles. At most 3 without a key.</summary>
    public Task<Article[]> GetNewsAsync(int limit = 10, string? category = null) =>
        GetFieldAsync<Article[]>(
            $"/api/news?limit={limit}" + (category is null ? "" : $"&category={Uri.EscapeDataString(category)}"),
            "articles");

    public Task<Article[]> SearchAsync(string query, int limit = 10) =>
        GetFieldAsync<Article[]>($"/api/search?q={Uri.EscapeDataString(query)}&limit={limit}", "articles");

    public Task<Topic[]> GetTrendingAsync(int limit = 10, int hours = 24) =>
        GetFieldAsync<Topic[]>($"/api/trending?limit={limit}&hours={hours}", "trending");

    /// <summary>Prices by CoinGecko id, for example "bitcoin". At most 3 without a key.</summary>
    public Task<Dictionary<string, Price>> GetPricesAsync(params string[] coins) =>
        GetAsync<Dictionary<string, Price>>($"/api/prices?coins={string.Join(',', coins)}");

    public Task<FearGreed> GetFearGreedAsync() => GetFieldAsync<FearGreed>("/api/fear-greed?days=1", "current");

    /// <summary>Signals read from recent news. Not financial advice.</summary>
    public Task<Signal[]> GetSignalsAsync(int limit = 10) =>
        GetFieldAsync<Signal[]>($"/api/signals?limit={limit}", "signals");

    /// <summary>Large BTC and ETH transfers.</summary>
    public Task<WhaleAlert[]> GetWhaleAlertsAsync(long minUsd = 1_000_000, int limit = 20) =>
        GetFieldAsync<WhaleAlert[]>($"/api/whale-alerts?minValue={minUsd}&limit={limit}", "alerts");

    public Task<Answer> AskAsync(string question) =>
        GetAsync<Answer>($"/api/ask?q={Uri.EscapeDataString(question)}");

    /// <summary>
    /// New articles over Server-Sent Events. The server checks every 60 seconds and closes long
    /// connections, so call this again when it ends. There is no WebSocket endpoint.
    /// </summary>
    public async IAsyncEnumerable<Article> StreamNewsAsync(
        [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancel = default)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/sse");
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/event-stream"));
        using var response = await _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancel);
        response.EnsureSuccessStatusCode();
        await using var body = await response.Content.ReadAsStreamAsync(cancel);

        await foreach (var item in SseParser.Create(body).EnumerateAsync(cancel))
        {
            if (item.EventType is not ("news" or "breaking")) continue;
            using var data = JsonDocument.Parse(item.Data);
            foreach (var article in data.RootElement.GetProperty("articles").Deserialize<Article[]>(Json)!)
                yield return article;
        }
    }

    public void Dispose() => _http.Dispose();
}

public static class Program
{
    public static async Task Main(string[] args)
    {
        using var client = new CryptoNewsClient(
            Environment.GetEnvironmentVariable("CRYPTO_NEWS_API_KEY"),
            Environment.GetEnvironmentVariable("CRYPTO_NEWS_URL") ?? "https://cryptocurrency.cv");

        if (args is ["stream"])
        {
            await foreach (var article in client.StreamNewsAsync())
                Console.WriteLine($"{article.Source}: {article.Title}");
            return;
        }

        foreach (var article in await client.GetNewsAsync(3))
            Console.WriteLine($"{article.Source}: {article.Title}");

        var topics = await client.GetTrendingAsync(5);
        Console.WriteLine("Trending: " + string.Join(", ", topics.Select(t => $"{t.Name} ({t.Count})")));

        foreach (var (coin, price) in await client.GetPricesAsync("bitcoin", "ethereum"))
            Console.WriteLine($"{coin}: ${price.Usd} ({price.Change24h:F2}% in 24h)");

        var mood = await client.GetFearGreedAsync();
        Console.WriteLine($"Fear and Greed: {mood.Value} ({mood.ValueClassification})");

        foreach (var alert in await client.GetWhaleAlertsAsync(limit: 3))
            Console.WriteLine($"{alert.Amount:N0} {alert.Symbol} (${alert.AmountUsd:N0})");
    }
}
