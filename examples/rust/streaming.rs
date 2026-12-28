// Copyright 2024-2026 nirholas. All rights reserved.
// SPDX-License-Identifier: SEE LICENSE IN LICENSE
// https://github.com/nirholas/cryptocurrency.cv
//
// This file is part of free-crypto-news.
// Unauthorized copying, modification, or distribution is strictly prohibited.
// For licensing inquiries: nirholas@users.noreply.github.com

//! Live news over Server-Sent Events. The hosted API has no WebSocket endpoint.
//!
//! The server checks for new articles every 60 seconds and closes long connections, so the
//! example connects again when the stream ends.
//!
//! Run: cargo run --bin streaming

mod common;

use std::time::Duration;

use common::{Articles, Client, Result};

async fn follow(client: &Client) -> Result<()> {
    let mut response = client.stream("/api/sse").await?;
    let mut buffer = Vec::new();
    let mut event = String::new();

    while let Some(chunk) = response.chunk().await? {
        buffer.extend_from_slice(&chunk);
        while let Some(end) = buffer.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = buffer.drain(..=end).collect();
            let line = String::from_utf8_lossy(&line);
            let line = line.trim_end();

            if let Some(name) = line.strip_prefix("event:") {
                event = name.trim().to_string();
            } else if let Some(data) = line.strip_prefix("data:") {
                if event == "news" || event == "breaking" {
                    for article in serde_json::from_str::<Articles>(data)?.articles {
                        println!("[{event}] {}: {}", article.source, article.title);
                    }
                }
            }
        }
    }
    Ok(())
}

#[tokio::main]
async fn main() {
    let client = Client::from_env();
    loop {
        if let Err(error) = follow(&client).await {
            eprintln!("Stream lost: {error}");
        }
        tokio::time::sleep(Duration::from_secs(5)).await;
    }
}
