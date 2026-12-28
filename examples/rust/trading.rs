// Copyright 2024-2026 nirholas. All rights reserved.
// SPDX-License-Identifier: SEE LICENSE IN LICENSE
// https://github.com/nirholas/cryptocurrency.cv
//
// This file is part of free-crypto-news.
// Unauthorized copying, modification, or distribution is strictly prohibited.
// For licensing inquiries: nirholas@users.noreply.github.com

//! News signals, funding rates, liquidations and large transfers.
//!
//! Run: cargo run --bin trading

mod common;

use common::{Client, Result};
use serde::Deserialize;

#[derive(Deserialize)]
struct Signals {
    signals: Vec<Signal>,
}

#[derive(Deserialize)]
struct Signal {
    ticker: String,
    signal: String,
    confidence: f64,
    reasoning: String,
}

#[derive(Deserialize)]
struct Funding {
    data: FundingData,
}

#[derive(Deserialize)]
struct FundingData {
    rates: Vec<Rate>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Rate {
    exchange: String,
    funding_rate_annualized: f64,
}

#[derive(Deserialize)]
struct Liquidations {
    totals: Totals,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Totals {
    total_longs: f64,
    total_shorts: f64,
}

#[derive(Deserialize)]
struct WhaleAlerts {
    alerts: Vec<WhaleAlert>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WhaleAlert {
    symbol: String,
    amount: f64,
    amount_usd: f64,
}

#[tokio::main]
async fn main() -> Result<()> {
    let client = Client::from_env();

    // Read from recent news. Not financial advice.
    let signals: Signals = client.get("/api/signals", &[("limit", "5")]).await?;
    for s in &signals.signals {
        println!(
            "{}: {} ({}%). {}",
            s.ticker, s.signal, s.confidence, s.reasoning
        );
    }

    let funding: Funding = client.get("/api/funding", &[("symbol", "BTCUSDT")]).await?;
    println!("\nBTCUSDT funding, percent a year");
    for rate in &funding.data.rates {
        println!("{}: {:.2}", rate.exchange, rate.funding_rate_annualized);
    }

    let liquidations: Liquidations = client.get("/api/liquidations", &[]).await?;
    println!(
        "\nLiquidated: ${:.0} long, ${:.0} short",
        liquidations.totals.total_longs, liquidations.totals.total_shorts
    );

    let whales: WhaleAlerts = client
        .get(
            "/api/whale-alerts",
            &[("minValue", "1000000"), ("limit", "5")],
        )
        .await?;
    for a in &whales.alerts {
        println!("{:.0} {} (${:.0})", a.amount, a.symbol, a.amount_usd);
    }
    Ok(())
}
