/**
 * /inventory rework (INV-W4) — the page's states and its pure rules.
 *
 * The page's data hook is replaced with a controllable stand-in; the pure
 * functions in the same module (sort, fold, chips, the read sentence) are the
 * real ones. Heavy panels reused from the legacy page are stubbed: they own
 * their own tests, and none of them is under test here.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLayoutEffect, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { InvRow } from './useInventoryNextData';
import { fmtPace, MAP_WORDS, mapTone, sold30 } from './useInventoryNextData';

const mock = vi.hoisted(() => ({ data: {} as Record<string, unknown>, mapProps: null as Record<string, unknown> | null, priceRenders: new Map<string, number>() }));
const terms = vi.hoisted(() => ({ busy: false }));
const exportSpy = vi.hoisted(() => vi.fn(async (_opts: unknown) => undefined));
vi.mock('../../../hooks/queries/useDataTerms', () => ({ useDataTermsSignInBusy: () => terms.busy }));
vi.mock('../../../lib/tableExport', () => ({ exportTable: exportSpy }));

vi.mock('./useInventoryNextData', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useInventoryNextData: () => mock.data,
  // The table warms a row on intent (perf p8-3); this suite has no auth or client to warm against.
  useWarmRow: () => () => undefined,
}));
vi.mock('../command/CellarMapView', () => ({
  CellarMapView: (p: Record<string, unknown>) => {
    mock.mapProps = p;
    return <div data-testid="cellar-map" />;
  },
}));
vi.mock('../command/HousePriceCell', () => ({
  HousePriceCell: ({ bottle, money, inventoryId }: { bottle: number | null; money?: (n: number | null) => string; inventoryId?: string }) => (
    <span
      data-testid="house-price"
      ref={() => {
        /* counted per render below */
      }}
      data-count={(mock.priceRenders.set(String(inventoryId), (mock.priceRenders.get(String(inventoryId)) ?? 0) + 1), '')}
    >{money ? money(bottle) : String(bottle)}</span>
  ),
}));
vi.mock('../../../components/inventory/PosMappingPanel', () => ({ PosMappingPanel: () => null, default: () => null }));
vi.mock('../../../components/inventory/StorageLocationManager', () => ({
  StorageLocationManager: (p: Record<string, unknown>) => {
    ported.slm = p;
    return <div data-testid="storage-manager" />;
  },
}));
// The four ported acts' own components are stubbed to capture what the page
// hands them; each owns its own tests.
const ported = vi.hoisted(() => ({
  slm: null as Record<string, unknown> | null,
  receipt: null as Record<string, unknown> | null,
  auction: null as Record<string, unknown> | null,
  preview: null as Record<string, unknown> | null,
  create: vi.fn(),
}));
vi.mock('../../../components/inventory/ManualReceiptWorkspace', () => ({
  ManualReceiptWorkspace: (p: Record<string, unknown>) => {
    ported.receipt = p;
    return <div data-testid="manual-receipt" />;
  },
}));
vi.mock('../command/AuctionLotStart', () => ({
  AuctionLotStart: (p: Record<string, unknown>) => {
    ported.auction = p;
    return <div data-testid="auction-start" />;
  },
}));
vi.mock('../../../components/inventory/AutoLocatePreviewModal', () => ({
  AutoLocatePreviewModal: (p: Record<string, unknown>) => {
    ported.preview = p;
    return <div data-testid="auto-locate-preview" />;
  },
}));
// The ADR 0192 research list (NameThisWine.tsx) and the insights rail.
const research = vi.hoisted(() => ({ fetch: vi.fn(async (): Promise<unknown[]> => []) }));
// DD-r108-36: the nutrition coverage read; pending unless a test answers it.
const nutCov = vi.hoisted(() => ({ read: vi.fn((): Promise<unknown> => new Promise(() => undefined)) }));
const insights = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
const pos = vi.hoisted(() => ({ lines: vi.fn(async (): Promise<unknown> => ({ summary: { open_lines: 0 } })) }));
vi.mock('../../../services/api/posHub', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getUnresolvedLines: pos.lines,
}));
vi.mock('@/components/insights/ContextualInsights', () => ({
  ContextualInsights: (p: Record<string, unknown>) => {
    insights.props.push(p);
    return <div data-testid="contextual-insights" />;
  },
}));
vi.mock('../../../services/api/inventory', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  createInventoryItem: ported.create,
  fetchHouseItemResearch: research.fetch,
  getItemFigures: vi.fn(() => new Promise(() => undefined)),
  getItemUsedIn: vi.fn(() => new Promise(() => undefined)),
  getItemNutrition: vi.fn(() => new Promise(() => undefined)),
  getNutritionCoverage: nutCov.read,
}));
vi.mock('../../../services/api/itemDishes', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getItemDishes: vi.fn(() => new Promise(() => undefined)),
  getItemDrinks: vi.fn(() => new Promise(() => undefined)),
}));
vi.mock('./RowDropdown', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  default: () => <div data-testid="row-dropdown" />,
}));
// The shared remove modal owns its own tests; here only what the page hands it.
const removeModal = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
vi.mock('../../../components/inventory/RemoveFromInventoryModal', () => ({
  RemoveFromInventoryModal: (p: Record<string, unknown>) => {
    removeModal.props = p;
    return <div data-testid="remove-modal" />;
  },
}));
vi.mock('../../../components/scanner/MenuScannerFlow', () => ({ MenuScannerFlow: () => null }));
vi.mock('@/components/mudavym/DeliveriesToName', () => ({
  DELIVERIES_TO_NAME_KEY: ['deliveries-to-name'],
  DeliveriesToName: () => <div data-testid="deliveries-to-name" />,
}));

import { toast } from 'sonner';
import InventoryNext from './InventoryNext';
import { producerBeside } from './InventoryTable';
import { IV_DEFAULT, readView, writeView } from './iv-url';
import { fold, headWords, matchesSearch, needsYouFirst, readSentence, sortRows, sortWords, toRow, typeLabel, typeOf } from './useInventoryNextData';

function row(over: Partial<InvRow> = {}): InvRow {
  return {
    id: 'i1',
    wineId: 'w1',
    name: 'Gravner Ribolla',
    libraryName: null,
    producer: 'Gravner',
    type: 'orange',
    kind: 'wine',
    vintage: 2016,
    grape: 'Ribolla Gialla',
    bottleSizeMl: 750,
    stock: 12,
    shadow: 0,
    par: 6,
    reorderPoint: null,
    analyticsReadable: true,
    velocity: 1,
    runway: 12,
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
    value: 480,
    lastCountedAt: '2026-09-30T10:00:00Z',
    rollupReadable: true,
    openMl: null,
    locationsReadable: true,
    zones: [{ locationId: 'z1', qty: 12 }],
    providerId: null,
    providerName: null,
    standing: 'above',
    active: true,
    ...over,
  };
}

function data(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    state: 'ready',
    error: null,
    stale: false,
    refetch: vi.fn(),
    rid: 'r1',
    canManage: true,
    branches: [],
    rows: [],
    rawItems: [],
    libraryUnread: false,
    libraryAnswered: true,
    paceUnread: false,
    currency: { state: 'recorded', code: 'EUR' },
    locations: {
      list: [{ id: 'z1', name: 'Cave' }],
      loading: false,
      unavailable: false,
      setLocations: vi.fn(),
      mappings: [],
      mappingsUnavailable: false,
      mappingsLoading: false,
      assignMany: vi.fn(async () => ({ assigned: 0, failed: 0 })),
    },
    providers: { list: [], error: null },
    advice: { status: 'loading' },
    refetchAdvice: vi.fn(),
    waiting: {
      invoices: { n: 0, failed: false },
      deliveries: { n: 0, failed: false },
      outbox: { n: 0, failed: false },
    },
    unread: [],
    pending: [],
    rereadUnread: vi.fn(),
    ...over,
  };
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <InventoryNext />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** What the page keeps folded is opened as a person opens it. */
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const openFilters = () => {
  const b = screen.getByTestId('inventory-filters-toggle');
  if (b.getAttribute('aria-expanded') !== 'true') fireEvent.click(b);
};
const openColumns = () => {
  openFilters();
  press('Prices and every column');
};
const openTools = () => {
  if (!document.getElementById('iv-tools')) press('Tools');
};

/** A bare 0 anywhere in the text — the figure this page must never invent. */
const BARE_ZERO = /(^|[^\d.,])0([^\d.,]|$)/;

afterEach(() => {
  vi.useRealTimers();
});

describe('Needs you first', () => {
  it('puts a stock-out with no runway first, ahead of shorter runways', () => {
    const out = row({ id: 'out', name: 'Out, no sale', stock: 0, velocity: null, runway: null, standing: 'out' });
    const below = row({ id: 'below', name: 'Below', stock: 3, runway: 3, standing: 'below' });
    const dry = row({ id: 'dry', name: 'Dry soon', stock: 8, par: 6, runway: 0.8, standing: 'above' });
    const fine = row({ id: 'fine', name: 'Fine', runway: 40 });
    const nobody = row({ id: 'nobody', name: 'Nobody buys', velocity: null, runway: null });

    const sorted = [fine, nobody, dry, below, out].sort(needsYouFirst).map((r) => r.id);
    expect(sorted).toEqual(['out', 'below', 'dry', 'fine', 'nobody']);
    expect(sortRows([nobody, out], 'needs')[0].id).toBe('out');
  });

  it('draws the rows in that order, headed by severity', () => {
    mock.data = data({
      rows: [
        row({ id: 'fine', name: 'Fine', runway: 40 }),
        row({ id: 'out', name: 'Out, no sale', stock: 0, velocity: null, runway: null, standing: 'out' }),
        row({ id: 'below', name: 'Below', stock: 3, runway: 3, standing: 'below' }),
      ],
    });
    renderPage();
    const ids = [...screen.getByTestId('inventory-table').querySelectorAll('tr[data-testid^="inv-row-"]')].map((tr) =>
      tr.getAttribute('data-testid'),
    );
    expect(ids).toEqual(['inv-row-out', 'inv-row-below', 'inv-row-fine']);
    const groups = [...screen.getByTestId('inventory-table').querySelectorAll('tr.iv-group')].map((g) => g.textContent);
    expect(groups).toEqual(['Out 1', 'Below par 1', 'Everything else, by runway']);
  });
});

describe('search ignores accents and folds the Turkish i', () => {
  it('folds diacritics, dotted İ and dotless ı', () => {
    expect(fold('Château')).toBe('chateau');
    expect(fold('İSTANBUL')).toBe('istanbul');
    expect(fold('ıstanbul')).toBe('istanbul');
    expect(fold('Kavaklıdere Öküzgözü')).toBe('kavaklidere okuzgozu');
  });

  it('matches across name, producer and zone with the fold applied', () => {
    const zoneName = (id: string | null) => (id === 'z1' ? 'Büyük Mahzen' : null);
    const r = row({ name: 'Château Musar', producer: 'Kavaklıdere', zones: [{ locationId: 'z1', qty: 2 }] });
    expect(matchesSearch(r, 'chateau musar', zoneName)).toBe(true);
    expect(matchesSearch(r, 'KAVAKLIDERE', zoneName)).toBe(true);
    expect(matchesSearch(r, 'buyuk mahzen', zoneName)).toBe(true);
    expect(matchesSearch(r, 'chateau margaux', zoneName)).toBe(false);
  });

  it('filters the table as you type', () => {
    mock.data = data({
      rows: [row({ id: 'a', name: 'Château Musar' }), row({ id: 'b', name: 'İstanbul Kırmızı' })],
    });
    renderPage();
    fireEvent.change(screen.getByPlaceholderText('Search titles, producers, grapes, recipes'), { target: { value: 'istanbul' } });
    expect(screen.queryByTestId('inv-row-a')).toBeNull();
    expect(screen.getByTestId('inv-row-b')).toBeTruthy();
  });
});

describe('unknown is never zero', () => {
  it('shows nothing for 400ms, then "Reading the stock…" over the shape of the list, and never a 0', () => {
    vi.useFakeTimers();
    mock.data = data({ state: 'reading', rows: null });
    const { container } = renderPage();
    expect(screen.getByTestId('inventory-reading').textContent).toBe('');
    expect(screen.queryByTestId('inventory-reading-shape')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByText('Reading the stock…')).toBeTruthy();
    // Rows are drawn as empty bars, hidden from a screen reader, so the page
    // does not jump when the real list arrives. They carry no words or figures.
    const shape = screen.getByTestId('inventory-reading-shape');
    expect(shape.getAttribute('aria-hidden')).toBe('true');
    expect(shape.querySelectorAll('.iv-skel-row').length).toBeGreaterThanOrEqual(6);
    expect(shape.textContent).toBe('');
    expect(container.textContent).not.toMatch(BARE_ZERO);
    expect(screen.queryByTestId('inventory-chips')).toBeNull();
    expect(screen.queryByTestId('inventory-table')).toBeNull();
  });

  it('does not say "cellar" before it knows the house holds drinks', () => {
    vi.useFakeTimers();
    mock.data = data({ state: 'reading', rows: null });
    renderPage();
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(document.body.textContent).not.toMatch(/cellar/i);
  });

  it('says the stock could not be read when the read fails, and claims nothing else', () => {
    mock.data = data({ state: 'failed', rows: null, error: 'Network Error' });
    const { container } = renderPage();
    expect(screen.getByText('The stock could not be read.')).toBeTruthy();
    expect(container.textContent).not.toMatch(BARE_ZERO);
    expect(screen.queryByTestId('inventory-empty')).toBeNull();
    expect(screen.queryByTestId('inventory-chips')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }));
    expect((mock.data.refetch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
  });

  it('draws an unread stock, cost and currency as the dash', () => {
    mock.data = data({
      currency: { state: 'reading', code: null },
      rows: [
        row({
          id: 'u',
          stock: null,
          shadow: null,
          wac: null,
          value: null,
          velocity: null,
          runway: null,
          zones: null,
          standing: 'unknown',
        }),
      ],
      canManage: false,
    });
    renderPage();
    openColumns();
    const tr = screen.getByTestId('inv-row-u');
    const cells = within(tr);
    expect(cells.getByText('Stock not read')).toBeTruthy();
    const live = tr.querySelector('td[data-label="On hand"]')!;
    expect(live.textContent).toContain('—');
    expect(live.textContent).not.toMatch(/^0/);
    expect(tr.querySelector('td[data-label="Value at cost"]')!.textContent).toBe('—');
    expect(tr.querySelector('td[data-label="Zone"]')!.textContent).toBe('—');
    expect(tr.querySelector('td[data-label="Your price"]')!.textContent).toBe('— · —');
  });

  it('never says "0 bottles" when no stock was read', () => {
    const s = readSentence(
      [row({ stock: null, value: null, standing: 'unknown' }), row({ id: 'b', stock: null, value: null, standing: 'unknown' })],
      { state: 'recorded', code: 'EUR' },
      true,
    );
    expect(s).not.toMatch(BARE_ZERO);
    expect(s).toContain('no title');
    expect(s).not.toContain('Nothing is out');
  });
});

