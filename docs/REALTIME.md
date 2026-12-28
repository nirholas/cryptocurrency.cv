# 🔌 Real-Time Features Guide

Event streams (SSE), the WebSocket server for self-hosting, alerts and push notifications.

---

## Table of Contents

- [Overview](#overview)
- [Server-Sent Events (SSE)](#server-sent-events-sse)
- [WebSocket Server](#websocket-server)
- [Alert System](#alert-system)
- [Client Integration](#client-integration)
- [Push Notifications](#push-notifications)
- [Deployment](#deployment)

---

## Overview

| Method | Use it for | Where it runs |
|--------|------------|---------------|
| **SSE** | News and price updates in one direction | The public site and your own copy |
| **WebSocket** | Two-way subscriptions | Only your own copy (`ws-server.js`) |
| **Alerts** | Your own conditions | See [Alert System](#alert-system) |
| **Push** | Browser notifications | Your own copy, with VAPID keys |

---

## Server-Sent Events (SSE)

The public site has these streams:

| Stream | Events | Checked every |
|--------|--------|---------------|
| `/api/sse` | `news`, `breaking` | 60 s |
| `/api/news/stream` | `news`, `breaking` | 60 s |
| `/api/prices/stream?symbols=bitcoin,ethereum` | `price`: `[{symbol, price, change24h, timestamp}]` | 5 s |
| `/api/market/stream` | `market` | 30 s |

A stream closes itself after a few minutes. `EventSource` reconnects on its own; other clients must do it themselves. Each connection counts as one request toward the hourly limit, so do not reconnect in a tight loop.

The rest of this section describes `/api/sse`.

### Endpoint

```
GET /api/sse
```

### Query Parameters

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `sources` | string | all | One source key, for example `coindesk` |
| `categories` | string | all | Comma-separated categories (e.g., `bitcoin,defi`) |
| `breaking` | boolean | true | Include breaking news events (`false` to disable) |

**Example with filters:**

```bash
curl -N "https://cryptocurrency.cv/api/sse?categories=bitcoin,defi&breaking=false"
```

### Events

| Event | Payload | Description |
|-------|---------|-------------|
| `connected` | `{message, timestamp, config}` | Connection established |
| `news` | `{type, articles[], timestamp}` | Up to 5 new articles |
| `breaking` | `{type, articles[], timestamp}` | Current breaking news, repeated on each check |
| `heartbeat` | `{timestamp}` | Sent after each check (60 s) |
| `error` | `{message, timestamp}` | A check failed; the stream goes on |
| `close` | `{reason, message, retryMs}` | The stream is about to close; reconnect |

### Usage

**JavaScript/Browser:**

```javascript
const eventSource = new EventSource('https://cryptocurrency.cv/api/sse');

// Breaking news
eventSource.addEventListener('breaking', (event) => {
  const data = JSON.parse(event.data);
  for (const article of data.articles) showNotification(article.title);
});

// Regular news updates
eventSource.addEventListener('news', (event) => {
  const data = JSON.parse(event.data);
  updateNewsFeed(data.articles);
});

// Connection status
eventSource.addEventListener('connected', (event) => {
  console.log('Connected to real-time feed');
});

// Heartbeat (keep-alive)
eventSource.addEventListener('heartbeat', () => {
  // Connection is alive
});

// Handle errors
eventSource.onerror = (error) => {
  console.error('SSE error:', error);
  // EventSource will auto-reconnect
};

// Clean up
window.addEventListener('beforeunload', () => {
  eventSource.close();
});
```

**React Hook:**

```typescript
import { useEffect, useState } from 'react';

interface Article {
  title: string;
  link: string;
  source: string;
  pubDate: string;
}

export function useRealTimeNews() {
  const [articles, setArticles] = useState<Article[]>([]);
  const [breaking, setBreaking] = useState<Article | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const eventSource = new EventSource('/api/sse');

    eventSource.addEventListener('connected', () => {
      setConnected(true);
    });

    eventSource.addEventListener('news', (event) => {
      const data = JSON.parse(event.data);
      setArticles(data.articles);
    });

    eventSource.addEventListener('breaking', (event) => {
      const data = JSON.parse(event.data);
      setBreaking(data.articles[0] ?? null);
      // Clear after 30 seconds
      setTimeout(() => setBreaking(null), 30000);
    });

    eventSource.onerror = () => {
      setConnected(false);
    };

    return () => eventSource.close();
  }, []);

  return { articles, breaking, connected };
}
```

**Python Client:**

```python
# pip install requests sseclient-py
import json

import requests
import sseclient


def stream_news():
    url = "https://cryptocurrency.cv/api/sse"
    response = requests.get(url, stream=True, timeout=(10, 120))
    response.raise_for_status()

    for event in sseclient.SSEClient(response).events():
        if event.event in ("news", "breaking"):
            for article in json.loads(event.data)["articles"]:
                print(event.event, article["title"])


if __name__ == "__main__":
    stream_news()
```

---

---

## WebSocket Server

`ws-server.js` is a separate Node.js process that polls the API and passes the results on over WebSocket. The public site does not run it, so there is no public `wss://` address: run it next to your own copy.

| Data | Polled every |
|------|--------------|
| News and breaking news | 30 s |
| Prices | 10 s |
| Large transfers ($1M and more) | 60 s |
| Fear & Greed Index | 5 min |
| Alert rules | 30 s |

### Start it

```bash
npm install ws
PORT=8080 NEWS_API=http://localhost:3000 node ws-server.js
```

| Variable | Default | Meaning |
|----------|---------|---------|
| `PORT` | `8080` | WebSocket port |
| `WS_HEALTH_PORT` | `8081` | HTTP port for health and statistics |
| `NEWS_API` | `https://cryptocurrency.cv` | API to poll. Use your own copy: the polling exceeds the public limits for callers without a key |
| `REDIS_URL` | none | Shares messages between several instances |
| `WS_MAX_CONNECTIONS` | `10000` | Connection limit |

### HTTP Endpoints

```bash
curl http://localhost:8081/health     # Health check
curl http://localhost:8081/stats      # Statistics
curl http://localhost:8081/channels   # Topic channels
curl http://localhost:8081/prices     # Last prices
```

### WebSocket Protocol

**Connect:**

```javascript
const ws = new WebSocket('ws://localhost:8080');

ws.onopen = () => {
  console.log('Connected to WebSocket');
  
  // Subscribe to news filters
  ws.send(JSON.stringify({
    type: 'subscribe',
    payload: {
      sources: ['coindesk', 'theblock'],
      categories: ['defi', 'bitcoin'],
      coins: ['BTC', 'ETH'],
      keywords: ['SEC', 'ETF'],
    }
  }));
  
  // Join topic channels
  ws.send(JSON.stringify({
    type: 'join_channel',
    payload: { channel: 'bitcoin' }
  }));
  
  ws.send(JSON.stringify({
    type: 'join_channel',
    payload: { channel: 'defi' }
  }));
  
  // Enable live price streaming
  ws.send(JSON.stringify({
    type: 'stream_prices',
    payload: { enabled: true }
  }));
  
  // Enable whale alerts
  ws.send(JSON.stringify({
    type: 'stream_whales',
    payload: { enabled: true }
  }));
  
  // Enable Fear & Greed updates
  ws.send(JSON.stringify({
    type: 'stream_sentiment',
    payload: { enabled: true }
  }));
};

ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  
  switch (message.type) {
    case 'news':
      handleNewsUpdate(message.payload.articles);
      break;
    case 'breaking':
      handleBreakingNews(message.payload.articles);
      break;
    case 'topic':
      handleTopicNews(message.payload.channel, message.payload.articles);
      break;
    case 'prices':
      handlePriceUpdate(message.payload.prices);
      break;
    case 'whales':
      handleWhaleAlert(message.payload.alerts);
      break;
    case 'sentiment':
      handleSentiment(message.payload);
      break;
    case 'alert':
      handleAlert(message.data);
      break;
  }
};

ws.onclose = () => {
  // Open a new WebSocket after a pause
  console.log('Disconnected');
};
```

**Message Types:**

| Type | Direction | Description |
|------|-----------|-------------|
| `subscribe` | Client → Server | Set news subscription filters |
| `unsubscribe` | Client → Server | Remove news filters |
| `join_channel` | Client → Server | Join a topic channel |
| `leave_channel` | Client → Server | Leave a topic channel |
| `stream_prices` | Client → Server | Enable/disable price streaming |
| `stream_whales` | Client → Server | Enable/disable whale alerts |
| `stream_sentiment` | Client → Server | Enable/disable sentiment updates |
| `subscribe_alerts` | Client → Server | Subscribe to custom alerts |
| `unsubscribe_alerts` | Client → Server | Unsubscribe from alerts |
| `ping` | Client → Server | Keep-alive |
| `news` | Server → Client | News articles |
| `breaking` | Server → Client | Breaking news |
| `topic` | Server → Client | Topic channel news |
| `prices` | Server → Client | Live price updates |
| `whales` | Server → Client | Whale transaction alerts |
| `sentiment` | Server → Client | Fear & Greed Index |
| `alert` | Server → Client | Custom alert events |
| `pong` | Server → Client | Keep-alive response |
| `rate_limited` | Server → Client | Rate limit warning |

### Available Topic Channels

| Channel | Name | Keywords |
|---------|------|----------|
| `bitcoin` | Bitcoin | bitcoin, btc, lightning, ordinals |
| `ethereum` | Ethereum | ethereum, eth, vitalik, layer2 |
| `defi` | DeFi | defi, yield, lending, dex, amm |
| `nft` | NFTs | nft, opensea, blur, digital art |
| `regulation` | Regulation | sec, regulation, cftc, lawsuit |
| `stablecoins` | Stablecoins | usdt, usdc, stablecoin, tether |
| `altcoins` | Altcoins | solana, cardano, polkadot, avalanche |
| `exchanges` | Exchanges | binance, coinbase, kraken, exchange |
| `markets` | Markets | price, rally, crash, bull, bear |
| `whales` | Whales | whale, accumulation, institutional |

### Price Update Payload

```json
{
  "type": "prices",
  "payload": {
    "prices": {
      "bitcoin": {
        "usd": 98500,
        "usd_24h_change": 2.5,
        "usd_market_cap": 1950000000000
      },
      "ethereum": {
        "usd": 3450,
        "usd_24h_change": -1.2,
        "usd_market_cap": 415000000000
      }
    }
  },
  "timestamp": "2026-02-02T10:00:00Z"
}
```

### Whale Alert Payload

```json
{
  "type": "whales",
  "payload": {
    "alerts": [
      {
        "hash": "0x123...",
        "amount": 1500,
        "symbol": "BTC",
        "usd_value": 147750000,
        "from": "Binance",
        "to": "Unknown Wallet"
      }
    ],
    "isNew": true
  },
  "timestamp": "2026-02-02T10:00:00Z"
}
```

### Sentiment Payload

```json
{
  "type": "sentiment",
  "payload": {
    "value": 72,
    "valueClassification": "Greed",
    "timestamp": "2026-02-02T00:00:00Z"
  },
  "timestamp": "2026-02-02T10:00:00Z"
}
```

### Subscribe Message

```json
{
  "type": "subscribe",
  "payload": {
    "sources": ["coindesk", "theblock"],
    "categories": ["defi", "bitcoin"],
    "coins": ["BTC", "ETH"],
    "keywords": ["SEC", "ETF"]
  }
}
```

### News Message

```json
{
  "type": "news",
  "payload": {
    "articles": [
      {
        "title": "Example headline",
        "link": "https://example.com/article",
        "source": "CoinDesk",
        "category": "bitcoin",
        "pubDate": "2026-01-22T10:00:00.000Z"
      }
    ]
  },
  "timestamp": "2026-01-22T10:00:05.000Z"
}
```

See [WebSocket client guide](./WEBSOCKET.md) for reconnecting.

---

## Alert System

Configurable alerts for price movements, breaking news, and custom conditions with WebSocket delivery.

### Alert Condition Types

| Type | Description | Example |
|------|-------------|---------|
| `price_above` | Price exceeds threshold | BTC > $100,000 |
| `price_below` | Price drops below threshold | ETH < $2,000 |
| `price_change_pct` | Percentage change in timeframe | SOL +10% in 24h |
| `volume_spike` | Volume exceeds multiplier of baseline | BTC volume 3x normal |
| `breaking_news` | Breaking news with optional keywords | News with "SEC", "ETF" |
| `ticker_mention` | Ticker mentioned with optional sentiment | BTC with sentiment > 0.5 |
| `whale_movement` | Large transfers above threshold | Transfers > $10M |
| `fear_greed_change` | Fear & Greed index change | Change >= 10 points |

### Create Alert Rule

```bash
curl -X POST https://cryptocurrency.cv/api/alerts \
  -H "Content-Type: application/json" \
  -d '{
    "name": "BTC Above 100k",
    "condition": {
      "type": "price_above",
      "coin": "bitcoin",
      "threshold": 100000
    },
    "channels": ["websocket"],
    "cooldown": 300
  }'
```

**Response:**

```json
{
  "alert": {
    "id": "alert_1737507600_abc123def",
    "name": "BTC Above 100k",
    "condition": {
      "type": "price_above",
      "coin": "bitcoin",
      "threshold": 100000
    },
    "channels": ["websocket"],
    "cooldown": 300,
    "enabled": true,
    "createdAt": "2026-01-22T00:00:00.000Z"
  }
}
```

### Alert Condition Examples

**Price Above:**

```json
{
  "type": "price_above",
  "coin": "bitcoin",
  "threshold": 100000
}
```

**Price Change Percentage:**

```json
{
  "type": "price_change_pct",
  "coin": "ethereum",
  "threshold": 10,
  "timeframe": "24h"
}
```

**Volume Spike:**

```json
{
  "type": "volume_spike",
  "coin": "solana",
  "multiplier": 3
}
```

**Breaking News with Keywords:**

```json
{
  "type": "breaking_news",
  "keywords": ["SEC", "ETF", "regulation"]
}
```

**Ticker Mention with Sentiment:**

```json
{
  "type": "ticker_mention",
  "ticker": "BTC",
  "minSentiment": 0.5
}
```

**Fear & Greed Change:**

```json
{
  "type": "fear_greed_change",
  "threshold": 10
}
```

### Alert API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/alerts` | Current price moves and breaking news |
| POST | `/api/alerts` | Create alert rule |
| GET | `/api/alerts/[id]` | Get single alert |
| PUT | `/api/alerts/[id]` | Update alert |
| PATCH | `/api/alerts/[id]` | Enable/disable alert |
| DELETE | `/api/alerts/[id]` | Delete alert |
| GET | `/api/alerts/[id]?action=events` | List the rule's events |
| POST | `/api/alerts/[id]?action=test` | Test trigger alert |
| GET | `/api/alerts/stream?user_id=…` | Server-Sent Events: your own price and keyword alerts as they fire |
| GET | `/api/cron/alerts` | Checks every alert; needs `CRON_SECRET`, runs once a minute |

There are no accounts: the random `id` of a rule is what gives access to it. `/api/alerts?action=rules`, `events` and `stats` cover everyone's rules and need `Authorization: Bearer <CRON_SECRET>`.

### Subscribe to Alerts via WebSocket

```javascript
const ws = new WebSocket('wss://your-ws-server.railway.app');

ws.onopen = () => {
  // Subscribe to your rules by id (the server needs the site's CRON_SECRET to read events)
  ws.send(JSON.stringify({
    type: 'subscribe_alerts',
    payload: { ruleIds: ['alert_123', 'alert_456'] }
  }));
};

ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  
  if (message.type === 'alert') {
    const alertEvent = message.data;
    console.log(`🚨 Alert: ${alertEvent.ruleName}`);
    console.log(`Severity: ${alertEvent.severity}`);
    console.log(`Value: ${alertEvent.data.currentValue}`);
  }
};
```

### Alert Event Structure

When an alert triggers, this event is broadcast:

```json
{
  "type": "alert",
  "data": {
    "id": "evt_1737507600_xyz789",
    "ruleId": "alert_123",
    "ruleName": "BTC Above 100k",
    "condition": {
      "type": "price_above",
      "coin": "bitcoin",
      "threshold": 100000
    },
    "triggeredAt": "2026-01-22T10:30:00.000Z",
    "data": {
      "currentValue": 105000,
      "threshold": 100000,
      "context": {
        "coinId": "bitcoin",
        "coinName": "Bitcoin",
        "symbol": "btc",
        "change24h": 5.2
      }
    },
    "severity": "warning"
  },
  "timestamp": "2026-01-22T10:30:00.000Z"
}
```

### Severity Levels

| Severity | Description |
|----------|-------------|
| `critical` | Large deviation (>10% price, >5x volume) |
| `warning` | Moderate deviation (5-10% price, 3-5x volume) |
| `info` | Small deviation or informational |

### Cooldown

Each alert has a configurable cooldown period (in seconds) to prevent spam:

- Default: 300 seconds (5 minutes)
- After triggering, the rule won't evaluate again until cooldown passes
- Test triggers (`?action=test`) do not affect cooldown

---

## Client Integration

### React Real-Time Component

```tsx
import { useRealTimeNews } from './useRealTimeNews'; // the hook above

export function LiveNewsFeed() {
  const { articles, breaking, connected } = useRealTimeNews();

  return (
    <div>
      {/* Connection status */}
      <div className={`status ${connected ? 'connected' : 'disconnected'}`}>
        {connected ? '🟢 Live' : '🔴 Reconnecting...'}
      </div>

      {/* Breaking news banner */}
      {breaking && (
        <div className="breaking-banner">
          🚨 BREAKING: {breaking.title}
        </div>
      )}

      {/* News feed */}
      <div className="news-feed">
        {articles.map((article) => (
          <ArticleCard key={article.link} article={article} />
        ))}
      </div>
    </div>
  );
}
```

### Vanilla JavaScript

```html
<script>
class CryptoNewsStream {
  constructor(options = {}) {
    this.onNews = options.onNews || (() => {});
    this.onBreaking = options.onBreaking || (() => {});
    this.onConnect = options.onConnect || (() => {});
    this.onDisconnect = options.onDisconnect || (() => {});
    this.eventSource = null;
  }

  connect() {
    this.eventSource = new EventSource('https://cryptocurrency.cv/api/sse');

    this.eventSource.addEventListener('connected', () => {
      this.onConnect();
    });

    this.eventSource.addEventListener('news', (e) => {
      this.onNews(JSON.parse(e.data));
    });

    this.eventSource.addEventListener('breaking', (e) => {
      this.onBreaking(JSON.parse(e.data));
    });

    this.eventSource.onerror = () => {
      this.onDisconnect();
    };
  }

  disconnect() {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }
}

// Usage
const stream = new CryptoNewsStream({
  onNews: (data) => {
    console.log('New articles:', data.articles);
  },
  onBreaking: (data) => {
    for (const article of data.articles) console.log('Breaking:', article.title);
  },
  onConnect: () => {
    document.getElementById('status').textContent = 'Live';
  },
  onDisconnect: () => {
    document.getElementById('status').textContent = 'Reconnecting...';
  },
});

stream.connect();
</script>
```

---

## Push Notifications

Web Push shows notifications even when the page is closed. `/api/push` answers `503` until VAPID keys are set.

### Setup

**1. Get VAPID Keys:**

```bash
# Generate keys (once)
npx web-push generate-vapid-keys
```

**2. Set Environment Variables:**

```env
VAPID_PUBLIC_KEY=your-public-key
VAPID_PRIVATE_KEY=your-private-key
VAPID_SUBJECT=mailto:your-email@example.com
```

### Client Registration

```javascript
// Check support
if ('serviceWorker' in navigator && 'PushManager' in window) {
  
  // Get public key from server
  const { publicKey } = await fetch('/api/push').then(r => r.json());

  // Register service worker
  const registration = await navigator.serviceWorker.register('/sw.js');

  // Subscribe to push
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  });

  // Send subscription to server
  await fetch('/api/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      subscription,
      // bitcoin, ethereum, defi, nft, regulation, exchange, altcoin, breaking, all
      topics: ['bitcoin', 'breaking'],
    }),
  });
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const rawData = window.atob(base64);
  return Uint8Array.from([...rawData].map(c => c.charCodeAt(0)));
}
```

### Service Worker

```javascript
// sw.js
self.addEventListener('push', (event) => {
  const data = event.data?.json() || {};

  const options = {
    body: data.body || 'New crypto news available',
    icon: '/icons/icon-192x192.png',
    badge: '/icons/badge-72x72.png',
    tag: data.tag || 'crypto-news',
    data: { url: data.url || '/' },
    actions: [
      { action: 'open', title: 'Read More' },
      { action: 'dismiss', title: 'Dismiss' },
    ],
  };

  event.waitUntil(
    self.registration.showNotification(data.title || 'Crypto News', options)
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'open' || !event.action) {
    event.waitUntil(
      clients.openWindow(event.notification.data.url)
    );
  }
});
```

---

## Deployment

The event streams run inside the app and need no extra setup. If you put a proxy in front, turn off response buffering for them.

For the WebSocket server, `docker-compose.yml` starts it together with the app, nginx and Redis:

```bash
docker compose up -d
```

To build only that image:

```bash
docker build -f Dockerfile.ws -t crypto-news-ws .
docker run -p 8080:8080 -p 8081:8081 -e NEWS_API=http://your-app:3000 crypto-news-ws
```

---

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                      Clients                                │
├─────────────────┬─────────────────┬─────────────────────────┤
│   Browser SSE   │   WebSocket     │   Push Subscribers      │
│   (EventSource) │   (Full-duplex) │   (Service Workers)     │
└────────┬────────┴────────┬────────┴────────────┬────────────┘
         │                 │                     │
         ▼                 ▼                     ▼
┌────────────────┐ ┌───────────────┐  ┌──────────────────────┐
│ /api/sse       │ │ ws-server.js  │  │ /api/push            │
│ (Edge Runtime) │ │ (Standalone)  │  │ (Web Push)           │
└────────┬───────┘ └───────┬───────┘  └──────────┬───────────┘
         │                 │                     │
         └─────────────────┴─────────────────────┘
                           │
                           ▼
                 ┌──────────────────┐
                 │  News Sources    │
                 │  (RSS Feeds)     │
                 └──────────────────┘
```

---

## Limits

| Method | Limit |
|--------|-------|
| SSE | 500 open `/api/sse` connections per replica (`SSE_MAX_CONNECTIONS`), then `503`; the usual request limits per IP apply |
| WebSocket | `WS_MAX_CONNECTIONS`, 10,000 by default |

---

## Need Help?

- 📖 [API Documentation](./API.md)
- 💬 [GitHub Discussions](https://github.com/nirholas/cryptocurrency.cv/discussions)
- 🐛 [Report Issues](https://github.com/nirholas/cryptocurrency.cv/issues)
