# Alert rules

Create rules such as "Bitcoin above 100,000 dollars" and read the events they produce.

| Route | Method | Does |
|-------|--------|------|
| `/api/alerts` | `POST` | Creates a rule (`type: "rule"`) |
| `/api/alerts?action=rules` | `GET` | Lists rules |
| `/api/alerts?action=evaluate` | `GET` | Checks every rule now |
| `/api/alerts?action=events` | `GET` | Lists past events |
| `/api/alerts/[id]` | `GET`, `PUT`, `PATCH`, `DELETE` | Reads, changes, switches on or off, or deletes one rule |
| `/api/alerts/[id]?action=test` | `POST` | Sends a test event |
| `/api/alerts/stream` | `GET` | Streams events |

Without a key, these allow 20 requests an hour per IP (10 from a browser). See [Limits and keys](index.md#limits-and-keys).

!!! warning "Rules are not private, and they need someone to check them"
    Rules have no owner: anyone can list, change or delete them. Do not put private information in a name.

    Rules are checked when a stream is open or when someone calls `action=evaluate`. If you need alerts around the clock, call it from your own scheduler, for example every 10 minutes.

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

    rules = requests.get(
        "https://cryptocurrency.cv/api/alerts", params={"action": "rules"}, timeout=30
    ).json()["alerts"]
    for rule in rules:
        print(rule["id"], rule["name"], rule["condition"])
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

    const { alerts } = await (
      await fetch("https://cryptocurrency.cv/api/alerts?action=rules")
    ).json();
    for (const { id, name } of alerts) console.log(id, name);
    ```

=== "cURL"

    ```bash
    curl -s -X POST "https://cryptocurrency.cv/api/alerts" \
      -H "Content-Type: application/json" \
      -d '{"type": "rule", "name": "ETF news", "condition": {"type": "breaking_news", "keywords": ["etf"]}, "channels": ["websocket"]}'

    curl -s "https://cryptocurrency.cv/api/alerts?action=rules" | jq '.alerts[] | {id, name, enabled}'
    ```

Take the rule's `id` from the list. A rule that is missing from the list had an invalid condition. `websocket` is the channel that `/api/alerts/stream` reads. `cooldown` is the minimum number of seconds between two events of one rule (default 300).

---

## Change, test and delete a rule

=== "Python"

    ```python
    import requests

    BASE = "https://cryptocurrency.cv/api/alerts"

    rules = requests.get(BASE, params={"action": "rules"}, timeout=30).json()["alerts"]
    rule_id = next(rule["id"] for rule in rules if rule["name"] == "BTC above 100k")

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

Check the rules now and print what fired:

```python
import requests

BASE = "https://cryptocurrency.cv/api/alerts"

result = requests.get(BASE, params={"action": "evaluate"}, timeout=60)
result.raise_for_status()
data = result.json()

print(f"{data['eventsTriggered']} rules fired")
for event in data["events"]:
    print(event)
```

Or keep a stream open in the browser:

```javascript
const stream = new EventSource("https://cryptocurrency.cv/api/alerts/stream");
stream.addEventListener("alert", (event) => {
  console.log("Alert:", JSON.parse(event.data));
});
```

`GET /api/alerts?action=events&limit=20` lists past events of all rules, and `GET /api/alerts/[id]?action=events` those of one.

---

## Next steps

- [Webhook alerts](webhook-alerts.md)
- [Real-time streams](realtime-sse.md)
- [Trading data](trading-signals.md)
