/**
 * p16-s3: the /cellar overview shows one library figure, "Titles in the book",
 * and used to read 500 wine rows (318 KB) to take `.length`. With `book: false`
 * the hook reads `GET /wines/count` instead and never asks for the rows; the
 * wine register (the default) pages the rows as before. A failed count says so.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ activeRestaurantId: 'r1', loading: false, isAuthenticated: true }),
}));
// The SAME array on every render, as TanStack Query returns it, so memos keyed on it stay stable.
const stable = vi.hoisted(() => ({ rows: [] as unknown[], providers: [] as unknown[] }));
vi.mock('../../../hooks/queries/useInventoryQueries', () => ({
  useInventory: () => ({ data: stable.rows, isLoading: false, isError: false, error: null, refetch: vi.fn() }),
}));
vi.mock('../../../hooks/queries/useProviderQueries', () => ({
  useProviders: () => ({ data: stable.providers, isError: false, error: null }),
}));
const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../../services/api/client', () => ({
  apiClient: { get: (...args: unknown[]) => api.get(...args) },
}));

import { useCellarNextData } from './useCellarNextData';

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}
const wineCalls = () => api.get.mock.calls.filter(([p]) => p === '/wines');
const countCalls = () => api.get.mock.calls.filter(([p]) => p === '/wines/count');

beforeEach(() => {
  api.get.mockReset();
});

describe('the overview takes the library count without the book (p16-s3)', () => {
  it('reads /wines/count once and never the 500-row book', async () => {
    api.get.mockImplementation(async (path: string) => {
      if (path === '/wines/count') return { data: { total: 1843 } };
      throw new Error('not read in this test');
    });
    const { result } = renderHook(() => useCellarNextData({ book: false }), { wrapper });
    await waitFor(() => expect(result.current.bookTotal).toBe(1843));
    expect(countCalls()).toHaveLength(1);
    expect(wineCalls()).toHaveLength(0);
    expect(result.current.bottles).toBeNull();
    expect(result.current.booking).toBe(false);
    expect(result.current.bookTruncated).toBeFalsy();
  });

  it('a failed count is said, and the figure stays unread (null), never 0', async () => {
    api.get.mockImplementation(async (path: string) => {
      if (path === '/wines/count') throw new Error('library unavailable');
      throw new Error('not read in this test');
    });
    const { result } = renderHook(() => useCellarNextData({ book: false }), { wrapper });
    await waitFor(() => expect(result.current.bookTotalError).toBe('library unavailable'));
    expect(result.current.bookTotal).toBeNull();
  });

  it('a count that is not a number is an unread figure, not a zero', async () => {
    api.get.mockImplementation(async (path: string) => {
      if (path === '/wines/count') return { data: {} };
      throw new Error('not read in this test');
    });
    const { result } = renderHook(() => useCellarNextData({ book: false }), { wrapper });
    await waitFor(() => expect(result.current.bookTotalError).toMatch(/unreadable/));
    expect(result.current.bookTotal).toBeNull();
  });

  it('the wine register still pages the rows and reads no count', async () => {
    api.get.mockImplementation(async (path: string) => {
      if (path === '/wines') return { data: [{ id: 'w1', name: 'A', producer: 'P', price_reference: 0 }] };
      throw new Error('not read in this test');
    });
    const { result } = renderHook(() => useCellarNextData(), { wrapper });
    await waitFor(() => expect(result.current.bottles).not.toBeNull());
    expect(wineCalls()).toHaveLength(1);
    expect(countCalls()).toHaveLength(0);
    expect(result.current.bookTotal).toBe(1);
  });
});