describe('the empty house', () => {
  it('shows the first steps and hides the chips, the filters and the table', () => {
    mock.data = data({ rows: [] });
    renderPage();
    expect(screen.getByText('No bottles on the books yet.')).toBeTruthy();
    expect(screen.getByTestId('inventory-headline').textContent).toBe('Inventory');
    expect(screen.getByRole('link', { name: 'Receive a delivery' }).getAttribute('href')).toBe('/receiving');
    press('Other ways to start');
    expect(screen.getByRole('link', { name: 'Upload an invoice' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Scan your menu' })).toBeTruthy();
    expect(document.body.textContent).toContain('Carry one wine into the book with its first count.');
    expect(document.body.textContent).toContain('Other drinks come in from a scanned menu.');
    expect(document.body.textContent).not.toContain('wine list');
    expect(screen.getByRole('button', { name: 'Set up storage locations' })).toBeTruthy();
    expect(screen.queryByTestId('inventory-chips')).toBeNull();
    expect(screen.queryByTestId('inventory-toolbar')).toBeNull();
    expect(screen.queryByTestId('inventory-table')).toBeNull();
    expect(screen.queryByTestId('inventory-read-sentence')).toBeNull();
  });

  it('still shows the quiet line when an invoice waits', () => {
    mock.data = data({
      rows: [],
      waiting: { invoices: { n: 2, failed: false }, deliveries: { n: 0, failed: false }, outbox: { n: 0, failed: false } },
    });
    renderPage();
    expect(screen.getByTestId('inventory-quiet-line').textContent).toContain('2 invoices wait for a match');
  });
});

describe('the quiet line', () => {
  it('is absent when nothing waits', () => {
    mock.data = data({ rows: [row()] });
    renderPage();
    expect(screen.queryByTestId('inventory-quiet-line')).toBeNull();
  });

  it('names delivered lines and the device outbox, and opens the naming card', () => {
    mock.data = data({
      rows: [row()],
      waiting: { invoices: { n: 0, failed: false }, deliveries: { n: 3, failed: false }, outbox: { n: 2, failed: false } },
    });
    renderPage();
    const line = screen.getByTestId('inventory-quiet-line');
    expect(line.textContent).toContain('3 delivered lines wait for their item');
    expect(line.textContent).toContain('2 spot counts wait on this device; queued is never confirmed');
    expect(screen.queryByTestId('deliveries-to-name')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^To settle: / }));
    fireEvent.click(within(line).getByRole('button', { name: 'Name them' }));
    expect(screen.getByTestId('deliveries-to-name')).toBeTruthy();
  });
});

describe('chips', () => {
  it('counts Out apart from Below par and marks Price signals unread', () => {
    mock.data = data({
      rows: [
        row({ id: 'o', stock: 0, runway: null, standing: 'out' }),
        row({ id: 'b', stock: 3, standing: 'below' }),
        row({ id: 'a', stock: 6, standing: 'at' }),
      ],
    });
    renderPage();
    const chips = screen.getByTestId('inventory-chips');
    expect(screen.getByRole('button', { name: /^Out 1$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Below par 1$/ })).toBeTruthy();
    openFilters();
    const price = within(chips).getByRole('button', { name: /Price signals/ }) as HTMLButtonElement;
    expect(price.disabled).toBe(true);
    expect(price.textContent).toContain('—');
    fireEvent.click(screen.getByRole('button', { name: /^Below par 1$/ }));
    expect(screen.queryByTestId('inv-row-o')).toBeNull();
    expect(screen.getByTestId('inv-row-b')).toBeTruthy();
  });

  it('Price signals lists the goods whose last settled delivery moved past the house default, and only those (r104 g3)', () => {
    mock.data = data({
      rows: [
        row({ id: 'up', lastSettledCost: 11.2, previousSettledCost: 10, settledCostsReadable: true, settledCostTaxBasis: 'net' }),
        row({ id: 'flat', lastSettledCost: 10.5, previousSettledCost: 10, settledCostsReadable: true, settledCostTaxBasis: 'net' }),
        row({ id: 'one', lastSettledCost: null, previousSettledCost: null, settledCostsReadable: true }),
      ],
    });
    renderPage();
    openFilters();
    const chips = screen.getByTestId('inventory-chips');
    const price = within(chips).getByRole('button', { name: /^Price signals 1$/ }) as HTMLButtonElement;
    expect(price.disabled).toBe(false);
    expect(price.title).toMatch(/more than 10 percent/);
    expect(price.title).toMatch(/Compared here: both before tax\./);
    fireEvent.click(price);
    expect(screen.getByTestId('inv-row-up')).toBeTruthy();
    expect(screen.queryByTestId('inv-row-flat')).toBeNull();
    expect(screen.queryByTestId('inv-row-one')).toBeNull();
  });

  it('Price signals compares two costs only when both carry the same tax basis (r108/r109 inventory-1)', () => {
    mock.data = data({
      rows: [
        row({ id: 'gross', lastSettledCost: 13, previousSettledCost: 11.8, settledCostsReadable: true, settledCostTaxBasis: 'gross_cost' }),
        row({ id: 'mixed', lastSettledCost: 11.8, previousSettledCost: 10, settledCostsReadable: true, settledCostTaxBasis: null }),
      ],
    });
    renderPage();
    openFilters();
    const price = within(screen.getByTestId('inventory-chips')).getByRole('button', { name: /^Price signals 1$/ }) as HTMLButtonElement;
    expect(price.title).toMatch(/Compared here: both with tax\./);
    fireEvent.click(price);
    expect(screen.getByTestId('inv-row-gross')).toBeTruthy();
    expect(screen.queryByTestId('inv-row-mixed')).toBeNull();
  });

  it('two settled costs with no common tax basis say "basis not stated", never a move', () => {
    mock.data = data({
      rows: [row({ id: 'mixed', lastSettledCost: 11.8, previousSettledCost: 10, settledCostsReadable: true, settledCostTaxBasis: null })],
    });
    renderPage();
    openFilters();
    const price = within(screen.getByTestId('inventory-chips')).getByRole('button', { name: /Price signals/ }) as HTMLButtonElement;
    expect(price.disabled).toBe(true);
    expect(price.textContent).toContain('—');
    expect(price.title).toMatch(/^Basis not stated/);
  });

  it('Price signals says its count is partial when only the newest settled deliveries were read', () => {
    mock.data = data({
      rows: [
        row({
          id: 'up',
          lastSettledCost: 11.2,
          previousSettledCost: 10,
          settledCostsReadable: true,
          settledCostsCapped: true,
          // A move counts only when both points name the same tax basis (#2325),
          // so the row states one. Not in this branch's InvRow yet, hence the cast.
          ...({ settledCostTaxBasis: 'net' } as unknown as Partial<InvRow>),
        }),
      ],
    });
    renderPage();
    openFilters();
    const price = within(screen.getByTestId('inventory-chips')).getByRole('button', { name: /^Price signals 1$/ }) as HTMLButtonElement;
    expect(price.title).toMatch(/newest settled deliveries were read/);
  });

  it('Price signals says it could not be read, never zero, when the settled prices did not answer', () => {
    mock.data = data({ rows: [row({ id: 'a', settledCostsReadable: false })] });
    renderPage();
    openFilters();
    const price = within(screen.getByTestId('inventory-chips')).getByRole('button', { name: /Price signals/ }) as HTMLButtonElement;
    expect(price.disabled).toBe(true);
    expect(price.textContent).toContain('—');
    expect(price.title).toMatch(/could not be read/);
  });

  it('Nutrition not recorded counts and lists the goods the coverage read does not name (DD-r108-36)', async () => {
    nutCov.read.mockResolvedValueOnce({ recordedItemIds: ['has'], houseItems: 3 });
    mock.data = data({ rows: [row({ id: 'has' }), row({ id: 'none1' }), row({ id: 'none2' })] });
    renderPage();
    openFilters();
    const chips = screen.getByTestId('inventory-chips');
    const nut = (await within(chips).findByRole('button', { name: /^Nutrition not recorded 2$/ })) as HTMLButtonElement;
    expect(nut.disabled).toBe(false);
    fireEvent.click(nut);
    expect(screen.getByTestId('inv-row-none1')).toBeTruthy();
    expect(screen.getByTestId('inv-row-none2')).toBeTruthy();
    expect(screen.queryByTestId('inv-row-has')).toBeNull();
  });

  it("Fill what's in it opens from the Nutrition not recorded chip for a manager, never for staff (r108 g14)", async () => {
    for (const canManage of [true, false]) {
      nutCov.read.mockResolvedValueOnce({ recordedItemIds: ['has'], houseItems: 2 });
      mock.data = data({ canManage, rows: [row({ id: 'has' }), row({ id: 'none1' })] });
      renderPage();
      openFilters();
      fireEvent.click(await within(screen.getByTestId('inventory-chips')).findByRole('button', { name: /^Nutrition not recorded 1$/ }));
      if (canManage) expect(screen.getByRole('button', { name: 'Fill what’s in it (1)' })).toBeTruthy();
      else expect(screen.queryByTestId('ivn-lane-open')).toBeNull();
      cleanup();
    }
  });

  it('Nutrition not recorded never counts or lists a supply: it holds nothing to state', async () => {
    nutCov.read.mockResolvedValueOnce({ recordedItemIds: ['has'], houseItems: 3 });
    mock.data = data({
      rows: [row({ id: 'has' }), row({ id: 'none1' }), row({ id: 'sup', wineId: null, name: 'Napkins', type: null, kind: null })],
      rawItems: [{ id: 'sup', kind: 'supply', uom: 'each', display_name: 'Napkins' }],
    });
    renderPage();
    openFilters();
    const chips = screen.getByTestId('inventory-chips');
    const nut = (await within(chips).findByRole('button', { name: /^Nutrition not recorded 1$/ })) as HTMLButtonElement;
    fireEvent.click(nut);
    expect(screen.getByTestId('inv-row-none1')).toBeTruthy();
    expect(screen.queryByTestId('inv-row-sup')).toBeNull();
  });

  it('Nutrition not recorded is held, not shown at its old count, when a later re-read fails', async () => {
    nutCov.read.mockResolvedValueOnce({ recordedItemIds: ['has'], houseItems: 2 });
    mock.data = data({ rows: [row({ id: 'has' }), row({ id: 'none1' })] });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <InventoryNext />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    openFilters();
    await within(screen.getByTestId('inventory-chips')).findByRole('button', { name: /^Nutrition not recorded 1$/ });
    nutCov.read.mockRejectedValueOnce(Object.assign(new Error('status 503'), { response: { status: 503, data: {} } }));
    await qc.invalidateQueries({ queryKey: ['inventory', 'r1', 'nutrition', 'coverage'] });
    await waitFor(() => expect(screen.getByTestId('iv-chip-nutrition-unread')).toBeTruthy());
    expect((screen.getByTestId('iv-chip-nutrition-unread') as HTMLButtonElement).disabled).toBe(true);
  });

  it('Nutrition not recorded says it could not be read, never 0 and never every good, when the read fails', async () => {
    nutCov.read.mockRejectedValueOnce(Object.assign(new Error('status 503'), { response: { status: 503, data: {} } }));
    mock.data = data({ rows: [row({ id: 'a' }), row({ id: 'b' })] });
    renderPage();
    await waitFor(() =>
      expect((screen.getByTestId('iv-chip-nutrition-unread') as HTMLButtonElement).title).toMatch(/could not be read/),
    );
    const nut = screen.getByTestId('iv-chip-nutrition-unread') as HTMLButtonElement;
    expect(nut.disabled).toBe(true);
    expect(nut.textContent).toContain('—');
    expect(nut.textContent).not.toMatch(/\b[02]\b/);
  });

  it('Price signals is a cost figure: staff are not shown the chip', () => {
    mock.data = data({
      canManage: false,
      rows: [row({ id: 'up', lastSettledCost: 11.2, previousSettledCost: 10, settledCostsReadable: true })],
    });
    renderPage();
    expect(within(screen.getByTestId('inventory-chips')).queryByRole('button', { name: /Price signals/ })).toBeNull();
  });

  it('shows the house price editor only to owners and managers', () => {
    mock.data = data({ rows: [row()], canManage: true });
    const { unmount } = renderPage();
    openColumns();
    expect(screen.getByTestId('house-price')).toBeTruthy();
    unmount();
    mock.data = data({ rows: [row()], canManage: false });
    renderPage();
    openColumns();
    expect(screen.queryByTestId('house-price')).toBeNull();
    expect(screen.getByTestId('inv-row-i1').querySelector('td[data-label="Your price"]')!.textContent).toContain('€');
  });
});

describe('The table says what was read (INV-W13, W14, W15)', () => {
  it('tells one bottle a month from none: 0.03, and a true zero is 0', () => {
    expect(fmtPace(0)).toBe('0');
    expect(fmtPace(0.033)).toBe('0.03');
    expect(fmtPace(0.067)).toBe('0.07');
    expect(fmtPace(0.1)).toBe('0.1');
    expect(fmtPace(0.3)).toBe('0.3');
    expect(sold30(0.033)).toBe(1);
    expect(sold30(0.367)).toBe(11);

    mock.data = data({
      rows: [
        row({ id: 'once', name: 'Once', velocity: 0.033, runway: 330 }),
        row({ id: 'never', name: 'Never', velocity: 0, runway: null }),
      ],
    });
    renderPage();
    openColumns();
    const vel = (id: string) => screen.getByTestId(`inv-row-${id}`).querySelector('td[data-label="Vel/day"]')!.textContent;
    expect(vel('once')).toBe('0.03');
    expect(vel('never')).toBe('0');
  });

  it('gives the manager price cell the house format: bare numbers with no currency, never $', () => {
    // 1234.5 is drawn "1,234.5" only through the page's formatter; without it
    // the cell would fall back to its own format.
    mock.data = data({ rows: [row({ bottle: 1234.5, glass: 12 })], canManage: true, currency: { state: 'not_recorded', code: null } });
    const { unmount } = renderPage();
    openColumns();
    expect(screen.getByTestId('house-price').textContent).toBe('1,234.5');
    unmount();
    mock.data = data({ rows: [row({ bottle: null, glass: 12 })], canManage: true, currency: { state: 'not_recorded', code: null } });
    renderPage();
    openColumns();
    expect(screen.getByTestId('house-price').textContent).toBe('—');
  });

  it('points Market at each title\'s details, not at the line', () => {
    mock.data = data({ rows: [row()] });
    renderPage();
    const footer = screen.getByTestId('inventory-footer').textContent ?? '';
    expect(footer).toContain("Market reads — in every title's details");
    expect(footer).not.toContain('on every line');
  });
});

describe('The Tools row offers only what this session can do (INV-W18)', () => {
  it('has no "Export all locations", even for a person in several houses', () => {
    mock.data = data({
      rows: [row({ id: 'a', name: 'Barolo' })],
      branches: [
        { id: 'h1', name: 'One' },
        { id: 'h2', name: 'Two' },
      ],
    });
    renderPage();
    openTools();
    expect(screen.getByRole('button', { name: 'Export count sheet' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export valuation' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Export all locations' })).toBeNull();
  });
});

describe('Count many (inventory r36 gap 6)', () => {
  it('Tools counts the listed goods of a mixed house, each in its own unit', () => {
    mock.data = data({
      canManage: false,
      rows: [row({ id: 'a', name: 'Barolo' }), row({ id: 'f', name: 'Flour', kind: 'food', type: null })],
      rawItems: [{ id: 'f', kind: 'food', uom: 'g' }],
    });
    renderPage();
    openTools();
    fireEvent.click(screen.getByRole('button', { name: 'Count the listed goods' }));
    expect(screen.getAllByText('Count the 2 listed goods').length).toBeGreaterThan(0);
    expect(screen.getByRole('textbox', { name: /^Barolo/ })).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: /^Flour/ }), { target: { value: '2.5' } });
    expect(document.body.textContent).toContain('Reads as 2.5 kg.');
  });

  it('"Count a shelf" asks which shelf, then opens the count with only its goods', () => {
    mock.data = data({
      canManage: false,
      rows: [
        row({ id: 'a', name: 'Alpha', stock: 5, zones: [{ locationId: 'z1', qty: 5 }] }),
        row({ id: 'b', name: 'Beta', stock: 2, zones: [{ locationId: null, qty: 2 }] }),
      ],
      locations: { ...(data().locations as object), list: [{ id: 'z1', name: 'Cave', type: 'cellar', capacity: 1, currentCount: 0, color: '#000' }] },
    });
    renderPage();
    press('Count a shelf');
    fireEvent.click(within(screen.getByTestId('count-where')).getByRole('button', { name: /^Cave/ }));
    expect(screen.getByRole('textbox', { name: /^Alpha/ })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: /^Beta/ })).toBeNull();
  });

  it('the selection bar counts only the selected titles', () => {
    mock.data = data({ rows: [row({ id: 'a', name: 'Alpha' }), row({ id: 'b', name: 'Beta' })] });
    renderPage();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Beta' }));
    fireEvent.click(screen.getByRole('button', { name: 'Count selected' }));
    expect(screen.getAllByText('Count the selected title').length).toBeGreaterThan(0);
    expect(screen.getByRole('textbox', { name: /^Beta/ })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: /^Alpha/ })).toBeNull();
  });
});

describe('The Cellar map speaks the page\'s words (INV-W19)', () => {
  it('hands the map the table\'s tint rule and the chips\' words', async () => {
    mock.mapProps = null;
    mock.data = data({ rows: [row({ id: 'a', name: 'Barolo' })] });
    renderPage();
    openFilters();
    fireEvent.click(screen.getByRole('button', { name: 'Cellar map' }));
    expect(await screen.findByTestId('cellar-map')).toBeTruthy();
    // Re-read through the declared type: the `= null` above narrows it for tsc.
    const props = mock.mapProps as Record<string, unknown> | null;
    expect(props?.toneOf).toBe(mapTone);
    expect(props?.toneWords).toBe(MAP_WORDS);
  });
});

