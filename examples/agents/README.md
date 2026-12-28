# AI agent templates

Five Python scripts that turn the [cryptocurrency.cv](https://cryptocurrency.cv) API into signals, research, alerts, digests and a sentiment dashboard. They are starting points to adapt, not trading advice.

| Script | What it does |
|--------|--------------|
| [trading-bot.py](trading-bot.py) | Scores coins from news and prints buy, sell or hold signals |
| [research-assistant.py](research-assistant.py) | Answers a question with sources, or writes a report |
| [alert-bot.py](alert-bot.py) | Watches news and whale transfers, posts to Telegram, Discord, Slack or a webhook |
| [digest-bot.py](digest-bot.py) | Builds hourly, daily or weekly digests as Markdown, HTML or JSON |
| [sentiment-tracker.py](sentiment-tracker.py) | Tracks sentiment per coin in the terminal |

## Quick start

```bash
pip install requests aiohttp rich

python trading-bot.py --coins BTC,ETH
python research-assistant.py "What is happening with Ethereum L2s?"
python alert-bot.py --keywords "bitcoin,etf"
python digest-bot.py --no-ai
python sentiment-tracker.py --no-ai --coins btc,eth
```

No key is needed. For text written by a model, install `langchain-openai` or `langchain-anthropic` and set `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`. `requirements.txt` lists every optional package.

All options, channel settings and request limits are in [docs/examples/agents.md](../../docs/examples/agents.md), and `python <script> --help` prints them.

## Environment variables

| Variable | Used by |
|----------|---------|
| `CRYPTO_NEWS_API_KEY` | All scripts. Raises the request limits |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | AI text |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `DISCORD_WEBHOOK_URL`, `SLACK_WEBHOOK_URL`, `WEBHOOK_URL` | `alert-bot.py --channel` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `DIGEST_EMAIL_TO` | `digest-bot.py --channel email` |

## License

See [LICENSE](../../LICENSE).
