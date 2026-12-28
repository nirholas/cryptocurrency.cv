import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/NewsCard', () => ({
  NewsCardDefault: ({ article }: { article: { title: string } }) => <p>{article.title}</p>,
}));

import { LoadMoreButton } from '@/components/LoadMoreButton';

const page = (from: number, size = 20) =>
  Array.from({ length: size }, (_, i) => ({ title: `Story ${from + i}`, link: `l${from + i}` }));

function serve(pages: Record<string, unknown[]>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const number = new URL(String(url), 'http://x').searchParams.get('page') as string;
    return new Response(JSON.stringify({ articles: pages[number] ?? [] }));
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('LoadMoreButton', () => {
  it('skips pages that only repeat what is shown', async () => {
    const fetchSpy = serve({ '1': page(1), '2': page(21) });
    render(<LoadMoreButton initialPage={1} shown={page(1).map((a) => a.link)} />);

    fireEvent.click(screen.getByRole('button'));

    await screen.findByText('Story 21');
    expect(screen.queryByText('Story 1')).toBeNull();
    expect(String(fetchSpy.mock.calls[0][0])).toContain('sources=homepage');
    expect(screen.getByRole('button').textContent).toBe('Load More');
  });

  it('shows an article once and stops after the last page', async () => {
    const fetchSpy = serve({ '2': page(1), '3': page(20, 5) });
    render(<LoadMoreButton slug="defi" />);

    fireEvent.click(screen.getByRole('button'));
    await screen.findByText('Story 20');
    fireEvent.click(screen.getByRole('button'));
    await screen.findByText('Story 24');

    expect(screen.getAllByText('Story 20')).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole('button')).toBeNull());
    expect(String(fetchSpy.mock.calls[0][0])).toContain('category=defi');
  });
});
