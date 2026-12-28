// Copyright 2024-2026 nirholas. All rights reserved.
// SPDX-License-Identifier: SEE LICENSE IN LICENSE
// https://github.com/nirholas/cryptocurrency.cv
//
// This file is part of free-crypto-news.
// Unauthorized copying, modification, or distribution is strictly prohibited.
// For licensing inquiries: nirholas@users.noreply.github.com

// A small client for the cryptocurrency.cv API and a short demo.
//
// It uses only HttpURLConnection and kotlinx.serialization, so the client works on the JVM
// and on Android. Calls block: on Android run them in withContext(Dispatchers.IO).

package com.freecryptonews

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URLEncoder
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject

@Serializable
data class Article(
    val title: String,
    val link: String,
    val source: String,
    val timeAgo: String,
    val pubDate: String? = null,
    val category: String? = null,
    val description: String? = null,
)

@Serializable
data class Topic(val topic: String, val count: Int, val sentiment: String)

@Serializable
data class Price(
    val usd: Double,
    @SerialName("usd_24h_change") val change24h: Double? = null,
    @SerialName("usd_market_cap") val marketCap: Double? = null,
)

@Serializable
data class FearGreed(val value: Int, val valueClassification: String)

@Serializable
data class Signal(
    val ticker: String,
    val signal: String,
    val confidence: Double,
    val timeframe: String,
    val reasoning: String,
)

@Serializable
data class WhaleAlert(val symbol: String, val amount: Double, val amountUsd: Double)

@Serializable
data class Answer(val question: String, val answer: String)

/**
 * apiKey is optional. Keys are sold at https://cryptocurrency.cv/keys
 * Do not ship a key inside an app: call the API from your own server instead.
 */
class CryptoNewsClient(
    private val apiKey: String? = null,
    private val baseUrl: String = "https://cryptocurrency.cv",
) {
    private val json = Json { ignoreUnknownKeys = true }

    /** GET any endpoint. The full list is at https://cryptocurrency.cv/llms-full.txt */
    fun get(path: String, vararg params: Pair<String, Any?>): JsonElement {
        val connection = open(path, params.toMap())
        try {
            if (connection.responseCode !in 200..299) {
                val body = connection.errorStream?.bufferedReader()?.readText()
                throw IOException("${connection.responseCode} $path: $body")
            }
            return json.parseToJsonElement(connection.inputStream.bufferedReader().readText())
        } finally {
            connection.disconnect()
        }
    }

    private fun open(path: String, params: Map<String, Any?>): HttpURLConnection {
        val query = params.filterValues { it != null }.map { (name, value) ->
            "$name=" + URLEncoder.encode(value.toString(), "UTF-8")
        }
        val url = baseUrl + path + if (query.isEmpty()) "" else query.joinToString("&", "?")
        return (URI(url).toURL().openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000
            readTimeout = 60_000
            apiKey?.let { setRequestProperty("X-API-Key", it) }
        }
    }

    private inline fun <reified T> JsonElement.field(name: String): T =
        json.decodeFromJsonElement(jsonObject.getValue(name))

    /** Latest articles. At most 3 without a key. */
    fun news(limit: Int = 10, category: String? = null): List<Article> =
        get("/api/news", "limit" to limit, "category" to category).field("articles")

    fun search(query: String, limit: Int = 10): List<Article> =
        get("/api/search", "q" to query, "limit" to limit).field("articles")

    fun trending(limit: Int = 10, hours: Int = 24): List<Topic> =
        get("/api/trending", "limit" to limit, "hours" to hours).field("trending")

    /** Prices by CoinGecko id, for example "bitcoin". At most 3 without a key. */
    fun prices(vararg coins: String): Map<String, Price> =
        json.decodeFromJsonElement(get("/api/prices", "coins" to coins.joinToString(",")))

    fun fearGreed(): FearGreed = get("/api/fear-greed", "days" to 1).field("current")

    /** Signals read from recent news. Not financial advice. */
    fun signals(limit: Int = 10): List<Signal> =
        get("/api/signals", "limit" to limit).field("signals")

    /** Large BTC and ETH transfers. */
    fun whaleAlerts(minUsd: Long = 1_000_000, limit: Int = 20): List<WhaleAlert> =
        get("/api/whale-alerts", "minValue" to minUsd, "limit" to limit).field("alerts")

    fun ask(question: String): Answer =
        json.decodeFromJsonElement(get("/api/ask", "q" to question))

    /**
     * New articles over Server-Sent Events. The server checks every 60 seconds and closes long
     * connections, so call this again when it returns. There is no WebSocket endpoint.
     */
    fun streamNews(onArticle: (Article) -> Unit) {
        val connection = open("/api/sse", emptyMap())
        connection.readTimeout = 120_000
        connection.setRequestProperty("Accept", "text/event-stream")
        try {
            var event = ""
            connection.inputStream.bufferedReader().forEachLine { line ->
                if (line.startsWith("event:")) {
                    event = line.removePrefix("event:").trim()
                } else if (line.startsWith("data:") && event in setOf("news", "breaking")) {
                    json.parseToJsonElement(line.removePrefix("data:"))
                        .field<List<Article>>("articles")
                        .forEach(onArticle)
                }
            }
        } finally {
            connection.disconnect()
        }
    }
}

fun main(args: Array<String>) {
    val client = CryptoNewsClient(
        apiKey = System.getenv("CRYPTO_NEWS_API_KEY"),
        baseUrl = System.getenv("CRYPTO_NEWS_URL") ?: "https://cryptocurrency.cv",
    )

    if (args.contentEquals(arrayOf("stream"))) {
        client.streamNews { println("${it.source}: ${it.title}") }
        return
    }

    client.news(limit = 3).forEach { println("${it.source}: ${it.title}") }
    println("Trending: " + client.trending(limit = 5).joinToString { "${it.topic} (${it.count})" })
    client.prices("bitcoin", "ethereum").forEach { (coin, price) -> println("$coin: $${price.usd}") }

    val mood = client.fearGreed()
    println("Fear and Greed: ${mood.value} (${mood.valueClassification})")

    client.whaleAlerts(limit = 3).forEach { println("%,.0f %s".format(it.amount, it.symbol)) }
}
