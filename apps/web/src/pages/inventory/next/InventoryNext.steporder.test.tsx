/**
 * The drawer steps through the order it was opened in (r114 g1). A count refetches the list and re-sorts it, and on
 * a chip the counted good leaves it: stepping the live list skipped goods or lost the buttons. The page's data hook
 * is a stand-in, so a refetch is a new mock.data and a re-render.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { InvRow } from './useInventoryNextData';

const mock = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
vi.mock('../../../hooks/queries/useDataTerms', () => ({ useDataTermsSignInBusy: () => false }));
vi.mock('./useInventoryNextData', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useInventoryNextData: () => mock.data,
  useWarmRow: () => () => undefined,
}));
vi.mock('../command/CellarMapView', () => ({ CellarMapView: () => null }));
vi.mock('../command/HousePriceCell', () => ({ HousePriceCell: () => null }));
vi.mock('../../../components/inventory/PosMappingPanel', () => ({ PosMappingPanel: () => null, default: () => null }));
vi.mock('../../../components/inventory/StorageLocationManager', () => ({ StorageLocationManager: () => null }));
vi.mock('../../../components/inventory/ManualReceiptWorkspace', () => ({ ManualReceiptWorkspace: () => null }));
vi.mock('../command/AuctionLotStart', () => ({ AuctionLotStart: () => null }));
vi.mock('../../../components/inventory/AutoLocatePreviewModal', () => ({ AutoLocatePreviewModal: () => null }));
vi.mock('@/components/insights/ContextualInsights', () => ({ ContextualInsights: () => null }));
vi.mock('../../../services/api/posHub', async (orig) => ({ ...(await orig<Record<string, unknown>>()), getUnresolvedLines: async () => ({ summary: { open_lines: 0 } }) }));
vi.mock('../../../services/api/inventory', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  fetchHouseItemResearch: async () => [],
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
vi.mock('./RowDropdown', async (orig) => ({ ...(await orig<Record<string, unknown>>()), default: () => <div data-testid="row-dropdown" /> }));
vi.mock('../../../components/inventory/RemoveFromInventoryModal', () => ({ RemoveFromInventoryModal: () => null }));
vi.mock('../../../components/scanner/MenuScannerFlow', () => ({ MenuScannerFlow: () => null }));
vi.mock('@/components/mudavym/DeliveriesToName', () => ({ DELIVERIES_TO_NAME_KEY: ['d'], DeliveriesToName: () => null }));

import InventoryNext from './InventoryNext';

const mk = (id: string, name: string, over: Partial<InvRow> = {}): InvRow =>
  ({
    id, wineId: `w-${id}`, name, libraryName: null, producer: 'P', type: 'red', kind: 'wine', vintage: null, grape: null, bottleSizeMl: 750,
    stock: 0, shadow: 0, par: 6, reorderPoint: null, analyticsReadable: true, velocity: 1, runway: 0, daysSinceSale: 1, deadStock: false,
    usageSource: null, usageSince: null, usageUntil: null, usageQty: null, bottle: 50, glass: 10, pourMl: 150, wac: 20, costProvenance: 'invoice',
    value: 0, lastCountedAt: '2026-12-01T00:00:00Z', openMl: null, zones: [], providerId: null, providerName: null, standing: 'out', active: true,
    rollupReadable: true, locationsReadable: true, ...over,
  }) as InvRow;

const base = (rows: InvRow[]) => ({
  state: 'ready', error: null, stale: false, refetch: vi.fn(), rid: 'r1', canManage: true, branches: [], rows, rawItems: [],
  libraryUnread: false, libraryAnswered: true, paceUnread: false, currency: { state: 'recorded', code: 'EUR' },
  locations: {
    list: [{ id: 'z1', name: 'Cave' }], loading: false, unavailable: false, setLocations: vi.fn(), mappings: [],
    mappingsUnavailable: false, mappingsLoading: false, assignMany: vi.fn(async () => ({ assigned: 0, failed: 0 })),
  },
  providers: { list: [], error: null }, advice: { status: 'loading' }, refetchAdvice: vi.fn(),
  waiting: { invoices: { n: 0, failed: false }, deliveries: { n: 0, failed: false }, outbox: { n: 0, failed: false } },
  unread: [], pending: [], rereadUnread: vi.fn(),
});
const seen = { search: '', again: (_to: string) => undefined as void };
function Probe() {
  const loc = useLocation();
  const nav = useNavigate();
  seen.search = loc.search;
  seen.again = (to) => nav(to, { replace: true });
  return null;
}
function mount(url: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <Routes><Route path="/inventory" element={<InventoryNext />} /></Routes>
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const refetch = (rows: InvRow[]) => {
  mock.data = base(rows);
  act(() => seen.again(`/inventory${seen.search}`));
};
const openFromList = (id: string) => fireEvent.click(screen.getByTestId(`inv-row-${id}`).querySelector('button[aria-expanded]')!);
const openParam = () => new URLSearchParams(seen.search).get('open');
afterEach(cleanup);

describe('the step walk keeps the order the drawer opened in', () => {
  const A = () => mk('a', 'Ankara Red');
  const B = () => mk('b', 'Bodrum White');
  const C = () => mk('c', 'Cappadocia Rose');

  it('on the Out chip, counting A leaves the list but the steps stay: 1 of 3, Next opens B, and the line says so', () => {
    mock.data = base([A(), B(), C()]);
    mount('/inventory?chip=out');
    openFromList('a');
    expect(screen.getByTestId('ivd-steppos').textContent).toBe('1 of 3');
    refetch([mk('a', 'Ankara Red', { stock: 12, runway: 40, standing: 'above' }), B(), C()]);
    expect(screen.getByTestId('ivd-next')).toBeTruthy();
    expect(screen.getByTestId('ivd-steppos').textContent).toBe('1 of 3');
    expect(screen.getByTestId('ivd-stepleft').textContent).toBe('No longer in Out after the last change');
    fireEvent.click(screen.getByTestId('ivd-next'));
    expect(openParam()).toBe('b');
    expect(screen.getByTestId('ivd-steppos').textContent).toBe('2 of 3');
    fireEvent.click(screen.getByTestId('ivd-next'));
    expect(openParam()).toBe('c');
  });

  it('under the default sort, a refetch that moves A to the bottom still steps A, B, C', () => {
    mock.data = base([A(), B(), C()]);
    mount('/inventory');
    openFromList('a');
    // A is counted: it no longer needs anyone, so "Needs you first" drops it below B and C.
    refetch([mk('a', 'Ankara Red', { stock: 12, runway: 40, standing: 'above' }), B(), C()]);
    fireEvent.click(screen.getByTestId('ivd-next'));
    expect(openParam()).toBe('b');
    fireEvent.click(screen.getByTestId('ivd-next'));
    expect(openParam()).toBe('c');
  });

  it('a good deleted since the snapshot is skipped', () => {
    mock.data = base([A(), B(), C()]);
    mount('/inventory');
    openFromList('a');
    refetch([A(), C()]);
    expect(screen.getByTestId('ivd-steppos').textContent).toBe('1 of 2');
    fireEvent.click(screen.getByTestId('ivd-next'));
    expect(openParam()).toBe('c');
  });

  it('closing the drawer drops the snapshot: the next open takes the list as it is then', () => {
    mock.data = base([A(), B(), C()]);
    mount('/inventory?chip=out');
    openFromList('a');
    refetch([mk('a', 'Ankara Red', { stock: 12, runway: 40, standing: 'above' }), B(), C()]);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(openParam()).toBeNull();
    openFromList('b');
    expect(screen.getByTestId('ivd-steppos').textContent).toBe('1 of 2');
    expect(screen.queryByTestId('ivd-stepleft')).toBeNull();
  });
});
