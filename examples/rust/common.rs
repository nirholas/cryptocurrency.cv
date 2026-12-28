// Copyright 2024-2026 nirholas. All rights reserved.
// SPDX-License-Identifier: SEE LICENSE IN LICENSE
// https://github.com/nirholas/cryptocurrency.cv
//
// This file is part of free-crypto-news.
// Unauthorized copying, modification, or distribution is strictly prohibited.
// For licensing inquiries: nirholas@users.noreply.github.com

//! Shared by the examples: a client that adds the API key and checks the status.

use reqwest::RequestBuilder;
use serde::de::DeserializeOwned;
use serde::Deserialize;

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

pub struct Client {
    http: reqwest::Client,
    base_url: String,
    api_key: Option<String>,
}

impl Client {
    /// CRYPTO_NEWS_API_KEY is optional. Keys are sold at https://cryptocurrency.cv/keys
    /// CRYPTO_NEWS_URL points at your own server.
    pub fn from_env() -> Self {
        Self {
            http: reqwest::Client::new(),
            base_url: std::env::var("CRYPTO_NEWS_URL")
                .unwrap_or_else(|_| "https://cryptocurrency.cv".into()),
            api_key: std::env::var("CRYPTO_NEWS_API_KEY").ok(),
        }
    }

    /// GET any endpoint. Use serde_json::Value as T to read the answer without a struct.
    #[allow(dead_code)]
    pub async fn get<T: DeserializeOwned>(&self, path: &str, query: &[(&str, &str)]) -> Result<T> {
        let request = self.http.get(format!("{}{path}", self.base_url));
        Ok(self.send(request.query(query)).await?.json().await?)
    }

    /// POST a JSON body to any endpoint.
    #[allow(dead_code)]
    pub async fn post<T: DeserializeOwned>(
        &self,
        path: &str,
        body: &serde_json::Value,
    ) -> Result<T> {
        let request = self.http.post(format!("{}{path}", self.base_url));
        Ok(self.send(request.json(body)).await?.json().await?)
    }

    /// Open an event stream.
    #[allow(dead_code)]
    pub async fn stream(&self, path: &str) -> Result<reqwest::Response> {
        self.send(self.http.get(format!("{}{path}", self.base_url)))
            .await
    }

    async fn send(&self, mut request: RequestBuilder) -> Result<reqwest::Response> {
        if let Some(key) = &self.api_key {
            request = request.header("X-API-Key", key);
        }
        let response = request.send().await?;
        let status = response.status();
        if !status.is_success() {
            return Err(format!("{status}: {}", response.text().await?).into());
        }
        Ok(response)
    }
}

#[allow(dead_code)]
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Article {
    pub title: String,
    pub link: String,
    pub source: String,
    pub time_ago: String,
}

#[allow(dead_code)]
#[derive(Deserialize)]
pub struct Articles {
    pub articles: Vec<Article>,
}
