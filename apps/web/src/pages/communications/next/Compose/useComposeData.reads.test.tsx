/**
 * p14-4 — opening "Write a letter" within a minute of the page's own read of
 * the sender (or of an earlier open) must not ask the gateway again.
 *
 * App.tsx sets `refetchOnMount: 'always'` for every query, and that overrides
 * a hook's own `staleTime`; so the 60 s `staleTime` on the sender, the book and
 * the templates never held. These three hooks opt back in with
 * `refetchOnMount: true` (refetch only when stale), as useRecipe.ts does. The
 * global default stays as it is: that is a cross-page staleness decision.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mockGet = vi.hoisted(() => vi.fn());

vi.mock('../../../../services/api/client', () => ({
  apiClient: { get: mockGet, post: vi.fn() },
}));
vi.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { restaurantId: 'rest-1' }, activeRestaurantId: 'rest-1' }),
}));

import { useComposeData, useLetterSenderStanding } from './useComposeData';

// The same defaults App.tsx builds its QueryClient with.
const appClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { staleTime: 5_000, refetchOnWindowFocus: true, refetchOnMount: 'always', retry: 1 },
    },
  });
const wrap = (qc: QueryClient) => ({ children }: { children: React.ReactNode }) =>
  React.createElement(QueryClientProvider, { client: qc }, children);

const reads = (path: string) => mockGet.mock.calls.filter((c) => c[0] === path).length;

beforeEach(() => {
  mockGet.mockReset();
  mockGet.mockImplementation(async (path: string) => {
    if (path === '/communications/letters/sender') return { data: { sendOrAsk: { canRelease: true } } };
    if (path === '/communications/letters/book') return { data: { entries: [] } };
    if (path === '/communications/letters/templates') return { data: { templates: [] } };
    return { data: { queued: [], letters: [], insights: [], sentences: [] } };
  });
});

describe('Write a letter re-reads nothing that is under a minute old', () => {
  it('opening the composer after the page read the sender issues no second sender GET', async () => {
    const qc = appClient();
    const page = renderHook(() => useLetterSenderStanding(), { wrapper: wrap(qc) });
    await waitFor(() => expect(reads('/communications/letters/sender')).toBe(1));
    await waitFor(() => expect(page.result.current.checking).toBe(false));

    renderHook(() => useComposeData(), { wrapper: wrap(qc) });
    await waitFor(() => expect(reads('/communications/letters/book')).toBe(1));
    expect(reads('/communications/letters/sender')).toBe(1);
  });

  it('opening the composer a second time reads the sender, the book and the templates no more than the first', async () => {
    const qc = appClient();
    const first = renderHook(() => useComposeData(), { wrapper: wrap(qc) });
    await waitFor(() => expect(reads('/communications/letters/templates')).toBe(1));
    await waitFor(() => expect(first.result.current.templates).toBeDefined());
    first.unmount();

    renderHook(() => useComposeData(), { wrapper: wrap(qc) });
    await new Promise((r) => setTimeout(r, 50));
    expect(reads('/communications/letters/sender')).toBe(1);
    expect(reads('/communications/letters/book')).toBe(1);
    expect(reads('/communications/letters/templates')).toBe(1);
  });
});
