#!/usr/bin/env python3

# Copyright 2024-2026 nirholas. All rights reserved.
# SPDX-License-Identifier: SEE LICENSE IN LICENSE
# https://github.com/nirholas/cryptocurrency.cv
#
# This file is part of free-crypto-news.
# Unauthorized copying, modification, or distribution is strictly prohibited.
# For licensing inquiries: nirholas@users.noreply.github.com

"""
🔬 AI Research Assistant Agent

A comprehensive research assistant that helps you:
- Deep-dive into any crypto topic
- Analyze trends and patterns across news
- Generate research reports with citations
- Answer complex questions about crypto markets

Features:
- Multi-source research (300+ news outlets)
- Citation tracking with links
- Trending topics and news sentiment
- Export to Markdown
- Conversation memory for follow-up questions

Usage:
    python research-assistant.py                                    # Interactive mode
    python research-assistant.py "What's happening with Bitcoin ETFs?"
    python research-assistant.py --topic "Ethereum L2s" --depth deep
    python research-assistant.py --report "DeFi Trends" --output report.md

Requirements:
    pip install requests rich
    pip install langchain-openai        # or langchain-anthropic, for written answers

Author: Free Crypto News
"""

import argparse
import os
import sys
from datetime import datetime
from typing import Optional, List, Dict

import requests

# Rich console
try:
    from rich.console import Console
    from rich.markdown import Markdown
    from rich.panel import Panel
    from rich.progress import Progress, SpinnerColumn, TextColumn
    from rich.prompt import Prompt
    console = Console()
    RICH_AVAILABLE = True
except ImportError:
    RICH_AVAILABLE = False
    console = None


# =============================================================================
# CONFIGURATION
# =============================================================================

API_BASE = "https://cryptocurrency.cv"

HEADERS = {"Accept": "application/json"}
if os.environ.get("CRYPTO_NEWS_API_KEY"):
    HEADERS["X-API-Key"] = os.environ["CRYPTO_NEWS_API_KEY"]


def api_get(path: str, **params) -> dict:
    """GET an API route. Returns {} on an error.

    Stops the script when the rate limit is reached, because the API blocks
    an address that keeps calling after a 429.
    """
    try:
        response = requests.get(f"{API_BASE}{path}", params=params, headers=HEADERS, timeout=20)
        if response.status_code == 429:
            wait = response.headers.get("Retry-After", "3600")
            sys.exit(f"Rate limit reached. Try again in {wait} seconds, or set CRYPTO_NEWS_API_KEY.")
        response.raise_for_status()
        return response.json()
    except requests.RequestException as e:
        print(f"{path}: {e}", file=sys.stderr)
        return {}


def create_llm(provider: str):
    """Create the chat model, or return None when its key or package is missing."""
    key = "ANTHROPIC_API_KEY" if provider == "anthropic" else "OPENAI_API_KEY"
    if not os.environ.get(key):
        print(f"{key} is not set, so AI text is off.", file=sys.stderr)
        return None
    try:
        if provider == "anthropic":
            from langchain_anthropic import ChatAnthropic
            return ChatAnthropic(model="claude-sonnet-5-6", max_tokens=4096)
        from langchain_openai import ChatOpenAI
        return ChatOpenAI(model="gpt-6.3-astra")
    except ImportError:
        print(f"langchain-{provider} is not installed, so AI text is off.", file=sys.stderr)
        return None

RESEARCH_SYSTEM_PROMPT = """You are an expert cryptocurrency research assistant with access to real-time news from 300+ trusted sources.

Your capabilities:
1. Analyze crypto news and identify key trends
2. Provide comprehensive answers with citations
3. Generate research reports on any crypto topic
4. Track sentiment and market narratives
5. Explain complex DeFi, NFT, and blockchain concepts

Guidelines:
- Always cite your sources with article titles and outlets
- Be objective and present multiple perspectives
- Highlight risks and uncertainties
- Use data and specific examples
- Structure your responses clearly with headers
- If you don't have enough information, say so"""

RESEARCH_DEPTHS = {
    "quick": {"articles": 5, "description": "Quick overview with top headlines"},
    "standard": {"articles": 15, "description": "Balanced research with multiple sources"},
    "deep": {"articles": 30, "description": "Comprehensive analysis with all available data"},
}


# =============================================================================
# API FUNCTIONS
# =============================================================================

def search_news(query: str, limit: int = 15) -> List[Dict]:
    """Search news by query."""
    return api_get("/api/search", q=query, limit=limit).get("articles", [])


def get_latest_news(limit: int = 15) -> List[Dict]:
    """Get the latest news on any topic."""
    return api_get("/api/news", limit=limit).get("articles", [])


