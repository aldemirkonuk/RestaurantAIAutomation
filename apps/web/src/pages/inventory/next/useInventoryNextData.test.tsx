/**
 * INV-W28 — the page's side reads. Each one that does not answer is named with
 * what it leaves unread, and one call reads every failed one again; when all
 * answer, nothing is named. The page's own words for these live in
 * InventoryNext.test.tsx; this file holds the hook's list.
 */
import { AxiosError } from 'axios';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const m = vi.hoisted(() => ({
  winesError: false,
  winesPending: false,
  winesAsked: [] as string[][],
  role: 'owner' as string,
  locationsLoading: false,
  items: [] as Array<Record<string, unknown>>,
  winesRefetch: vi.fn(),
  listRefetch: vi.fn(),
  locationsUnavailable: false,
  currency: vi.fn(),
  advice: vi.fn(),
  docs: vi.fn(),
  deliveries: vi.fn(),
  providers: { data: [], isError: false } as Record<string, unknown>,
  useCounts: vi.fn(),
}));

vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'r1', activeRole: m.role, user: null, availableRestaurants: [], loading: false }),
}));
vi.mock('../../../hooks/queries/useInventoryQueries', () => ({
  useInventory: () => ({ data: m.items, isError: false, refetch: m.listRefetch }),
}));
vi.mock('../../../hooks/queries/useWineQueries', () => ({
  useWinesByIds: (ids: string[]) => ({
    asked: m.winesAsked.push(ids),
    data: m.winesError || m.winesPending ? undefined : [],
    isError: m.winesError,
    isPending: m.winesPending,
    isSuccess: !m.winesError && !m.winesPending,
    refetch: m.winesRefetch,
  }),
}));
vi.mock('../../../hooks/queries/useProviderQueries', () => ({
  useProviders: () => m.providers,
}));
vi.mock('../../../hooks/useStorageLocations', () => ({
  useStorageLocations: () => ({
    locations: [],
    locationsLoading: m.locationsLoading,
    locationsUnavailable: m.locationsUnavailable,
    setLocations: vi.fn(),
  }),
}));
vi.mock('../../../services/api/settings', () => ({ settingsApi: { houseCurrency: m.currency } }));
vi.mock('../../../services/api/pricing', () => ({ getPriceAdvice: m.advice }));
vi.mock('../../../services/api/documents', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  documentsApi: { count: m.docs },
}));
vi.mock('../../../services/api/orders', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  fetchDeliveriesToName: m.deliveries,
}));
vi.mock('../../../services/api/inventory', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getUseCounts: (...args: unknown[]) => m.useCounts(...args),
}));
vi.mock('../../../lib/spotCountOutbox', () => ({
  pendingSpotCountCount: vi.fn(async () => 0),
  watchSpotCountOutbox: () => () => undefined,
}));

import { matchesSearch, recipeNoteOf, searchHit } from './useInventoryNextData';
import { chipMatch, countedArriving, priceBasisUnstated, priceMovePct, priceSignalsHaveBasis, priceSignalsReadable, readSentence, suggestedToPar, toRow, useInventoryNextData, type InvRow } from './useInventoryNextData';
import type { ItemOnOrder, ItemOpenOrder } from '../../../services/api/inventory';
import { toParNote } from './OnOrder';

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(qc, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return { ...renderHook(() => useInventoryNextData(), { wrapper }), invalidate };
}

beforeEach(() => {
  m.winesError = false;
  m.winesAsked = [];
  m.locationsUnavailable = false;
  m.winesPending = false;
  m.locationsLoading = false;
  m.role = 'owner';
  m.items = [];
  m.providers = { data: [], isError: false };
  for (const f of [m.winesRefetch, m.listRefetch, m.currency, m.advice, m.docs, m.deliveries, m.useCounts]) f.mockReset();
  m.useCounts.mockResolvedValue({ counts: {} });
  m.currency.mockResolvedValue({ readable: true, code: 'EUR' });
  m.advice.mockResolvedValue({ wines: [], target: { set: false }, locks: { readable: true } });
  m.docs.mockResolvedValue(0);
  m.deliveries.mockResolvedValue({ deliveries: [] });
});

