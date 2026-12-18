/**
 * The Usage card draws the stock book's last 30 house days when the till book
 * has no day bars (r111 inventory g1): a food draws bars split by cause, a
 * failed read says unread (never "nothing moved"), the box holds 56 px from the
 * first frame, and reduced motion has no animation (ADR 0112). Harness copied
 * from RowDropdown.reads.test.tsx with getItemActivity stubbed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { InvRow } from './useInventoryNextData';
import type { Provider } from '../../../services/api/providers';

// Per-test overrides for the stubbed reads (INV-W8 / INV-W9).
const reads = vi.hoisted(() => ({
  detail: {} as Record<string, unknown>,
  record: {} as Record<string, unknown>,
  need: [] as Array<Record<string, boolean> | undefined>,
}));

vi.mock('./useInventoryNextData', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useRowDetail: (_id: string, need?: Record<string, boolean>) => {
    reads.need.push(need);
    return {
    purchases: [],
    purchasesTotal: 0,
    purchasesError: null,
    paper: new Map(),
    lots: [],
    lotsError: null,
    rereadPurchases: () => {},
    rereadLots: () => {},
    ...reads.detail,
    };
  },
}));
vi.mock('../../cellar/next/useCellarNextData', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useRowRecord: () => ({ data: null, loading: false, error: null, ...reads.record }),
  useCellarSettings: () => ({
    data: {
      restaurantId: 'r1',
      holdCeremony: 'hold',
      holdCeremonyConfigured: false,
      gazetteerMeasures: ['bottles'],
      gazetteerMeasuresConfigured: false,
      setBy: null,
      setAt: null,
      readable: true,
      readError: null,
    },
    loading: false,
  }),
}));
vi.mock('../../cellar/next/OrderCeremony', () => ({
  default: ({ label }: { label: string }) => <div data-testid="order-ceremony">{label}</div>,
}));
// The two acts ported from the legacy page call the same API functions it does.
const inv = vi.hoisted(() => ({
  update: vi.fn(),
  reconcile: vi.fn(),
  del: vi.fn(),
  research: vi.fn(async (): Promise<unknown[]> => []),
  activity: vi.fn(),
}));
vi.mock('../../../services/api/inventory', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  updateInventoryItem: inv.update,
  reconcileItem: inv.reconcile,
  deleteInventoryItem: inv.del,
  fetchHouseItemResearch: inv.research,
  getItemActivity: inv.activity,
}));
const tableExport = vi.hoisted(() => ({ exportTable: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../../lib/tableExport', () => ({ exportTable: tableExport.exportTable }));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  toast: Object.assign(vi.fn(), { success: toasts.success, error: toasts.error, warning: vi.fn(), message: vi.fn() }),
}));
vi.mock('../../../hooks/queries/useProviderQueries', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useRecommendedProviders: () => ({ data: undefined, isError: false }),
}));

import RowDropdown, { type RowDropdownProps } from './RowDropdown';

function row(over: Partial<InvRow> = {}): InvRow {
  return {
    id: 'i1',
    wineId: 'w1',
    name: 'Gravner Ribolla',
    libraryName: 'Ribolla Gialla Anfora',
    producer: 'Gravner',
    type: 'orange',
    kind: 'wine',
    vintage: 2016,
    grape: 'Ribolla Gialla',
    bottleSizeMl: 750,
    stock: 3,
    shadow: 2,
    par: 6,
    reorderPoint: null,
    analyticsReadable: true,
    velocity: 1,
    runway: 3,
    daysSinceSale: 1,
    deadStock: false,
    usageSource: null,
    usageSince: null,
    usageUntil: null,
    usageQty: null,
    bottle: 92,
    glass: 18,
    pourMl: 150,
    wac: 40,
    costProvenance: 'invoice',
    value: 120,
    lastCountedAt: '2026-09-30T10:00:00Z',
    rollupReadable: true,
    locationsReadable: true,
    openMl: 0,
    zones: [{ locationId: 'z1', qty: 3 }],
    providerId: 'p1',
    providerName: 'Vinoteca',
    standing: 'below',
    active: true,
    ...over,
  };
}

const PROVIDERS = [{ id: 'p1', name: 'Vinoteca' }] as unknown as Provider[];

function renderDrop(over: Partial<RowDropdownProps> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props: RowDropdownProps = {
    row: row(),
    canManage: true,
    currency: { state: 'recorded', code: 'EUR' },
    zoneName: (id) => (id === 'z1' ? 'Cave' : 'Unassigned'),
    locations: [],
    locationsUnavailable: false,
    providers: PROVIDERS,
    providersError: null,
    restaurantId: 'r1',
    ...over,
  };
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <RowDropdown {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}


const day = (date: string, over: Partial<Record<'sold' | 'wasted' | 'given' | 'short' | 'over' | 'other', number>> = {}) => ({
  date,
  sold: 0,
  wasted: 0,
  given: 0,
  short: 0,
  over: 0,
  other: 0,
  ...over,
});
const thirty = (fill: Record<number, Parameters<typeof day>[1]>) =>
  Array.from({ length: 30 }, (_, i) => day(`2026-11-${String(i + 1).padStart(2, '0')}`, fill[i] ?? {}));
const food = () => row({ id: 'lamb', wineId: null, name: 'Lamb mince', kind: 'food', type: null, velocity: null, runway: null, usageSource: null });

beforeEach(() => {
  reads.need = [];
  reads.detail = {};
  reads.record = {};
  inv.activity.mockReset();
});

describe('the stock book\'s 30 days on the Usage card (r111 g1)', () => {
  it('a food draws day bars split by cause, in its own unit, with found over apart', async () => {
    inv.activity.mockResolvedValue({
      daily: [],
      heat: [],
      totalOut28d: 0,
      totalIn28d: 0,
      timeZone: 'Europe/Istanbul',
      days30: thirty({ 3: { sold: 1500, wasted: 500 }, 4: { sold: 500, given: 250 }, 9: { short: 40, over: 120 } }),
      includes: { out: '', in: '', window: '' },
    });
    const { container } = renderDrop({ row: food(), kind: 'food', uom: 'g', sections: ['pace'] });
    expect(container.querySelector('.iv-ldays-box')).not.toBeNull();
    const chart = await screen.findByRole('img', { name: /What left the shelf each day/ });
    expect(inv.activity).toHaveBeenCalledWith('lamb', 'r1');
    expect(chart.querySelectorAll('.iv-ldays-bars > i')).toHaveLength(30);
    expect(chart.querySelectorAll('b[data-cause="wasted"]')).toHaveLength(1);
    expect(chart.querySelectorAll('.iv-ldays-over b')).toHaveLength(1);
    const key = [...container.querySelectorAll('.iv-ldays-key li')].map((li) => li.textContent);
    expect(key).toEqual(['Sold 2 kg', 'Written off 500 g', 'Given away 250 g', 'Found short 40 g', 'Found over 120 g']);
    expect(screen.getByTestId('row-dropdown').textContent).not.toMatch(/not drawn for this/);
  });

  it('a day where voids beat sales says the negative figure; it is never clamped to zero', async () => {
    inv.activity.mockResolvedValue({
      daily: [],
      heat: [],
      totalOut28d: 0,
      totalIn28d: 0,
      days30: thirty({ 0: { sold: 3 }, 1: { sold: -1 } }),
      includes: { out: '', in: '', window: '' },
    });
    const { container } = renderDrop({ sections: ['pace'] });
    await screen.findByRole('img', { name: /What left the shelf each day/ });
    const bars = container.querySelectorAll('.iv-ldays-bars > i');
    expect(bars[1].getAttribute('title')).toMatch(/^2 Nov( 2026)?: sold -1 bottle$/);
    expect([...container.querySelectorAll('.iv-ldays-key li')].map((li) => li.textContent)).toEqual(['Sold 2 bottles']);
  });

  it('a failed read says unread, never that nothing moved, and keeps the 56 px box', async () => {
    inv.activity.mockRejectedValue(new Error('Network Error'));
    const { container } = renderDrop({ row: food(), kind: 'food', uom: 'g', sections: ['pace'] });
    await waitFor(() =>
      expect(screen.getByTestId('ledger-days-note').textContent).toBe(
        "The stock book's days could not be read. This is unread, not a shelf where nothing moved.",
      ),
    );
    expect(container.querySelector('.iv-ldays-box')).not.toBeNull();
    expect(screen.getByTestId('row-dropdown').textContent).not.toMatch(/Nothing left the shelf/);
  });

  it('a house with no time zone is told so, as unread', async () => {
    inv.activity.mockRejectedValue({ response: { data: { message: 'The days … cannot be drawn: this house has no time zone set.' } } });
    renderDrop({ sections: ['pace'] });
    await waitFor(() => expect(screen.getByTestId('ledger-days-note').textContent).toMatch(/^The house's time zone is not set.*unread/));
  });

  it("a failed time-zone read or an unknown zone is not said as 'not set'", async () => {
    inv.activity.mockRejectedValue({ response: { data: { message: "this house's time zone could not be read (timeout), so the days of item i1's movements cannot be drawn." } } });
    const first = renderDrop({ sections: ['pace'] });
    await waitFor(() =>
      expect(screen.getByTestId('ledger-days-note').textContent).toBe("The stock book's days could not be read. This is unread, not a shelf where nothing moved."),
    );
    first.unmount();
    inv.activity.mockRejectedValue({ response: { data: { message: 'The days … cannot be drawn: "Mars/Olympus" is not a time zone this server knows.' } } });
    renderDrop({ sections: ['pace'] });
    await waitFor(() => expect(screen.getByTestId('ledger-days-note').textContent).toMatch(/^The house's time zone is not one this server knows.*unread/));
  });

  it('a read with nothing moved says so in words, only after it answered', async () => {
    inv.activity.mockResolvedValue({ daily: [], heat: [], totalOut28d: 0, totalIn28d: 0, days30: thirty({}), includes: { out: '', in: '', window: '' } });
    renderDrop({ sections: ['pace'] });
    expect(screen.getByTestId('ledger-days-note').textContent).toBe('Reading the stock book…');
    await waitFor(() => expect(screen.getByTestId('ledger-days-note').textContent).toBe('Nothing left the shelf in the last 30 days of the stock book.'));
    expect(screen.queryByRole('img', { name: /What left the shelf/ })).toBeNull();
  });

  it('reduced motion has no animation: one container entrance, only under no-preference, no per-bar stagger', () => {
    const css = readFileSync(join(__dirname, 'inventory-next.css'), 'utf8');
    const rules = [...css.matchAll(/([^{}]+)\{[^{}]*animation:\s*iv-ldays-in[^{}]*\}/g)];
    expect(rules).toHaveLength(1);
    expect(rules[0][1].trim()).toBe('.iv-ldays');
    const at = css.indexOf('animation: iv-ldays-in');
    const block = css.slice(css.lastIndexOf('@media', at), at);
    expect(block).toMatch(/^@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.iv-ldays\s*\{\s*$/);
    expect(css).toContain('animation: iv-ldays-in 200ms cubic-bezier(0.16, 1, 0.3, 1) backwards;');
    const frames = css.slice(css.indexOf('@keyframes iv-ldays-in'), css.indexOf('}', css.indexOf('to {', css.indexOf('@keyframes iv-ldays-in'))));
    expect(frames).toMatch(/from \{\s*transform: scaleY\(0\.96\);/);
    expect(frames).toMatch(/to \{\s*transform: scaleY\(1\);/);
    expect(frames).not.toMatch(/opacity/);
    expect(css).not.toMatch(/\.iv-ldays[^{]*(i|b)\s*\{[^}]*(animation|transition)/);
    expect(css).toMatch(/\.iv-ldays-box \{\s*height: 56px;/);
  });
});

describe('the day it runs out by its weekdays, beside the flat runway (r114 inventory-g2)', () => {
  const dec = (soldBy: (wd: number) => number) =>
    Array.from({ length: 30 }, (_, i) => {
      const d = new Date(Date.UTC(2025, 11, 10 - 29 + i));
      return day(d.toISOString().slice(0, 10), { sold: soldBy((d.getUTCDay() + 6) % 7) });
    });
  const answer = (days30: ReturnType<typeof dec>) => ({
    daily: [],
    heat: [],
    totalOut28d: 0,
    totalIn28d: 0,
    timeZone: 'America/New_York',
    days30,
    includes: { out: '', in: '', window: '' },
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2025-12-10T17:00:00Z')); // Wed noon in New York
  });
  afterEach(() => vi.useRealTimers());

  it('a Friday and Saturday heavy good names its earlier day, from the one activity read', async () => {
    inv.activity.mockResolvedValue(answer(dec((wd) => (wd === 4 || wd === 5 ? 4 : 2))));
    renderDrop({ row: row({ velocity: 18 / 7, runway: 4 }), sections: ['pace'] });
    await waitFor(() =>
      expect(screen.getByTestId('run-out-weekday').textContent).toBe('Runs out about Sat 13 Dec (Fri and Sat use about 2x a Mon).'),
    );
    // The card figure stays the flat runway; the line rides the evidence the Usage card already reads.
    expect(inv.activity).toHaveBeenCalledTimes(1);
  });

  it('a cover not counted yet names no day, though its pace and shape are read (DD-r115-39)', async () => {
    inv.activity.mockResolvedValue(answer(dec((wd) => (wd === 4 || wd === 5 ? 4 : 2))));
    renderDrop({ row: row({ velocity: 18 / 7, runway: 4, coverUncounted: true }), sections: ['pace'] });
    await screen.findByRole('img', { name: /What left the shelf each day/ });
    expect(screen.queryByTestId('run-out-weekday')).toBeNull();
    // The pace stands; how long the good lasts does not, until it is counted.
    expect(screen.getByText(/^About 2\.6 a day \(/).textContent).not.toContain('it lasts');
    cleanup();
    renderDrop({ row: row({ velocity: 18 / 7, runway: 4 }), sections: ['pace'] });
    expect((await screen.findByText(/^About 2\.6 a day \(/)).textContent).toContain('it lasts 4 days.');
  });

  it('flat weeks say nothing beyond the runway', async () => {
    inv.activity.mockResolvedValue(answer(dec(() => 2)));
    renderDrop({ row: row({ velocity: 2, runway: 4 }), sections: ['pace'] });
    await screen.findByRole('img', { name: /What left the shelf each day/ });
    expect(screen.queryByTestId('run-out-weekday')).toBeNull();
  });
});
