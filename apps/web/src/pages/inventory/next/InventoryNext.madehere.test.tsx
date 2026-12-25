/**
 * "Made here" on /inventory (r113 inventory g4): a kind chip that switches the
 * list to the house's made components (dishes with a yield). They are not
 * goods: never rows, never in the count sheet or an export.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { InvRow } from './useInventoryNextData';

const mock = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
const api = vi.hoisted(() => ({ list: vi.fn(), figures: vi.fn(), drawn: vi.fn() }));
const exportSpy = vi.hoisted(() => vi.fn(async (_opts: unknown) => undefined));

vi.mock('../../../hooks/queries/useDataTerms', () => ({ useDataTermsSignInBusy: () => false }));
vi.mock('../../../lib/tableExport', () => ({ exportTable: exportSpy }));
vi.mock('./useInventoryNextData', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useInventoryNextData: () => mock.data,
  useWarmRow: () => () => undefined,
}));
vi.mock('../command/CellarMapView', () => ({ CellarMapView: () => <div /> }));
vi.mock('../command/HousePriceCell', () => ({ HousePriceCell: () => <span /> }));
vi.mock('../../../components/inventory/PosMappingPanel', () => ({ PosMappingPanel: () => null, default: () => null }));
vi.mock('../../../components/inventory/StorageLocationManager', () => ({ StorageLocationManager: () => null }));
vi.mock('../../../components/inventory/ManualReceiptWorkspace', () => ({ ManualReceiptWorkspace: () => null }));
vi.mock('../command/AuctionLotStart', () => ({ AuctionLotStart: () => null }));
vi.mock('../../../components/inventory/AutoLocatePreviewModal', () => ({ AutoLocatePreviewModal: () => null }));
vi.mock('../../../services/api/posHub', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getUnresolvedLines: vi.fn(async () => ({ summary: { open_lines: 0 } })),
}));
vi.mock('@/components/insights/ContextualInsights', () => ({ ContextualInsights: () => null }));
vi.mock('../../../services/api/inventory', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  fetchHouseItemResearch: vi.fn(async () => []),
  getItemFigures: vi.fn(() => new Promise(() => undefined)),
  getItemUsedIn: vi.fn(() => new Promise(() => undefined)),
  getItemNutrition: vi.fn(() => new Promise(() => undefined)),
  getNutritionCoverage: vi.fn(() => new Promise(() => undefined)),
}));
vi.mock('../../../services/api/itemDishes', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getItemDishes: vi.fn(() => new Promise(() => undefined)),
  getItemDrinks: vi.fn(() => new Promise(() => undefined)),
}));
vi.mock('./RowDropdown', async (orig) => ({ ...(await orig<Record<string, unknown>>()), default: () => <div /> }));
vi.mock('../../../components/scanner/MenuScannerFlow', () => ({ MenuScannerFlow: () => null }));
vi.mock('@/components/mudavym/DeliveriesToName', () => ({ DELIVERIES_TO_NAME_KEY: ['d'], DeliveriesToName: () => null }));
vi.mock('../../../services/api/recipes', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  dishesApi: { list: api.list, dishFigures: api.figures, drawnBy: api.drawn },
}));
vi.mock('../../cellar/next/recipe/RecipeSheet', () => ({
  default: ({ dishId }: { dishId: string }) => <div data-testid="recipe-sheet-stub">recipe of {dishId}</div>,
}));

import InventoryNext from './InventoryNext';
import { sayBatch } from './MadeHere';

const SYRUP = 'c0000000-0000-4000-8000-000000000001';
const STOCK = 'c0000000-0000-4000-8000-000000000002';
const DISH = 'c0000000-0000-4000-8000-000000000003';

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

function renderPage(url = '/inventory') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <InventoryNext />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function answers() {
  api.list.mockResolvedValue([
    { id: SYRUP, name: 'House syrup', section: null, price: null, madeBatch: { qtyBase: 20000, baseUnit: 'ml10' } },
    { id: STOCK, name: 'Veal stock', section: null, price: null, madeBatch: { qtyBase: 50000, baseUnit: 'ml10' } },
    { id: DISH, name: 'Lemon tart', section: 'Desserts', price: 9, madeBatch: null },
  ]);
  api.figures.mockResolvedValue({
    costsUnread: false,
    dishes: [
      {
        dishId: SYRUP, price: null, hasRecipe: true, yieldServes: 4, lineCount: 2,
        cost: { perServe: 0.5, perServeExact: 0.5, priced: 2, of: 2, complete: true, partial: 0 },
        allergens: { readable: true, status: { sulphites: 'contains', milk: 'contains', eggs: 'free' }, unstatedBy: [] },
      },
      {
        dishId: STOCK, price: null, hasRecipe: true, yieldServes: 10, lineCount: 3,
        cost: { perServe: 0.3, perServeExact: 0.3, priced: 1, of: 3, complete: false, partial: 0 },
        allergens: { readable: true, status: {}, unstatedBy: ['bones'] },
      },
    ],
  });
  api.drawn.mockImplementation(async (_rid: string, id: string) => ({
    dishId: id, name: '', cycle: false, drawers: id === SYRUP ? [{ id: 'a' }, { id: 'b' }] : [],
  }));
}

async function openMade() {
  fireEvent.click(await screen.findByTestId('inventory-filters-toggle'));
  fireEvent.click(await screen.findByRole('button', { name: 'Made here' }));
  return screen.findByTestId('made-here-table');
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('sayBatch reads the units the database stores (dishes.yield_base_unit: ml10, mg, each_milli)', () => {
  it('says 1 l of syrup and 800 g of stock, never the stored unit', () => {
    expect(sayBatch({ qtyBase: 10_000, baseUnit: 'ml10' })).toBe('1 l');
    expect(sayBatch({ qtyBase: 4_500, baseUnit: 'ml10' })).toBe('450 ml');
    expect(sayBatch({ qtyBase: 800_000, baseUnit: 'mg' })).toBe('800 g');
    expect(sayBatch({ qtyBase: 2_500_000, baseUnit: 'mg' })).toBe('2.5 kg');
    expect(sayBatch({ qtyBase: 12_000, baseUnit: 'each_milli' })).toBe('12 each');
  });
});

describe('Made here on /inventory', () => {
  it('has the chip only when the house makes a component, and the chip switches to its own table', async () => {
    answers();
    mock.data = data({ rows: [row()] });
    renderPage();
    const table = await openMade();
    expect(screen.queryByTestId('inventory-table')).toBeNull();
    const syrup = within(screen.getByTestId(`made-row-${SYRUP}`));
    expect(syrup.getByText('House syrup')).toBeTruthy();
    expect(syrup.getByText('Not counted on the shelf; the goods it is made from are.')).toBeTruthy();
    expect(within(table).queryByText('Lemon tart')).toBeNull();
    // makes, drawn by, allergens, cost a batch (0.50 a serve x 4 serves = 2)
    expect(screen.getByTestId(`made-row-${SYRUP}`).textContent).toContain('2 l');
    await waitFor(() => expect(screen.getByTestId(`made-drawn-${SYRUP}`).textContent).toBe('2 recipes'));
    expect(screen.getByTestId(`made-allergens-${SYRUP}`).textContent).toBe('Contains 2');
    expect(screen.getByTestId(`made-cost-${SYRUP}`).textContent).toMatch(/2/);
    expect(screen.getByTestId(`made-allergens-${STOCK}`).textContent).toBe('Not stated');
    expect(screen.getByTestId(`made-cost-${STOCK}`).textContent).toBe('Not known');
    expect(screen.getByTestId(`made-drawn-${STOCK}`).textContent).toBe('0 recipes');
  });

  it('a house that makes nothing has no chip', async () => {
    api.list.mockResolvedValue([{ id: DISH, name: 'Lemon tart', section: null, price: 9, madeBatch: null }]);
    mock.data = data({ rows: [row({ kind: 'food' })] });
    renderPage();
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Made here' })).toBeNull();
  });

  it('pressing a row opens that component\'s recipe in the sheet, and closing it leaves the table', async () => {
    answers();
    mock.data = data({ rows: [row()] });
    renderPage();
    await openMade();
    fireEvent.click(within(screen.getByTestId(`made-row-${STOCK}`)).getByRole('button', { name: 'Veal stock' }));
    expect((await screen.findByTestId('recipe-sheet-stub')).textContent).toContain(STOCK);
    expect(screen.getByTestId('made-here-table')).toBeTruthy();
  });

  it('staff see no cost a batch; unread reads are said, never none', async () => {
    answers();
    api.drawn.mockRejectedValue(new Error('down'));
    mock.data = data({ rows: [row()], canManage: false });
    renderPage();
    await openMade();
    expect(screen.queryByText('Cost a batch')).toBeNull();
    expect(screen.queryByTestId(`made-cost-${SYRUP}`)).toBeNull();
    await waitFor(() => expect(screen.getByTestId(`made-drawn-${SYRUP}`).textContent).toBe('Could not be read'));
  });

  it('a failed list read is said on the view', async () => {
    api.list.mockRejectedValue(new Error('down'));
    mock.data = data({ rows: [row()] });
    renderPage('/inventory?kind=made');
    expect((await screen.findByTestId('made-unread')).textContent).toContain('could not be read');
  });

  it('is not in goods: the list view, the count sheet and the valuation export carry goods only', async () => {
    answers();
    exportSpy.mockClear();
    mock.data = data({ rows: [row({ id: 'g1', name: 'Gravner Ribolla' })] });
    renderPage();
    await openMade();
    fireEvent.click(screen.getByRole('button', { name: 'Every kind' }));
    expect(await screen.findByTestId('inventory-table')).toBeTruthy();
    expect(screen.getByTestId('inventory-table').textContent).not.toMatch(/House syrup|Veal stock/);
    fireEvent.click(screen.getByRole('button', { name: 'Tools' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export count sheet' }));
    });
    const file = exportSpy.mock.calls[0][0] as { rows: InvRow[] };
    expect(file.rows.map((r) => r.id)).toEqual(['g1']);
  });
});