def get_trending_topics(limit: int = 5) -> List[Dict]:
    """Get trending topics, each with a mention count and a sentiment."""
    return api_get("/api/trending", limit=limit).get("trending", [])


def summarize_sentiment(articles: List[Dict]) -> str:
    """Count positive and negative headlines."""
    positive = ("surge", "rally", "gain", "rise", "soar", "record", "adoption", "approve", "growth", "bullish")
    negative = ("crash", "drop", "fall", "plunge", "decline", "hack", "fraud", "lawsuit", "loss", "bearish")
    titles = [a["title"].lower() for a in articles]
    up = sum(any(w in t for w in positive) for t in titles)
    down = sum(any(w in t for w in negative) for t in titles)
    label = "positive" if up > down else "negative" if down > up else "mixed"
    return f"{label} ({up} positive and {down} negative of {len(titles)} headlines, by keyword)"


# =============================================================================
# RESEARCH ASSISTANT
# =============================================================================

class ResearchAssistant:
    """AI-powered crypto research assistant."""
    
    def __init__(self, provider: str = "openai", depth: str = "standard"):
        self.provider = provider
        self.depth = RESEARCH_DEPTHS.get(depth, RESEARCH_DEPTHS["standard"])
        self.conversation_history = []
        
        self.llm = create_llm(provider)
    
    def research(self, query: str) -> str:
        """Conduct research on a topic."""
        if not self.llm:
            return self._simple_research(query)
        
        # Gather context
        context = self._gather_context(query)
        
        # Build prompt with context
        prompt = f"""Based on the following recent news and data, answer this research question:

**Question:** {query}

**Recent News Context:**
{context}

Provide a comprehensive answer with:
1. Key findings and trends
2. Specific citations from the articles
3. Different perspectives if applicable
4. Potential implications
5. Any gaps in information

Format your response in clear Markdown."""

        self.conversation_history.append(("human", prompt))
        
        try:
            response = self.llm.invoke([
                ("system", RESEARCH_SYSTEM_PROMPT),
                *self.conversation_history
            ])
            
            self.conversation_history.append(("ai", response.text))
            return response.text
        except Exception as e:
            self.conversation_history.pop()
            return f"Error during research: {e}"
    
    def _gather_context(self, query: str) -> str:
        """Gather relevant news context for the query."""
        articles = search_news(query, limit=self.depth["articles"])
        
        if not articles:
            # Try broader search
            articles = get_latest_news(self.depth["articles"])
        
        context_parts = []
        for i, article in enumerate(articles, 1):
            context_parts.append(
                f"[{i}] **{article['title']}**\n"
                f"Source: {article['source']} | Published: {article['timeAgo']}\n"
                f"Description: {article.get('description') or 'N/A'}\n"
            )
        
        return "\n".join(context_parts) if context_parts else "No relevant articles found."
    
    def _simple_research(self, query: str) -> str:
        """Simple research without LLM."""
        articles = search_news(query, limit=self.depth["articles"])
        
        if not articles:
            return f"No articles found for '{query}'"
        
        result = [f"# Research: {query}\n"]
        result.append(f"Found {len(articles)} relevant articles:\n")
        
        for i, article in enumerate(articles, 1):
            result.append(f"## {i}. {article['title']}")
            result.append(f"**Source:** {article['source']} | **Published:** {article['timeAgo']}")
            if article.get('description'):
                result.append(f"\n{article['description']}\n")
            result.append(f"[Read more]({article['link']})\n")
        
        return "\n".join(result)
    
    def generate_report(self, topic: str, output_file: Optional[str] = None) -> str:
        """Generate a comprehensive research report."""
        if RICH_AVAILABLE:
            with Progress(
                SpinnerColumn(),
                TextColumn("[progress.description]{task.description}"),
                console=console
            ) as progress:
                task = progress.add_task("Gathering news...", total=2)
                
                # Gather data
                main_articles = search_news(topic, limit=20)
                progress.update(task, advance=1, description="Analyzing trends...")
                
                trending = get_trending_topics()
                progress.update(task, advance=1, description="Generating report...")
        else:
            print("Gathering data...")
            main_articles = search_news(topic, limit=20)
            trending = get_trending_topics()
        
        # Build report
        report = self._build_report(topic, main_articles, trending)
        
        # Save to file if specified
        if output_file:
            with open(output_file, 'w') as f:
                f.write(report)
            if RICH_AVAILABLE:
                console.print(f"[green]✓ Report saved to {output_file}[/]")
            else:
                print(f"✓ Report saved to {output_file}")
        
        return report
    
    def _build_report(self, topic: str, articles: list, trending: list) -> str:
        """Build a formatted research report."""
        timestamp = datetime.now().strftime("%Y-%m-%d %H:%M")
        
        report = f"""# Research Report: {topic}

**Generated:** {timestamp}  
**Articles Analyzed:** {len(articles)}

---

## Executive Summary

This report analyzes {len(articles)} articles about {topic} from multiple crypto news sources.

**Headline sentiment:** {summarize_sentiment(articles)}

---

## Key Headlines

"""
        # Add top articles
        for i, article in enumerate(articles[:10], 1):
            report += f"{i}. **{article['title']}**  \n"
            report += f"   *{article['source']}* — {article['timeAgo']}  \n"
            if article.get('description'):
                report += f"   > {article['description'][:200]}...  \n"
            report += "\n"
        
        # Add trending context
        if trending:
            report += "\n---\n\n## Trending Across Crypto News\n\n"
            for topic_info in trending:
                report += f"- {topic_info['topic']}: {topic_info['count']} mentions, {topic_info['sentiment']}\n"
        
        # Add sources
        report += "\n---\n\n## Sources\n\n"
        sources = set(a['source'] for a in articles)
        for source in sorted(sources):
            count = sum(1 for a in articles if a['source'] == source)
            report += f"- {source}: {count} articles\n"
        
        report += f"""
---

## Methodology

This report was generated using the Free Crypto News API, which aggregates content from 300+ trusted cryptocurrency news sources. Headline sentiment is a keyword count.

**Disclaimer:** This report is for informational purposes only and should not be considered financial advice. Always do your own research before making investment decisions.

---

*Generated by Free Crypto News Research Assistant*  
*https://github.com/nirholas/cryptocurrency.cv*
"""
        
        return report
    
    def clear_history(self):
        """Clear conversation history."""
        self.conversation_history = []