describe('The footer says how the list is cut and ordered (INV-W23, INV-W25)', () => {
  it('names the sort even when nothing is filtered, and offers no clear button', () => {
    mock.data = data({ rows: [row({ id: 'a', name: 'Barolo' }), row({ id: 'b', name: 'Rioja' })] });
    renderPage();
    const footer = screen.getByTestId('inventory-footer');
    expect(footer.textContent).toContain('All 2 of 2 titles are listed, sorted Needs you first.');
    expect(within(footer).queryByRole('button', { name: 'Clear the filters' })).toBeNull();
  });

  it('names the filter in force and offers a way out while rows still show', () => {
    mock.data = data({
      rows: [
        row({ id: 'o', stock: 0, runway: null, standing: 'out' }),
        row({ id: 'b', stock: 3, standing: 'below' }),
        row({ id: 'a', stock: 6, standing: 'at' }),
      ],
    });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /^Below par 1$/ }));
    press('About these numbers');
    const footer = screen.getByTestId('inventory-footer');
    expect(footer.textContent).toContain('1 of 3 titles are listed (Below par), sorted Needs you first.');
    fireEvent.click(within(footer).getByRole('button', { name: 'Clear the filters' }));
    expect(screen.getByTestId('inventory-footer').textContent).toContain('All 3 of 3 titles are listed, sorted Needs you first.');
    expect(screen.getByTestId('inv-row-o')).toBeTruthy();
  });

  it('names a chosen sort in the footer, and says why Value at cost did not reorder', () => {
    mock.data = data({ rows: [row({ id: 'a', name: 'Barolo', value: null }), row({ id: 'b', name: 'Rioja', value: null })] });
    renderPage();
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'value' } });
    expect(screen.getByTestId('inventory-footer').textContent).toContain(
      'All 2 of 2 titles are listed, sorted Value at cost, though no title listed has a cost yet, so they stay in Needs you first order.',
    );
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'name' } });
    expect(screen.getByTestId('inventory-footer').textContent).toContain('All 2 of 2 titles are listed, sorted Name.');
  });

  it('says the value sort has nothing to sort by when no listed title has a cost', () => {
    expect(sortWords('value', [row({ value: null }), row({ value: null })])).toBe(
      'sorted Value at cost, though no title listed has a cost yet, so they stay in Needs you first order',
    );
    expect(sortWords('value', [row({ value: null }), row({ value: 40 })])).toBe('sorted Value at cost');
    expect(sortWords('name', [row({ value: null })])).toBe('sorted Name');
    expect(sortWords('needs', [])).toBe('sorted Needs you first');
  });
});

describe('every drink, not only wine (INV-W30)', () => {
  it('reads the kind from the library: a wine by its style, any other drink by its kind', () => {
    expect(typeOf('Red', 'wine')).toEqual({ type: 'red', kind: 'wine' });
    expect(typeOf('Rosé', 'wine')).toEqual({ type: 'rose', kind: 'wine' });
    expect(typeOf('rose', 'wine')).toEqual({ type: 'rose', kind: 'wine' });
    expect(typeOf(' red (still) ', 'wine')).toEqual({ type: 'red (still)', kind: 'wine' });
    expect(typeOf('unknown', 'wine')).toEqual({ type: 'wine', kind: 'wine' });
    expect(typeOf(undefined, 'spirit')).toEqual({ type: 'spirit', kind: 'spirit' });
    expect(typeOf('red', 'Beer')).toEqual({ type: 'beer', kind: 'beer' });
    expect(typeOf(null, 'non_alcoholic')).toEqual({ type: 'non_alcoholic', kind: 'non_alcoholic' });
  });

  it('keeps "the classifier could not tell" apart from "nothing recorded"', () => {
    expect(typeOf(null, 'unknown')).toEqual({ type: 'unclassified', kind: 'unknown' });
    expect(typeOf('unknown', 'unknown')).toEqual({ type: 'unclassified', kind: 'unknown' });
    expect(typeOf(undefined, undefined)).toEqual({ type: null, kind: null });
    expect(typeOf('  ', '')).toEqual({ type: null, kind: null });
    // A library row that did not carry the kind: a recorded style is a wine's.
    expect(typeOf('White', undefined)).toEqual({ type: 'white', kind: 'wine' });
    expect(typeOf('sparkling', 'unknown')).toEqual({ type: 'sparkling', kind: 'wine' });
  });

  it('carries the library row\'s kind onto the stock row', () => {
    const spirit = toRow({ id: 'i1', wineId: 'w1', stockLive: 2 } as never, {
      id: 'w1',
      name: 'Lagavulin 16',
      category: 'unknown',
      beverageKind: 'spirit',
    } as never);
    expect([spirit.type, spirit.kind]).toEqual(['spirit', 'spirit']);
    const bare = toRow({ id: 'i2', wineId: null, stockLive: 1 } as never, null);
    expect([bare.type, bare.kind]).toEqual([null, null]);
  });

  it('names a food or supply by the house\'s own name, not the empty library', () => {
    const snake = toRow({ id: 'f1', wineId: null, display_name: 'Arborio rice', stockLive: 3 } as never, null);
    expect(snake.name).toBe('Arborio rice');
    const camel = toRow({ id: 'f2', wineId: null, displayName: 'Olive oil', stockLive: 3 } as never, null);
    expect(camel.name).toBe('Olive oil');
    // The house's alias still wins, and a library good is still named by the library.
    expect(toRow({ id: 'f3', wineName: 'Alias', display_name: 'Own' } as never, null).name).toBe('Alias');
    expect(toRow({ id: 'w', wineId: 'w1' } as never, { id: 'w1', name: 'Lagavulin 16' } as never).name).toBe('Lagavulin 16');
    expect(toRow({ id: 'x', wineId: null } as never, null).name).toBeNull();
  });

  it('carries where the pace comes from, and drops it when the pace was not read', () => {
    const api = {
      id: 'f1',
      wineId: null,
      stockLive: 8200,
      velocityPerDay: 290,
      daysOfCover: 28,
      usageSource: 'counts',
      usageSince: '2026-10-22T09:00:00Z',
      usageUntil: '2026-11-11T09:00:00Z',
      usageQty: 5800,
    };
    const r = toRow(api as never, null);
    expect([r.usageSource, r.usageSince, r.usageUntil, r.usageQty, r.velocity, r.runway]).toEqual([
      'counts',
      '2026-10-22T09:00:00Z',
      '2026-11-11T09:00:00Z',
      5800,
      290,
      28,
    ]);
    const unread = toRow({ ...api, analyticsReadable: false } as never, null);
    expect([unread.usageSource, unread.usageQty, unread.velocity]).toEqual([null, null, null]);
    expect(toRow({ id: 'x', stockLive: 1, usageSource: 'guess' } as never, null).usageSource).toBeNull();
  });

  it('says each kind in the house words, never the key', () => {
    expect(typeLabel('rose')).toBe('Rosé');
    expect(typeLabel('non_alcoholic')).toBe('Non-alcoholic');
    expect(typeLabel('unclassified')).toBe('not classified');
    expect(typeLabel('spirit')).toBe('Spirit');
    expect(typeLabel('red (still)')).toBe('Red (still)');
  });

  const mixed = () => [
    row({ id: 'r', name: 'Barolo', type: 'red', kind: 'wine' }),
    row({ id: 'p', name: 'Tavel', type: 'rose', kind: 'wine' }),
    row({ id: 's', name: 'Lagavulin 16', type: 'spirit', kind: 'spirit', producer: 'Lagavulin' }),
    row({ id: 'b', name: 'Efes Pilsen', type: 'beer', kind: 'beer', producer: 'Efes' }),
    row({ id: 'n', name: 'Seedlip', type: 'non_alcoholic', kind: 'non_alcoholic', producer: null }),
    row({ id: 'u', name: 'House punch', type: 'unclassified', kind: 'unknown', producer: null }),
  ];
  const optionWords = () =>
    [...(screen.getByRole('combobox', { name: 'Type' }) as HTMLSelectElement).options].map((o) => o.textContent);
  const shown = () =>
    [...screen.getByTestId('inventory-table').querySelectorAll('tbody tr[data-testid^="inv-row-"]')].map((tr) =>
      tr.getAttribute('data-testid'),
    );

  it('keeps plain style words in a house of wine alone', () => {
    mock.data = data({ rows: [row({ id: 'a', type: 'red', kind: 'wine' }), row({ id: 'b', type: 'rose', kind: 'wine' })] });
    renderPage();
    openFilters();
    expect(optionWords()).toEqual(['All', 'Red', 'Rosé']);
  });

  it('groups wine first and names every other drink by its kind when the house holds more than wine', () => {
    mock.data = data({ rows: mixed() });
    renderPage();
    openFilters();
    expect(optionWords()).toEqual([
      'All',
      'All wine',
      'Wine · Red',
      'Wine · Rosé',
      'Beer',
      'Non-alcoholic',
      'Spirit',
      'Not classified',
    ]);
    openColumns();
    const cell = (id: string) => screen.getByTestId(`inv-row-${id}`).querySelector('td[data-label="Type"]')!;
    expect(cell('s').textContent).toBe('Spirit');
    expect(cell('n').textContent).toBe('Non-alcoholic');
    expect(cell('p').textContent).toBe('Rosé');
    expect(cell('u').textContent).toBe('not classified');
    expect(cell('u').className).toBe('iv-dim');
    expect(cell('s').className).toBe('');
  });

  it('filters all wine at once, or one kind', () => {
    mock.data = data({ rows: mixed() });
    renderPage();
    openFilters();
    const type = screen.getByRole('combobox', { name: 'Type' }) as HTMLSelectElement;
    fireEvent.change(type, { target: { value: 'kind:wine' } });
    expect(shown().sort()).toEqual(['inv-row-p', 'inv-row-r']);
    fireEvent.change(type, { target: { value: 'spirit' } });
    expect(shown()).toEqual(['inv-row-s']);
    fireEvent.change(type, { target: { value: 'unclassified' } });
    expect(shown()).toEqual(['inv-row-u']);
  });

  it('finds a drink by its kind in search, accents ignored', () => {
    const zn = () => 'a zone';
    const rows = mixed();
    expect(rows.filter((r) => matchesSearch(r, 'spirit', zn)).map((r) => r.id)).toEqual(['s']);
    expect(rows.filter((r) => matchesSearch(r, 'non-alcoholic', zn)).map((r) => r.id)).toEqual(['n']);
    expect(rows.filter((r) => matchesSearch(r, 'rose', zn)).map((r) => r.id)).toEqual(['p']);
    expect(rows.filter((r) => matchesSearch(r, 'wine', zn)).map((r) => r.id).sort()).toEqual(['p', 'r']);
  });

  it('offers a menu scan, and says the add path is the wine register', () => {
    mock.data = data({ rows: mixed() });
    renderPage();
    openTools();
    expect(screen.getByRole('button', { name: 'Scan a menu' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add a bottle' }).getAttribute('title')).toBe(
      'Opens the wine register, where a wine is brought into the cellar. Other drinks come in from a scanned menu.',
    );
  });

  it('a failed export shows only a sentence written for a person (INV-W31)', async () => {
    const said = vi.spyOn(toast, 'error').mockImplementation(() => '' as never);
    mock.data = data({ rows: mixed() });
    renderPage();
    openTools();
    exportSpy.mockRejectedValueOnce(new TypeError("Cannot read properties of undefined (reading 'map')"));
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export valuation' }));
    });
    expect(said).toHaveBeenLastCalledWith('The export could not be made.');
    exportSpy.mockRejectedValueOnce(new Error('Popup blocked — allow popups to print.'));
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export valuation' }));
    });
    expect(said).toHaveBeenLastCalledWith('Popup blocked — allow popups to print.');
    said.mockRestore();
  });

  it('heads the exported files "Title", and writes each kind in words', async () => {
    exportSpy.mockClear();
    mock.data = data({ rows: mixed() });
    renderPage();
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export valuation' }));
    });
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export count sheet' }));
    });
    expect(exportSpy).toHaveBeenCalledTimes(2);
    for (const [opts] of exportSpy.mock.calls) {
      const cols = (opts as { columns: { header: string }[] }).columns.map((c) => c.header);
      expect(cols).toContain('Title');
      expect(cols).not.toContain('Wine');
    }
    for (const [opts] of exportSpy.mock.calls) {
      const file = opts as { rows: InvRow[]; columns: { header: string; value: (r: InvRow) => unknown }[] };
      const typeCol = file.columns.find((c) => c.header === 'Type')!;
      expect(file.rows.map((r) => typeCol.value(r)).sort()).toEqual(
        ['Beer', 'Non-alcoholic', 'Red', 'Rosé', 'Spirit', 'not classified'],
      );
    }
  });
});

