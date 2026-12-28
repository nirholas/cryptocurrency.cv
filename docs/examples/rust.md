# Rust Examples

Five small programs that share one client, [`common.rs`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/rust/common.rs). They use reqwest, serde and tokio.

## Run

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/examples/rust
cargo run --bin basic
```

| Program | Shows | Routes |
| ------- | ----- | ------ |
| [`basic`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/rust/basic.rs) | News, search, trending topics, prices, Fear & Greed | `/api/news`, `/api/search`, `/api/trending`, `/api/prices`, `/api/fear-greed` |
| [`trading`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/rust/trading.rs) | Signals, funding rates, liquidations, large transfers | `/api/signals`, `/api/funding`, `/api/liquidations`, `/api/whale-alerts` |
| [`ai_features`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/rust/ai_features.rs) | Digest, sentiment, answers to questions | `/api/digest`, `/api/sentiment`, `/api/ask` |
| [`portfolio`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/rust/portfolio.rs) | Value of your holdings and news about them | `/api/portfolio`, `/api/portfolio/performance` |
| [`streaming`](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/rust/streaming.rs) | New articles as they arrive | `/api/sse` |

| Variable | Use |
| -------- | --- |
| `CRYPTO_NEWS_API_KEY` | Your key. Without one, `/api/news` returns at most 3 articles and `/api/prices` 3 coins |
| `CRYPTO_NEWS_URL` | Your own server, for example `http://localhost:3000` |

## Use the client

Copy `common.rs` next to your program.

```rust
mod common;

use common::{Articles, Client, Result};
use serde_json::Value;

#[tokio::main]
async fn main() -> Result<()> {
    let client = Client::from_env();

    let news: Articles = client
        .get("/api/news", &[("limit", "3"), ("category", "bitcoin")])
        .await?;
    for article in &news.articles {
        println!("{}: {}", article.source, article.title);
    }

    // Any other route: read the answer as a Value, or into your own struct
    let gas: Value = client.get("/api/gas", &[]).await?;
    println!("{gas}");
    Ok(())
}
```

`get` and `post` return an error with the status and the answer when a request fails. The API has no hosted WebSocket: the streaming example uses Server-Sent Events and connects again when the server closes the stream.

All routes: [endpoint list](../reference/endpoints.md). Limits without a key are per IP address: 120 requests an hour on news, prices, signals and trending topics, 20 on the others. Keys: https://cryptocurrency.cv/keys

Other languages: [Examples](index.md) and [SDKs](../sdks/index.md).
