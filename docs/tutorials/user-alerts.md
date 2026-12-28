# Alert rules

Create rules such as "Bitcoin above 100,000 dollars" and read the events they produce.

| Route | Method | Does |
|-------|--------|------|
| `/api/alerts` | `POST` | Creates a rule (`type: "rule"`) |
| `/api/alerts/[id]` | `GET`, `PUT`, `PATCH`, `DELETE` | Reads, changes, switches on or off, or deletes one rule |
| `/api/alerts/[id]?action=events` | `GET` | Lists the rule's events |
| `/api/alerts/[id]?action=test` | `POST` | Sends a test event |

Without a key, these allow 20 requests an hour per IP (10 from a browser). See [Limits and keys](index.md#limits-and-keys).

Rules are checked once a minute.

!!! warning "Keep the rule's id"
    There are no accounts. The `id` in the answer is the only way back to a rule, and anyone who has it can change or delete the rule. Store it, and keep it to yourself.

To send alerts to your own server, use [webhook alerts](webhook-alerts.md).

---

## Conditions

| `type` | Fields | Fires when |
|--------|--------|-----------|
| `price_above` | `coin`, `threshold` | The price is above the threshold |
| `price_below` | `coin`, `threshold` | The price is below the threshold |
| `price_change_pct` | `coin`, `threshold`, `timeframe` (`1h`, `24h`) | The price moved by that many percent |
| `volume_spike` | `coin`, `multiplier` (above 1) | Volume is that many times higher than usual |
| `breaking_news` | `keywords` (optional) | A breaking story appears |
| `ticker_mention` | `ticker`, `minSentiment` (-1 to 1, optional) | The news mentions the ticker |
| `whale_movement` | `minUSD` | A transfer of at least that value appears |
| `fear_greed_change` | `threshold` | The Fear & Greed Index moved by that many points |

`coin` is a CoinGecko id such as `bitcoin`.

---

## Create a rule

=== "Python"

    ```python
    import requests

    response = requests.post(
        "https://cryptocurrency.cv/api/alerts",
        json={
            "type": "rule",
            "name": "BTC above 100k",
            "condition": {"type": "price_above", "coin": "bitcoin", "threshold": 100000},
            "channels": ["websocket"],
            "cooldown": 600,
        },
        timeout=30,
    )
    response.raise_for_status()
    print(response.json()["alert"]["id"])  # store this
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/alerts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "rule",
        name: "ETH moves 5% in a day",
        condition: { type: "price_change_pct", coin: "ethereum", threshold: 5, timeframe: "24h" },
        channels: ["websocket"],
      }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const { alert } = await response.json();
    console.log(alert.id); // store this
    ```

=== "cURL"

    ```bash
    curl -s -X POST "https://cryptocurrency.cv/api/alerts" \
      -H "Content-Type: application/json" \
      -d '{"type": "rule", "name": "ETF news", "condition": {"type": "breaking_news", "keywords": ["etf"]}, "channels": ["websocket"]}' | jq -r '.alert.id'
    ```

An invalid condition is answered with `400` and the reason. The hosted API does not push rule events; read them as shown below. `cooldown` is the minimum number of seconds between two events of one rule (default 300).

---

## Change, test and delete a rule

=== "Python"

    ```python
    import requests

    BASE = "https://cryptocurrency.cv/api/alerts"
    rule_id = "alert_your_rule_id"

    # Change the threshold
    requests.put(
        f"{BASE}/{rule_id}",
        json={"condition": {"type": "price_above", "coin": "bitcoin", "threshold": 120000}},
        timeout=30,
    ).raise_for_status()

    # Send a test event
    test = requests.post(f"{BASE}/{rule_id}", params={"action": "test"}, timeout=30)
    test.raise_for_status()
    print(test.json()["event"])

    # Switch it off, then delete it
    requests.patch(f"{BASE}/{rule_id}", json={"enabled": False}, timeout=30).raise_for_status()
    requests.delete(f"{BASE}/{rule_id}", timeout=30).raise_for_status()
    ```

=== "cURL"

    ```bash
    ID=alert_your_rule_id

    curl -s "https://cryptocurrency.cv/api/alerts/$ID" | jq
    curl -s -X PATCH "https://cryptocurrency.cv/api/alerts/$ID" \
      -H "Content-Type: application/json" -d '{"enabled": false}'
    curl -s -X DELETE "https://cryptocurrency.cv/api/alerts/$ID"
    ```

`PUT` accepts `name`, `condition`, `channels`, `cooldown` and `enabled`.

---

## Read the events

```python
import requests

rule_id = "alert_your_rule_id"

response = requests.get(
    f"https://cryptocurrency.cv/api/alerts/{rule_id}",
    params={"action": "events", "limit": 20},
    timeout=30,
)
response.raise_for_status()

for event in response.json()["events"]:
    print(event["triggeredAt"], event["severity"], event["data"]["currentValue"])
```

---

## Next steps

- [Webhook alerts](webhook-alerts.md)
- [Real-time streams](realtime-sse.md)
- [Trading data](trading-signals.md)