describe('useInventoryNextData — the vendor book failure in house words (INV-W31)', () => {
  it('says why the vendor book could not be read without the transport text', () => {
    m.providers = { data: undefined, isError: true, error: new AxiosError('Network Error', 'ERR_NETWORK', undefined, {}, undefined) };
    const { result } = mount();
    expect(result.current.providers.error).toBe('no answer came back');
  });

  it('says why the price advice could not be read, for the hover on "advice unavailable"', async () => {
    const response = { status: 500, statusText: '', headers: {}, config: { headers: {} }, data: { message: 'relation "price_locks" does not exist' } };
    m.advice.mockRejectedValue(new AxiosError('Request failed with status code 500', 'ERR_BAD_RESPONSE', undefined, {}, response as never));
    const { result } = mount();
    await waitFor(() => expect(result.current.advice.status).toBe('error'), { timeout: 4000 });
    const advice = result.current.advice as { message: string };
    expect(advice.message).toBe('the price advice could not be read — the server failed before it could answer');
  });
});

describe('useInventoryNextData — the invoices count is a number, not the invoices (r41 gap 2)', () => {
  it('asks the count for needs_review once and prints the whole number, with no cap', async () => {
    m.docs.mockResolvedValue(250);
    const { result } = mount();
    await waitFor(() => expect(result.current.waiting.invoices.n).toBe(250));
    expect(m.docs).toHaveBeenCalledWith({ status: 'needs_review' });
    expect(result.current.waiting.invoices.capped).not.toBe(true);
    expect(result.current.waiting.invoices.failed).toBe(false);
  });

  it('keeps a real zero as zero', async () => {
    m.docs.mockResolvedValue(0);
    const { result } = mount();
    await waitFor(() => expect(result.current.waiting.invoices.n).toBe(0));
  });

  it('reads a failed count as unread, never as none waiting', async () => {
    m.docs.mockRejectedValue(new Error('500'));
    const { result } = mount();
    await waitFor(() => expect(result.current.waiting.invoices.failed).toBe(true));
    expect(result.current.waiting.invoices.n).toBeNull();
  });

  it('asks the same for a waiter as for an owner: a number, no documents', async () => {
    m.role = 'staff';
    m.docs.mockResolvedValue(3);
    const { result } = mount();
    await waitFor(() => expect(result.current.waiting.invoices.n).toBe(3));
    expect(m.docs).toHaveBeenCalledWith({ status: 'needs_review' });
  });
});

