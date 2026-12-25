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

function mount(over: Record<string, unknown>, at = '/wines') {
  const data = {
    activeRestaurantId: 'r1',
    authLoading: false,
    bottles: null,
    building: { titles: 0, bottles: 0, belowPar: 0, offBook: 0, parUnset: 0, wines: { titles: 0, bottles: 0, belowPar: 0, parUnset: 0 } },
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
    <MemoryRouter initialEntries={[at]}>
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

describe('/wines?show=low never turns an unread cellar into a clean bill of health', () => {
  const row = (stockLive: number, thresholdMin: number | null) => ({ inventoryId: 'i1', stockLive, thresholdMin, providerId: null, providerName: null, lastCountedAt: null });
  const wines = (over = {}) => ({ titles: 98, bottles: 400, belowPar: 42, offBook: 12, parUnset: 0, wines: { titles: 86, bottles: 300, belowPar: 0, parUnset: 0, ...over } });
  const low = (over: Record<string, unknown>) => mount({ booking: false, bottles: book, building: wines(), ...over }, '/wines?show=low');

  it('says it is not known when the cellar could not be read', () => {
    low({ cellarError: 'HTTP 503' });
    expect(screen.getByTestId('wine-none-shown')).toHaveTextContent('What is running low is not known: the cellar could not be read.');
    expect(screen.queryByText(/Nothing is running low/)).toBeNull();
    expect(screen.getByTestId('wine-register-count')).not.toHaveTextContent('0 of');
  });
  it('says the same when a re-read failed over rows read earlier', () => {
    low({ cellarKnown: true, cellarError: 'HTTP 503' });
    expect(screen.getByTestId('wine-none-shown')).toHaveTextContent('is not known');
    expect(screen.getByRole('alert')).toHaveTextContent('from the read before it');
  });
  it('says it is still being counted while the cellar loads', () => {
    low({});
    expect(screen.getByTestId('wine-none-shown')).toHaveTextContent('What is running low is not known yet: the cellar is still being counted.');
  });
  it('says so when only part of the library is read, and how many low wines are past it', () => {
    low({ cellarKnown: true, bookTruncated: true, building: wines({ belowPar: 9 }) });
    expect(screen.getByTestId('wine-none-shown')).toHaveTextContent('None in the part of the library read so far. 9 wines running low are further down it.');
    // The filter counts the same wines the head does.
    expect(screen.getByRole('group', { name: 'Cellar' })).toHaveTextContent(/In the cellar\s*86\s*Low\s*9/);
  });
  it('claims it only over a whole read, and names the wines with no par', () => {
    const clean = low({ cellarKnown: true });
    expect(screen.getByTestId('wine-none-shown')).toHaveTextContent('Nothing is running low.');
    clean.unmount();
    low({ cellarKnown: true, building: wines({ parUnset: 5 }) });
    expect(screen.getByTestId('wine-none-shown')).toHaveTextContent('No wine with a par set is running low. 5 have no par set.');
  });
  it('heads the page with the wines, not every item the house stocks', () => {
    mount({ booking: false, cellarKnown: true, bottles: [{ ...book[0], cellar: row(1, 4) }], building: wines({ titles: 74, belowPar: 24 }) });
    expect(screen.getByText('74', { selector: 'b' }).parentElement).toHaveTextContent('74 in the cellar · 24 running low');
    expect(screen.queryByText('98')).toBeNull();
  });
});

describe('/wines?wineId= says when the bottle it names is not here', () => {
  it('offers the rest of the library while part of it is unread', () => {
    mount({ booking: false, bottles: book, bookTruncated: true }, '/wines?wineId=b9');
    expect(screen.getByTestId('wine-link-missing')).toHaveTextContent('Load more, below, to look for it.');
  });
});
