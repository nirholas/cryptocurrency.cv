// Copyright 2024-2026 nirholas. All rights reserved.
// SPDX-License-Identifier: SEE LICENSE IN LICENSE
// https://github.com/nirholas/cryptocurrency.cv
//
// This file is part of free-crypto-news.
// Unauthorized copying, modification, or distribution is strictly prohibited.
// For licensing inquiries: nirholas@users.noreply.github.com

//! News digest, sentiment and questions. Fields are read from serde_json::Value.
//!
//! Without an AI provider the server answers with a simpler result and a degradedReason.
//!
//! Run: cargo run --bin ai_features -- "What is Bitcoin?"

mod common;

use common::{Client, Result};
use serde_json::Value;

#[tokio::main]
async fn main() -> Result<()> {
    let client = Client::from_env();

    let digest: Value = client.get("/api/digest", &[("period", "24h")]).await?;
    println!(
        "{}",
        digest["digest"]["headline"].as_str().unwrap_or("No digest")
    );
    println!("{}\n", digest["digest"]["tldr"].as_str().unwrap_or(""));

    let sentiment: Value = client.get("/api/sentiment", &[("asset", "BTC")]).await?;
    println!("News about BTC: {}\n", sentiment["distribution"]);

    let question = std::env::args().nth(1).unwrap_or("What is Bitcoin?".into());
    let answer: Value = client.get("/api/ask", &[("q", &question)]).await?;
    println!("{question}\n{}", answer["answer"].as_str().unwrap_or(""));
    for citation in answer["citations"].as_array().into_iter().flatten() {
        println!("  {}", citation["link"].as_str().unwrap_or(""));
    }
    Ok(())
}
