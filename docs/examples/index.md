# Examples Overview

Small programs that call the API. The source of each is in [`examples/`](https://github.com/nirholas/cryptocurrency.cv/tree/main/examples).

## Languages

| Example | Contents |
|---------|----------|
| [React](react.md) | Components for news, prices, charts and live updates |
| [Rust](rust.md) | News, trading data, AI routes, portfolio and streaming |
| [C#](csharp.md) | Client in one file |
| [Kotlin](kotlin.md) | Client in one file, for the JVM and Android |
| [Swift](swift.md) | Client in one file |

Python, JavaScript, TypeScript, Go and shell examples are in the [`examples/`](https://github.com/nirholas/cryptocurrency.cv/tree/main/examples) folder. Packages for more languages: [SDKs](../sdks/index.md).

## AI

| Example | Contents |
|---------|----------|
| [AI platforms](ai-platforms.md) | Set-up for Claude, ChatGPT, Cursor and others |
| [Agents](agents.md) | Research, alert, digest and sentiment agents |
| [LangChain](langchain.md) | News tools for LangChain |

## Chat bots

| Example | Language |
|---------|----------|
| [Slack](slack.md) | JavaScript |
| [Discord](discord.md) | JavaScript |
| [Telegram](telegram.md) | Python |

## Quick start

=== "Python"

    ```python
    import requests

    response = requests.get("https://cryptocurrency.cv/api/news", params={"limit": 3}, timeout=30)
    response.raise_for_status()
    for article in response.json()["articles"]:
        print(article["title"], article["link"])
    ```

=== "JavaScript"

    ```javascript
    const response = await fetch('https://cryptocurrency.cv/api/news?limit=3');
    const { articles } = await response.json();
    for (const article of articles) console.log(article.title, article.link);
    ```

=== "cURL"

    ```bash
    curl "https://cryptocurrency.cv/api/news?limit=3"
    ```

Without a key an IP address gets 120 requests an hour on news and market routes and 20 an hour on most others, and `/api/news` returns at most 3 articles. A [key](https://cryptocurrency.cv/keys) raises the limits.
