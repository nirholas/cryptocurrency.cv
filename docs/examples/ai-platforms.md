# AI Platforms

Connect an AI assistant, editor or agent framework to live crypto news and market data.

Most platforms need one thing, the hosted MCP server:

```
https://cryptocurrency.cv/api/mcp
```

It speaks Streamable HTTP, needs no installation, and works without a key within the [anonymous limits](#limits).

| Platform | Where the URL goes | Full guide |
|----------|--------------------|------------|
| [ChatGPT](#chatgpt) | Plugins > Add custom MCP server | [chatgpt.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/ai-platforms/chatgpt.md) |
| [Claude](#claude) | `claude mcp add`, or Settings > Connectors | [claude.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/ai-platforms/claude.md) |
| [Cursor](#cursor) | `.cursor/mcp.json` | [cursor.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/ai-platforms/cursor.md) |
| [Windsurf](#windsurf) (Devin Desktop) | `.devin/mcp_config.json` | [windsurf.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/ai-platforms/windsurf.md) |
| [Continue](#continue) | `.continue/mcpServers/*.yaml` | [continue.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/ai-platforms/continue.md) |
| [LobeHub](#lobehub) | Settings > Connectors | [lobehub.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/ai-platforms/lobehub.md) |
| [Open WebUI](#open-webui) | Admin Settings > Integrations | [openwebui.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/ai-platforms/openwebui.md) |
| [LangChain](#langchain) | `MCPAdapter(url)` | [langchain.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/ai-platforms/langchain.md) |
| [CrewAI](#crewai) | `Agent(mcps=[url])` | [crewai.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/ai-platforms/crewai.md) |
| [AutoGPT](#autogpt) | MCP Tool block | [autogpt.md](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/ai-platforms/autogpt.md) |

## ChatGPT

1. On the web, open [ChatGPT Plugins](https://chatgpt.com/plugins), select the plus button, then **Add custom MCP server**.
2. Enter the URL above and choose **No authentication**.
3. Select **Create as a plugin**, install it, and type `@` in a chat to use it.

Custom GPTs with OpenAPI Actions reached their standard retirement date on December 11, 2026.

## Claude

Claude Code:

```bash
claude mcp add --transport http crypto-news https://cryptocurrency.cv/api/mcp
```

Claude Desktop and claude.ai: open **Settings > Connectors** and add a custom connector with the URL. The Desktop config file only takes [local servers](../integrations/mcp.md#option-2-local-server-stdio).

## Cursor

`.cursor/mcp.json` in a project, or `~/.cursor/mcp.json` for all of them:

```json
{
  "mcpServers": {
    "crypto-news": {
      "url": "https://cryptocurrency.cv/api/mcp"
    }
  }
}
```

## Windsurf

Windsurf is now Devin Desktop. Put the same JSON as for Cursor in `.devin/mcp_config.json`, or in `~/.config/devin/mcp_config.json` for all projects.

## Continue

`.continue/mcpServers/crypto-news.yaml`, used in Agent mode:

```yaml
name: Crypto News
version: 0.0.1
schema: v1
mcpServers:
  - name: crypto-news
    type: streamable-http
    url: https://cryptocurrency.cv/api/mcp
```

## LobeHub

Open **Settings > Connectors**, add an HTTP server with the URL, then select it under **Agent Settings > Connectors**.

## Open WebUI

An administrator opens **Settings > Integrations**, clicks **+** next to **Connectors**, chooses **MCP**, and enters the URL with no authentication. The full guide also has a small Python tool for local models that struggle with a long tool list.

## LangChain

```python
from langchain.agents import create_agent
from langchain.mcp import MCPAdapter


async def ask(question: str) -> str:
    async with MCPAdapter("https://cryptocurrency.cv/api/mcp") as adapter:
        agent = create_agent("anthropic:claude-sonnet-5-6", await adapter.list_tools())
        result = await agent.ainvoke({"messages": [{"role": "user", "content": question}]})
        return result["messages"][-1].text
```

See [LangChain](langchain.md) for installation and custom tools.

## CrewAI

```python
from crewai import Agent

researcher = Agent(
    role="Crypto researcher",
    goal="Find and cite crypto news",
    backstory="You check every claim against a source.",
    mcps=[
        "https://cryptocurrency.cv/api/mcp#get_crypto_news",
        "https://cryptocurrency.cv/api/mcp#search_crypto_news",
    ],
)
```

## AutoGPT

On the AutoGPT Platform, add the **MCP Tool** block, enter the URL, and pick a tool. AutoGPT Classic plugins are obsolete.

## Any other language or framework

Call the REST API. There is nothing to sign and no SDK to install:

```bash
curl "https://cryptocurrency.cv/api/search?q=bitcoin+etf&limit=5"
curl "https://cryptocurrency.cv/api/sentiment?asset=BTC"
curl "https://cryptocurrency.cv/api/fear-greed"
```

The most used endpoints and their response fields are in the [REST quick reference](https://github.com/nirholas/cryptocurrency.cv/blob/main/examples/ai-platforms/README.md#rest-quick-reference). Everything else is in the [API Reference](../API.md).

## Limits

Without a key, each IP address gets 120 requests per hour on the free-tier routes (news, prices, market, fear-greed, trending, archive and a few more) and 20 per hour on other routes. `/api/news` returns at most 3 articles per request. An `X-API-Key` raises the limits; see [pricing](https://cryptocurrency.cv/pricing).

## Related

- [MCP Server](../integrations/mcp.md)
- [AI Agents](agents.md)
- [API Reference](../API.md)
