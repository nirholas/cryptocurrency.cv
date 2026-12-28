# Webhook, Telegram & Discord Alerts

Get a message in your own system, a Telegram chat or a Discord channel when a new article matches your keywords.

Every webhook we send is signed with HMAC-SHA256, so you can prove the request came from us and that nobody changed it on the way.

---

## Channels

| `notificationChannel` | Where it goes | Required `delivery` fields |
|---|---|---|
| `webhook` | Any HTTPS URL you own | `webhookUrl` (`webhookSecret` optional, generated if omitted) |
| `discord` | A Discord channel webhook | `discordWebhookUrl` |
| `telegram` | A Telegram chat, group, or channel | `telegramBotToken`, `telegramChatId` |
| `none` | Recorded only, nobody is notified | none |

Every delivery gets a **5 second timeout** and **3 retries** with exponential back-off.

!!! warning "Before you start"
    - **Choose a long, random `userId`** and keep it secret. There is no login: anyone who knows a `userId` can read and delete its alerts, including the webhook secret and bot token. `python3 -c "import secrets; print(secrets.token_urlsafe(24))"` makes a good one.
    - **Trigger the check yourself.** Alerts are compared with the news when someone calls `GET /api/alerts?action=check`. Call it from your own scheduler, for example every 10 minutes: `*/10 * * * * curl -s "https://cryptocurrency.cv/api/alerts?action=check" > /dev/null`. Without a key you have 20 requests an hour.

---

## Create a webhook alert

```bash
curl -sS -X POST https://cryptocurrency.cv/api/alerts \
  -H 'Content-Type: application/json' \
  -d '{
    "type": "keyword",
    "userId": "replace-with-a-long-random-id",
    "keywords": ["etf", "lawsuit"],
    "notificationChannel": "webhook",
    "delivery": {
      "webhookUrl": "https://hooks.example.com/crypto-alerts"
    }
  }'
```

