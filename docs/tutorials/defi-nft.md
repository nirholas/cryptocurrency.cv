# DeFi and NFT

Value locked, yields, protocol risk, stablecoins and NFT collections. DeFi figures come from DefiLlama.

| Route | Returns | Parameters |
|-------|---------|------------|
| `GET /api/defi` | DeFi news | `limit`, `lang` |
| `GET /api/defi/summary` | Total value locked, by chain and protocol | none |
| `GET /api/defi/yields` | Yield pools | `limit`, `chain`, `project`, `stable=true`, `min_tvl`, `min_apy`, `max_apy` |
| `GET /api/defi/yields/search` | Pools matching a word | `q` (required) |
| `GET /api/defi/protocol-health` | Risk score of one protocol | `protocol`, or `action=list` for the known ids |
| `GET /api/dex-volumes` | DEX trading volume | `top`, `chain` |
| `GET /api/stablecoins` | Stablecoins by supply | `limit`, `chains=true` |
| `GET /api/l2` | Layer 2 networks and their share | none |
| `GET /api/nft` | NFT news and market totals | `limit` |
| `GET /api/nft/collections/trending` | Collections by recent trading | `limit` (1-100, default 20) |
| `GET /api/nft/collections/search` | Find a collection | `q` (required) |
| `GET /api/nft/collections/[slug]` | One collection | none |
| `GET /api/nft/sales/recent` | Latest sales | `limit` (1-200, default 50) |

Without a key, each of these allows 20 requests an hour per IP (10 from a browser). See [Limits and keys](index.md#limits-and-keys).

---

## DeFi totals

```python
import requests

response = requests.get("https://cryptocurrency.cv/api/defi/summary", timeout=60)
response.raise_for_status()
data = response.json()

print(f"Total value locked: ${data['totalTvl'] / 1e9:.1f}B")
for protocol in data["topProtocols"][:10]:
    print(f"  {protocol['name']} ({protocol['category']}): ${protocol['tvl'] / 1e9:.1f}B")
```

`topProtocols` includes centralized exchanges, marked with the category `CEX`.

---

## Yields

=== "Python"

    ```python
    import requests

    response = requests.get(
        "https://cryptocurrency.cv/api/defi/yields",
        params={"stable": "true", "min_tvl": 10_000_000, "max_apy": 30, "limit": 10},
        timeout=60,
    )
    response.raise_for_status()

    for pool in response.json():
        print(
            f"{pool['project']} {pool['symbol']} on {pool['chain']}:"
            f" {pool['apy']:.2f}% (${pool['tvlUsd'] / 1e6:.0f}M)"
        )
    ```

=== "JavaScript"

    ```javascript
    const params = new URLSearchParams({ chain: "Arbitrum", min_tvl: "1000000", limit: "10" });
    const response = await fetch(`https://cryptocurrency.cv/api/defi/yields?${params}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    for (const pool of await response.json()) {
      console.log(pool.project, pool.symbol, `${pool.apy.toFixed(2)}%`);
    }
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/defi/yields?project=aave-v3&limit=5" | jq '.[] | {chain, symbol, apy, tvlUsd}'
    ```

`apy` is the sum of `apyBase` and `apyReward`. `ilRisk` says whether the pool is exposed to impermanent loss. Very high yields are usually short-lived rewards or data errors; `min_tvl` and `max_apy` filter most of them out.

---

## Protocol risk

```python
import requests

response = requests.get(
    "https://cryptocurrency.cv/api/defi/protocol-health",
    params={"protocol": "aave-v3"},
    timeout=60,
)
response.raise_for_status()
data = response.json()["data"]

risk = data["riskScore"]
print(f"{data['protocol']['name']}: {risk['overall']}/100, grade {risk['grade']}")
for factor in risk["factors"]:
    print(f"  {factor['name']}: {factor['score']} ({factor['details']})")
```

Higher is safer. The score is a rule-based estimate from public data. When a fact is missing, for example an audit that is not in the dataset, the factor scores low and `details` says so. `?action=list` returns the protocols you can ask for.

---

## DEX volume and stablecoins

```bash
curl -s "https://cryptocurrency.cv/api/dex-volumes?top=5" | jq '.dexes[] | {name, volume24h, dominance}'
curl -s "https://cryptocurrency.cv/api/dex-volumes?chain=solana" | jq '{total24h, change_1d}'
curl -s "https://cryptocurrency.cv/api/stablecoins?limit=5" | jq '.data[] | {symbol, circulatingUsd, price}'
```

---

## NFT collections

=== "Python"

    ```python
    import requests

    response = requests.get(
        "https://cryptocurrency.cv/api/nft/collections/trending",
        params={"limit": 5},
        timeout=60,
    )
    response.raise_for_status()

    for item in response.json():
        stats = item["collection"]["stats"]
        print(
            f"{item['rank']}. {item['collection']['name']} ({item['collection']['chain']}):"
            f" {stats['volume24h']:.1f} ETH in {stats['sales24h']} sales,"
            f" floor {stats['floorPrice']:.4f} ETH"
        )
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch("https://cryptocurrency.cv/api/nft/collections/search?q=azuki");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    for (const { name, slug, stats } of await response.json()) {
      console.log(`${name} (${slug}): floor ${stats.floorPrice} ETH`);
    }
    ```

=== "cURL"

    ```bash
    curl -s "https://cryptocurrency.cv/api/nft/sales/recent?limit=5" | jq '.[] | {collectionName, tokenId, price, currency, marketplace}'
    ```

Use the `slug` from a search with `/api/nft/collections/[slug]`.

---

## Next steps

- [Market data](market-data.md)
- [Trading data](trading-signals.md)
