import type { ReactNode } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '../../lib/query-keys'
import { useApproveOrder } from './useOrderQueries'

const api = vi.hoisted(() => ({ approveOrder: vi.fn() }))
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: 'house-1' }) }))
vi.mock('../../services/api', () => ({ ordersApi: api }))

const key = queryKeys.orders.list('house-1')
let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
const status = () => client.getQueryData<{ status: string }[]>(key)?.[0].status

describe('an order reads approved only once the gateway has said so', () => {
  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(key, [{ id: 'o1', status: 'PENDING' }])
    api.approveOrder.mockReset()
  })

  it('stays pending while the answer is out, and turns on the yes', async () => {
    let yes: (v: unknown) => void = () => {}
    api.approveOrder.mockReturnValue(new Promise((r) => (yes = r)))
    const { result } = renderHook(() => useApproveOrder(), { wrapper })
    act(() => result.current.mutate({ orderId: 'o1', challenge: 'c' }))
    await waitFor(() => expect(api.approveOrder).toHaveBeenCalled())
    expect(status()).toBe('PENDING')
    await act(async () => yes({}))
    await waitFor(() => expect(status()).toBe('APPROVED'))
  })

  it('never reads approved when the gateway refuses', async () => {
    const seen: (string | undefined)[] = []
    client.getQueryCache().subscribe(() => seen.push(status()))
    api.approveOrder.mockRejectedValue(new Error('503'))
    const { result } = renderHook(() => useApproveOrder(), { wrapper })
    act(() => result.current.mutate({ orderId: 'o1', challenge: 'c' }))
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(status()).toBe('PENDING')
    expect(seen).not.toContain('APPROVED')
  })
})
