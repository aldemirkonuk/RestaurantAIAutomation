import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSettled } from './useSettled'

describe('useSettled', () => {
  afterEach(() => vi.useRealTimers())

  it('waits for the reads, then never goes back to waiting on a re-read', () => {
    const { result, rerender } = renderHook(({ a }) => useSettled(a), { initialProps: { a: false } })
    expect(result.current).toBe(false)
    rerender({ a: true })
    expect(result.current).toBe(true)
    rerender({ a: false })
    expect(result.current).toBe(true)
  })

  it('shows what has answered when one read hangs', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useSettled(false, 1000))
    act(() => void vi.advanceTimersByTime(1000))
    expect(result.current).toBe(true)
  })
})
