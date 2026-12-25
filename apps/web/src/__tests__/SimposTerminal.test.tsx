/**
 * The test till: an act answers where it was pressed, and a read that failed
 * is never drawn as an empty check, menu or log.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

const api = vi.hoisted(() => ({
  seedCatalog: vi.fn(),
  listCatalog: vi.fn(),
  getOrCreateOpenCheck: vi.fn(),
  listTables: vi.fn(),
  getVenue: vi.fn(),
  closeCheck: vi.fn(),
  listOrders: vi.fn(),
}))
vi.mock('../services/api/simpos', () => ({ simposApi: api }))
vi.mock('../services/api/documents', () => ({ documentsApi: { list: vi.fn() }, dashNull: (v: unknown) => v ?? '—' }))

import { SimposTerminalPage } from '../pages/simpos/SimposTerminalPage'
import { SimposOrderLogPage } from '../pages/simpos/SimposOrderLogPage'

function mount(page: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/simpos/r1']}>
        <Routes>
          <Route path="/simpos/:restaurantId" element={page} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const line = { id: 'l1', item_name_snapshot: 'House red', status: 'active', qty: 1, unit_price_snapshot: 20, added_at: '2026-12-01T18:00:00Z' }

beforeEach(() => {
  api.seedCatalog.mockResolvedValue({})
  api.listCatalog.mockResolvedValue([])
  api.listTables.mockResolvedValue([])
  api.getVenue.mockResolvedValue({ currency: 'TRY', timezone: 'Europe/Istanbul' })
  api.getOrCreateOpenCheck.mockResolvedValue({ id: 'c1', covers: null, server_name: null, lossTotal: 0, lines: [line] })
})

describe('SimPOS terminal', () => {
  it('ticks an order only after the server closed it and the webhook went out', async () => {
    let answer: (v: unknown) => void = () => undefined
    api.closeCheck.mockReturnValue(new Promise((r) => (answer = r)))
    mount(<SimposTerminalPage />)
    await screen.findByText('House red')
    const order = screen.getByText('Order').closest('button')!
    fireEvent.click(order)
    expect(order).toHaveAttribute('data-state', 'busy')
    answer({ webhook: { ok: true } })
    await waitFor(() => expect(order).toHaveAttribute('data-state', 'done'))
  })

  it('an order whose webhook failed is refused, with the reason', async () => {
    api.closeCheck.mockResolvedValue({ webhook: { ok: false, error: 'signature refused' } })
    mount(<SimposTerminalPage />)
    await screen.findByText('House red')
    const order = screen.getByText('Order').closest('button')!
    fireEvent.click(order)
    await waitFor(() => expect(order).toHaveAttribute('data-state', 'failed'))
    expect(screen.getByText('signature refused')).toBeInTheDocument()
  })

  it('an unread check, menu or log is said to be unknown, never empty', async () => {
    api.getOrCreateOpenCheck.mockRejectedValue(new Error('down'))
    api.listCatalog.mockRejectedValue(new Error('down'))
    mount(<SimposTerminalPage />)
    expect(await screen.findByText(/open check could not be read/)).toBeInTheDocument()
    expect(await screen.findByText(/menu could not be read/)).toBeInTheDocument()
    expect(screen.queryByText(/No items/)).toBeNull()
  })

  it('an unread order log is not "no checks yet"', async () => {
    api.listOrders.mockRejectedValue(new Error('down'))
    mount(<SimposOrderLogPage />)
    expect(await screen.findByText(/checks could not be read/)).toBeInTheDocument()
    expect(screen.queryByText(/No checks yet/)).toBeNull()
  })
})
