/**
 * r41 recipes audit, gap 1: /cocktails read the wine library, the inventory
 * and the vendors and drew none of them. Counted through the real hooks and
 * the real client contract (`apiClient`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'r1', loading: false, isAuthenticated: true }),
}));
vi.mock('../../../lib/offline-storage', () => ({
  offlineStorage: {
    cacheEntity: () => Promise.resolve(),
    markSynced: () => Promise.resolve(),
    getCachedEntity: () => Promise.resolve(null),
  },
}));
const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../../services/api/client', () => ({
  apiClient: { get: (...args: unknown[]) => api.get(...args) },
}));

import { useCellarNextData } from './useCellarNextData';
import type { RegisterId } from './cellar-format';

/** The house-wide reads the cocktail register never shows (the overview's library count among them, p16-s3). */
const BOOK = (path: string) =>
  path === '/wines' || path === '/wines/count' || path.startsWith('/inventory/') || path.startsWith('/providers');

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

/** Every GET the hook sent for a register, once the first wave has gone out. */
async function readsFor(open: RegisterId | null | undefined): Promise<string[]> {
  api.get.mockReset();
  api.get.mockResolvedValue({ data: [] });
  const view = renderHook(() => (open === undefined ? useCellarNextData() : useCellarNextData(open)), { wrapper });
  await new Promise((r) => setTimeout(r, 30));
  view.unmount();
  return api.get.mock.calls.map(([p]) => String(p));
}

beforeEach(() => api.get.mockReset());
afterEach(() => vi.restoreAllMocks());

describe('the cellar reads the wine book only where it draws it', () => {
  it('/cocktails reads no wine library, no inventory and no vendors', async () => {
    const reads = await readsFor('cocktails');
    expect(reads.filter(BOOK)).toEqual([]);
  });

  it('the wine register still reads all three', async () => {
    const reads = await readsFor('wines');
    expect(reads.some((p) => p === '/wines')).toBe(true);
    expect(reads.some((p) => p === '/inventory/r1')).toBe(true);
    expect(reads.some((p) => p.startsWith('/providers?'))).toBe(true);
  });

  it('the overview, and a caller that names no register, read all three, the library as a count (p16-s3)', async () => {
    for (const open of [null, undefined] as const) {
      const reads = await readsFor(open);
      expect(reads.filter(BOOK).map((p) => p.split('?')[0])).toEqual(
        expect.arrayContaining(['/wines/count', '/inventory/r1', '/providers']),
      );
      expect(reads).not.toContain('/wines');
    }
  });

  it('a /cocktails mount sends three fewer requests than the overview', async () => {
    const overview = await readsFor(null);
    const cocktails = await readsFor('cocktails');
    expect(overview.length - cocktails.length).toBe(3);
  });

  it('/cocktails does not listen for stock moves, so a sale does not re-render it', async () => {
    api.get.mockResolvedValue({ data: [] });
    const add = vi.spyOn(window, 'addEventListener');
    const view = renderHook(() => useCellarNextData('cocktails'), { wrapper });
    const cellarListens = add.mock.calls.filter(([type]) => type === 'inventory_change').length;
    view.unmount();
    add.mockClear();
    const wine = renderHook(() => useCellarNextData('wines'), { wrapper });
    const wineListens = add.mock.calls.filter(([type]) => type === 'inventory_change').length;
    wine.unmount();
    // The wine register adds the live listener and useInventory's own one.
    expect(wineListens - cellarListens).toBe(1);
  });
});
