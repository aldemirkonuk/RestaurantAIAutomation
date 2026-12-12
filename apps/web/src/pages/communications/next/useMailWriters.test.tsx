/**
 * The hooks behind "is writing a reply" (r114 mail-gap g3, web r115): the read
 * repeats every 15 s while the thread shows, and the composer's beat is sent on
 * typing at most once per 20 s, names the thread only, and ends with a DELETE.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ apiClient: api }));
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'manager', restaurantId: 'r1' }, activeRestaurantId: 'r1' }),
}));

import { BEAT_EVERY_MS, WRITERS_EVERY_MS, useThreadWriters, useWritingBeat } from './useMailWriters';

const wrap = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.get.mockReset().mockResolvedValue({ data: { writers: [] } });
  api.post.mockReset().mockResolvedValue({ data: {} });
  api.delete.mockReset().mockResolvedValue({ data: {} });
});
afterEach(() => vi.useRealTimers());

describe('useThreadWriters', () => {
  it('asks again every 15 s while the thread shows', async () => {
    expect(WRITERS_EVERY_MS).toBe(15_000);
    renderHook(() => useThreadWriters('gm:t1', 'vendor:p1', true), { wrapper: wrap() });
    await vi.waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    await vi.waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(api.get).toHaveBeenLastCalledWith('/mail/thread/writing', { params: { key: 'gm:t1', with: 'vendor:p1' } });
  });

  it('asks nothing when the thread is not shown, or names no person', async () => {
    renderHook(() => useThreadWriters('gm:t1', 'vendor:p1', false), { wrapper: wrap() });
    renderHook(() => useThreadWriters('gm:t1', null, true), { wrapper: wrap() });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    expect(api.get).not.toHaveBeenCalled();
  });

  it('a failed read is null, not an empty list', async () => {
    api.get.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => useThreadWriters('gm:t1', 'vendor:p1', true), { wrapper: wrap() });
    await vi.waitFor(() => expect(result.current).toBeNull());
  });
});

describe('useWritingBeat', () => {
  const target = { threadKey: 'gm:t1', personKey: 'vendor:p1' };

  it('beats on the first keystroke, not again inside 20 s, again after; the beat carries no words', async () => {
    expect(BEAT_EVERY_MS).toBe(20_000);
    const { result } = renderHook(() => useWritingBeat(target));
    act(() => result.current());
    act(() => result.current());
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/mail/thread/writing', { key: 'gm:t1', with: 'vendor:p1' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(19_000);
    });
    act(() => result.current());
    expect(api.post).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_500);
    });
    act(() => result.current());
    expect(api.post).toHaveBeenCalledTimes(2);
  });

  it('closing a composer that beat sends the DELETE for its thread', () => {
    const { result, unmount } = renderHook(() => useWritingBeat(target));
    act(() => result.current());
    unmount();
    expect(api.delete).toHaveBeenCalledWith('/mail/thread/writing', { params: { key: 'gm:t1', with: 'vendor:p1' } });
  });

  it('a composer never typed in sends nothing, open or closed', () => {
    const { unmount } = renderHook(() => useWritingBeat(target));
    unmount();
    expect(api.post).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
  });

  it('no thread (a new letter, not a reply): typing sends nothing', () => {
    const { result } = renderHook(() => useWritingBeat(null));
    act(() => result.current());
    expect(api.post).not.toHaveBeenCalled();
  });
});