describe('useInventoryNextData — side reads that did not answer (INV-W28)', () => {
  it('names each read still in flight as pending, never as answered', async () => {
    m.currency.mockReturnValue(new Promise(() => undefined));
    m.advice.mockReturnValue(new Promise(() => undefined));
    m.docs.mockReturnValue(new Promise(() => undefined));
    m.deliveries.mockReturnValue(new Promise(() => undefined));
    m.winesPending = true;
    m.locationsLoading = true;
    m.items = [{ id: 'i1', restaurantId: 'r1', wineId: 'w1', wineName: 'Barolo', stockLive: 2 }];
    const { result } = mount();
    expect(result.current.pending).toEqual([
      'the wine library',
      'the storage locations',
      'the house’s currency',
      'the price advice',
      'the invoices waiting for a match',
      'the delivered lines waiting for their item',
    ]);
    expect(result.current.unread).toEqual([]);
    expect(result.current.libraryAnswered).toBe(false);
  });

  it('names nothing when every read answered', async () => {
    const { result } = mount();
    await waitFor(() => expect(result.current.advice.status).toBe('ready'));
    await waitFor(() => expect(result.current.waiting.deliveries.n).toBe(0));
    expect(result.current.currency.state).toBe('recorded');
    expect(result.current.unread).toEqual([]);
    expect(result.current.pending).toEqual([]);
  });

  it('names a failed selling-pace join and reads the stock again for it (INV-W29)', async () => {
    m.items = [
      { id: 'i1', restaurantId: 'r1', wineId: 'w1', wineName: 'Barolo', stockLive: 2, analyticsReadable: false, deadStock: false },
    ];
    const { result } = mount();
    await waitFor(() => expect(result.current.advice.status).toBe('ready'));
    expect(result.current.paceUnread).toBe(true);
    expect(result.current.unread).toContain('the selling pace, so pace, runway and dead stock show —');
    act(() => result.current.rereadUnread());
    expect(m.listRefetch).toHaveBeenCalledTimes(1);
  });

  it('names the pace when even one row could not read it, since the dead count would undercount', async () => {
    m.items = [
      { id: 'i1', restaurantId: 'r1', wineId: 'w1', wineName: 'Barolo', stockLive: 2, analyticsReadable: true },
      { id: 'i2', restaurantId: 'r1', wineId: 'w2', wineName: 'Soave', stockLive: 4, analyticsReadable: false },
    ];
    const { result } = mount();
    await waitFor(() => expect(result.current.advice.status).toBe('ready'));
    expect(result.current.paceUnread).toBe(true);
  });

  it('does not name the pace when it was read', async () => {
    m.items = [{ id: 'i1', restaurantId: 'r1', wineId: 'w1', wineName: 'Barolo', stockLive: 2, analyticsReadable: true }];
    const { result } = mount();
    await waitFor(() => expect(result.current.advice.status).toBe('ready'));
    expect(result.current.paceUnread).toBe(false);
    act(() => result.current.rereadUnread());
    expect(m.listRefetch).not.toHaveBeenCalled();
  });

  it('does not wait on price advice for staff, who are never asked it', async () => {
    m.role = 'staff';
    const { result } = mount();
    await waitFor(() => expect(result.current.waiting.deliveries.n).toBe(0));
    await waitFor(() => expect(result.current.currency.state).toBe('recorded'));
    expect(m.advice).not.toHaveBeenCalled();
    expect(result.current.pending).toEqual([]);
  });

  it('carries the house country its currency read answered, and none when that read failed (r109 inventory-g5)', async () => {
    m.currency.mockResolvedValue({ readable: true, code: null, country: 'Türkiye' });
    const first = mount();
    await waitFor(() => expect(first.result.current.currency.state).toBe('not_recorded'));
    expect(first.result.current.currency.country).toBe('Türkiye');
    first.unmount();
    m.currency.mockResolvedValue({ readable: false, code: 'TRY', country: 'Türkiye' });
    const second = mount();
    await waitFor(() => expect(second.result.current.currency.state).toBe('unreadable'));
    expect(second.result.current.currency.country).toBeUndefined();
  });

  it('does not wait on a library with nothing to ask (no wine ids, so the query never runs)', async () => {
    m.winesPending = true; // a disabled query stays pending for ever
    const { result } = mount();
    await waitFor(() => expect(result.current.advice.status).toBe('ready'));
    expect(result.current.pending).not.toContain('the wine library');
    expect(result.current.libraryAnswered).toBe(true);
  });

  it('names each failed read, in order, with what it leaves unread', async () => {
    m.winesError = true;
    m.locationsUnavailable = true;
    m.currency.mockRejectedValue(new Error('500'));
    m.advice.mockResolvedValue({}); // a shape the page cannot read is a failed read too
    m.docs.mockRejectedValue(new Error('500'));
    m.deliveries.mockRejectedValue(new Error('500'));
    const { result } = mount();
    await waitFor(() => expect(result.current.unread).toHaveLength(6));
    expect(result.current.unread).toEqual([
      'the wine library, so type shows —, the type filter is off, and grapes are left out of details and search',
      'the storage locations, so zones show — and the zone filter is off',
      'the house’s currency',
      'the price advice',
      'the invoices waiting for a match',
      'the delivered lines waiting for their item',
    ]);
  });

  it('reads every failed one again, and only those', async () => {
    m.winesError = true;
    m.locationsUnavailable = true;
    m.currency.mockRejectedValue(new Error('500'));
    m.advice.mockResolvedValue({});
    m.docs.mockRejectedValue(new Error('500'));
    const { result, invalidate } = mount();
    await waitFor(() => expect(result.current.unread).toHaveLength(5));
    const before = { currency: m.currency.mock.calls.length, advice: m.advice.mock.calls.length, docs: m.docs.mock.calls.length, deliveries: m.deliveries.mock.calls.length };
    act(() => result.current.rereadUnread());
    expect(m.winesRefetch).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['storageLocations', 'r1'] });
    await waitFor(() => expect(m.currency.mock.calls.length).toBe(before.currency + 1));
    await waitFor(() => expect(m.advice.mock.calls.length).toBe(before.advice + 1));
    await waitFor(() => expect(m.docs.mock.calls.length).toBe(before.docs + 1));
    // The delivered lines answered, so they are not read again.
    expect(m.deliveries.mock.calls.length).toBe(before.deliveries);
  });
});

