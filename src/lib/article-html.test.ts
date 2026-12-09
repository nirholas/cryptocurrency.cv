/**
 * Both article sanitizers (DOMPurify on Node.js, sanitize-html in the Cloudflare
 * Workers build) must strip the same attack vectors and keep the same text.
 */
import { describe, expect, it } from 'vitest';

import { sanitizeArticleHtml as sanitizeNode } from './article-html';
import { sanitizeArticleHtml as sanitizeWorkers } from './article-html.workers';

const implementations = [
  ['Node.js (DOMPurify)', sanitizeNode],
  ['Workers (sanitize-html)', sanitizeWorkers],
] as const;

/** The plain-text extraction the article route applies after sanitizing. */
function toText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

const VECTORS = [
  '<script>alert(1)</script><p>after</p>',
  '<img src=x onerror="alert(1)"><p>after</p>',
  '<a href="javascript:alert(1)">link</a>',
  '<a href="JaVaScRiPt:alert(1)">link</a>',
  '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">link</a>',
  '<svg><script>alert(1)</script></svg><p>after</p>',
  '<iframe src="https://evil.example"></iframe><p>after</p>',
  '<p onclick="alert(1)" style="background:url(javascript:alert(1))">styled</p>',
  '<style>body{display:none}</style><p>after</p>',
  '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
  '<form action="https://evil.example"><input name="x"></form><p>after</p>',
];

describe.each(implementations)('sanitizeArticleHtml, %s', (_name, sanitize) => {
  it.each(VECTORS)('neutralizes %s', (vector) => {
    const clean = sanitize(vector);
    expect(clean).not.toMatch(/<script|<img|<svg|<iframe|<style|<form|<input|<math/i);
    expect(clean).not.toMatch(/\son\w+=/i);
    expect(clean).not.toMatch(/javascript:|data:text/i);
    expect(clean).not.toMatch(/\sstyle=/i);
  });

  it('keeps formatting tags, their text, and http links', () => {
    const clean = sanitize(
      '<article><h2>Title</h2><p>Some <strong>bold</strong> and <em>em</em>.</p><a href="https://example.com/x" target="_blank" rel="x">read</a><ul><li>one</li></ul></article>',
    );
    expect(clean).toContain('<h2>Title</h2>');
    expect(clean).toContain('<strong>bold</strong>');
    expect(clean).toContain('<a href="https://example.com/x">read</a>');
    expect(clean).toContain('<li>one</li>');
    expect(clean).not.toMatch(/<article|target=|rel=/);
  });

  it('drops the text of script and style but keeps the text of other removed tags', () => {
    const clean = sanitize('<div><span>kept</span><script>var gone = 1</script><style>.gone{}</style></div>');
    expect(toText(clean)).toBe('kept');
  });
});

describe('sanitizeArticleHtml parity', () => {
  it.each([
    ...VECTORS,
    '<main><h1>Rates &amp; markets</h1><p>Index is &lt;100&gt; today.</p><table><tr><td>cell</td></tr></table></main>',
    '<p>Line one<br>Line two</p><blockquote>quoted <code>code</code></blockquote>',
  ])('extracts the same text from %s', (html) => {
    expect(toText(sanitizeWorkers(html))).toBe(toText(sanitizeNode(html)));
  });
});