describe('a failed selling-pace read is never read as no dead stock (INV-W29)', () => {
  const rowsOf = () => [row({ id: 'a', name: 'Alpha', deadStock: true }), row({ id: 'b', name: 'Beta' })];
  const tbodyRows = () => [...screen.getByTestId('inventory-table').querySelectorAll('tbody tr:not(.iv-group)')].filter((tr) => !tr.classList.contains('iv-detail'));

  it('shows the dead-stock count as unread and offers no filter on it', () => {
    mock.data = data({ rows: rowsOf().map((r) => ({ ...r, deadStock: false, analyticsReadable: false })), paceUnread: true });
    renderPage();
    openFilters();
    const chip = within(screen.getByTestId('inventory-chips')).getByRole('button', { name: /^Dead stock/ });
    expect(chip.textContent).toBe('Dead stock —');
    expect((chip as HTMLButtonElement).disabled).toBe(true);
    expect(chip.getAttribute('title')).toBe('Whether a title is dead stock could not be read: the selling pace did not answer');
  });

  it('counts dead stock when the pace was read', () => {
    mock.data = data({ rows: rowsOf() });
    renderPage();
    openFilters();
    const chip = within(screen.getByTestId('inventory-chips')).getByRole('button', { name: /^Dead stock/ });
    expect(chip.textContent).toBe('Dead stock 1');
    expect((chip as HTMLButtonElement).disabled).toBe(false);
  });

  it('lets go of a dead-stock filter once the pace stops answering', () => {
    mock.data = data({ rows: rowsOf() });
    const { rerender } = renderPage();
    openFilters();
    fireEvent.click(within(screen.getByTestId('inventory-chips')).getByRole('button', { name: /^Dead stock/ }));
    expect(tbodyRows()).toHaveLength(1);
    mock.data = data({ rows: rowsOf().map((r) => ({ ...r, deadStock: false, analyticsReadable: false })), paceUnread: true });
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <InventoryNext />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(tbodyRows()).toHaveLength(2);
    expect(screen.getByRole('button', { name: /^All 2/ }).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('the head line never calls unread stock good news', () => {
  const head = (rows: InvRow[]) => {
    mock.data = data({ rows });
    return renderPage().container.querySelector('.mdv-head')!.textContent ?? '';
  };
  const unread = (id: string) => row({ id, stock: null, shadow: null, standing: 'unknown' });
  const never = (id: string) => row({ id, stock: 0, standing: 'uncounted', lastCountedAt: null });

  it('says so when no stock was read, and when nothing was ever counted', () => {
    expect(head([unread('a'), unread('b')])).toContain('No stock could be read');
    cleanup();
    const text = head([never('a'), never('b')]);
    expect(text).toContain('Nothing counted yet');
    expect(text).not.toMatch(/low|below par/);
  });

  it('says how many are unread or uncounted beside what is known', () => {
    expect(headWords([row(), unread('a'), never('b')])).toEqual(['None low of the 1 known', '1 uncounted', '1 unread']);
    expect(headWords([row({ standing: 'below', stock: 2 }), unread('a')])).toEqual(['1 unread']);
    expect(headWords([unread('a'), never('b')])).toEqual(['1 uncounted', '1 unread']);
  });

  it('says nothing is low only over a list wholly read', () => {
    expect(head([row()])).toContain('Nothing out or below par');
  });
});

it('the full columns are in the address, so a reload keeps them', () => {
  expect(readView(new URLSearchParams('cols=all')).cols).toBe('all');
  expect(writeView(new URLSearchParams(), { ...IV_DEFAULT, cols: 'all' }).toString()).toBe('cols=all');
});

describe('a side read that did not answer is named, never read as health (INV-W28)', () => {
  it('names each failed read with what it leaves unread, and one control reads them all again', () => {
    const rereadUnread = vi.fn();
    mock.data = data({
      rows: [row()],
      unread: ['the wine library, so type shows —, the type filter is off, and grapes are left out of details and search', 'the price advice'],
      rereadUnread,
    });
    renderPage();
    const note = screen.getByTestId('inv-unread');
    expect(note.textContent).toBe('Unread: the wine library, the price advice. Read again');
    expect(screen.getByTestId('inv-unread-why').textContent).toBe(
      'Some reads did not answer: the wine library, so type shows —, the type filter is off, and grapes are left out of details and search; the price advice.',
    );
    fireEvent.click(within(note).getByRole('button', { name: 'Read again' }));
    expect(rereadUnread).toHaveBeenCalledTimes(1);
    const footer = screen.getByTestId('inventory-footer').textContent ?? '';
    expect(footer).not.toContain('Every figure on this page was read.');
    expect(footer).toContain('Not every read answered; each one that did not is named above the table.');
  });

  it('the line for what waits stands before and after its answers, so nothing under it moves', () => {
    const calm = { invoices: { n: 0, failed: false }, deliveries: { n: 0, failed: false }, outbox: { n: 0, failed: false } };
    mock.data = data({ rows: [row()], waiting: calm });
    renderPage();
    const line = screen.getByTestId('inventory-waits').querySelector('.iv-waits__line');
    expect(line).toBeTruthy();
    expect(line!.textContent).toMatch(/^(Nothing waits to be settled\.)?$/);
    cleanup();
    mock.data = data({ rows: [row()], waiting: calm, unread: ['the price advice'] });
    renderPage();
    expect(screen.getByTestId('inventory-waits').querySelector('.iv-waits__line')).toContainElement(screen.getByTestId('inv-unread'));
  });

  it('names the first of several and counts the others; the note under the list names them all', () => {
    mock.data = data({ rows: [row()], unread: ['the open bottles', 'the lot costs, so value says —', 'the price advice'] });
    renderPage();
    expect(screen.getByTestId('inv-unread').textContent).toBe('Unread: the open bottles and 2 more. Read again');
    expect(screen.getByTestId('inv-unread-why').textContent).toContain('the open bottles; the lot costs, so value says —; the price advice.');
  });

  it('says one read when only one did not answer', () => {
    mock.data = data({ rows: [row()], unread: ['the house’s currency'] });
    renderPage();
    expect(screen.getByTestId('inv-unread').textContent).toBe('Unread: the house’s currency. Read again');
    expect(screen.getByTestId('inv-unread-why').textContent).toBe('One read did not answer: the house’s currency.');
  });

  it('says every figure was read only when every read answered', () => {
    mock.data = data({ rows: [row()] });
    renderPage();
    expect(screen.queryByTestId('inv-unread')).toBeNull();
    expect(screen.getByTestId('inventory-footer').textContent).toContain('Every figure on this page was read.');
  });

  it('does not say every figure was read over rows kept from an earlier read', () => {
    mock.data = data({ rows: [row()], stale: true, error: 'timeout' });
    renderPage();
    expect(screen.getByTestId('inventory-footer').textContent).not.toContain('Every figure on this page was read.');
  });

  it('shows a missing type as unread, not "not recorded", when the library did not answer', () => {
    mock.data = data({ rows: [row({ type: null, producer: null })], libraryUnread: true, libraryAnswered: false });
    renderPage();
    openColumns();
    const tr = screen.getByTestId('inventory-table').querySelector('tbody tr:not(.iv-group)') as HTMLElement;
    expect(tr.querySelector('td[data-label="Type"]')!.textContent).toBe('—');
    expect(screen.getByTestId('inventory-table').textContent).not.toContain('not recorded');
    const type = screen.getByRole('combobox', { name: 'Type' }) as HTMLSelectElement;
    expect(type.disabled).toBe(true);
    expect([...type.options].map((o) => o.textContent)).not.toContain('Type not recorded');
  });

  it('treats a library still reading as unknown, and the footer names what is still reading', () => {
    mock.data = data({ rows: [row({ type: null })], libraryAnswered: false, pending: ['the wine library', 'the price advice'] });
    renderPage();
    openColumns();
    const tr = screen.getByTestId('inventory-table').querySelector('tbody tr:not(.iv-group)') as HTMLElement;
    expect(tr.querySelector('td[data-label="Type"]')!.textContent).toBe('—');
    const type = screen.getByRole('combobox', { name: 'Type' }) as HTMLSelectElement;
    expect(type.disabled).toBe(true);
    expect([...type.options].map((o) => o.textContent)).not.toContain('Type not recorded');
    expect(screen.queryByTestId('inv-unread')).toBeNull();
    const footer = screen.getByTestId('inventory-footer').textContent ?? '';
    expect(footer).toContain('Still reading: the wine library, the price advice.');
    expect(footer).not.toContain('Every figure on this page was read.');
  });

  it('does not call a zone "not on the list" before the list has been read', () => {
    mock.data = data({
      rows: [row()],
      locations: { list: [], loading: true, unavailable: false, setLocations: vi.fn() },
      pending: ['the storage locations'],
    });
    renderPage();
    const tr = screen.getByTestId('inventory-table').querySelector('tbody tr:not(.iv-group)') as HTMLElement;
    expect(tr.querySelector('td[data-label="Zone"]')!.textContent).toBe('a zone (names unread)');
  });

  it('names a failed read over one still reading', () => {
    mock.data = data({ rows: [row()], unread: ['the price advice'], pending: ['the wine library'] });
    renderPage();
    const footer = screen.getByTestId('inventory-footer').textContent ?? '';
    expect(footer).toContain('Not every read answered');
    expect(footer).not.toContain('Still reading');
  });

  it('still says "not recorded" when the library answered and the title has no type', () => {
    mock.data = data({ rows: [row({ type: null })] });
    renderPage();
    // Nothing has a type, so the column rests behind the Columns control (N-18).
    openColumns();
    fireEvent.click(screen.getByTestId('inv-columns'));
    const tr = screen.getByTestId('inventory-table').querySelector('tbody tr:not(.iv-group)') as HTMLElement;
    expect(tr.querySelector('td[data-label="Type"]')!.textContent).toBe('not recorded');
  });

  it('says the page does not read a market price, never that the house has none', () => {
    const s = readSentence([row()], { state: 'recorded', code: 'EUR' }, true);
    expect(s).toContain('This page does not read a market price yet, so the market reads unknown, not zero.');
    expect(s).not.toContain('No title has a market price');
  });

  // QA round 10b: a failed rollup read is not "no cost on the books".
  it('says the value at cost could not be read when the costs were not read', () => {
    mock.data = data({ rows: [row({ rollupReadable: false, wac: null, value: null })] });
    renderPage();
    openColumns();
    const tr = screen.getByTestId('inventory-table').querySelector('tbody tr:not(.iv-group)') as HTMLElement;
    expect(tr.querySelector('td[data-label="Value at cost"]')!.textContent).toBe('could not be read');
    const s = readSentence([row({ rollupReadable: false, wac: null, value: null })], { state: 'recorded', code: 'EUR' }, true);
    expect(s).toContain('The lot costs could not be read');
    expect(s).not.toContain('No title has a cost');
  });

  // B4 walk (2026-12-04): the gateway withholds cost from staff; withheld is not "none yet".
  it('[REVERT-FAILS] a reader cost is withheld from is told who sees it, never "no cost on the books yet"', () => {
    const withheld = [row({ wac: null, value: null })];
    const s = readSentence(withheld, { state: 'recorded', code: 'EUR' }, true, undefined, undefined, false);
    expect(s).toContain('What the cellar paid for its stock is shown to owners and managers.');
    expect(s).not.toContain('has a cost on the books');
    expect(s).not.toContain('At cost the');
    // The same rows read by an owner still say plainly that no cost is recorded.
    expect(readSentence(withheld, { state: 'recorded', code: 'EUR' }, true)).toContain('No title has a cost on the books yet');
  });
});

describe('counts read with grouped digits, as money does (INV-W33)', () => {
  it('groups the invoices waiting in the quiet line, capped or not', () => {
    mock.data = data({
      rows: [],
      waiting: { invoices: { n: 1240, failed: false }, deliveries: { n: 0, failed: false }, outbox: { n: 0, failed: false } },
    });
    const { unmount } = renderPage();
    expect(screen.getByTestId('inventory-quiet-line').textContent).toContain('1,240 invoices wait for a match');
    unmount();
    mock.data = data({
      rows: [],
      waiting: { invoices: { n: 1000, capped: true, failed: false }, deliveries: { n: 0, failed: false }, outbox: { n: 0, failed: false } },
    });
    renderPage();
    expect(screen.getByTestId('inventory-quiet-line').textContent).toContain('1,000 or more invoices wait for a match');
  });

  it('groups every count in the read sentence', () => {
    const many = Array.from({ length: 1001 }, (_, i) => row({ id: `r${i}`, stock: i === 0 ? 1240 : 0, standing: 'below', value: 10, zones: null }));
    const s = readSentence(many, { state: 'recorded', code: 'EUR' }, true);
    expect(s).toContain('1,001 titles, 1,240 bottles.');
    expect(s).toContain('None is out; 1,001 are below par');
    expect(s).toContain('with 1,001 of 1,001 titles priced');
    const half = readSentence(
      [...many, ...Array.from({ length: 1200 }, (_, i) => row({ id: `u${i}`, stock: null, value: null }))],
      { state: 'recorded', code: 'EUR' },
      true,
    );
    expect(half).toContain('on the 1,001 whose stock was read (1,200 could not be read)');
    expect(half).toContain('the 1,200 without a cost show —, never 0');
  });

  it('says one title without a cost in the singular (r33 w2 F10)', () => {
    const cur = { state: 'recorded', code: 'EUR' } as const;
    const s = readSentence([row({ id: 'a', value: 10 }), row({ id: 'b', value: null })], cur, true);
    expect(s).toContain('with 1 of 2 titles priced; the one without a cost shows —, never 0.');
    const two = readSentence([row({ id: 'a', value: 10 }), row({ id: 'b', value: null }), row({ id: 'c', value: null })], cur, true);
    expect(two).toContain('with 1 of 3 titles priced; the 2 without a cost show —, never 0.');
    const none = readSentence([row({ id: 'a', value: 10 })], cur, true);
    expect(none).toContain('with 1 of 1 titles priced.');
  });

  it('groups the out, below-par and dry-tomorrow counts', () => {
    const cur = { state: 'recorded', code: 'EUR' } as const;
    const big = (id: string, over: Partial<InvRow>) => Array.from({ length: 1000 }, (_, i) => row({ id: `${id}${i}`, zones: null, ...over }));
    const s = readSentence([...big('o', { stock: 0, standing: 'out', runway: null }), ...big('b', { stock: 1, standing: 'below', runway: 1 })], cur, true);
    expect(s).toContain('1,000 are out, and 1,000 more are below par; 1,000 run dry tomorrow.');
    const calm = readSentence(big('d', { stock: 5, standing: 'at', runway: 1 }), cur, true);
    expect(calm).toContain('Nothing is out or below par, but 1,000 run dry tomorrow.');
  });

  it('groups the table\'s live, shadow, par and runway, but never the export', async () => {
    exportSpy.mockClear();
    mock.data = data({ rows: [row({ id: 'big', stock: 1240, shadow: 1250, par: 1200, runway: 1500, standing: 'at' }), row({ id: 'small' })] });
    renderPage();
    openColumns();
    const cell = (label: string) => screen.getByTestId('inv-row-big').querySelector(`td[data-label="${label}"]`)!.textContent;
    expect(cell('On hand')).toBe('1,240 / 1,250 · 1,200');
    expect(cell('Days left')).toBe('1,500');
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export valuation' }));
    });
    const file = exportSpy.mock.calls[0][0] as unknown as { rows: InvRow[]; columns: { header: string; value: (r: InvRow) => unknown }[] };
    const live = file.columns.find((c) => c.header === 'Live')!;
    expect(live.value(file.rows.find((r) => r.id === 'big')!)).toBe(1240);
  });

  it('groups the footer, the chips, the group heads, the export toast and the no-match line past 1,000 titles', async () => {
    const ok = vi.spyOn(toast, 'success').mockImplementation(() => '' as never);
    mock.data = data({
      rows: [
        ...Array.from({ length: 1000 }, (_, i) => row({ id: `r${i}`, name: `T${i}`, stock: 0, runway: null, standing: 'out' })),
        row({ id: 'at', name: 'Rioja', stock: 6, standing: 'at' }),
      ],
    });
    renderPage();
    expect(screen.getByTestId('inventory-footer').textContent).toContain('All 1,001 of 1,001 titles are listed');
    expect(screen.getByRole('button', { name: /^All 1,001$/ })).toBeTruthy();
    expect(screen.getByTestId('inventory-table').textContent).toContain(' 1,000');
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export valuation' }));
    });
    expect(ok).toHaveBeenLastCalledWith('Exported 1,001 rows');
    fireEvent.click(screen.getByRole('button', { name: /^Out 1,000$/ }));
    expect(screen.getByTestId('inventory-footer').textContent).toContain('1,000 of 1,001 titles are listed (Out)');
    fireEvent.change(screen.getByPlaceholderText('Search titles, producers, grapes, recipes'), { target: { value: 'zzzz' } });
    expect(document.body.textContent).toContain('1,001 titles are on the books.');
    ok.mockRestore();
  }, 20000);
});

describe('a title no zone holds reads "none on hand" or "Unassigned" (INV-W34)', () => {
  const rowsOf = () => [
    row({ id: 'cave', name: 'Alpha', stock: 5, zones: [{ locationId: 'z1', qty: 5 }] }),
    row({ id: 'loose', name: 'Beta', stock: 2, zones: [{ locationId: null, qty: 2 }] }),
    row({ id: 'split', name: 'Gamma', stock: 5, zones: [{ locationId: 'z1', qty: 3 }, { locationId: null, qty: 2 }] }),
    row({ id: 'nolots', name: 'Delta', stock: 4, zones: [] }),
    row({ id: 'empty', name: 'Epsilon', stock: 0, standing: 'out', zones: [] }),
    row({ id: 'unread', name: 'Zeta', stock: null, standing: 'unknown', zones: [] }),
    row({ id: 'unreadloose', name: 'Eta', stock: null, standing: 'unknown', zones: [{ locationId: null, qty: 3 }] }),
  ];
  const zoneOf = (id: string) => screen.getByTestId(`inv-row-${id}`).querySelector('td[data-label="Zone"]')!.textContent;
  const shown = () =>
    [...screen.getByTestId('inventory-table').querySelectorAll('tbody tr[data-testid^="inv-row-"]')]
      .map((tr) => tr.getAttribute('data-testid')!.replace('inv-row-', ''))
      .sort();

  it('names nothing on hand as such, and bottles outside every zone as Unassigned', () => {
    mock.data = data({ rows: rowsOf() });
    renderPage();
    openColumns();
    expect(zoneOf('cave')).toBe('Cave');
    expect(zoneOf('loose')).toBe('Unassigned');
    expect(zoneOf('nolots')).toBe('Unassigned');
    expect(zoneOf('empty')).toBe('none on hand');
    expect(zoneOf('unread')).toBe('—');
    expect(zoneOf('unreadloose')).toBe('Unassigned');
    expect(screen.getByTestId('inventory-table').textContent).not.toContain('in no zone');
  });

  it('filters Unassigned to titles with bottles outside a zone, never to empty ones', () => {
    mock.data = data({ rows: rowsOf() });
    renderPage();
    openFilters();
    fireEvent.change(screen.getByRole('combobox', { name: 'Zone' }), { target: { value: 'none' } });
    expect(shown()).toEqual(['loose', 'nolots', 'split', 'unreadloose']);
  });

  it('writes the same words in the count sheet export', async () => {
    exportSpy.mockClear();
    mock.data = data({ rows: rowsOf() });
    renderPage();
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export count sheet' }));
    });
    const file = exportSpy.mock.calls[0][0] as { rows: InvRow[]; columns: { header: string; value: (r: InvRow) => unknown }[] };
    const loc = file.columns.find((c) => c.header === 'Location')!;
    const byId = Object.fromEntries(file.rows.map((r) => [r.id, loc.value(r)]));
    expect(byId).toEqual({ cave: 'Cave', loose: 'Unassigned', split: 'Cave', nolots: 'Unassigned', empty: 'none on hand', unread: '', unreadloose: 'Unassigned' });
  });
});

