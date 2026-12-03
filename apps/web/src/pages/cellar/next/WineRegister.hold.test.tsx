/**
 * WineRegister holds still while the book is read (walk p12, /wines CLS 0.70 at a
 * phone, 0.49 at a desk). Until the read answers, the table frame and the control
 * rail keep the room they settle at, the signature waits (data-settling), and the
 * live note is not mounted; none of it moves, so no transition (ADR 0112).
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

describe('/wines holds still while the book is read', () => {
  it('holds the table frame and the rail, marks the page settling, and mounts no live note', () => {
    const { container } = mount({ booking: true });
    expect(container.querySelector('.cl-book-hold')).toHaveTextContent('Opening the book…');
    expect(container.querySelector('.cl-row-controls')).toHaveAttribute('data-hold', 'true');
    expect(screen.getByTestId('wine-register')).toHaveAttribute('data-settling', 'true');
    expect(screen.queryByTestId('wine-live-note')).not.toBeInTheDocument();
  });

  it('lets go once the book has answered', () => {
    const { container } = mount({ booking: false, bottles: [] });
    expect(container.querySelector('.cl-book-hold')).toBeNull();
    expect(container.querySelector('.cl-row-controls')).not.toHaveAttribute('data-hold');
    expect(screen.getByTestId('wine-register')).not.toHaveAttribute('data-settling');
    expect(screen.getByTestId('wine-live-note')).toBeInTheDocument();
  });
});

describe('the held room, in the stylesheet', () => {
  const css = readFileSync(resolve(__dirname, 'cellar-next.css'), 'utf8');
  it('holds 216px for the rail and 249px / 527px (768-1000) / 565px (1001-1366) / 603px (1367 up) for the frame, and moves nothing', () => {
    expect(css).toMatch(/\.cl-row-controls\[data-hold='true'\]\s*\{\s*min-height:\s*216px/);
    expect(css).toMatch(/max-width:\s*481px\)\s*\{[^}]*\{[^}]*\}\s*\.cl-book-hold\s*\{\s*min-height:\s*249px/);
    expect(css).toMatch(/min-width:\s*768px\)\s*and\s*\(max-width:\s*1000px\)\s*\{\s*\.cl-book-hold\s*\{\s*min-height:\s*527px/);
    expect(css).toMatch(/min-width:\s*1001px\)\s*and\s*\(max-width:\s*1366px\)\s*\{\s*\.cl-book-hold\s*\{\s*min-height:\s*565px/);
    expect(css).toMatch(/min-width:\s*1367px\)\s*\{\s*\.cl-book-hold\s*\{\s*min-height:\s*603px/);
    expect(css).not.toMatch(/1300px|1301px/);
    // the rail holds its two rows from 1001 to 1366, where the options widen the selects
    expect(css).toMatch(
      /min-width:\s*1001px\)\s*and\s*\(max-width:\s*1366px\)\s*\{\s*\.cl-row-controls\[data-hold='true'\]\s*\{\s*min-height:\s*68px/,
    );
    expect(css.match(/\.cl-book-hold[^{]*\{[^}]*\}|\.cl-cellar-hold[^{]*\{[^}]*\}|\.cl-row-controls\[data-hold[^{]*\{[^}]*\}/g)?.join('')).not.toMatch(
      /transition|animation/,
    );
  });
});

describe('the count line keeps one shape from first paint (walk p13)', () => {
  const book = [
    { id: 'b1', name: 'Local Cab', producer: 'P', vintage: 2019, format_ml: 750, qty: 1, par: 0, style: 'red', country: 'US', region: 'MI', cellars: [] },
  ];
  it('is the same element, in the header, before and after the book lands capped', () => {
    const before = mount({ booking: true });
    const el1 = before.container.querySelector('[data-testid="wine-register-count"]');
    expect(el1).toHaveTextContent('Opening the book…');
    expect(el1?.closest('.cl-wine-head')).not.toBeNull();
    before.unmount();
    const after = mount({ booking: false, bottles: book, bookTruncated: true });
    const el2 = after.container.querySelector('[data-testid="wine-register-count"]');
    expect(el2?.className).toBe(el1?.className);
    expect(el2?.closest('.cl-wine-head')).not.toBeNull();
    expect(el2).toHaveTextContent('this read is capped at 500');
  });
  it('keeps "Load more" in the control rail, never in the header', () => {
    const { container } = mount({ booking: false, bottles: book, bookTruncated: true });
    const btn = screen.getByTestId('wine-register-load-more');
    expect(btn.closest('.cl-row-controls')).not.toBeNull();
    expect(btn.closest('.cl-wine-head')).toBeNull();
    expect(container.querySelector('.cl-wine-head')?.querySelectorAll('button')).toHaveLength(0);
  });
  it('holds the line at 18px, on its own row at a phone, and moves nothing', () => {
    const css = readFileSync(resolve(__dirname, 'cellar-next.css'), 'utf8');
    expect(css).toMatch(/\.cl-wine-count\s*\{[^}]*min-height:\s*18px/);
    expect(css).toMatch(/max-width:\s*481px\)\s*\{\s*\.cl-wine-count\s*\{\s*flex-basis:\s*100%/);
    expect(css.match(/\.cl-wine-head[^{]*\{[^}]*\}|\.cl-wine-count[^{]*\{[^}]*\}/g)?.join('')).not.toMatch(/transition|animation/);
  });
});

describe('the rail and the cellar note keep their room (walk p13)', () => {
  const css = readFileSync(resolve(__dirname, 'cellar-next.css'), 'utf8');
  it('is a two-column grid at a phone, so the options arriving re-wrap nothing', () => {
    expect(css).toMatch(/max-width:\s*481px\)\s*\{\s*\.cl-row-controls\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*1fr 1fr/);
  });
  it('holds 144px between 482 and 1000 so "Load more" joins without a new row', () => {
    expect(css).toMatch(/min-width:\s*482px\)\s*and\s*\(max-width:\s*1000px\)\s*\{\s*\.cl-row-controls\s*\{\s*min-height:\s*144px/);
  });
  it('holds the cellar note room from first paint, empty until the book lands, 27px / 45px', () => {
    const { container } = mount({ booking: true });
    const hold = container.querySelector('[data-testid="wine-cellar-hold"]');
    expect(hold).not.toBeNull();
    expect(hold?.textContent).toBe('');
    expect(css).toMatch(/\.cl-cellar-hold\s*\{\s*display:\s*flow-root;\s*min-height:\s*27px/);
    expect(css).toMatch(/max-width:\s*481px\)\s*\{\s*\.cl-cellar-hold\s*\{\s*min-height:\s*45px/);
  });
  it('says the cellar has not answered inside the held room, and keeps the empty slot once it has (482 up)', () => {
    const waiting = mount({ booking: false, bottles: book0, cellarKnown: false });
    expect(waiting.getByTestId('wine-cellar-hold')).toHaveTextContent('The cellar has not answered yet');
    waiting.unmount();
    const known = mount({ booking: false, bottles: book0, cellarKnown: true });
    const slot = known.getByTestId('wine-cellar-hold');
    expect(slot.textContent).toBe('');
    expect(slot.getAttribute('data-settled')).toBe('true');
    expect(css).toMatch(/max-width:\s*481px\)\s*\{\s*\.cl-cellar-hold\[data-settled='true'\]\s*\{\s*min-height:\s*0/);
  });
  it('holds the table frame until the cellar has answered, and not after', () => {
    const waiting = mount({ booking: false, bottles: book0, cellarKnown: false });
    expect(waiting.container.querySelector('.cl-book-hold')).not.toBeNull();
    waiting.unmount();
    const known = mount({ booking: false, bottles: book0, cellarKnown: true });
    expect(known.container.querySelector('.cl-book-hold')).toBeNull();
  });
});
const book0 = [
  { id: 'b1', name: 'Local Cab', producer: 'P', vintage: 2019, format_ml: 750, qty: 1, par: 0, style: 'red', country: 'US', region: 'MI', cellars: [] },
];

describe('the wine rail keeps its row count across the book read (p15-1)', () => {
  const css = readFileSync(resolve(__dirname, 'cellar-next.css'), 'utf8');
  it('marks only the wine register rail', () => {
    const { container } = mount({ booking: true });
    expect(container.querySelector('.cl-row-controls')).toHaveClass('cl-wine-rail');
  });
  it('gives the rail selects one width from 1001 to 1366, scoped to the wine rail, with the two-row hold kept', () => {
    expect(css).toMatch(
      /min-width:\s*1001px\)\s*and\s*\(max-width:\s*1366px\)\s*\{\s*\.cl-row-controls\.cl-wine-rail select\.cl-field\s*\{\s*width:\s*8\.5rem/,
    );
    expect(css).not.toMatch(/(^|\n)\s*\.cl-row-controls select\.cl-field/);
    expect(css).toMatch(/\.cl-row-controls\[data-hold='true'\]\s*\{\s*min-height:\s*68px/);
    expect(css.match(/\.cl-wine-rail[^{]*\{[^}]*\}/g)?.join('')).not.toMatch(/transition|animation/);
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
