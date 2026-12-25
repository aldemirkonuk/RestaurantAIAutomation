/**
 * WineRegister holds still while the book is read (walk p12, /wines CLS 0.70 at a
 * phone, 0.49 at a desk): the head, the search and the pill are whole from first
 * paint, the list's frame holds its room, and nothing under it is drawn early.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import WineRegister from './WineRegister';
import type { CellarData } from './useCellarNextData';

vi.mock('../../../hooks/queries/useInventoryQueries', () => ({
  useCreateInventoryItem: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('../../../hooks/queries/useProviderQueries', () => ({
  useRecommendedProviders: () => ({ data: undefined, isError: false }),
}));

function mount(over: Record<string, unknown>) {
  const data = {
    activeRestaurantId: 'r1',
    authLoading: false,
    bottles: null,
    building: { titles: 0, bottles: 0, belowPar: 0, offBook: 0, parUnset: 0 },
    providers: [],
    bookTruncated: false,
    bookLimit: 500,
    loadingMoreBook: false,
    loadMoreBook: vi.fn(),
    booking: true,
    bookError: null,
    cellarKnown: false,
    cellarError: null,
    vendorsError: null,
    registers: null,
    registersLoading: false,
    registersError: null,
    live: { touched: {}, lastApplyMs: null },
    refetch: vi.fn(),
    ...over,
  } as unknown as CellarData;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <WineRegister data={data} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

const book = [
  { id: 'b1', name: 'Local Cab', producer: 'P', vintage: 2019, bottleSizeMl: 750, style: 'red', country: 'US', region: 'MI', listPrice: 20, marketPrice: null, grape: null, cellar: null },
];

describe('/wines holds still while the book is read', () => {
  it('draws the search, the filters and one waiting frame from first paint, and mounts no live note', () => {
    mount({ booking: true });
    expect(screen.getByRole('searchbox', { name: 'Search the register' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Cellar' })).toBeInTheDocument();
    expect(screen.getByTestId('wine-wait')).toHaveAttribute('data-wait', 'true');
    expect(screen.getByTestId('wine-register')).toHaveAttribute('data-settling', 'true');
    expect(screen.queryByTestId('wine-live-note')).not.toBeInTheDocument();
  });

  it('lets go once the book has answered', () => {
    mount({ booking: false, bottles: [] });
    expect(screen.queryByTestId('wine-wait')).toBeNull();
    expect(screen.getByTestId('wine-register')).not.toHaveAttribute('data-settling');
    expect(screen.getByTestId('wine-live-note')).toBeInTheDocument();
  });

  it('the waiting frame holds most of a screen, and moves nothing', () => {
    const css = readFileSync(resolve(__dirname, 'cellar-page.css'), 'utf8');
    const rule = css.match(/\.cl-frame\[data-wait='true'\] \{[^}]*\}/)?.[0] ?? '';
    expect(rule).toMatch(/min-height: 60vh/);
    expect(rule).not.toMatch(/transition|animation/);
  });

  it('says the cellar is still being counted, in the line the figures land in', () => {
    const waiting = mount({ booking: false, bottles: book, cellarKnown: false });
    expect(waiting.getByText('Counting the cellar…')).toBeInTheDocument();
  });
});

describe('the count line keeps one shape from first paint (walk p13)', () => {
  it('is the same element, holding one line, before and after the book lands capped', () => {
    const before = mount({ booking: true });
    const el1 = before.getByTestId('wine-register-count');
    expect(el1).toHaveTextContent('Opening the book…');
    const was = el1.className;
    before.unmount();
    const el2 = mount({ booking: false, bottles: book, bookTruncated: true }).getByTestId('wine-register-count');
    expect(el2.className).toBe(was);
    expect(el2).toHaveTextContent('first 500 read');
    expect(readFileSync(resolve(__dirname, 'cellar-page.css'), 'utf8')).toMatch(/\.cl-count \{[^}]*min-height: 20px/);
  });

  it('offers the next page after the list it makes longer', () => {
    mount({ booking: false, bottles: book, bookTruncated: true });
    const row = document.getElementById('wr-row-b1')!;
    const more = screen.getByTestId('wine-register-load-more');
    expect(row.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('the On hand column keeps its width before the cellar read lands (p16-2)', () => {
  const css = readFileSync(resolve(__dirname, 'cellar-next.css'), 'utf8');
  it('marks the header and every cell while the cellar read is pending', () => {
    const bottle = { id: 'w1', name: 'Barolo', producer: 'P', grape: null, style: 'Red', vintage: 2015, region: null, country: 'IT', bottleSizeMl: 750, listPrice: 90, marketPrice: null, cellar: null };
    const { container } = mount({ booking: false, cellarKnown: false, bottles: [bottle] });
    expect(container.querySelector('th.cl-col-onhand')).toHaveTextContent('On hand');
    expect(container.querySelectorAll('td.cl-col-onhand')).toHaveLength(1);
    expect(container.querySelector('td.cl-col-onhand')).toHaveTextContent('\u2014');
  });
  it('gives the column one width from 1001 to 1366, scoped, with no motion', () => {
    expect(css).toMatch(
      /min-width:\s*1001px\)\s*and\s*\(max-width:\s*1366px\)\s*\{\s*\.cl-table \.cl-col-onhand\s*\{\s*width:\s*168px;\s*min-width:\s*168px/,
    );
    expect(css.match(/\.cl-col-onhand[^{]*\{[^}]*\}/g)?.join('')).not.toMatch(/transition|animation/);
  });
});