describe('N-12 — the view pill and the row that eases open', () => {
  it('draws Table / Cellar map as one sliding pill', () => {
    mock.data = data({ rows: [row({ id: 'a', name: 'Barolo' })] });
    renderPage();
    openFilters();
    const view = screen.getByRole('group', { name: 'View' });
    expect(view).toHaveClass('mdv-pill');
    expect(view.querySelectorAll('.mdv-pill__thumb')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Cellar map' }));
    expect(screen.getByRole('button', { name: 'Cellar map' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('INV-W38 — the view is the URL', () => {
  function renderAt(url: string, before: string[] = [], extra: ReactNode = null) {
    const seen = { path: '', search: '', back: () => undefined as void, replace: (_to: string) => undefined as void };
    function Probe() {
      const loc = useLocation();
      const nav = useNavigate();
      seen.path = loc.pathname;
      seen.search = loc.search;
      seen.back = () => nav(-1);
      seen.replace = (to: string) => nav(to, { replace: true });
      return null;
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[...before, url]} initialIndex={before.length}>
          <Routes>
            <Route path="/inventory" element={<InventoryNext />} />
            <Route path="/receiving" element={<div data-testid="receiving" />} />
            <Route path="/home" element={<div data-testid="home" />} />
          </Routes>
          <Probe />
          {extra}
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return seen;
  }
  const two = () => [row({ id: 'a', wineId: 'wa', name: 'Ankara Red', producer: 'A', grape: 'Kalecik' }), row({ id: 'b', wineId: 'wb', name: 'Istanbul White', producer: 'B', grape: 'Narince' })];

  it('reads and writes only what differs from the default', () => {
    expect(readView(new URLSearchParams(''))).toEqual(IV_DEFAULT);
    const v = readView(new URLSearchParams('chip=bogus&sort=bogus&view=bogus'));
    expect([v.chip, v.sort, v.view]).toEqual([IV_DEFAULT.chip, IV_DEFAULT.sort, IV_DEFAULT.view]);
    expect(writeView(new URLSearchParams('from=bell'), IV_DEFAULT).toString()).toBe('from=bell');
    expect(writeView(new URLSearchParams('wine=x&highlight=y'), { ...IV_DEFAULT, q: 'x', open: 'r1' }).toString()).toBe('q=x&open=r1');
  });

  it('lands a ?wine= link on that search, and folds it into q on the next change', () => {
    mock.data = data({ rows: two() });
    const seen = renderAt('/inventory?wine=istanbul');
    expect(screen.queryByTestId('inv-row-a')).toBeNull();
    expect(screen.getByTestId('inv-row-b')).toBeTruthy();
    expect((screen.getByPlaceholderText('Search titles, producers, grapes, recipes') as HTMLInputElement).value).toBe('istanbul');
    fireEvent.click(screen.getByTestId('inv-row-b').querySelector('button[aria-expanded]')!);
    expect(new URLSearchParams(seen.search).get('q')).toBe('istanbul');
    expect(new URLSearchParams(seen.search).has('wine')).toBe(false);
    expect(new URLSearchParams(seen.search).get('open')).toBe('b');
  });

  it('(e) a row click opens the item drawer, not a row in place; Back closes it', async () => {
    mock.data = data({ rows: two() });
    const seen = renderAt('/inventory');
    fireEvent.click(screen.getByTestId('inv-row-b').querySelector('button[aria-expanded]')!);
    expect(new URLSearchParams(seen.search).get('open')).toBe('b');
    expect(screen.getByTestId('ivd-cards')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Istanbul White' })).toBeTruthy();
    // Not a row in place: the one opened block is the drawer's acts, with no evidence panel until a card asks.
    expect(screen.getByTestId('inv-row-b').querySelector('[data-testid="row-dropdown"]')).toBeNull();
    expect(screen.getAllByTestId('row-dropdown')).toHaveLength(1);
    expect(screen.queryByTestId('ivd-evidence')).toBeNull();
    act(() => seen.back());
    expect(screen.queryByTestId('ivd-cards')).toBeNull();
    expect(new URLSearchParams(seen.search).has('open')).toBe(false);
  });

  it('(e2) Previous and Next good replace ?open= in place, so one Back still closes the drawer (r108 g12)', () => {
    mock.data = data({ rows: two() });
    const seen = renderAt('/inventory', ['/home']);
    fireEvent.click(screen.getByTestId('inv-row-b').querySelector('button[aria-expanded]')!);
    expect(new URLSearchParams(seen.search).get('open')).toBe('b');
    const prev = screen.getByRole('button', { name: 'Previous good' }) as HTMLButtonElement;
    const next = screen.getByRole('button', { name: 'Next good' }) as HTMLButtonElement;
    // The list shows a above b, so b is the last: nothing below it.
    expect(next.disabled).toBe(true);
    fireEvent.click(prev);
    expect(new URLSearchParams(seen.search).get('open')).toBe('a');
    expect(screen.getByRole('heading', { name: 'Ankara Red' })).toBeTruthy();
    act(() => seen.back());
    expect(screen.queryByTestId('ivd-cards')).toBeNull();
    expect(seen.path).toBe('/inventory');
  });

  it('(g) a carried food lists under Food, and the kind is kept in the URL', () => {
    mock.data = data({
      rows: [row({ id: 'a', name: 'Ankara Red' }), row({ id: 'f', wineId: null, name: 'Un', type: null, kind: null })],
      rawItems: [{ id: 'f', kind: 'food', uom: 'g', display_name: 'Un' }],
    });
    const seen = renderAt('/inventory');
    openFilters();
    fireEvent.click(within(screen.getByTestId('inventory-kinds')).getByRole('button', { name: 'Food' }));
    expect(screen.getByTestId('inv-row-f')).toBeTruthy();
    expect(screen.queryByTestId('inv-row-a')).toBeNull();
    expect(new URLSearchParams(seen.search).get('kind')).toBe('food');
  });

  it('draws no kind chips for a house that carries only drinks', () => {
    mock.data = data({ rows: two() });
    renderAt('/inventory');
    expect(screen.queryByTestId('inventory-kinds')).toBeNull();
  });

  it('lists a supply under Supplies, never under Drinks', () => {
    mock.data = data({
      rows: [row({ id: 'a', name: 'Ankara Red' }), row({ id: 's', wineId: null, name: 'Napkins', type: null, kind: null })],
      rawItems: [{ id: 's', kind: 'supply', uom: 'each', display_name: 'Napkins' }],
    });
    renderAt('/inventory');
    openFilters();
    const kinds = screen.getByTestId('inventory-kinds');
    fireEvent.click(within(kinds).getByRole('button', { name: 'Drinks' }));
    expect(screen.queryByTestId('inv-row-s')).toBeNull();
    expect(screen.getByTestId('inv-row-a')).toBeTruthy();
    fireEvent.click(within(kinds).getByRole('button', { name: 'Supplies' }));
    expect(screen.getByTestId('inv-row-s')).toBeTruthy();
    expect(screen.queryByTestId('inv-row-a')).toBeNull();
  });

  it('ignores a ?kind= the page does not know, and lists every good', () => {
    expect(readView(new URLSearchParams('kind=bogus')).kind).toBe('');
    mock.data = data({
      rows: [row({ id: 'a', name: 'Ankara Red' }), row({ id: 'f', wineId: null, name: 'Un', type: null, kind: null })],
      rawItems: [{ id: 'f', kind: 'food', uom: 'g', display_name: 'Un' }],
    });
    renderAt('/inventory?kind=bogus');
    expect(screen.getByTestId('inv-row-a')).toBeTruthy();
    expect(screen.getByTestId('inv-row-f')).toBeTruthy();
  });

  it('offers Carry to an owner or manager', () => {
    mock.data = data({ rows: two(), canManage: true });
    renderAt('/inventory');
    openTools();
    expect(screen.getByRole('button', { name: 'Carry a food or supply' })).toBeTruthy();
  });

  it('offers no Carry to staff', () => {
    mock.data = data({ rows: two(), canManage: false });
    renderAt('/inventory');
    expect(screen.queryByRole('button', { name: 'Carry a food or supply' })).toBeNull();
  });

  // Inventory r40: a list of goods, one a line, from Tools or from Carry this.
  it('offers Carry many to an owner or manager, from Tools and from Carry this, leaving out what is listed', () => {
    mock.data = data({ rows: two(), canManage: true });
    renderAt('/inventory');
    openTools();
    fireEvent.click(screen.getByRole('button', { name: 'Carry many at once' }));
    expect(screen.getAllByText('Goods the library does not hold').length).toBeGreaterThan(0);
    const listed = two()[0].name as string;
    fireEvent.change(screen.getByRole('textbox', { name: 'The list' }), { target: { value: `${listed}\nLemons` } });
    expect(document.body.textContent).toContain('Already on the list; left out.');
    expect(screen.getByRole('button', { name: 'Carry 1 good' })).toBeTruthy();
  });

  it('Carry this hands a list over to Carry many', () => {
    mock.data = data({ rows: two(), canManage: true });
    renderAt('/inventory');
    openTools();
    fireEvent.click(screen.getByRole('button', { name: 'Carry a food or supply' }));
    const link = screen.getByTestId('ivc-many').querySelector('button') as HTMLButtonElement;
    fireEvent.click(link);
    expect(screen.queryByTestId('ivc-many')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'The list' })).toBeTruthy();
  });

  it('offers no Carry many to staff', () => {
    mock.data = data({ rows: two(), canManage: false });
    renderAt('/inventory');
    expect(screen.queryByRole('button', { name: 'Carry many at once' })).toBeNull();
  });

  // Inventory r28, gap 6: a mapping decides what a sale takes off the shelf.
  it('offers Map POS buttons to an owner or manager, and not to staff', () => {
    mock.data = data({ rows: two(), canManage: true });
    const { unmount } = renderPage();
    openTools();
    expect(screen.getByRole('button', { name: 'Map POS buttons' })).toBeTruthy();
    unmount();
    mock.data = data({ rows: two(), canManage: false });
    renderPage();
    expect(screen.queryByRole('button', { name: 'Map POS buttons' })).toBeNull();
  });

  it('tells staff who maps the POS lines that moved no stock, with no button to map them', async () => {
    pos.lines.mockImplementation(async () => ({ summary: { open_lines: 4 } }));
    mock.data = data({ rows: [row({ id: 'a', name: 'Alpha' }), row({ id: 'b', name: 'Beta' })], canManage: false });
    renderPage();
    const said = await screen.findByTestId('inv-pos-queue');
    expect(said.textContent).toContain('An owner or a manager maps them.');
    expect(within(said).queryByRole('button', { name: 'Map them' })).toBeNull();
  });

  // Inventory r28, gap 2: removing many goods at once is a manager's too.
  it('offers staff no Remove selected', () => {
    mock.data = data({ rows: [row({ id: 'a', name: 'Alpha' }), row({ id: 'b', name: 'Beta' })], canManage: false });
    renderPage();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Alpha' }));
    expect(screen.getByRole('button', { name: 'Export selected' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove selected' })).toBeNull();
  });

  const closeDrawer = () => fireEvent.click(document.querySelector('.iv-drawer .mdv-ovl__close') as HTMLElement);

  it('(f) Close on a row opened here steps back, so the next Back leaves the page', () => {
    mock.data = data({ rows: two() });
    const seen = renderAt('/inventory', ['/home']);
    fireEvent.click(screen.getByTestId('inv-row-b').querySelector('button[aria-expanded]')!);
    expect(screen.getByTestId('ivd-cards')).toBeTruthy();
    closeDrawer();
    expect(screen.queryByTestId('ivd-cards')).toBeNull();
    expect(seen.path).toBe('/inventory');
    expect(new URLSearchParams(seen.search).has('open')).toBe(false);
    // Close popped the entry the row pushed: one Back now leaves /inventory.
    act(() => seen.back());
    expect(seen.path).toBe('/home');
  });

  it('(g1) after Back closes a drawer opened by its Used in count, the next good does not open scrolled to Used in', async () => {
    mock.data = data({ rows: [row({ id: 'a', wineId: 'wa', name: 'Ankara Red', producer: 'A', usedIn: 3 }), row({ id: 'b', wineId: 'wb', name: 'Istanbul White', producer: 'B', usedIn: 2 })] });
    const spy = vi.fn();
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = spy;
    try {
      const seen = renderAt('/inventory', ['/home']);
      openColumns();
      const toUsed = () => spy.mock.contexts.filter((el) => (el as Element).id === 'ivd-used').length;
      fireEvent.click(screen.getByLabelText(/Used in 3 recipes/));
      await waitFor(() => expect(toUsed()).toBe(1));
      // Browser Back is a history step: it drops ?open= without Close ever running.
      act(() => seen.back());
      expect(screen.queryByTestId('ivd-cards')).toBeNull();
      spy.mockClear();
      fireEvent.click(screen.getByTestId('inv-row-b').querySelector('button[aria-expanded]')!);
      expect(screen.getByRole('heading', { name: 'Istanbul White' })).toBeTruthy();
      await new Promise((r) => setTimeout(r, 400));
      expect(toUsed()).toBe(0);
    } finally {
      Element.prototype.scrollIntoView = was;
    }
  });

  it('(g) Close on a drawer a link opened closes in place and never leaves the page', () => {
    mock.data = data({ rows: two() });
    const seen = renderAt('/inventory?open=b', ['/home']);
    expect(screen.getByRole('heading', { name: 'Istanbul White' })).toBeTruthy();
    closeDrawer();
    expect(screen.queryByTestId('ivd-cards')).toBeNull();
    expect(seen.path).toBe('/inventory');
    expect(new URLSearchParams(seen.search).has('open')).toBe(false);
  });

  it('(g2) after Back closes a row, a drawer a link then opens still closes in place', () => {
    mock.data = data({ rows: two() });
    const seen = renderAt('/inventory', ['/home']);
    fireEvent.click(screen.getByTestId('inv-row-b').querySelector('button[aria-expanded]')!);
    act(() => seen.back());
    expect(screen.queryByTestId('ivd-cards')).toBeNull();
    act(() => seen.replace('/inventory?open=a'));
    expect(screen.getByRole('heading', { name: 'Ankara Red' })).toBeTruthy();
    closeDrawer();
    expect(seen.path).toBe('/inventory');
    expect(screen.queryByTestId('ivd-cards')).toBeNull();
  });

  it('(h) a drawer opened on another item starts fresh, with no detail card left open', () => {
    mock.data = data({ rows: two() });
    renderAt('/inventory');
    fireEvent.click(screen.getByTestId('inv-row-b').querySelector('button[aria-expanded]')!);
    fireEvent.click(screen.getByTestId('ivd-card-gap'));
    expect(screen.getByTestId('ivd-evidence')).toBeTruthy();
    fireEvent.click(screen.getByTestId('inv-row-a').querySelector('button[aria-expanded]')!);
    expect(screen.getByRole('heading', { name: 'Ankara Red' })).toBeTruthy();
    expect(screen.queryByTestId('ivd-evidence')).toBeNull();
  });

  it("an owner who has not accepted the terms meets the sheet alone: a link's drawer waits, then opens on acceptance", () => {
    terms.busy = true;
    try {
      mock.data = data({ rows: two() });
      const seen = renderAt('/inventory?open=b');
      expect(screen.queryByRole('heading', { name: 'Istanbul White' })).toBeNull();
      expect(screen.queryByTestId('ivd-cards')).toBeNull();
      // The link survives, so the drawer opens once the terms are accepted.
      expect(new URLSearchParams(seen.search).get('open')).toBe('b');
      cleanup();
      terms.busy = false;
      renderAt('/inventory?open=b');
      expect(screen.getByRole('heading', { name: 'Istanbul White' })).toBeTruthy();
    } finally {
      terms.busy = false;
    }
  });

  it('opens the title a ?highlight= link names, by row id or by wine id', () => {
    mock.data = data({ rows: two() });
    renderAt('/inventory?highlight=wb');
    expect(screen.getByTestId('inv-row-b').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('inv-row-a').getAttribute('aria-selected')).toBe('false');
  });

  it("a link's good is scrolled to before the layout phase ends, and at once (a passive effect fails this)", () => {
    mock.data = data({ rows: two() });
    const log: string[] = [];
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, o?: boolean | ScrollIntoViewOptions) {
      log.push(`scroll:${this.id}:${JSON.stringify(o)}`);
    };
    function EndProbe() {
      useLayoutEffect(() => {
        log.push('layout-end');
      }, []);
      return null;
    }
    try {
      renderAt('/inventory?open=b', [], <EndProbe />);
      const mine = log.filter((l) => l.startsWith('scroll:iv-row-b'));
      // The table (first paint) and this page both put the page on the row; each is at once and in the layout phase.
      expect(mine.length).toBeGreaterThan(0);
      expect(new Set(mine)).toEqual(new Set(['scroll:iv-row-b:{"block":"center","behavior":"instant"}']));
      expect(log.lastIndexOf(mine[0])).toBeLessThan(log.indexOf('layout-end'));
    } finally {
      Element.prototype.scrollIntoView = was;
    }
  });

  it('keeps what a person narrowed to in the URL, and drops it again at the default', () => {
    mock.data = data({ rows: two() });
    const seen = renderAt('/inventory');
    openFilters();
    fireEvent.change(screen.getByPlaceholderText('Search titles, producers, grapes, recipes'), { target: { value: 'ankara' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cellar map' }));
    expect(Object.fromEntries(new URLSearchParams(seen.search))).toEqual({ q: 'ankara', view: 'map' });
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    fireEvent.change(screen.getByPlaceholderText('Search titles, producers, grapes, recipes'), { target: { value: '' } });
    expect(seen.search).toBe('');
  });

  it('opens the naming card for a ?name-delivery= link', () => {
    mock.data = data({ rows: two(), waiting: { invoices: { n: 0, failed: false }, deliveries: { n: 1, failed: false }, outbox: { n: 0, failed: false } } });
    renderAt('/inventory?name-delivery=o1');
    expect(screen.getByTestId('deliveries-to-name')).toBeTruthy();
  });

  it('sends the older ?verify= link to Receiving, on that order', () => {
    mock.data = data({ rows: two() });
    const seen = renderAt('/inventory?verify=o%2F7');
    expect(screen.getByTestId('receiving')).toBeTruthy();
    expect(seen.path).toBe('/receiving');
    expect(new URLSearchParams(seen.search).get('order')).toBe('o/7');
  });
});

describe('INV-W39 — the book has a name', () => {
  it('names the table for a screen reader', () => {
    mock.data = data({ rows: [row()] });
    renderPage();
    expect(screen.getByRole('table', { name: 'The book: every title on hand' })).toBeTruthy();
  });
});

describe('the acts ported from the legacy page (founder 2026-10-31: port all 5, then flip)', () => {
  const cave = { id: 'z1', name: 'Cave', type: 'cellar', capacity: 100, currentCount: 0, temperature: '55°F', color: '#000' };

  it('A delivery without an order opens the shared workspace from the empty house and from Tools, and refreshes the book when saved', async () => {
    mock.data = data({ rows: [] });
    const first = renderPage();
    press('Other ways to start');
    fireEvent.click(screen.getByRole('button', { name: 'A delivery without an order' }));
    expect(await screen.findByTestId('manual-receipt')).toBeTruthy();
    first.unmount();

    ported.receipt = null;
    mock.data = data({ rows: [row()] });
    renderPage();
    openTools();
    fireEvent.click(within(document.getElementById('iv-tools')!).getByRole('button', { name: 'A delivery without an order' }));
    await screen.findByTestId('manual-receipt');
    expect(ported.receipt).not.toBeNull();
    expect(ported.receipt!.isOpen).toBe(true);
    expect(typeof ported.receipt!.onSaved).toBe('function');
  });

  it('the auction start carries the lot with legacy\'s POST body and hands back the row it made', async () => {
    ported.create.mockReset().mockResolvedValue({ id: 'inv-new' });
    mock.data = data({ rows: [row()] });
    renderPage();
    openTools();
    fireEvent.click(within(document.getElementById('iv-tools')!).getByRole('button', { name: 'Start an auction lot' }));
    expect(await screen.findByTestId('auction-start')).toBeTruthy();
    const onCarry = ported.auction!.onCarry as (i: unknown) => Promise<{ inventoryId: string }>;
    const out = await onCarry({ wine: { id: 'w9' }, quantity: 6, costPerBottle: 42 });
    expect(ported.create).toHaveBeenCalledWith(
      { wineId: 'w9', stockLive: 6, thresholdMin: 0, costPerBottle: 42, costProvenance: 'manual' },
      'r1',
    );
    expect(out).toEqual({ inventoryId: 'inv-new' });
  });

  it.each([
    ['saved without its stock', { status: 422, data: { existingId: 'inv-9' } }, true],
    ['refused before anything was written', { status: 422, data: {} }, false],
  ])('an auction lot %s: the book is read again only if the row may be there', async (_what, response, reads) => {
    const err = Object.assign(new Error('no'), { response });
    ported.create.mockReset().mockRejectedValue(err);
    mock.data = data({ rows: [row()] });
    renderPage();
    openTools();
    fireEvent.click(within(document.getElementById('iv-tools')!).getByRole('button', { name: 'Start an auction lot' }));
    await screen.findByTestId('auction-start');
    const spy = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
    const onCarry = ported.auction!.onCarry as (i: unknown) => Promise<unknown>;
    await expect(onCarry({ wine: { id: 'w9' }, quantity: 6, costPerBottle: 42 })).rejects.toBe(err);
    expect(spy.mock.calls.length > 0).toBe(reads);
    spy.mockRestore();
  });

  it('the auction start is reachable from the empty house too', async () => {
    mock.data = data({ rows: [] });
    renderPage();
    press('Other ways to start');
    fireEvent.click(screen.getByRole('button', { name: 'Start an auction lot' }));
    expect(await screen.findByTestId('auction-start')).toBeTruthy();
  });

  it('Auto-Locate is handed to Storage locations, plans by wine id, and assigns what the manager confirms', async () => {
    const assignMany = vi.fn(async () => ({ assigned: 1, failed: 0 }));
    const ok = vi.spyOn(toast, 'success').mockImplementation(() => '' as never);
    mock.data = data({
      rows: [row({ id: 'i1', wineId: 'w1', type: 'red', stock: 3, shadow: 0 })],
      locations: { ...(data().locations as object), list: [cave], assignMany },
    });
    renderPage();
    openTools();
    fireEvent.click(within(document.getElementById('iv-tools')!).getByRole('button', { name: 'Storage locations' }));
    await screen.findByTestId('storage-manager');
    expect(typeof ported.slm!.onAutoLocate).toBe('function');
    act(() => (ported.slm!.onAutoLocate as () => void)());
    expect(await screen.findByTestId('auto-locate-preview')).toBeTruthy();
    const plan = ported.preview!.result as { assignments: { wineId: string; locationId: string; quantity: number }[] };
    expect(plan.assignments).toEqual([expect.objectContaining({ wineId: 'w1', locationId: 'z1', quantity: 3 })]);
    await act(async () => {
      (ported.preview!.onConfirm as (s: unknown) => void)(plan.assignments);
    });
    expect(assignMany).toHaveBeenCalledWith([{ wineId: 'w1', locationId: 'z1', quantity: 3 }]);
    expect(ok).toHaveBeenCalledWith('1 wine assigned to locations');
    ok.mockRestore();
  });

  it('Auto-Locate waits, and says so, when what is already placed could not be read', async () => {
    const said = vi.spyOn(toast, 'error').mockImplementation(() => '' as never);
    ported.preview = null;
    mock.data = data({
      rows: [row({ wineId: 'w1', stock: 3, shadow: 0 })],
      locations: { ...(data().locations as object), list: [cave], mappingsUnavailable: true },
    });
    renderPage();
    openTools();
    fireEvent.click(within(document.getElementById('iv-tools')!).getByRole('button', { name: 'Storage locations' }));
    await screen.findByTestId('storage-manager');
    act(() => (ported.slm!.onAutoLocate as () => void)());
    expect(screen.queryByTestId('auto-locate-preview')).toBeNull();
    expect(said.mock.calls[0][0]).toMatch(/^Auto-Locate waits/);
    said.mockRestore();
  });

  it('Auto-Locate leaves out a title whose count was not read rather than planning it as one bottle', async () => {
    const note = vi.spyOn(toast, 'message').mockImplementation(() => '' as never);
    mock.data = data({
      rows: [row({ id: 'a', wineId: 'w1', type: 'red', stock: 3, shadow: 0 }), row({ id: 'b', wineId: 'w2', stock: null })],
      locations: { ...(data().locations as object), list: [cave] },
    });
    renderPage();
    openTools();
    fireEvent.click(within(document.getElementById('iv-tools')!).getByRole('button', { name: 'Storage locations' }));
    await screen.findByTestId('storage-manager');
    act(() => (ported.slm!.onAutoLocate as () => void)());
    await screen.findByTestId('auto-locate-preview');
    const plan = ported.preview!.result as { assignments: { wineId: string }[] };
    expect(plan.assignments.map((x) => x.wineId)).toEqual(['w1']);
    expect(note.mock.calls[0][0]).toMatch(/^1 title is left out of the plan/);
    note.mockRestore();
  });
});

describe('row selection, ported from the legacy table (re-gate 2026-10-31)', () => {
  // openMl 0: the gateway always sends it; null would mean the open bottle was not read.
  const three = () => [
    row({ id: 'a', wineId: 'wa', name: 'Alpha', openMl: 0 }),
    row({ id: 'b', wineId: 'wb', name: 'Beta', openMl: 0 }),
    row({ id: 'c', wineId: 'wc', name: 'Gamma', openMl: 0 }),
  ];
  function tree() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return (
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <InventoryNext />
        </MemoryRouter>
      </QueryClientProvider>
    );
  }
  const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name: `Select ${name}` }));

  it('shows no selection bar until a title is ticked, then counts it', () => {
    mock.data = data({ rows: three() });
    renderPage();
    expect(screen.queryByTestId('inventory-selbar')).toBeNull();
    tick('Alpha');
    expect(screen.getByTestId('inventory-selbar').textContent).toContain('1 selected');
    tick('Beta');
    expect(screen.getByTestId('inventory-selbar').textContent).toContain('2 selected');
    tick('Alpha');
    expect(screen.getByTestId('inventory-selbar').textContent).toContain('1 selected');
  });

  it('select-all ticks only the titles listed now, and a second press clears them', () => {
    mock.data = data({ rows: three() });
    renderPage();
    fireEvent.change(screen.getByPlaceholderText('Search titles, producers, grapes, recipes'), { target: { value: 'gamma' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select every listed title' }));
    expect(screen.getByTestId('inventory-selbar').textContent).toContain('1 selected');
    expect((screen.getByRole('checkbox', { name: 'Select Gamma' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Clear the selection' }));
    expect(screen.queryByTestId('inventory-selbar')).toBeNull();
  });

  it('Export selected writes the valuation columns for the selected rows only, as one CSV', async () => {
    exportSpy.mockClear();
    mock.data = data({ rows: three() });
    renderPage();
    tick('Alpha');
    tick('Gamma');
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export selected' }));
    });
    expect(exportSpy).toHaveBeenCalledTimes(1);
    const opts = exportSpy.mock.calls[0][0] as { format: string; filename: string; title: string; rows: InvRow[]; columns: { header: string }[] };
    expect(opts.format).toBe('csv');
    expect(opts.filename).toMatch(/^inventory-selected-\d{4}-\d{2}-\d{2}$/);
    expect(opts.title).toBe('Inventory selection');
    expect(opts.rows.map((r) => r.id).sort()).toEqual(['a', 'c']);
    expect(opts.columns.map((c) => c.header)).toContain('Value at cost');
  });

  it('Export selected hands staff the counts and prices without the cost columns (inventory r28 gap 9)', async () => {
    exportSpy.mockClear();
    mock.data = data({ rows: three(), canManage: false });
    renderPage();
    tick('Alpha');
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export selected' }));
    });
    const opts = exportSpy.mock.calls[0][0] as { columns: { header: string }[] };
    const headers = opts.columns.map((c) => c.header);
    expect(headers).not.toContain('WAC');
    expect(headers).not.toContain('Value at cost');
    expect(headers).toContain('Live');
  });

  it('Copy names puts one name per line on the clipboard and says how many', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const ok = vi.spyOn(toast, 'success').mockImplementation(() => '' as never);
    mock.data = data({ rows: three() });
    renderPage();
    tick('Alpha');
    tick('Beta');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy names' }));
    });
    expect(writeText).toHaveBeenCalledWith('Alpha\nBeta');
    expect(ok).toHaveBeenCalledWith('Copied 2 names');
    ok.mockRestore();
  });

  it('Copy names keeps a name with a newline in it on one line', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const ok = vi.spyOn(toast, 'success').mockImplementation(() => '' as never);
    mock.data = data({ rows: [row({ id: 'a', name: 'Alpha\nReserve' }), row({ id: 'b', name: 'Beta' })] });
    renderPage();
    for (const box of screen.getAllByRole('checkbox').filter((b) => /Select (Alpha|Beta)/.test(b.getAttribute('aria-label') ?? ''))) fireEvent.click(box);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy names' }));
    });
    expect(writeText).toHaveBeenCalledWith('Alpha Reserve\nBeta');
    ok.mockRestore();
  });

  it('Copy names says so when the device will not copy', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) },
      configurable: true,
    });
    const said = vi.spyOn(toast, 'error').mockImplementation(() => '' as never);
    mock.data = data({ rows: three() });
    renderPage();
    tick('Alpha');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy names' }));
    });
    expect(said).toHaveBeenCalledWith('The names could not be copied on this device.');
    said.mockRestore();
  });

  it('Remove selected opens the shared remove modal with every selected row, and clears the selection once removed', async () => {
    removeModal.props = null;
    mock.data = data({ rows: three() });
    renderPage();
    tick('Alpha');
    tick('Beta');
    fireEvent.click(screen.getByRole('button', { name: 'Remove selected' }));
    expect(screen.getByTestId('remove-modal')).toBeTruthy();
    const items = removeModal.props!.items as { id: string; inventoryId: string; name: string }[];
    expect(items.map((i) => [i.id, i.inventoryId, i.name])).toEqual([
      ['wa', 'a', 'Alpha'],
      ['wb', 'b', 'Beta'],
    ]);
    act(() => (removeModal.props!.onRemoved as () => void)());
    expect(screen.queryByTestId('remove-modal')).toBeNull();
    expect(screen.queryByTestId('inventory-selbar')).toBeNull();
  });

  it('Remove selected waits, and says why, when a selected title cannot be zeroed first', () => {
    mock.data = data({ rows: [...three().slice(0, 2), row({ id: 'c', wineId: 'wc', name: 'Gamma', openMl: 0, stock: null })] });
    renderPage();
    tick('Alpha');
    tick('Gamma');
    expect((screen.getByRole('button', { name: 'Remove selected' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('selbar-remove-blocked').textContent).toMatch(/^Remove waits: 1 selected title cannot be zeroed first/);
    // Export and copy still work over the same selection.
    expect((screen.getByRole('button', { name: 'Export selected' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('Clear selection empties it', () => {
    mock.data = data({ rows: three() });
    renderPage();
    tick('Alpha');
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(screen.queryByTestId('inventory-selbar')).toBeNull();
  });

  it('a house switch clears the selection, so nothing ticked in one house is acted on in another', () => {
    mock.data = data({ rows: three() });
    const r = render(tree());
    tick('Alpha');
    expect(screen.getByTestId('inventory-selbar')).toBeTruthy();
    mock.data = data({ rid: 'r2', rows: three() });
    r.rerender(tree());
    expect(screen.queryByTestId('inventory-selbar')).toBeNull();
    expect((screen.getByRole('checkbox', { name: 'Select Alpha' }) as HTMLInputElement).checked).toBe(false);
  });

  it('a filter change clears the selection too', () => {
    mock.data = data({ rows: three() });
    renderPage();
    tick('Alpha');
    fireEvent.change(screen.getByPlaceholderText('Search titles, producers, grapes, recipes'), { target: { value: 'alpha' } });
    expect(screen.queryByTestId('inventory-selbar')).toBeNull();
  });
});

describe('live legacy features the overturn named (round 4, 2026-10-31)', () => {
  afterEach(() => {
    insights.props = [];
    research.fetch.mockReset();
    research.fetch.mockImplementation(async () => []);
  });

  it('mounts the insights rail with the legacy props: host inventory, closed by default', () => {
    mock.data = data({ rows: [row({ id: 'a', name: 'Alpha' })] });
    renderPage();
    expect(screen.getByTestId('contextual-insights')).toBeTruthy();
    const last = insights.props[insights.props.length - 1];
    expect(last.host).toBe('inventory');
    expect(last.defaultOpen).toBe(false);
  });

  it('flags a placeholder-named title in its row with the gateway\'s words', async () => {
    research.fetch.mockImplementation(async () => [
      { inventoryId: 'a', status: 'not_findable', reason: 'placeholder', flag: 'Name this wine to get menu help.', updatedAt: '' },
      { inventoryId: 'b', status: 'matched', reason: 'ok', flag: null, updatedAt: '' },
    ]);
    mock.data = data({ rows: [row({ id: 'a', name: 'house red' }), row({ id: 'b', name: 'Musar' })] });
    renderPage();
    const hint = await screen.findByTestId('name-this-wine-hint');
    expect(hint.textContent).toBe('Name this wine to get menu help.');
    expect(within(screen.getByTestId('inv-row-a')).getByTestId('name-this-wine-hint')).toBeTruthy();
    expect(within(screen.getByTestId('inv-row-b')).queryByTestId('name-this-wine-hint')).toBeNull();
  });

  it('says a failed research read once, never as nothing to name', async () => {
    research.fetch.mockImplementation(async () => {
      throw new Error('boom');
    });
    mock.data = data({ rows: [row({ id: 'a', name: 'Alpha' })] });
    renderPage();
    const said = await screen.findByTestId('house-item-research-unread');
    expect(said.textContent).toContain('could not be read');
    expect(said.textContent).toContain('not “nothing to name”');
    expect(screen.queryByTestId('name-this-wine-hint')).toBeNull();
  });
});

describe('the rest of the census: keys, realtime, POS queue, count-sheet notes (round 4)', () => {
  afterEach(() => {
    pos.lines.mockReset();
    pos.lines.mockImplementation(async () => ({ summary: { open_lines: 0 } }));
  });
  const three = () => [
    row({ id: 'a', wineId: 'wa', name: 'Alpha', openMl: 0 }),
    row({ id: 'b', wineId: 'wb', name: 'Beta', openMl: 0 }),
  ];

  it('Cmd/Ctrl+A selects every listed title and Escape clears them, never while typing', () => {
    mock.data = data({ rows: three() });
    renderPage();
    fireEvent.keyDown(screen.getByPlaceholderText('Search titles, producers, grapes, recipes'), { key: 'a', metaKey: true });
    expect(screen.queryByTestId('inventory-selbar')).toBeNull();
    fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
    expect(screen.getByTestId('inventory-selbar').textContent).toContain('2 selected');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByTestId('inventory-selbar')).toBeNull();
  });

  it('Cmd/Ctrl+A over 1,200 goods selects all 1,200 while the table draws a few dozen (r104 g2)', () => {
    mock.data = data({ rows: Array.from({ length: 1200 }, (_, i) => row({ id: `bulk${i}`, wineId: `bw${i}`, name: `Good ${i}` })) });
    renderPage();
    expect(document.querySelectorAll('tr.iv-row').length).toBeLessThanOrEqual(80);
    fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
    expect(screen.getByTestId('inventory-selbar').textContent).toMatch(/1,?200 selected/);
  });

  it('the arrows step between titles and Space on a title ticks it', () => {
    mock.data = data({ rows: three() });
    renderPage();
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    const first = within(screen.getByTestId('inv-row-a')).getByRole('button', { expanded: false });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    const second = within(screen.getByTestId('inv-row-b')).getByRole('button', { expanded: false });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: ' ' });
    expect(screen.getByTestId('inventory-selbar').textContent).toContain('1 selected');
  });

  it('re-reads the stock on a cross-page inventory event', () => {
    mock.data = data({ rows: three() });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const spy = vi.spyOn(qc, 'invalidateQueries');
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <InventoryNext />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    spy.mockClear();
    act(() => {
      window.dispatchEvent(new CustomEvent('inventory_change', { detail: { new: { id: 'a' } } }));
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['inventory'] });
  });

  it('names POS lines that moved no stock, and says an unread queue is unread', async () => {
    pos.lines.mockImplementation(async () => ({ summary: { open_lines: 4 } }));
    mock.data = data({ rows: three() });
    const { unmount } = renderPage();
    expect((await screen.findByTestId('inv-pos-queue')).textContent).toContain('4 POS lines rang up and moved no stock');
    unmount();
    pos.lines.mockImplementation(async () => {
      throw new Error('down');
    });
    renderPage();
    expect((await screen.findByTestId('inv-pos-queue')).textContent).toContain('could not be read');
  });

  it('says a capped POS queue as a floor, never the total', async () => {
    pos.lines.mockImplementation(async () => ({ summary: { open_lines: 2000, truncated: true } }));
    mock.data = data({ rows: three() });
    renderPage();
    const line = (await screen.findByTestId('inv-pos-queue')).textContent ?? '';
    expect(line).toContain('At least 2,000 POS lines rang up and moved no stock');
  });

  it('says nothing about POS when the queue is read empty', async () => {
    mock.data = data({ rows: three() });
    renderPage();
    await act(async () => {});
    expect(screen.queryByTestId('inv-pos-queue')).toBeNull();
  });

  it('writes the legacy Observation column from what was read, never from an unread figure', async () => {
    exportSpy.mockClear();
    mock.data = data({
      rows: [
        row({ id: 'a', name: 'Alpha', runway: 2, shadow: 3, lastCountedAt: null }),
        row({ id: 'b', name: 'Beta', runway: null, shadow: null, lastCountedAt: new Date().toISOString() }),
      ],
    });
    renderPage();
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export count sheet' }));
    });
    const file = exportSpy.mock.calls[0][0] as { rows: InvRow[]; columns: { header: string; value: (r: InvRow) => unknown }[] };
    const obs = file.columns.find((c) => c.header === 'Observation')!;
    const byName = new Map(file.rows.map((r) => [r.name, String(obs.value(r))]));
    expect(byName.get('Alpha')).toContain('Stock-out risk, 2d runway');
    expect(byName.get('Alpha')).toContain('Shadow 3; reconcile after this count');
    expect(byName.get('Alpha')).toContain('Never counted');
    expect(byName.get('Beta')).toBe('');
  });

  it('writes the legacy count-sheet columns, blank where a figure was not read', async () => {
    exportSpy.mockClear();
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000 - 3_600_000).toISOString();
    mock.data = data({
      rows: [
        row({ id: 'a', name: 'Alpha', velocity: 0.5, runway: 7.6, wac: 12, value: 36, lastCountedAt: tenDaysAgo }),
        row({ id: 'b', name: 'Beta', velocity: null, runway: null, wac: null, value: null, lastCountedAt: null }),
      ],
    });
    renderPage();
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export count sheet' }));
    });
    const file = exportSpy.mock.calls[0][0] as { rows: InvRow[]; columns: { header: string; value: (r: InvRow) => unknown }[] };
    const headers = file.columns.map((c) => c.header);
    for (const h of ['Days since counted', 'Last counted', 'Velocity/day', 'Runway d', 'WAC', 'Value']) expect(headers).toContain(h);
    expect(headers.indexOf('Days since counted')).toBeLessThan(headers.indexOf('Observation'));
    const cell = (name: string, h: string) => file.columns.find((c) => c.header === h)!.value(file.rows.find((r) => r.name === name)!);
    expect([cell('Alpha', 'Days since counted'), cell('Alpha', 'Velocity/day'), cell('Alpha', 'Runway d'), cell('Alpha', 'WAC'), cell('Alpha', 'Value')]).toEqual([10, '0.50', 8, 12, '36.00']);
    expect([cell('Beta', 'Days since counted'), cell('Beta', 'Velocity/day'), cell('Beta', 'Runway d'), cell('Beta', 'WAC'), cell('Beta', 'Value')]).toEqual(['never', '', '', '', '']);
  });

  it('shows the ABC class the server sent, and nothing when it sent none', () => {
    mock.data = data({ rows: [row({ id: 'a', name: 'Alpha', abc: 'A' }), row({ id: 'b', name: 'Beta', abc: null })] });
    renderPage();
    openColumns();
    expect(within(screen.getByTestId('inv-row-a')).getByTestId('inv-abc').textContent).toBe('A');
    expect(within(screen.getByTestId('inv-row-b')).queryByTestId('inv-abc')).toBeNull();
  });
});

