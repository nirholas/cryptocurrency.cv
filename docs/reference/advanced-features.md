# Advanced Features (reference)

> Exports, regulation, protocol risk, predictions, coverage gaps, content addressing and academic access. The command line tool, backtester, Farcaster frames, IPFS, Chainlink adapter, Nostr and Alexa skill are in [Advanced Features](../ADVANCED-FEATURES.md).

## Exports

One request, one file:

```bash
curl "https://cryptocurrency.cv/api/export?type=news&format=csv&limit=500&download=true" -o news.csv
```

| Parameter | Values |
|-----------|--------|
| `type` | `news` (default), `market`, `predictions`, `social` |
| `format` | `json` (default), `csv`, `ndjson`, `parquet`, `sqlite` |
| `from`, `to` | Dates, for news |
| `limit` | 1 to 10000, default 100 |

For news from past years use the [archive](archive.md).

`/api/exports` does the same as a background job:

```bash
# Create the job
curl -X POST https://cryptocurrency.cv/api/exports \
  -H "Content-Type: application/json" \
  -d '{"dataType": "news", "format": "csv", "startDate": "2026-12-01", "endDate": "2026-12-07"}'

# Check it, then download the file (use the id from the first answer)
curl "https://cryptocurrency.cv/api/exports/JOB_ID"
curl "https://cryptocurrency.cv/api/exports/JOB_ID?download=true" -o news.csv
```

## Regulation

```bash
curl "https://cryptocurrency.cv/api/regulatory?jurisdiction=us&days=7"
curl "https://cryptocurrency.cv/api/regulatory?action=jurisdictions"
curl "https://cryptocurrency.cv/api/regulatory?action=agencies"
curl "https://cryptocurrency.cv/api/regulatory?action=deadlines"
curl "https://cryptocurrency.cv/api/regulatory?action=summary"
```

The default `action`, `events`, also accepts `agency`, `actionType`, `impact` and `sector`.

## Protocol risk

```bash
# Risk score of one protocol
curl "https://cryptocurrency.cv/api/defi/protocol-health?protocol=aave-v3"

# Ranking in a category
curl "https://cryptocurrency.cv/api/defi/protocol-health?action=ranking&category=lending"

# Security incidents
curl "https://cryptocurrency.cv/api/defi/protocol-health?action=incidents&limit=20"
```

The score is an estimate from public data, not an audit.

## Predictions and influencers

```bash
curl "https://cryptocurrency.cv/api/predictions?limit=20"
curl "https://cryptocurrency.cv/api/predictions?view=leaderboard"
curl "https://cryptocurrency.cv/api/influencers?ticker=BTC&limit=10"
```

`/api/predictions` holds predictions that users record with `POST`.

## Coverage gaps

```bash
curl "https://cryptocurrency.cv/api/coverage-gap?period=7d"
curl "https://cryptocurrency.cv/api/coverage-gap?action=topic&topic=restaking"
```

`action` is `report` (default), `gaps`, `trends`, `topic` or `sources`; `period` is `24h`, `7d` or `30d`.

## Content addressing

`/api/storage/cas` stores a text under the hash of its content and returns it by that hash.

```bash
curl -X POST https://cryptocurrency.cv/api/storage/cas \
  -H "Content-Type: application/json" \
  -d '{"content": "Article text"}'

# Use the cid from the answer
curl "https://cryptocurrency.cv/api/storage/cas?cid=CID"
```

## Academic access

Researchers can register an institution, then themselves, and receive a key for the academic routes, sent as `X-Academic-Key`.

```bash
curl -X POST https://cryptocurrency.cv/api/academic \
  -H "Content-Type: application/json" \
  -d '{"action": "register-institution", "name": "Example University", "type": "university", "country": "US", "domains": ["example.edu"]}'

curl -X POST https://cryptocurrency.cv/api/academic \
  -H "Content-Type: application/json" \
  -d '{"action": "register-researcher", "email": "researcher@example.edu", "name": "A. Researcher", "title": "PhD student", "institutionId": "INSTITUTION_ID"}'
```

Registrations are kept in memory and are lost when the server restarts. This key does not raise the limits of the other routes.
