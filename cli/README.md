# fcn: Free Crypto News CLI

Crypto news, prices and market data from [cryptocurrency.cv](https://cryptocurrency.cv) in your terminal. No dependencies. Needs Node 22.20+ or 24.5+.

## Install

The CLI is not on npm yet. Install it from a clone:

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/cli
npm link
fcn --version
```

Or run it without installing: `node index.js news`.

## Commands

| Command | Shows |
|---------|-------|
| `fcn news` | Latest news. Add `--category bitcoin` for one category |
| `fcn search "ethereum etf"` | Full-text search |
| `fcn prices` | Top coins by market cap |
| `fcn market` | Total market cap, volume and dominance |
| `fcn fear-greed` | Fear & Greed Index |
| `fcn gas` | Ethereum gas prices |
| `fcn trending` | Topics in the news, with mention counts |
| `fcn sources` | Every news source |
| `fcn ask "Why did Bitcoin move today?"` | An answer from current news |
| `fcn watch eth` | One coin's price, updated every minute. Takes a symbol, name or CoinGecko id |

## Options

| Option | Meaning | Default |
|--------|---------|---------|
| `--limit`, `-l` | Number of results, for `news`, `search`, `prices` and `trending` | `10` |
| `--category` | News category, for `news` | |
| `--format` | `table`, `json` or `csv` | `table` |
| `--no-color` | Plain output. Setting `NO_COLOR` does the same | |
| `--help`, `-h` | Show help | |
| `--version` | Show the version | |

## Piping

`json` and `csv` print only data to standard output. Progress and errors go to standard error.

```bash
fcn prices --limit 100 --format csv > prices.csv
fcn prices --format json | jq '.coins[] | select(.price_change_percentage_24h > 5) | .name'
fcn search "bitcoin etf" --format json | jq -r '.articles[] | "\(.title)\n  \(.link)"'
fcn fear-greed --format json | jq '.current.value'
```

## Limits

The CLI sends no API key, so your IP address gets 120 requests an hour for `news`, `prices`, `fear-greed`, `sources`, `trending` and `watch`, and 20 for `search`, `market`, `gas` and `ask`. `news` prints at most 3 articles for the same reason; `search` is not capped.

## License

See [LICENSE](../LICENSE).