Keywords are matched anywhere in the headline and summary, so `sec` would also match "second". Add `"sources": ["coindesk"]` to watch only some sources, using `key` values from [`/api/sources`](utility-endpoints.md#news-sources).

Response, shortened:

```json
{
  "success": true,
  "alert": {
    "id": "ka_mk2x9a1b_4f7c2d1e",
    "keywords": ["etf", "lawsuit"],
    "notifyVia": ["webhook"],
    "active": true,
    "createdAt": "2026-12-28T09:00:00.000Z"
  },
  "webhookSecret": "3f8c0e5b7a..."
}
```

Store `webhookSecret`: it is the key you verify signatures with. Supply your own instead by adding `"webhookSecret": "…"` (16 characters minimum) inside `delivery`.

---

## What we POST

For every new article that matches, we send one request with this JSON body:

```json
{
  "event": "alert.triggered",
  "alertId": "ka_mk2x9a1b_4f7c2d1e",
  "type": "keyword",
  "title": "Lawsuit filed over new ETF",
  "message": "Matched etf, lawsuit in \"Lawsuit filed over new ETF\" (CoinDesk)",
  "triggeredAt": "2026-12-28T09:10:02.482Z",
  "url": "https://www.coindesk.com/example-article",
  "keywords": ["etf", "lawsuit"]
}
```

`title` is the headline, `url` the article, and `keywords` the words that matched.

Headers:

| Header | Value |
|---|---|
| `Content-Type` | `application/json` |
| `X-Alert-Id` | The alert's id |
| `X-Alert-Event` | `alert.triggered` |
| `X-Alert-Timestamp` | ISO-8601 trigger time |
| `X-Signature-256` | `sha256=` followed by the HMAC-SHA256 of the **raw body**, hex encoded |

---

## Verify the signature

The signature covers the raw request bytes, so compute it **before** parsing JSON. Re-serialising the body first will produce a different string and the check will fail.

### Node.js (Express)

```js
import express from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';

const app = express();
const SECRET = process.env.ALERT_WEBHOOK_SECRET;

// Keep the raw bytes: express.json() would hand us a re-serialised object.
app.post('/crypto-alerts', express.raw({ type: 'application/json' }), (req, res) => {
  const signature = req.get('X-Signature-256') || '';
  const expected = 'sha256=' + createHmac('sha256', SECRET).update(req.body).digest('hex');

  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'bad signature' });
  }

  const alert = JSON.parse(req.body.toString('utf8'));
  console.log(`${alert.title}: ${alert.message}`);
  res.status(204).end();
});

app.listen(8080);
```

### Python (Flask)

```python
import hmac
import hashlib
import json
import os

from flask import Flask, request, jsonify

app = Flask(__name__)
SECRET = os.environ["ALERT_WEBHOOK_SECRET"].encode()


@app.post("/crypto-alerts")
def crypto_alerts():
    raw = request.get_data()  # raw bytes, not request.json
    expected = "sha256=" + hmac.new(SECRET, raw, hashlib.sha256).hexdigest()

    if not hmac.compare_digest(expected, request.headers.get("X-Signature-256", "")):
        return jsonify(error="bad signature"), 401

    alert = json.loads(raw)
    print(f"{alert['title']}: {alert['message']}")
    return "", 204


if __name__ == "__main__":
    app.run(port=8080)
```

Return any 2xx status. Any other answer is retried up to three times, then dropped.

---

## Telegram

Create a bot with [@BotFather](https://t.me/BotFather), add it to the chat, then read the numeric chat id (send a message and call `https://api.telegram.org/bot<TOKEN>/getUpdates`).

```bash
curl -sS -X POST https://cryptocurrency.cv/api/alerts \
  -H 'Content-Type: application/json' \
  -d '{
    "type": "keyword",
    "userId": "replace-with-a-long-random-id",
    "keywords": ["etf", "lawsuit"],
    "notificationChannel": "telegram",
    "delivery": {
      "telegramBotToken": "123456789:AA-your-bot-token",
      "telegramChatId": "-1001234567890"
    }
  }'
```

`telegramChatId` accepts a numeric id (negative for groups and channels) or an `@channelname`. Messages are sent with `parse_mode: HTML`, and every value we interpolate is escaped first.

---

## Discord

Create a channel webhook in **Server Settings → Integrations → Webhooks**, then:

```bash
curl -sS -X POST https://cryptocurrency.cv/api/alerts \
  -H 'Content-Type: application/json' \
  -d '{
    "type": "keyword",
    "userId": "replace-with-a-long-random-id",
    "keywords": ["ethereum"],
    "notificationChannel": "discord",
    "delivery": {
      "discordWebhookUrl": "https://discord.com/api/webhooks/123456789/abcdef"
    }
  }'
```

The alert arrives as a single embed with the headline as its title.

---

## Several channels at once

Send `notifyVia` instead of `notificationChannel`:

```bash
curl -sS -X POST https://cryptocurrency.cv/api/alerts \
  -H 'Content-Type: application/json' \
  -d '{
    "type": "keyword",
    "userId": "replace-with-a-long-random-id",
    "keywords": ["solana"],
    "notifyVia": ["webhook", "discord"],
    "delivery": {
      "webhookUrl": "https://hooks.example.com/crypto-alerts",
      "discordWebhookUrl": "https://discord.com/api/webhooks/123456789/abcdef"
    }
  }'
```

One failing channel does not stop the others.

---

## List and delete your alerts

```bash
USER_ID=replace-with-a-long-random-id
ALERT_ID=ka_your_alert_id

curl -s "https://cryptocurrency.cv/api/alerts?userId=$USER_ID" | jq '.alerts.keywordAlerts'
curl -s -X DELETE "https://cryptocurrency.cv/api/alerts?alertId=$ALERT_ID"
```

---

## Change delivery on an existing alert

`PATCH /api/alerts` moves an alert onto a different channel without recreating it. The `delivery` block is merged, so you can send only the field you are changing.

```bash
curl -sS -X PATCH https://cryptocurrency.cv/api/alerts \
  -H 'Content-Type: application/json' \
  -d '{
    "alertId": "ka_your_alert_id",
    "notificationChannel": "telegram",
    "delivery": {
      "telegramBotToken": "123456789:AA-your-bot-token",
      "telegramChatId": "@my_alerts_channel"
    }
  }'
```

---

## Validation errors

Endpoints are validated before anything is stored, so a misconfigured alert fails at create time rather than silently never firing:

```json
{
  "error": "Invalid notification settings",
  "issues": [
    {
      "field": "delivery.telegramChatId",
      "message": "delivery.telegramChatId is required when the telegram channel is selected"
    }
  ]
}
```

Rules worth knowing:

- `webhookUrl` must be `https://` and must resolve to a public host. Loopback, link-local (`169.254.*`), and private ranges (`10.*`, `192.168.*`, `172.16-31.*`) are rejected in production. They are allowed in local development so you can point an alert at `http://localhost:8080`.
- `discordWebhookUrl` must be a real Discord webhook URL.
- `telegramBotToken` must match BotFather's `<digits>:<token>` format.
- `webhookSecret`, when you supply it, must be at least 16 characters.
- Unknown keys inside `delivery` are rejected, so a typo is an error rather than a silently ignored field.

---

## Related

- [Alert rules](user-alerts.md): price, volume and news conditions
- [Real-time streams](realtime-sse.md)
- [API Reference](../API.md)
