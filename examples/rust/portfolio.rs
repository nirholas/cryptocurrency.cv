// Copyright 2024-2026 nirholas. All rights reserved.
// SPDX-License-Identifier: SEE LICENSE IN LICENSE
// https://github.com/nirholas/cryptocurrency.cv
//
// This file is part of free-crypto-news.
// Unauthorized copying, modification, or distribution is strictly prohibited.
// For licensing inquiries: nirholas@users.noreply.github.com

//! Performance and news of a portfolio. The API does not store holdings: send them each time.
//!
//! Run: cargo run --bin portfolio

mod common;

use common::{Client, Result};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Performance {
    start_value: f64,
    end_value: f64,
    total_change_percent: f64,
    allocation: Vec<Allocation>,
}

#[derive(Deserialize)]
struct Allocation {
    symbol: String,
    percentage: f64,
}

#[tokio::main]
async fn main() -> Result<()> {
    let client = Client::from_env();

    // timeframe: 7d, 30d, 90d, 1y, ytd or all
    let body = json!({
        "timeframe": "30d",
        "holdings": [
            { "coinId": "bitcoin", "symbol": "BTC", "amount": 0.5,
              "buyPrice": 40000, "buyDate": "2024-01-15" },
            { "coinId": "ethereum", "symbol": "ETH", "amount": 4,
              "buyPrice": 2500, "buyDate": "2024-01-15" }
        ]
    });
    let result: Performance = client.post("/api/portfolio/performance", &body).await?;
    println!(
        "${:.0} to ${:.0} ({:+.2}%)",
        result.start_value, result.end_value, result.total_change_percent
    );
    for part in &result.allocation {
        println!("{}: {:.1}%", part.symbol, part.percentage);
    }

    let news: Value = client
        .get("/api/portfolio", &[("coins", "btc,eth"), ("limit", "5")])
        .await?;
    for article in news["combinedFeed"].as_array().into_iter().flatten() {
        println!("{}", article["title"].as_str().unwrap_or(""));
    }
    Ok(())
}