describe('useInventoryNextData: the library fields come on the row', () => {
  const carried = {
    libraryType: 'red', libraryGrape: 'Nebbiolo', libraryKind: 'wine',
    libraryProducer: 'Cantina', libraryVintage: 2016, libraryDisplayName: null,
  };

  it('asks /wines for nothing when every row carries them, and reads type, grape and producer off the row', () => {
    m.items = [{ id: 'a', wineId: 'w1', wineName: 'Barolo', ...carried }];
    const { result } = mount();
    expect(m.winesAsked.every((ids) => ids.length === 0)).toBe(true);
    const row = result.current.rows?.[0];
    expect(row?.type).toBe('red');
    expect(row?.kind).toBe('wine');
    expect(row?.grape).toBe('Nebbiolo');
    expect(row?.producer).toBe('Cantina');
    expect(row?.vintage).toBe(2016);
  });

  it('asks /wines only for the rows that do not carry them (an older gateway)', () => {
    m.items = [
      { id: 'a', wineId: 'w1', wineName: 'Barolo', ...carried },
      { id: 'b', wineId: 'w2', wineName: 'Old row' },
    ];
    mount();
    expect(m.winesAsked.at(-1)).toEqual(['w2']);
  });

  it('takes a null on the row as the answer: the library records none', () => {
    m.items = [{ id: 'a', wineId: 'w1', wineName: 'X', ...carried, libraryType: null, libraryKind: null, libraryGrape: null }];
    const { result } = mount();
    expect(result.current.rows?.[0]?.type).toBeNull();
    expect(result.current.rows?.[0]?.grape).toBeNull();
    expect(m.winesAsked.every((ids) => ids.length === 0)).toBe(true);
  });
});

// G15: the normaliser fills 0 and [], so only the flags tell failed from empty.
describe('useInventoryNextData — open bottles and zones that could not be read (G15)', () => {
  const normalised = { id: 'i1', restaurantId: 'r1', wineId: 'w1', wineName: 'Barolo', stockLive: 2, openMl: 0, locations: [] };

  it('a failed rollup read is no open-ml figure, never 0', () => {
    const r = toRow({ ...normalised, rollupReadable: false } as never);
    expect(r.rollupReadable).toBe(false);
    expect(r.openMl).toBeNull();
  });

  it('a failed location read is no zone list, never an empty one', () => {
    const r = toRow({ ...normalised, locationsReadable: false } as never);
    expect(r.locationsReadable).toBe(false);
    expect(r.zones).toBeNull();
  });

  it('read and empty is 0 ml and no zones; no flags (older gateway) reads as read', () => {
    const read = toRow({ ...normalised, rollupReadable: true, locationsReadable: true } as never);
    expect(read.openMl).toBe(0);
    expect(read.zones).toEqual([]);
    const older = toRow(normalised as never);
    expect(older.rollupReadable).toBe(true);
    expect(older.locationsReadable).toBe(true);
    expect(older.openMl).toBe(0);
  });

  it('names both unread reads and reads the stock again for them', async () => {
    m.items = [{ ...normalised, rollupReadable: false, locationsReadable: false }];
    const { result } = mount();
    await waitFor(() => expect(result.current.advice.status).toBe('ready'));
    // r103 split the rollup's one line in two: the open bottles, and the lot costs (useInventoryNextData.ts).
    expect(result.current.unread).toContain('the open bottles, so open ml says it could not be read');
    expect(result.current.unread).toContain('the lot costs, so cost, value and margin say they could not be read');
    expect(result.current.unread).toContain('where each title sits, so its zones say they could not be read');
    act(() => result.current.rereadUnread());
    expect(m.listRefetch).toHaveBeenCalledTimes(1);
  });
});

