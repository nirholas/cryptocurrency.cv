// Copyright 2024-2026 nirholas. All rights reserved.
// SPDX-License-Identifier: SEE LICENSE IN LICENSE
// https://github.com/nirholas/cryptocurrency.cv
//
// Turns an API answer into Alfred Script Filter JSON. Called by crypto-news.sh,
// with osascript on macOS (JavaScript for Automation) or with node.

const SITE = 'https://cryptocurrency.cv';

const COMMANDS = [
  ['news', 'Latest crypto news'],
  ['breaking', 'News from the last two hours'],
  ['bitcoin', 'Bitcoin news'],
  ['defi', 'DeFi news'],
  ['trending', 'Most mentioned topics'],
  ['search ', 'Search recent articles'],
];

function message(title, subtitle) {
  return { items: [{ title: title, subtitle: subtitle || '', valid: false }] };
}

function searchUrl(query) {
  return SITE + '/search?q=' + encodeURIComponent(query);
}

/** First 120 characters on one line. By code point: half an emoji is invalid JSON to Alfred. */
function shorten(text) {
  return Array.from(String(text || '').replace(/\s+/g, ' ')).slice(0, 120).join('');
}

function item(title, subtitle, url, siteUrl) {
  return {
    title: title,
    subtitle: subtitle,
    arg: url,
    quicklookurl: url,
    text: { copy: url, largetype: title },
    mods: { cmd: { arg: siteUrl, subtitle: 'Find on cryptocurrency.cv' } },
  };
}

/** Results, kept by Alfred for five minutes so that repeats cost no request. */
function results(items) {
  return { cache: { seconds: 300, loosereload: true }, items: items };
}

/** Why the API answered with an error, or null when it did not. */
function failure(status, data) {
  if (status === '200' && data) return null;
  const seconds = Number(data && data.retryAfter);
  const wait = seconds > 0 ? 'Try again in ' + Math.ceil(seconds / 60) + ' min. ' : '';
  if (status === '429') {
    return message('Rate limit reached', wait + 'An API key raises the limit (workflow configuration).');
  }
  if (status === '402') {
    return message('This command needs an API key', 'Add one in the workflow configuration.');
  }
  if (status === '000' || status === '') {
    return message('Could not reach cryptocurrency.cv', 'Check the internet connection.');
  }
  const detail = data && (data.message || data.error);
  return message('The API answered with an error (' + status + ')', wait + (detail || ''));
}

function run(argv) {
  const kind = argv[0];
  if (kind === 'prompt') {
    return JSON.stringify(message('Search crypto news', 'Type at least two characters, for example: search bitcoin etf'));
  }
  if (kind === 'commands') {
    const known = COMMANDS.filter((c) => c[0].indexOf(argv[1]) === 0);
    const items = (known.length > 0 ? known : COMMANDS).map((c) => ({
      title: c[0].trim(),
      subtitle: c[1],
      autocomplete: c[0],
      valid: false,
    }));
    if (known.length === 0) {
      items.unshift({
        title: 'Search for "' + argv[2] + '"',
        subtitle: 'Press Tab to search recent articles',
        autocomplete: 'search ' + argv[2],
        valid: false,
      });
    }
    return JSON.stringify({ items: items });
  }

  let data = null;
  try {
    data = JSON.parse(argv[2]);
  } catch (error) {
    // Not JSON: reported by status below.
  }
  const failed = failure(argv[1], data);
  if (failed) return JSON.stringify(failed);

  if (kind === 'trending') {
    const topics = (data.trending || []).map((topic) => {
      const headline = (topic.recentHeadlines || [])[0];
      const subtitle = topic.count + ' mentions • ' + topic.sentiment + (headline ? ' • ' + headline : '');
      return item(topic.topic, subtitle, searchUrl(topic.topic), searchUrl(topic.topic));
    });
    return JSON.stringify(topics.length > 0 ? results(topics) : message('No trending topics right now'));
  }

  const articles = (data.articles || []).map((article) => {
    const age = article.timeAgo || String(article.pubDate || '').slice(0, 10);
    return item(
      article.title,
      [article.source, age, shorten(article.description)].filter(Boolean).join(' • '),
      article.link,
      searchUrl(article.title),
    );
  });
  if (articles.length > 0) return JSON.stringify(results(articles));
  return JSON.stringify(
    kind === 'breaking'
      ? message('No breaking news', 'Nothing was published in the last two hours.')
      : message('No articles found', 'Try fewer or broader words.'),
  );
}

if (typeof process !== 'undefined') console.log(run(process.argv.slice(2)));
