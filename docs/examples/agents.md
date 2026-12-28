# AI Agents

Five Python scripts in [`examples/agents`](https://github.com/nirholas/cryptocurrency.cv/tree/main/examples/agents) that turn the API into trading signals, research, alerts, digests and a sentiment dashboard. They are starting points to read and adapt, not trading advice.

| Agent | What it does |
|-------|--------------|
| [Trading Bot](#trading-bot) | Scores coins from news and prints buy, sell or hold signals |
| [Research Assistant](#research-assistant) | Answers a question with sources, or writes a report |
| [Alert Bot](#alert-bot) | Watches news and whale transfers, posts to a channel |
| [Digest Bot](#digest-bot) | Builds hourly, daily or weekly digests |
| [Sentiment Tracker](#sentiment-tracker) | Tracks sentiment per coin in the terminal |

## Quick start

No API key and no language model are needed:

```bash
git clone https://github.com/nirholas/cryptocurrency.cv.git
cd cryptocurrency.cv/examples/agents
pip install requests aiohttp rich

python trading-bot.py --coins BTC,ETH
```

This is the rule-based mode: signals and sentiment come from the API and from keyword scoring.

For text written by a model, install one provider and set its key:

```bash
pip install langchain-openai            # or langchain-anthropic
export OPENAI_API_KEY=...               # or ANTHROPIC_API_KEY, with --provider or --llm anthropic
```

The model id is in `create_llm()` near the top of each script. Without a key, a script says so and carries on without a model.

### Limits

Without a key, each IP address gets 20 requests an hour on the search, sentiment, breaking news and whale routes, and 120 on news and trending. The scripts stop or wait when they reach a limit. If you have an [API key](https://cryptocurrency.cv/pricing), set `CRYPTO_NEWS_API_KEY`.

## Trading Bot

```bash
python trading-bot.py --coins BTC,ETH,SOL
python trading-bot.py --scan --strategy conservative
python trading-bot.py --coins BTC,ETH --json | jq '.[] | {coin, signal, confidence}'
```

| Option | Meaning | Default |
|--------|---------|---------|
| `--coins` | Comma-separated symbols | `BTC,ETH,SOL` |
| `--strategy` | `conservative`, `moderate` or `aggressive` | `moderate` |
| `--scan` | Check every coin in the script's `COINS` list, strongest confidence first | |
| `--json` | Print only a JSON array of signals | |
| `--provider` | `openai` or `anthropic` for the AI step | `openai` |

| Strategy | Minimum confidence | Position size | Stop loss | Take profit |
|----------|--------------------|---------------|-----------|-------------|
| Conservative | 80% | 2% | 2% | 6% |
| Moderate | 70% | 5% | 3% | 10% |
| Aggressive | 60% | 10% | 5% | 15% |

Each coin takes two requests, so one `--scan` uses the whole anonymous allowance for the hour.

The bot prints signals only. It places no orders and has no backtesting mode.

## Research Assistant

```bash
python research-assistant.py                       # interactive
python research-assistant.py "What is happening with Ethereum L2s?"
python research-assistant.py --topic "bitcoin etf" --depth deep
python research-assistant.py --report "DeFi trends" --output report.md
```

| Option | Meaning | Default |
|--------|---------|---------|
| `query` or `--topic` | What to research | |
| `--depth` | `quick`, `standard` or `deep` | `standard` |
| `--report` | Write a report on this topic | |
| `--output` | File for the report | |
| `--provider` | `openai` or `anthropic` for the AI step | `openai` |

## Alert Bot

```bash
# Try it in the terminal first
python alert-bot.py --keywords "bitcoin,etf"
python alert-bot.py --breaking

# Send whale transfers above 10 million USD to Slack
export SLACK_WEBHOOK_URL="https://hooks.slack.com/services/..."
python alert-bot.py --whales --min-amount 10000000 --channel slack
```

| Option | Meaning | Default |
|--------|---------|---------|
| `--keywords` | Comma-separated keywords | |
| `--breaking` | Breaking news only | |
| `--whales`, `--min-amount` | Whale transfers above this USD amount | `1000000` |
| `--channel` | `console`, `telegram`, `discord`, `slack` or `webhook` | `console` |
| `--interval` | Seconds between checks | `300` |
| `--cooldown` | Minutes before the same alert repeats | `5` |

Channels are configured with environment variables:

| Channel | Variables | Extra package |
|---------|-----------|---------------|
| `telegram` | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | `python-telegram-bot` |
| `discord` | `DISCORD_WEBHOOK_URL` | `discord.py` |
| `slack` | `SLACK_WEBHOOK_URL` | `slack-sdk` |
| `webhook` | `WEBHOOK_URL` | |

Each check makes one request, and one more with `--whales` next to `--keywords` or `--breaking`. At the default interval the first case is 12 an hour and the second 24, so use `--interval 600` for the second if you have no API key.

## Digest Bot

```bash
python digest-bot.py --no-ai
python digest-bot.py --no-ai --frequency weekly --focus "defi,regulation"
python digest-bot.py --no-ai --output html --channel file
python digest-bot.py --no-ai --output json | jq '.stats'
```

| Option | Meaning | Default |
|--------|---------|---------|
| `--generate-now` | Build one digest and exit. This is the default | |
| `--schedule` | Cron expression, for example `'0 8 * * *'` (needs `apscheduler`) | |
| `--frequency` | `hourly`, `daily` or `weekly`: how far back to look | `daily` |
| `--focus` | Comma-separated news categories, or any words to search for | |
| `--output` | `markdown`, `html` (needs `jinja2`) or `json` | `markdown` |
| `--channel` | `console`, `file` or `email` | `console` |
| `--output-dir` | Folder for the `file` channel | `./digests` |
| `--no-ai` | Skip the AI summary | |
| `--llm` | `openai` or `anthropic` for the AI step | `openai` |

The `email` channel needs `aiosmtplib` and reads `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `DIGEST_EMAIL_TO`.

If you only need the digest itself, `GET /api/digest?period=24h` returns one without any script.

## Sentiment Tracker

```bash
python sentiment-tracker.py --no-ai
python sentiment-tracker.py --no-ai --coins btc,eth --interval 600
python sentiment-tracker.py --no-ai --coins btc --historical --hours 48
python sentiment-tracker.py --no-ai --export csv
```

| Option | Meaning | Default |
|--------|---------|---------|
| `--coins` | Comma-separated symbols | `btc,eth,sol` |
| `--all-coins` | Track every coin the script knows | |
| `--interval` | Seconds between updates. Each update makes one request per coin | `900` |
| `--alert-threshold` | Score change that raises an alert | `0.3` |
| `--historical`, `--hours` | Score the headlines of the past hours in four periods, then exit | `24` |
| `--export` | Write one `json` or `csv` export | |
| `--no-ai`, `--llm` | Skip the AI step, or choose its provider | `openai` |

Install `nltk` for finer scores. Without it, the tracker counts keywords.

## Related

- [AI Platforms](ai-platforms.md)
- [LangChain](langchain.md)
- [API Reference](../API.md)