describe('Price signals: chipMatch reads the last two settled delivery costs (r104 g3)', () => {
  const base = toRow({ id: 'i1', thresholdMin: 2, currentStock: 3 } as never);
  const two = (last: number | null, prev: number | null, basis: 'net' | 'gross_cost' | null = 'net'): InvRow => ({
    ...base,
    lastSettledCost: last,
    previousSettledCost: prev,
    settledCostTaxBasis: basis,
  });

  it('r108: a move is compared only on a common stated tax basis; mixed or unstated is "basis not stated"', () => {
    expect(chipMatch(two(11.8, 10, 'gross_cost'), 'price')).toBe(true);
    expect(priceMovePct(two(11.8, 10, null))).toBeNull();
    expect(chipMatch(two(11.8, 10, null), 'price')).toBe(false);
    expect(priceBasisUnstated(two(11.8, 10, null))).toBe(true);
    expect(priceBasisUnstated(two(11.8, 10, 'net'))).toBe(false);
    expect(priceBasisUnstated(two(null, null, null))).toBe(false);
    expect(priceSignalsHaveBasis([two(11.8, 10, null)])).toBe(false);
  });

  it('r108: toRow carries the gateway basis, only its two words, and drops it when the read failed', () => {
    expect(toRow({ id: 'i1', settledCostTaxBasis: 'gross_cost', settledCostsReadable: true } as never).settledCostTaxBasis).toBe('gross_cost');
    expect(toRow({ id: 'i1', settledCostTaxBasis: 'included', settledCostsReadable: true } as never).settledCostTaxBasis).toBeNull();
    expect(toRow({ id: 'i1', settledCostTaxBasis: 'net', settledCostsReadable: false } as never).settledCostTaxBasis).toBeNull();
  });

  it('two deliveries 12 percent apart match; 5 percent apart does not; one delivery never does', () => {
    expect(chipMatch(two(11.2, 10), 'price')).toBe(true);
    expect(chipMatch(two(8.8, 10), 'price')).toBe(true);
    expect(chipMatch(two(10.5, 10), 'price')).toBe(false);
    expect(chipMatch(two(null, null), 'price')).toBe(false);
    expect(chipMatch(two(11.2, null), 'price')).toBe(false);
  });

  it('a free first delivery makes no move, and an unpriced good is never a 0 percent move', () => {
    expect(priceMovePct(two(5, 0))).toBeNull();
    expect(priceMovePct(two(null, null))).toBeNull();
    expect(priceMovePct(two(11, 10))).toBeCloseTo(10, 5);
    expect(chipMatch(two(11, 10), 'price')).toBe(false); // exactly the default is not "more than"
  });

  it('toRow carries the two costs from the gateway row, and drops them when the read failed', () => {
    const ok = toRow({ id: 'i1', lastSettledCost: 11.2, previousSettledCost: 10, settledCostsReadable: true } as never);
    expect([ok.lastSettledCost, ok.previousSettledCost, ok.settledCostsReadable]).toEqual([11.2, 10, true]);
    const bad = toRow({ id: 'i1', lastSettledCost: 11.2, previousSettledCost: 10, settledCostsReadable: false } as never);
    expect([bad.lastSettledCost, bad.previousSettledCost, bad.settledCostsReadable]).toEqual([null, null, false]);
  });

  it('toRow carries that only the newest settled deliveries were read, and not when the read failed', () => {
    expect(toRow({ id: 'i1', settledCostsReadable: true, settledCostsCapped: true } as never).settledCostsCapped).toBe(true);
    expect(toRow({ id: 'i1', settledCostsReadable: true } as never).settledCostsCapped).toBe(false);
    expect(toRow({ id: 'i1', settledCostsReadable: false, settledCostsCapped: true } as never).settledCostsCapped).toBe(false);
  });

  it('the chip has a basis only when a good has two settled costs, and is readable only when no row failed', () => {
    expect(priceSignalsHaveBasis([two(11, 10), two(null, null)])).toBe(true);
    expect(priceSignalsHaveBasis([two(null, null)])).toBe(false);
    expect(priceSignalsReadable([two(11, 10)])).toBe(true);
    expect(priceSignalsReadable([{ ...two(11, 10), settledCostsReadable: false }])).toBe(false);
  });
});

