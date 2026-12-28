# Crypto News Terminal Dashboard

A full-screen dashboard with news, prices, Fear & Greed, sentiment and trending topics from [cryptocurrency.cv](https://cryptocurrency.cv).

## Install

It is not on npm. It needs Node 22.20+ or 24.5+.

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/terminal
npm install
node index.js
```

`npm link` in the same folder adds a `crypto-news` command.

## Options

| Option | Description |
|--------|-------------|
| `-w, --watch` | Update when news arrives, over the live event stream |
| `-t, --ticker <symbol>` | Only news and sentiment about one coin (BTC, ETH, etc.) |
| `-l, --limit <number>` | Number of articles (default 20) |
| `-s, --source <source>` | One news source, by its key from `/api/sources` |
| `--minimal` | Print headlines and exit |

Press `r` to refresh and `q`, `Esc` or `Ctrl+C` to quit. Without `--watch` the news and prices refresh every 5 minutes.

## Limits

Without a key the API returns at most 3 articles for the latest news and allows 120 requests an hour for news and prices, 20 for search and sentiment. Set `CRYPTO_NEWS_API_KEY` to a [key](https://cryptocurrency.cv/keys) to raise that.

More: [terminal dashboard guide](../docs/integrations/terminal.md).

## License

Source-available, all rights reserved. See [LICENSE](../LICENSE).