# =============================================================================
# INTERACTIVE MODE
# =============================================================================

def interactive_mode(assistant: ResearchAssistant):
    """Run interactive research session."""
    if RICH_AVAILABLE:
        console.print(Panel.fit(
            "[bold cyan]🔬 AI Research Assistant[/]\n"
            "Ask any question about cryptocurrency markets.\n"
            "Commands: /report <topic>, /clear, /exit",
            border_style="cyan"
        ))
    else:
        print("\n🔬 AI Research Assistant")
        print("Ask any question about cryptocurrency markets.")
        print("Commands: /report <topic>, /clear, /exit\n")
    
    while True:
        try:
            if RICH_AVAILABLE:
                query = Prompt.ask("\n[bold cyan]You[/]")
            else:
                query = input("\nYou: ").strip()
            
            if not query:
                continue
            
            # Handle commands
            if query.lower() == "/exit":
                print("Goodbye!")
                break
            elif query.lower() == "/clear":
                assistant.clear_history()
                print("Conversation cleared.")
                continue
            elif query.lower().startswith("/report "):
                topic = query[8:].strip()
                report = assistant.generate_report(topic, f"report_{topic.replace(' ', '_').lower()}.md")
                if RICH_AVAILABLE:
                    console.print(Markdown(report))
                else:
                    print(report)
                continue
            
            # Regular research query
            if RICH_AVAILABLE:
                with console.status("[bold green]Researching..."):
                    response = assistant.research(query)
                console.print("\n[bold green]Assistant:[/]")
                console.print(Markdown(response))
            else:
                print("Researching...")
                response = assistant.research(query)
                print(f"\nAssistant:\n{response}")
                
        except KeyboardInterrupt:
            print("\nGoodbye!")
            break


# =============================================================================
# MAIN
# =============================================================================

def main():
    parser = argparse.ArgumentParser(description="AI Research Assistant")
    parser.add_argument("query", nargs="?", help="Research query")
    parser.add_argument("--topic", type=str, help="Topic for research")
    parser.add_argument("--depth", type=str, default="standard",
                        choices=["quick", "standard", "deep"],
                        help="Research depth")
    parser.add_argument("--provider", type=str, default="openai",
                        choices=["openai", "anthropic"],
                        help="LLM provider")
    parser.add_argument("--report", type=str, help="Generate report on topic")
    parser.add_argument("--output", type=str, help="Output file for report")
    
    args = parser.parse_args()
    
    # Create assistant
    assistant = ResearchAssistant(provider=args.provider, depth=args.depth)
    
    if args.report:
        # Generate report
        report = assistant.generate_report(args.report, args.output)
        if RICH_AVAILABLE:
            console.print(Markdown(report))
        else:
            print(report)
    elif args.query or args.topic:
        # Single query
        query = args.query or args.topic
        if RICH_AVAILABLE:
            with console.status("[bold green]Researching..."):
                response = assistant.research(query)
            console.print(Markdown(response))
        else:
            print("Researching...")
            response = assistant.research(query)
            print(response)
    else:
        # Interactive mode
        interactive_mode(assistant)


if __name__ == "__main__":
    main()
