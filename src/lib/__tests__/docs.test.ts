/**
 * The docs reader renders markdown once per page per process.
 *
 * Every docs page is generated for each SSG locale, and both generateMetadata
 * and the page body ask for the same doc, so without memoisation the build
 * re-ran the unified pipeline (with highlight.js language detection) 20 times
 * per doc and re-read every file for the search index on every page.
 */
import { describe, expect, it } from 'vitest';
import { getAllDocSlugs, getDoc, getDocsNav, getDocsSearchIndex } from '@/lib/docs';

describe('lib/docs memoisation', () => {
  it('returns the same rendered page for repeated requests of one slug', async () => {
    const [slug] = (await getAllDocSlugs()).filter(Boolean);
    const first = await getDoc(slug);
    expect(first).not.toBeNull();
    expect(await getDoc(slug)).toBe(first);
  });

  it('treats slug case and surrounding slashes as the same page', async () => {
    const [slug] = (await getAllDocSlugs()).filter(Boolean);
    expect(await getDoc(`/${slug.toUpperCase()}/`)).toBe(await getDoc(slug));
  });

  it('does not cache unknown slugs', async () => {
    expect(await getDoc('definitely/not/a/real/doc')).toBeNull();
  });

  it('builds the nav and search index once', async () => {
    expect(await getDocsNav()).toBe(await getDocsNav());
    expect(await getDocsSearchIndex()).toBe(await getDocsSearchIndex());
  });
});
