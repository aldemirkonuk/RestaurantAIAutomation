/** r111 drinks-r111-g3: useHouseDateForm says whether the house's zone is being read, read, or could not be read. */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const h = vi.hoisted(() => ({ zone: vi.fn(), currency: vi.fn() }));
vi.mock('../../../../services/api/settings', () => ({ settingsApi: { houseTimeZone: h.zone, houseCurrency: h.currency } }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: '11111111-1111-4111-8111-111111111111' }) }));

import { useHouseDateForm } from './useHouseDate';

const wrap = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
);

beforeEach(() => {
  h.zone.mockReset();
  h.currency.mockReset().mockResolvedValue({ readable: true, code: 'TRY' });
});

describe('useHouseDateForm zoneState', () => {
  it('is reading until the zone answers, then read with the zone', async () => {
    h.zone.mockResolvedValue({ readable: true, zone: 'Europe/Istanbul' });
    const { result } = renderHook(() => useHouseDateForm(), { wrapper: wrap });
    expect(result.current.zoneState).toBe('reading');
    await waitFor(() => expect(result.current.zoneState).toBe('read'));
    expect(result.current.timeZone).toBe('Europe/Istanbul');
  });

  it('a house that states no zone is read: the reader\'s own day, as documented', async () => {
    h.zone.mockResolvedValue({ readable: true, zone: null });
    const { result } = renderHook(() => useHouseDateForm(), { wrapper: wrap });
    await waitFor(() => expect(result.current.zoneState).toBe('read'));
    expect(result.current.timeZone).toBeUndefined();
  });

  it('a failed read, or a row that could not be read, is unread', async () => {
    h.zone.mockRejectedValue(new Error('boom'));
    const failed = renderHook(() => useHouseDateForm(), { wrapper: wrap });
    await waitFor(() => expect(failed.result.current.zoneState).toBe('unread'));
    h.zone.mockReset().mockResolvedValue({ readable: false, zone: null });
    const unreadable = renderHook(() => useHouseDateForm(), { wrapper: wrap });
    await waitFor(() => expect(unreadable.result.current.zoneState).toBe('unread'));
  });
});
