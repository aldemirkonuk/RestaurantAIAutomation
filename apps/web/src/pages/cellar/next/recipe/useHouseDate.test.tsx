/**
 * r111 drinks-r111-5 (walk r110 S4): #2587 gave useHouseDate a `withTime` form and #2468 cut the day in the house's zone.
 * The union keeps both: the zone loop decides the day, and withTime adds the hour and minute in that same zone.
 */
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ zone: null as string | null }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: 'r1' }) }));
vi.mock('../../../../services/api/settings', () => ({
  settingsApi: {
    houseCurrency: async () => ({ readable: true, code: 'TRY' }),
    houseTimeZone: async () => ({ readable: true, zone: h.zone }),
  },
}));

import { useHouseDate } from './useHouseDate';

const mount = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return renderHook(() => useHouseDate(), { wrapper });
};

describe('useHouseDate: the house zone and the time form together', () => {
  it('writes the day, and with the time the hour and minute, in the house zone', async () => {
    h.zone = 'Europe/Istanbul';
    const { result } = mount();
    // 22:30 UTC on the 24th is 01:30 on the 25th in Istanbul (UTC+3), whatever the reader's zone.
    await waitFor(() => expect(result.current('2026-11-24T22:30:00Z')).toContain('25'));
    expect(result.current('2026-11-24T22:30:00Z')).not.toMatch(/\d:\d\d/);
    expect(result.current('2026-11-24T22:30:00Z', true)).toMatch(/25.*01:30/);
  });

  it('a zone this device cannot resolve still says the day (and the time), never nothing', async () => {
    h.zone = 'Not/AZone';
    const { result } = mount();
    await waitFor(() => expect(result.current('2026-11-24T12:00:00Z')).not.toBeNull());
    expect(result.current('2026-11-24T12:00:00Z', true)).toMatch(/\d\d:\d\d/);
    expect(result.current('not a date')).toBeNull();
  });
});
