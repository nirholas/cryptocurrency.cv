# Skills

[Agent Skills](https://agentskills.io) for the Free Crypto News API. Each folder holds a `SKILL.md` that teaches an AI agent one task.

## Skills that use the API

| Skill | What it does |
|-------|--------------|
| [crypto-news-briefing](./crypto-news-briefing/) | Turns the latest news into a structured market briefing |
| [market-sentiment](./market-sentiment/) | Reads the market from Fear & Greed, narratives and whale activity |
| [coin-research](./coin-research/) | Writes a research brief on one coin from news and market data |
| [rug-pull-news-check](./rug-pull-news-check/) | Checks what the news says about a project's credibility |
| [historical-trend-analysis](./historical-trend-analysis/) | Searches the archive for patterns and parallels |

In Claude Code, the plugin installs all five with the MCP server:

```
/plugin marketplace add nirholas/cryptocurrency.cv
/plugin install free-crypto-news@cryptocurrency-cv
```

In Grok Build:

```bash
grok plugin marketplace add nirholas/cryptocurrency.cv
grok plugin install free-crypto-news --trust
```

For another agent, copy a skill's folder into the directory that agent loads skills from.

The skills call `https://cryptocurrency.cv`. No key is needed within the [rate limits](https://cryptocurrency.cv/pricing); a [key](https://cryptocurrency.cv/keys) raises them.

The plugin ships copies of these folders. After changing one, run `npm run agents:sync`; a test fails while they differ.

## Playbooks for working on this repository

| Skill | What it does |
|-------|--------------|
| [add-data-source](./add-data-source/) | Adds one data source, step by step |
| [add-data-sources](./add-data-sources/) | Prompts for extending the data sources by category |
| [traffic-surge-runbook](./traffic-surge-runbook/) | Keeps the site up during a traffic spike |
| [scale-to-1m](./scale-to-1m/) | Prompts for scaling the infrastructure |
| [scale-to-million](./scale-to-million/) | Checklist for planning that scaling |
| [competitive-moat](./competitive-moat/) | Compares the project with other crypto data services |

[SCALING-PROMPTS.md](./SCALING-PROMPTS.md) collects the scaling prompts.

## License

All rights reserved. See [LICENSE](../LICENSE).