describe('the legacy velocity sort and column-header sort (round 4)', () => {
  it('sorts fastest first, an unread pace last, and says so when no pace was read', () => {
    const rs = [row({ id: 'a', name: 'A', velocity: 0.5 }), row({ id: 'b', name: 'B', velocity: null }), row({ id: 'c', name: 'C', velocity: 2 })];
    expect(sortRows(rs, 'pace').map((r) => r.id)).toEqual(['c', 'a', 'b']);
    expect(sortWords('pace', [row({ velocity: null })])).toMatch(/no pace was read/);
  });

  it('a sortable header sets its sort, and clicking it again goes back to Needs you first', () => {
    mock.data = data({ rows: [row({ id: 'a', name: 'Beta', velocity: 0.1 }), row({ id: 'b', name: 'Alpha', velocity: 3 })] });
    renderPage();
    openColumns();
    fireEvent.click(screen.getByRole('button', { name: 'Vel/day' }));
    expect(screen.getByTestId('inventory-footer').textContent).toContain('sorted Fastest moving');
    expect(screen.getByRole('columnheader', { name: 'Vel/day' }).getAttribute('aria-sort')).toBe('descending');
    fireEvent.click(screen.getByRole('button', { name: 'Title' }));
    expect(screen.getByTestId('inventory-footer').textContent).toContain('sorted Name');
    fireEvent.click(screen.getByRole('button', { name: 'Title' }));
    expect(screen.getByTestId('inventory-footer').textContent).toContain('sorted Needs you first');
  });

  it('the Used in header says ascending, because the list leads with the fewest recipes (r106 walk)', () => {
    mock.data = data({ rows: [row({ id: 'a', name: 'Beta', usedIn: 4 }), row({ id: 'b', name: 'Alpha', usedIn: 0 })] });
    renderPage();
    openColumns();
    fireEvent.click(screen.getByRole('button', { name: 'Used in' }));
    expect(screen.getByRole('columnheader', { name: 'Used in' }).getAttribute('aria-sort')).toBe('ascending');
  });
});

