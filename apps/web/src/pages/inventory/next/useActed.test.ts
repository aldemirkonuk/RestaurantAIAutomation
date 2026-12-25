import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useActed } from './useActed';

describe('useActed', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const run = () => renderHook(({ busy, went }) => useActed(busy, went), { initialProps: { busy: false, went: false } });

  it('ticks once the write answered, then rests', () => {
    const { result, rerender } = run();
    expect(result.current).toBe('idle');
    rerender({ busy: true, went: false });
    expect(result.current).toBe('busy');
    rerender({ busy: false, went: true });
    expect(result.current).toBe('done');
    act(() => void vi.advanceTimersByTime(1600));
    expect(result.current).toBe('idle');
  });

  it('a write that was refused is never a tick, and stays refused until the next try', () => {
    const { result, rerender } = run();
    rerender({ busy: true, went: false });
    rerender({ busy: false, went: false });
    expect(result.current).toBe('failed');
    act(() => void vi.advanceTimersByTime(5000));
    expect(result.current).toBe('failed');
    rerender({ busy: true, went: false });
    expect(result.current).toBe('busy');
  });

  it('claims nothing for a write that was over before it was drawn', () => {
    expect(renderHook(() => useActed(false, true)).result.current).toBe('idle');
  });
});