// r103 review: the lot rollup carries the cost too, so a failed rollup is an unread cost, never "no cost yet".
describe('useInventoryNextData — a failed lot-rollup read leaves the cost unread (r103)', () => {
  const failed = { id: 'i1', restaurantId: 'r1', wineId: 'w1', wineName: 'Barolo', stockLive: 6, rollupReadable: false, locations: [] };
  const cur = { state: 'recorded', code: 'EUR' } as never;

  it('toRow carries no cost, value or provenance for it, and says the rollup was not read', () => {
    const r = toRow({ ...failed, wac: 40, costProvenance: 'invoice' } as never);
    expect(r.rollupReadable).toBe(false);
    expect(r.wac).toBeNull();
    expect(r.value).toBeNull();
    expect(r.costProvenance).toBeNull();
  });

  it('the read sentence says the lot costs could not be read, not that no title has a cost', () => {
    const s = readSentence([toRow(failed as never)], cur, true);
    expect(s).toContain('The lot costs could not be read');
    expect(s).not.toContain('has a cost on the books yet');
  });

  it('a house that read some lots still names the ones it could not', () => {
    const ok = toRow({ id: 'i2', wineName: 'B', stockLive: 2, wac: 10, rollupReadable: true } as never);
    const s = readSentence([ok, toRow(failed as never)], cur, true);
    expect(s).toContain('1 of them because their lot costs could not be read');
  });

  it('the unread banner names the lot costs and what says so', async () => {
    m.items = [failed];
    const { result } = mount();
    await waitFor(() => expect(result.current.advice.status).toBe('ready'));
    expect(result.current.unread).toContain('the lot costs, so cost, value and margin say they could not be read');
  });
});

describe('suggestedToPar takes off what is already on its way (r110 g5)', () => {
  const gin = { stock: 4, par: 10 } as InvRow;
  const o = (id: string, status: string, openQty: number, unit: string | null, inBookUnit: number | null): ItemOpenOrder => ({
    id, orderNumber: null, status, openQty, unit, expected: null, inBookUnit,
  });
  const ready = (sent: ItemOpenOrder[], unsent: ItemOpenOrder[], arrivingInBookUnit: number | null): ItemOnOrder => ({
    readable: true, source: 'x', sent, unsent, arrivingInBookUnit,
  });

  it('3 IN_TRANSIT and 6 PENDING against par 10 and stock 4 gives 3: the unsent 6 are not taken off', () => {
    expect(suggestedToPar(gin, ready([o('a', 'IN_TRANSIT', 3, 'bottle', 3)], [o('b', 'PENDING', 6, 'bottle', 6)], 3))).toBe(3);
  });

  it('takes nothing off without a readable answer: absent, reading, failed, or unread', () => {
    expect(suggestedToPar(gin)).toBe(6);
    expect(suggestedToPar(gin, 'reading')).toBe(6);
    expect(suggestedToPar(gin, 'failed')).toBe(6);
    expect(suggestedToPar(gin, { readable: false, source: 'x', sent: null, unsent: null, arrivingInBookUnit: null })).toBe(6);
  });

  it('a part delivery is taken off as the gateway nets it, and no more (r110 fix, with #2371)', () => {
    // par 10, stock 2, a 12-bottle order with 5 received: the gateway reads 7 open, which is not taken off a second time.
    const part = ready([o('a', 'PARTIALLY_RECEIVED', 7, 'bottle', 7)], [], 7);
    const low = { ...gin, stock: 2, par: 20 } as InvRow;
    expect(countedArriving(part)).toBe(7);
    expect(suggestedToPar(low, part)).toBe(11);
    expect(toParNote(part)).toBe('less 7 on its way');
    // a part delivery beside an order on its way: both are taken off, once.
    expect(
      suggestedToPar(gin, ready([o('a', 'PARTIALLY_RECEIVED', 3, 'bottle', 3), o('b', 'IN_TRANSIT', 2, 'bottle', 2)], [], 5)),
    ).toBe(1);
  });

  it('takes nothing off for an order in another unit (arrivingInBookUnit null)', () => {
    expect(suggestedToPar(gin, ready([o('a', 'IN_TRANSIT', 2, 'case', null)], [], null))).toBe(6);
  });

  it('is null once what is on its way reaches par or passes it, and with no par or no stock', () => {
    expect(suggestedToPar(gin, ready([o('a', 'CONFIRMED', 6, 'bottle', 6)], [], 6))).toBeNull();
    expect(suggestedToPar(gin, ready([o('a', 'CONFIRMED', 9, 'bottle', 9)], [], 9))).toBeNull();
    expect(suggestedToPar(gin, ready([o('a', 'CONFIRMED', 5, 'bottle', 5)], [], 5))).toBe(1);
    expect(suggestedToPar({ stock: 4, par: null } as InvRow, ready([], [], 0))).toBeNull();
    expect(suggestedToPar({ stock: null, par: 10 } as InvRow, ready([], [], 0))).toBeNull();
  });
});

