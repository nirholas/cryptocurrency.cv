// Copyright 2024-2026 nirholas. All rights reserved.
// SPDX-License-Identifier: SEE LICENSE IN LICENSE
// https://github.com/nirholas/cryptocurrency.cv
//
// This file is part of free-crypto-news.
// Unauthorized copying, modification, or distribution is strictly prohibited.
// For licensing inquiries: nirholas@users.noreply.github.com

// A small client for the cryptocurrency.cv API and a short demo. Run: swift run
//
// To use it in an app, copy this file and delete the Demo struct at the end.

import Foundation

struct Article: Decodable, Identifiable {
    var id: String { link }
    let title: String
    let link: String
    let source: String
    let timeAgo: String
    let pubDate: String?
    let category: String?
    let description: String?
}

struct Topic: Decodable {
    let topic: String
    let count: Int
    let sentiment: String
}

struct Price: Decodable {
    let usd: Double
    let change24h: Double?
    let marketCap: Double?

    enum CodingKeys: String, CodingKey {
        case usd
        case change24h = "usd_24h_change"
        case marketCap = "usd_market_cap"
    }
}

struct FearGreed: Decodable {
    let value: Int
    let valueClassification: String
}

struct Signal: Decodable {
    let ticker: String
    let signal: String
    let confidence: Double
    let timeframe: String
    let reasoning: String
}

struct WhaleAlert: Decodable {
    let symbol: String
    let amount: Double
    let amountUsd: Double
}

struct Answer: Decodable {
    let question: String
    let answer: String
}

struct APIError: LocalizedError {
    let status: Int
    let body: String
    var errorDescription: String? { "\(status): \(body)" }
}

struct CryptoNewsClient {
    let baseURL: URL
    let apiKey: String?

    /// apiKey is optional. Keys are sold at https://cryptocurrency.cv/keys
    /// Do not ship a key inside an app: call the API from your own server instead.
    init(apiKey: String? = nil, baseURL: URL = URL(string: "https://cryptocurrency.cv")!) {
        self.apiKey = apiKey
        self.baseURL = baseURL
    }

    /// GET any endpoint. The full list is at https://cryptocurrency.cv/llms-full.txt
    func get<T: Decodable>(_ path: String, _ params: [String: String] = [:]) async throws -> T {
        let (data, response) = try await URLSession.shared.data(for: request(path, params))
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            throw APIError(status: status, body: String(decoding: data, as: UTF8.self))
        }
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func request(_ path: String, _ params: [String: String]) -> URLRequest {
        var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false)!
        components.path = path
        if !params.isEmpty {
            components.queryItems = params.map { URLQueryItem(name: $0.key, value: $0.value) }
        }
        var request = URLRequest(url: components.url!)
        if let apiKey { request.setValue(apiKey, forHTTPHeaderField: "X-API-Key") }
        return request
    }

    private struct Articles: Decodable { let articles: [Article] }

    /// Latest articles. At most 3 without a key.
    func news(limit: Int = 10, category: String? = nil) async throws -> [Article] {
        var params = ["limit": String(limit)]
        params["category"] = category
        let result: Articles = try await get("/api/news", params)
        return result.articles
    }

    func search(_ query: String, limit: Int = 10) async throws -> [Article] {
        let result: Articles = try await get("/api/search", ["q": query, "limit": String(limit)])
        return result.articles
    }

    func trending(limit: Int = 10, hours: Int = 24) async throws -> [Topic] {
        struct Result: Decodable { let trending: [Topic] }
        let result: Result = try await get(
            "/api/trending", ["limit": String(limit), "hours": String(hours)])
        return result.trending
    }

    /// Prices by CoinGecko id, for example "bitcoin". At most 3 without a key.
    func prices(_ coins: String...) async throws -> [String: Price] {
        try await get("/api/prices", ["coins": coins.joined(separator: ",")])
    }

    func fearGreed() async throws -> FearGreed {
        struct Result: Decodable { let current: FearGreed }
        let result: Result = try await get("/api/fear-greed", ["days": "1"])
        return result.current
    }

    /// Signals read from recent news. Not financial advice.
    func signals(limit: Int = 10) async throws -> [Signal] {
        struct Result: Decodable { let signals: [Signal] }
        let result: Result = try await get("/api/signals", ["limit": String(limit)])
        return result.signals
    }

    /// Large BTC and ETH transfers.
    func whaleAlerts(minUsd: Int = 1_000_000, limit: Int = 20) async throws -> [WhaleAlert] {
        struct Result: Decodable { let alerts: [WhaleAlert] }
        let result: Result = try await get(
            "/api/whale-alerts", ["minValue": String(minUsd), "limit": String(limit)])
        return result.alerts
    }

    func ask(_ question: String) async throws -> Answer {
        try await get("/api/ask", ["q": question])
    }

    /// New articles over Server-Sent Events. The server checks every 60 seconds and closes long
    /// connections, so call this again when it returns. There is no WebSocket endpoint.
    func streamNews(onArticle: (Article) -> Void) async throws {
        let (bytes, response) = try await URLSession.shared.bytes(for: request("/api/sse", [:]))
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else { throw APIError(status: status, body: "/api/sse") }

        var event = ""
        for try await line in bytes.lines {
            if line.hasPrefix("event:") {
                event = line.dropFirst(6).trimmingCharacters(in: .whitespaces)
            } else if line.hasPrefix("data:"), event == "news" || event == "breaking" {
                let data = Data(line.dropFirst(5).utf8)
                try JSONDecoder().decode(Articles.self, from: data).articles.forEach(onArticle)
            }
        }
    }
}

@main
struct Demo {
    static func main() async throws {
        let environment = ProcessInfo.processInfo.environment
        let client = CryptoNewsClient(
            apiKey: environment["CRYPTO_NEWS_API_KEY"],
            baseURL: URL(string: environment["CRYPTO_NEWS_URL"] ?? "https://cryptocurrency.cv")!)

        if CommandLine.arguments.last == "stream" {
            try await client.streamNews { print("\($0.source): \($0.title)") }
            return
        }

        for article in try await client.news(limit: 3) {
            print("\(article.source): \(article.title)")
        }

        let topics = try await client.trending(limit: 5)
        print("Trending:", topics.map { "\($0.topic) (\($0.count))" }.joined(separator: ", "))

        for (coin, price) in try await client.prices("bitcoin", "ethereum") {
            print("\(coin): $\(price.usd)")
        }

        let mood = try await client.fearGreed()
        print("Fear and Greed: \(mood.value) (\(mood.valueClassification))")

        for alert in try await client.whaleAlerts(limit: 3) {
            print("\(alert.amount) \(alert.symbol) ($\(alert.amountUsd))")
        }
    }
}