// r43 w2 F2 residual: a house whose book holds only food and supplies has no
// cellar and no bottles. It hears "stock room" and "goods", and the opening
// sentence does not sum kilograms and litres into "bottles".
describe('a house of goods is not a cellar', () => {
  const flour = () => row({ id: 'f', wineId: null, name: 'Bread Flour', type: null, kind: null, stock: 5, par: null, standing: 'above', runway: null, value: null, zones: [] });
  const sugar = () => row({ id: 's', wineId: null, name: 'Caster Sugar', type: null, kind: null, stock: 3, par: null, standing: 'above', runway: null, value: null, zones: [] });
  const goods = [
    { id: 'f', kind: 'food', uom: 'g', display_name: 'Bread Flour' },
    { id: 's', kind: 'supply', uom: 'each', display_name: 'Caster Sugar' },
  ];

  it('says stock room, goods and no bottles when no row is a drink', () => {
    mock.data = data({ rows: [flour(), sugar()], rawItems: goods });
    renderPage();
    const text = document.body.textContent ?? '';
    expect(screen.getByTestId('inventory-headline').textContent).toBe('Inventory');
    expect(screen.getByTestId('inventory-read-sentence').textContent).toMatch(/^2 goods\./);
    expect(screen.getByTestId('inventory-read-sentence').textContent).not.toMatch(/bottle|title/);
    expect(screen.getByPlaceholderText('Search goods, recipes')).toBeTruthy();
    expect(screen.getByTestId('inventory-footer').textContent).toContain('All 2 of 2 goods are listed');
    expect(text).not.toMatch(/cellar|titles|every title/i);
    expect(screen.getByRole('table', { name: 'The book: every good on hand' })).toBeTruthy();
  });

  it('counts and selects "the listed goods" in a house of goods, and says titles with one drink', () => {
    mock.data = data({ rows: [flour(), sugar()], rawItems: goods });
    const view = renderPage();
    openTools();
    fireEvent.click(screen.getByRole('button', { name: 'Count the listed goods' }));
    expect(screen.getAllByText('Count the 2 listed goods').length).toBeGreaterThan(0);
    view.unmount();
    mock.data = data({ rows: [flour(), sugar()], rawItems: goods });
    renderPage();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Bread Flour' }));
    expect(screen.getByRole('checkbox', { name: 'Select every listed good' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /every listed title/ })).toBeNull();
  });

  it('a mixed house says goods on those buttons, and a house of drinks alone keeps titles (r111 g4)', () => {
    mock.data = data({ rows: [row({ id: 'a', name: 'Ankara Red' }), flour()], rawItems: [goods[0]] });
    const view = renderPage();
    openTools();
    expect(screen.getByRole('button', { name: 'Count the listed goods' })).toBeTruthy();
    press('Close');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Bread Flour' }));
    expect(screen.getByRole('checkbox', { name: 'Select every listed good' })).toBeTruthy();
    view.unmount();
    mock.data = data({ rows: [row({ id: 'a', name: 'Ankara Red' })], rawItems: [] });
    renderPage();
    openTools();
    expect(screen.getByRole('button', { name: 'Count the listed titles' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Count the listed goods' })).toBeNull();
  });

  it('says the no-match line in goods', () => {
    mock.data = data({ rows: [flour(), sugar()], rawItems: goods });
    renderPage();
    fireEvent.change(screen.getByPlaceholderText('Search goods, recipes'), { target: { value: 'zzzz' } });
    expect(document.body.textContent).toContain('No good matches this search and these filters; 2 goods are on the books.');
  });

  it('heads the name column "Good" and says "Unnamed good" in a house of goods', () => {
    mock.data = data({ rows: [flour(), { ...sugar(), name: null }], rawItems: goods });
    renderPage();
    const heads = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(heads).toContain('Good');
    expect(heads).not.toContain('Title');
    expect(document.body.textContent).toContain('Unnamed good');
    expect(document.body.textContent).not.toMatch(/Unnamed title/);
  });

  it('heads the exported files "Good" in a house of goods, "Title" with one drink', async () => {
    exportSpy.mockClear();
    mock.data = data({ rows: [flour(), sugar()], rawItems: goods });
    renderPage();
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export valuation' }));
    });
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export count sheet' }));
    });
    expect(exportSpy).toHaveBeenCalledTimes(2);
    for (const [opts] of exportSpy.mock.calls) {
      const cols = (opts as { columns: { header: string }[] }).columns.map((c) => c.header);
      expect(cols).toContain('Good');
      expect(cols).not.toContain('Title');
    }
  });

  it('a mixed house keeps the drink-only columns in its valuation and its selection export (r113)', async () => {
    exportSpy.mockClear();
    mock.data = data({ rows: [row({ id: 'a', name: 'Ankara Red' }), flour()], rawItems: [goods[0]] });
    renderPage();
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export valuation' }));
    });
    const cols = (exportSpy.mock.calls[0][0] as { columns: { header: string }[] }).columns.map((c) => c.header);
    expect(cols).toContain('Good');
    expect(cols).toEqual(expect.arrayContaining(['Producer', 'Your bottle price', 'Your glass price']));
  });

  it('leaves the drink-only columns out of a house of goods\' files, keeps them with one drink', async () => {
    exportSpy.mockClear();
    mock.data = data({ rows: [flour(), sugar()], rawItems: goods });
    const view = renderPage();
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export count sheet' }));
    });
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export valuation' }));
    });
    for (const [opts] of exportSpy.mock.calls) {
      const cols = (opts as { columns: { header: string }[] }).columns.map((c) => c.header);
      for (const h of ['Producer', 'Vintage', 'Bottle size (ml)', 'Your bottle price', 'Your glass price']) expect(cols).not.toContain(h);
    }
    view.unmount();
    exportSpy.mockClear();
    mock.data = data({ rows: [row({ id: 'a', name: 'Ankara Red' }), flour()], rawItems: [goods[0]] });
    renderPage();
    openTools();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export count sheet' }));
    });
    const cols = (exportSpy.mock.calls[0][0] as { columns: { header: string }[] }).columns.map((c) => c.header);
    expect(cols).toEqual(expect.arrayContaining(['Producer', 'Vintage', 'Bottle size (ml)']));
  });

  it('copies a nameless good as "Unnamed good"', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const ok = vi.spyOn(toast, 'success').mockImplementation(() => '' as never);
    mock.data = data({ rows: [flour(), { ...sugar(), name: null }], rawItems: goods });
    renderPage();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select this good' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy names' }));
    });
    expect(writeText).toHaveBeenCalledWith('Unnamed good');
    ok.mockRestore();
  });

  it('says goods for a mixed house, keeps the cellar map, and never adds the food into bottles (r111 g4)', () => {
    mock.data = data({ rows: [row({ id: 'a', name: 'Ankara Red' }), flour()], rawItems: [goods[0]] });
    renderPage();
    expect(screen.getByPlaceholderText('Search goods, producers, recipes')).toBeTruthy();
    expect(screen.getByTestId('inventory-read-sentence').textContent).toMatch(/^2 goods, .*bottles? on the 1 kept in bottles \(1 kept in other units is not added in\)/);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toContain('Good');
  });

  it('keeps the cellar words for a house of drinks alone', () => {
    mock.data = data({ rows: [row({ id: 'a', name: 'Ankara Red' }), row({ id: 'b', name: 'Kalecik' })], rawItems: [] });
    renderPage();
    expect(screen.getByPlaceholderText('Search titles, producers, grapes, recipes')).toBeTruthy();
    expect(screen.getByTestId('inventory-read-sentence').textContent).toMatch(/^2 titles, .*bottle/);
  });
});

