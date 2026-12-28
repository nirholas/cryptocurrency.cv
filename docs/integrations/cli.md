# Command Line Interface (CLI)

`fcn` prints crypto news, prices and market data in your terminal. It has no dependencies and needs Node 22.20+ or 24.5+.

For a live full-screen view, see the [Terminal Dashboard](terminal.md).

## Installation

The CLI is in the `cli/` folder of the repository. It is not on npm yet.

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/cli
npm link
fcn --version
```

To run it without installing, use `node index.js` in place of `fcn`.

## Commands

```bash
fcn news                                  # latest headlines
fcn news --limit 5 --category bitcoin     # one category
fcn search "bitcoin etf"                  # full-text search
fcn prices --limit 25                     # top coins by market cap
fcn market                                # total market cap, volume, dominance
fcn fear-greed                            # Fear & Greed Index
fcn gas                                   # Ethereum gas prices
fcn trending                              # trending topics
fcn sources                               # news sources
fcn ask "Why did Bitcoin move today?"     # answer from current news
fcn watch eth                             # one coin's price, updated every minute
```

`watch` takes a symbol, a name or a CoinGecko id.

## Options

| Option | Meaning | Default |
|--------|---------|---------|
| `--limit`, `-l` | Number of results, for `news`, `search`, `prices` and `trending` | `10` |
| `--category` | News category, for `news` | |
| `--format` | `table`, `json` or `csv` | `table` |
| `--no-color` | Plain output. Setting `NO_COLOR` does the same | |
| `--help`, `-h` | Show help | |
| `--version` | Show the version | |

Categories are listed at [`/api/news/categories`](https://cryptocurrency.cv/api/news/categories).

## Scripting

`json` and `csv` print only data to standard output, so you can pipe them. Progress and errors go to standard error.

```bash
# Headlines with links
fcn search "bitcoin etf" --limit 5 --format json | jq -r '.articles[] | "\(.title)\n  \(.link)"'

# Prices as a spreadsheet
fcn prices --limit 100 --format csv > prices.csv

# Coins up more than 5% today
fcn prices --limit 100 --format json | jq -r '.coins[] | select(.price_change_percentage_24h > 5) | .name'

# Fear & Greed Index
fcn fear-greed --format json | jq -r '.current | "\(.value) (\(.valueClassification))"'
```

The JSON is the API's own response, so its fields are the ones in the [API Reference](../API.md).

A daily snapshot with cron (use the full path that `which fcn` prints):

```bash
0 9 * * * /usr/local/bin/fcn trending --format csv > "$HOME/crypto-trending.csv"
```

## Troubleshooting

**`fcn: command not found`.** Run `npm link` again inside `cli/`, and check that the `bin` folder under `npm prefix -g` is on your `PATH`.

**Rate limited (HTTP 429).** The CLI sends no API key, so it shares the anonymous limit of your IP: 120 requests an hour for `news`, `prices`, `fear-greed`, `sources`, `trending` and `watch`, and 20 for `search`, `market`, `gas` and `ask`. `news` prints at most 3 articles for the same reason; `search` is not capped. With an API key, call the API directly with `curl -H "X-API-Key: your-key"`.

## Related

- [Terminal Dashboard](terminal.md)
- [API Reference](../API.md)
- [Source code](https://github.com/nirholas/cryptocurrency.cv/tree/main/cli)