describe('search finds goods by the recipe that uses them (r114 inventory-g4)', () => {
  const good = (id: string, name: string, over: Partial<InvRow> = {}) =>
    ({ id, name, libraryName: null, producer: null, grape: null, type: null, kind: null, vintage: null, zones: [], ...over }) as unknown as InvRow;
  const zn = () => null;
  const used: Record<string, string[]> = { gin: ['Negroni', 'Gin Sour'], campari: ['Negroni'], anise: ['Rakı Buzlu'], lime: [] };
  const names = (id: string) => used[id] ?? [];

  it("'negroni' matches the gin row through its recipe, and says which", () => {
    expect(matchesSearch(good('gin', 'London Dry Gin'), 'negroni', zn, names)).toBe(true);
    expect(searchHit(good('gin', 'London Dry Gin'), 'negroni', zn, names)).toEqual({ via: ['Negroni'] });
    expect(matchesSearch(good('lime', 'Lime'), 'negroni', zn, names)).toBe(false);
  });

  it("'raki' matches a recipe named 'Rakı', by the same fold as a good's own name", () => {
    expect(searchHit(good('anise', 'Anise seed'), 'raki', zn, names)).toEqual({ via: ['Rakı Buzlu'] });
  });

  it('a row its own fields match carries no recipe note', () => {
    expect(searchHit(good('gin', 'London Dry Gin'), 'gin', zn, names)).toEqual({ via: [] });
    expect(recipeNoteOf([])).toBeUndefined();
  });

  it('every word must be found, in its own fields or its recipes: "gin negroni" finds gin, "lime negroni" finds nothing', () => {
    expect(searchHit(good('gin', 'London Dry Gin'), 'gin negroni', zn, names)).toEqual({ via: ['Negroni'] });
    expect(matchesSearch(good('lime', 'Lime'), 'lime negroni', zn, names)).toBe(false);
  });

  it('names the first matching recipe and +N for more', () => {
    expect(searchHit(good('gin', 'Gordon'), 'r', zn, names)).toEqual({ via: [] }); // its own name holds the r
    expect(searchHit(good('gin', 'Plymouth'), 'r', zn, names)).toEqual({ via: ['Negroni', 'Gin Sour'] });
    expect(recipeNoteOf(['Negroni'])).toBe('In Negroni');
    expect(recipeNoteOf(['Negroni', 'Gin Sour', 'Martinez'])).toBe('In Negroni +2');
  });

  it('an unread recipe map matches only the good\'s own fields', () => {
    expect(matchesSearch(good('gin', 'London Dry Gin'), 'negroni', zn, null)).toBe(false);
    expect(matchesSearch(good('gin', 'London Dry Gin'), 'negroni', zn)).toBe(false);
    expect(matchesSearch(good('gin', 'London Dry Gin'), 'london', zn, null)).toBe(true);
  });

  it('the hook names each good\'s recipes from the one use-counts read', async () => {
    m.useCounts.mockResolvedValue({
      counts: { gin: 2, campari: 1 },
      recipes: { 'cocktail_id:n': 'Negroni', 'dish_id:s': 'Gin-cured salmon' },
      usedBy: { gin: ['cocktail_id:n', 'dish_id:s'], campari: ['cocktail_id:n'] },
    });
    const { result } = mount();
    await waitFor(() => expect(result.current.recipesRead).toBe('ready'));
    expect(result.current.recipeNamesOf!('gin')).toEqual(['Negroni', 'Gin-cured salmon']);
    expect(result.current.recipeNamesOf!('lime')).toEqual([]);
    expect(m.useCounts).toHaveBeenCalledTimes(1);
  });

  it('a failed use-counts read is unread for the search, never an empty map', async () => {
    m.useCounts.mockRejectedValue(new Error('503'));
    const { result } = mount();
    await waitFor(() => expect(result.current.recipesRead).toBe('unread'));
    expect(result.current.recipeNamesOf).toBeNull();
  });

  it('a gateway that sends counts without names is unread for the search', async () => {
    m.useCounts.mockResolvedValue({ counts: { gin: 2 } });
    const { result } = mount();
    await waitFor(() => expect(result.current.recipesRead).toBe('unread'));
    expect(result.current.recipeNamesOf).toBeNull();
  });
});
