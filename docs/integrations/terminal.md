# Terminal Dashboard

A full-screen crypto news dashboard for your terminal, built with blessed. It lives in the [`terminal/`](https://github.com/nirholas/cryptocurrency.cv/tree/main/terminal) folder of the repository. For single commands and scripts, use the [CLI](cli.md) instead.

## Installation

It is not on npm yet. It needs Node 22.20+ or 24.5+.

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/terminal
npm install
node index.js
```

To get a `crypto-news` command, run `npm link` in the same folder.

## Usage

```bash
node index.js                        # dashboard, refreshed every 5 minutes
node index.js --watch                # dashboard, refreshed when news arrives
node index.js --minimal              # print headlines and exit
node index.js --source coindesk      # one news source
node index.js --ticker BTC           # one coin
```

| Option | Meaning | Default |
|--------|---------|---------|
| `-w`, `--watch` | Follow the live event stream, `/api/sse` | |
| `-l`, `--limit` | Number of articles | `20` |
| `-s`, `--source` | Source key, from [`/api/sources`](https://cryptocurrency.cv/api/sources) | |
| `-t`, `--ticker` | Only news and sentiment about one coin | |
| `--minimal` | Headlines only, without the dashboard | |

| Key | Action |
|-----|--------|
| `r` | Refresh |
| `q`, `Esc`, `Ctrl+C` | Quit |

## Limits

Without a key, `/api/news` returns at most 3 articles, whatever the `--limit`, and each IP address gets 120 requests an hour for news and prices and 20 for search and sentiment. Set `CRYPTO_NEWS_API_KEY` to a [key](https://cryptocurrency.cv/keys) to raise that.

## Related

- [CLI](cli.md)
- [Real-Time API](../REALTIME.md)
- [API Reference](../API.md)
