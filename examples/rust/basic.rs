// Copyright 2024-2026 nirholas. All rights reserved.
// SPDX-License-Identifier: SEE LICENSE IN LICENSE
// https://github.com/nirholas/cryptocurrency.cv
//
// This file is part of free-crypto-news.
// Unauthorized copying, modification, or distribution is strictly prohibited.
// For licensing inquiries: nirholas@users.noreply.github.com

//! News, search, trending topics and prices.
//!
//! Run: cargo run --bin basic

mod common;

use std::collections::HashMap;

use common::{Articles, Client, Result};
use serde::Deserialize;

#[derive(Deserialize)]
struct Trending {
    trending: Vec<Topic>,
}

#[derive(Deserialize)]
struct Topic {
    topic: String,
    count: u32,
    sentiment: String,
}

#[derive(Deserialize)]
struct Price {
    usd: f64,
    usd_24h_change: Option<f64>,
}

#[derive(Deserialize)]
struct FearGreed {
    current: Reading,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Reading {
    value: u8,
    value_classification: String,
}

#[tokio::main]
async fn main() -> Result<()> {
    let client = Client::from_env();

    // At most 3 articles without a key
    let news: Articles = client.get("/api/news", &[("limit", "3")]).await?;
    for a in &news.articles {
        println!("{} ({}): {}\n  {}", a.source, a.time_ago, a.title, a.link);
    }

    let found: Articles = client
        .get("/api/search", &[("q", "ethereum etf"), ("limit", "3")])
        .await?;
    println!("\nEthereum ETF: {} articles", found.articles.len());

    let topics: Trending = client.get("/api/trending", &[("limit", "5")]).await?;
    for t in &topics.trending {
        println!("{}: {} mentions, {}", t.topic, t.count, t.sentiment);
    }

    // CoinGecko ids, at most 3 without a key
    let prices: HashMap<String, Price> = client
        .get("/api/prices", &[("coins", "bitcoin,ethereum")])
        .await?;
    for (coin, price) in &prices {
        let change = price.usd_24h_change.unwrap_or(0.0);
        println!("{coin}: ${} ({change:+.2}% in 24h)", price.usd);
    }

    let mood: FearGreed = client.get("/api/fear-greed", &[("days", "1")]).await?;
    println!(
        "Fear and Greed: {} ({})",
        mood.current.value, mood.current.value_classification
    );
    Ok(())
}