describe('readSentence in a house of goods', () => {
  const cur = { state: 'recorded', code: 'EUR' } as const;
  const food = (id: string, over: Partial<InvRow> = {}) => row({ id, wineId: null, type: null, kind: null, par: null, standing: 'above', runway: null, zones: [], ...over });

  it('counts goods and names the unread ones, with no bottle sum', async () => {
    const { GOODS_WORDS } = await import('./iv-house-words');
    const s = readSentence([food('a', { stock: 5000, value: null }), food('b', { stock: null, value: null })], cur, true, GOODS_WORDS);
    expect(s).toContain('2 goods, 1 with stock read (1 could not be read).');
    expect(s).toContain('Of the goods read, nothing is out or below par.');
    expect(s).toContain('No good has a cost on the books yet');
    expect(s).not.toMatch(/bottle|title/);
  });

  it('sums only bottled drinks in a mixed house and names the goods kept in other units (B2 walk: 3,706 "bottles", 149 real)', () => {
    const rows = [
      row({ id: 'w', stock: 149, uom: null }),
      food('sugar', { kind: 'food', stock: 2000, uom: 'g' }),
      food('syrup', { kind: 'food', stock: 1500, uom: 'ml' }),
      food('lemons', { kind: 'food', stock: 40, uom: 'each' }),
      food('flour', { kind: 'food', stock: 10, uom: 'kg' }),
      food('oil', { kind: 'food', stock: 4, uom: 'l' }),
      food('napkins', { kind: 'supply', stock: 3, uom: 'pack' }),
    ];
    const s = readSentence(rows, cur, false);
    expect(s).toContain('7 titles, 149 bottles on the 1 kept in bottles (6 kept in other units are not added in).');
    expect(s).not.toMatch(/3[,.]706/);
  });

  it('keeps a food row with no unit out of the bottle sum when the page says it is food', () => {
    const rows = [row({ id: 'w', stock: 12, uom: 'bottle' }), food('salt', { stock: 900, uom: null })];
    const goodOf = (r: InvRow) => (r.id === 'salt' ? ('food' as const) : ('drink' as const));
    expect(readSentence(rows, cur, false, undefined, goodOf)).toContain('2 titles, 12 bottles on the 1 kept in bottles (1 kept in other units is not added in).');
  });

  it('says no bottles were summed when none of the read rows is kept in bottles', () => {
    const rows = [row({ id: 'k', stock: 2, uom: 'keg' }), row({ id: 'u', stock: null })];
    expect(readSentence(rows, cur, false)).toContain('2 titles, none kept in bottles (1 could not be read; 1 kept in other units is not added in).');
  });

  it('says the money in goods, at the stock room', async () => {
    const { GOODS_WORDS } = await import('./iv-house-words');
    const s = readSentence([food('a', { stock: 5, value: 12 })], cur, true, GOODS_WORDS);
    expect(s).toContain('At cost the stock room holds');
    expect(s).toContain('1 of 1 goods priced');
  });

  it('a mixed house sums only the bottles: 5,000 g of lamb mince and 12 bottles say 12 bottles (r111 g4)', async () => {
    const { MIXED_WORDS } = await import('./iv-house-words');
    const lamb = food('lamb', { stock: 5000, uom: 'g', value: null });
    const wine = row({ id: 'w', stock: 12, uom: null, value: null });
    const kinds = (r: InvRow) => (r.id === 'lamb' ? ('food' as const) : ('drink' as const));
    const s = readSentence([lamb, wine], cur, false, MIXED_WORDS, kinds);
    expect(s).toContain('2 goods, 12 bottles on the 1 kept in bottles (1 kept in other units is not added in).');
    expect(s).not.toContain('5,012');
  });

  it('a keg, a drink kept by measure and the foods are named as not added into the bottles (r111 g4)', async () => {
    const { MIXED_WORDS } = await import('./iv-house-words');
    const kinds = (r: InvRow) => (r.id.startsWith('f') ? ('food' as const) : ('drink' as const));
    const s = readSentence(
      [
        row({ id: 'b', stock: 5586, uom: 'bottle', value: null }),
        row({ id: 'k', stock: 4, uom: 'keg', value: null }),
        row({ id: 'm', stock: 700, uom: 'ml', value: null }),
        food('f1', { stock: 2000, uom: 'g', value: null }),
        food('f2', { stock: 3, uom: 'each', value: null }),
      ],
      cur,
      false,
      MIXED_WORDS,
      kinds,
    );
    expect(s).toContain('5 goods, 5,586 bottles on the 1 kept in bottles (4 kept in other units are not added in).');
  });

  it('a house of kegs alone sums no bottles (r111 g4)', async () => {
    const { DRINK_WORDS } = await import('./iv-house-words');
    const s = readSentence([row({ id: 'k1', stock: 3, uom: 'keg' }), row({ id: 'k2', stock: 1, uom: 'keg' })], cur, true, DRINK_WORDS);
    expect(s.startsWith('2 titles, none kept in bottles (2 kept in other units are not added in)')).toBe(true);
  });

  it("a house of drinks alone reads byte for byte as before #r111 (the bottle sum over every row)", async () => {
    const { DRINK_WORDS } = await import('./iv-house-words');
    const rows = [row({ id: 'a', stock: 7, uom: null }), row({ id: 'b', stock: 5, uom: 'bottle' }), row({ id: 'c', stock: null })];
    const s = readSentence(rows, cur, false, DRINK_WORDS);
    expect(s.split('.')[0]).toBe('3 titles, 12 bottles on the 2 whose stock was read (1 could not be read)');
    const all = readSentence(rows.slice(0, 2), cur, false, DRINK_WORDS);
    expect(all.split('.')[0]).toBe('2 titles, 12 bottles');
  });

  it('houseWordsFor: drinks alone, goods alone and mixed each get their own words', async () => {
    const { houseWordsFor, DRINK_WORDS, GOODS_WORDS, MIXED_WORDS } = await import('./iv-house-words');
    expect(houseWordsFor(['drink', 'drink'])).toBe(DRINK_WORDS);
    expect(houseWordsFor(['food', 'supply'])).toBe(GOODS_WORDS);
    expect(houseWordsFor(['drink', 'food'])).toBe(MIXED_WORDS);
    expect(houseWordsFor([])).toBe(DRINK_WORDS);
    expect(MIXED_WORDS).toEqual({ place: 'stock room', one: 'good', map: 'Cellar map', many: 'goods', search: 'Search goods, producers, recipes', bottles: true });
    // r112 inventory-8: only a house of drinks promises grapes in the hint.
    expect(MIXED_WORDS.search).not.toMatch(/grape/);
    expect(GOODS_WORDS.search).not.toMatch(/grape/);
    expect(DRINK_WORDS.search).toMatch(/grape/);
  });

  it('sortWords says good for a house of goods and title otherwise', async () => {
    const { GOODS_WORDS } = await import('./iv-house-words');
    const rows = [food('a', { value: null })];
    expect(sortWords('value', rows, GOODS_WORDS)).toContain('no good listed has a cost');
    expect(sortWords('value', rows)).toContain('no title listed has a cost');
  });
});

/* ── the phone: one Filter button, and a count mode for staff (critic c3 round 3) ── */
describe('/inventory on a phone', () => {
  const original = window.matchMedia;
  const phone = (on: boolean) => {
    window.matchMedia = ((q: string) => ({
      matches: on && q.includes('767'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  };
  afterEach(() => {
    window.matchMedia = original;
  });
  const rowsOf = () => [
    row({ id: 'a', name: 'Counted last week', lastCountedAt: '2026-11-12T10:00:00Z' }),
    row({ id: 'b', name: 'Never counted', lastCountedAt: null, standing: 'below', stock: 1 }),
  ];

  it('an owner gets the search and one 48 px Filter button; the filters wait in the sheet', () => {
    phone(true);
    mock.data = data({ rows: rowsOf() });
    renderPage();
    expect(screen.getByTestId('inventory-filter-button')).toBeTruthy();
    expect(screen.queryByTestId('inventory-chips')).toBeNull();
    expect(screen.queryByTestId('inventory-kinds')).toBeNull();
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
    expect(screen.getByRole('searchbox')).toBeTruthy();
    fireEvent.click(screen.getByTestId('inventory-filter-button'));
    const sheet = screen.getByTestId('inventory-filter-sheet');
    expect(within(sheet).getByTestId('inventory-chips')).toBeTruthy();
    expect(within(sheet).getByRole('group', { name: 'View' })).toBeTruthy();
    expect(within(sheet).queryByRole('button', { name: 'Tools' })).toBeNull();
    expect(screen.getAllByText('Tools').length).toBeGreaterThan(0);
  });

  it('what could not be read is one short line, and the whole of it is the tap that reads again', () => {
    phone(true);
    const rereadUnread = vi.fn();
    mock.data = data({ rows: rowsOf(), unread: ['The selling pace', 'The vendors, so none is named'], rereadUnread });
    renderPage();
    const line = screen.getByTestId('inv-unread');
    expect(line.textContent).toBe('2 unread. Read again');
    fireEvent.click(within(line).getByRole('button', { name: '2 unread. Read again' }));
    expect(rereadUnread).toHaveBeenCalledTimes(1);
  });

  it('the Filter button says how many controls are set, and Clear puts them back', () => {
    phone(true);
    mock.data = data({ rows: rowsOf() });
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/inventory?chip=below&sort=name']}>
          <InventoryNext />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const btn = screen.getByTestId('inventory-filter-button');
    expect(within(btn).getByLabelText('2 set')).toBeTruthy();
    fireEvent.click(btn);
    fireEvent.click(within(screen.getByTestId('inventory-filter-sheet')).getByRole('button', { name: 'Clear' }));
    expect(within(screen.getByTestId('inventory-filter-button')).queryByLabelText(/set$/)).toBeNull();
    expect(container).toBeTruthy();
  });

  it('a desktop window keeps the chips and the toolbar on the page, with no Filter button', () => {
    phone(false);
    mock.data = data({ rows: rowsOf() });
    renderPage();
    expect(screen.queryByTestId('inventory-filter-button')).toBeNull();
    expect(screen.getByTestId('inventory-chips')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tools' })).toBeTruthy();
  });

  it('staff get a count mode: search, the rows and a Count bar, and nothing else', () => {
    phone(true);
    insights.props.length = 0;
    mock.data = data({ canManage: false, rows: rowsOf() });
    renderPage();
    expect(screen.getByRole('searchbox')).toBeTruthy();
    expect(screen.getByTestId('inv-row-a')).toBeTruthy();
    expect(screen.queryByTestId('inventory-filter-button')).toBeNull();
    expect(screen.queryByTestId('inventory-chips')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Tools' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Add a bottle' })).toBeNull();
    expect(screen.queryByTestId('contextual-insights')).toBeNull();
    expect(screen.queryByTestId('inventory-read-sentence')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(insights.props).toHaveLength(0);
    const bar = screen.getByTestId('inventory-count-bar');
    expect(bar.textContent).toContain('Count');
    // The next good is the one nobody has counted.
    expect(bar.textContent).toContain('Never counted');
  });

  it('staff on a phone are told what could not be read, by name, and can read it again', () => {
    phone(true);
    const rereadUnread = vi.fn();
    mock.data = data({ canManage: false, rows: rowsOf(), unread: ['the open bottles', 'the storage locations', 'the price advice'], rereadUnread });
    renderPage();
    const line = screen.getByTestId('inv-unread');
    // In the search's own row, so an answer that fails late pushes no row down.
    expect(screen.getByTestId('inventory-toolbar')).toContainElement(line);
    fireEvent.click(within(line).getByRole('button', { name: '3 unread. Read again' }));
    expect(rereadUnread).toHaveBeenCalledTimes(1);
    const why = screen.getByTestId('inv-unread-why');
    expect(why.textContent).toBe('Some reads did not answer: the open bottles; the storage locations; the price advice.');
    expect(why.closest('details')).toBeNull();
  });

  it('the Count bar opens that good, and an owner on a phone has no Count bar', () => {
    phone(true);
    mock.data = data({ canManage: false, rows: rowsOf() });
    renderPage();
    fireEvent.click(within(screen.getByTestId('inventory-count-bar')).getByRole('button'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    cleanup();
    mock.data = data({ rows: rowsOf() });
    renderPage();
    expect(screen.queryByTestId('inventory-count-bar')).toBeNull();
    expect(screen.getByTestId('contextual-insights')).toBeTruthy();
  });
});

describe('the table css', () => {
  it('lets rows off the screen skip layout, on the phone width only', () => {
    const css = readFileSync(join(__dirname, 'inventory-next.css'), 'utf8');
    const head = css.indexOf('@media (max-width: 640px) {');
    expect(head).toBeGreaterThan(-1);
    // the media block ends where its braces balance
    let depth = 0;
    let end = head;
    for (let i = css.indexOf('{', head); i < css.length; i++) {
      if (css[i] === '{') depth++;
      if (css[i] === '}' && --depth === 0) {
        end = i;
        break;
      }
    }
    const phone = css.slice(head, end);
    expect(phone).toMatch(/\.iv-table tbody tr\s*\{[^}]*content-visibility:\s*auto;[^}]*contain-intrinsic-size:\s*auto 56px/);
    // and nowhere outside it
    expect(css.slice(0, head) + css.slice(end)).not.toMatch(/content-visibility/);
  });
});

describe('search finds goods by the recipe that uses them (r114 inventory-g4)', () => {
  const gin = () => row({ id: 'gin', wineId: null, name: 'London Dry Gin', producer: null, vintage: null, type: null, kind: null });
  const lime = () => row({ id: 'lime', wineId: null, name: 'Lime', producer: null, vintage: null, type: null, kind: null });
  const goods = [
    { id: 'gin', kind: 'drink', uom: 'ml', display_name: 'London Dry Gin' },
    { id: 'lime', kind: 'food', uom: 'each', display_name: 'Lime' },
  ];
  const names: Record<string, string[]> = { gin: ['Negroni', 'Gin Sour'] };

  it("typing 'negroni' lists the gin with 'In Negroni' under its name, and not the lime", () => {
    mock.data = data({ rows: [gin(), lime()], rawItems: goods, recipeNamesOf: (id: string) => names[id] ?? [], recipesRead: 'ready' });
    renderPage();
    fireEvent.change(screen.getByPlaceholderText('Search goods, producers, recipes'), { target: { value: 'negroni' } });
    const notes = screen.getAllByTestId('inv-recipe-note');
    expect(notes.map((n) => n.textContent)).toEqual(['In Negroni']);
    expect(screen.queryByRole('checkbox', { name: 'Select Lime' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Select London Dry Gin' })).toBeTruthy();
    expect(screen.queryByTestId('inv-search-recipes-unread')).toBeNull();
  });

  it('a row found by its own name carries no recipe note', () => {
    mock.data = data({ rows: [gin(), lime()], rawItems: goods, recipeNamesOf: (id: string) => names[id] ?? [], recipesRead: 'ready' });
    renderPage();
    fireEvent.change(screen.getByPlaceholderText('Search goods, producers, recipes'), { target: { value: 'london' } });
    expect(screen.queryByTestId('inv-recipe-note')).toBeNull();
  });

  it('an unread use-counts says so once, and the no-match line names its own-name search, never an empty match', () => {
    mock.data = data({ rows: [gin(), lime()], rawItems: goods, recipeNamesOf: null, recipesRead: 'unread', useCountsRead: 'unread' });
    renderPage();
    expect(screen.queryByTestId('inv-search-recipes-unread')).toBeNull(); // nothing typed: nothing to say
    fireEvent.change(screen.getByPlaceholderText('Search goods, producers, recipes'), { target: { value: 'negroni' } });
    expect(screen.getAllByTestId('inv-search-recipes-unread').map((n) => n.textContent)).toEqual([
      'Recipes could not be read, so search finds goods by their own names.',
    ]);
    expect(document.body.textContent).toContain('No good matches this search by its own names and these filters');
    expect(screen.queryByTestId('inv-recipe-note')).toBeNull();
  });
});

describe('the producer under a name', () => {
  const beside = (name: string, producer: string | null) => producerBeside(row({ name, producer }));
  it('goes only when the name opens with the whole of it, the trade word aside', () => {
    expect(beside('Suvla Sur Merlot', 'Suvla')).toBeNull();
    expect(beside('Urla Vourla', 'Urla Şarapçılık')).toBeNull();
    expect(beside('Urla Vourla', 'Urla Bağları')).toBe('Urla Bağları');
    expect(beside('Domaine Tempier Bandol', 'domaine  Tempier')).toBeNull();
    expect(beside('Château Musar', 'Château Margaux')).toBe('Château Margaux');
    expect(beside('The Botanist', 'The Bruichladdich Distillery')).toBe('The Bruichladdich Distillery');
    expect(beside('Efesli', 'Efes')).toBe('Efes');
    expect(beside('Merlot', null)).toBeNull();
  });
});
