/**
 * "Will the house run tonight?" (onboarding-r114-g4): each line from a read, with the link to fix it;
 * a failed read says so and never ticks (ADR 0020); counts are the server's totals.
 */
import { render, screen, waitFor, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { getPosStatus, getUnresolvedLines } = vi.hoisted(() => ({ getPosStatus: vi.fn(), getUnresolvedLines: vi.fn() }))
vi.mock('../../services/api/posHub', () => ({ getPosStatus, getUnresolvedLines }))

import { HouseTonight } from './HouseTonight'

const NOW = Date.parse('2026-12-11T12:00:00Z')
const ago = (h: number) => new Date(NOW - h * 3600_000).toISOString()
const queue = (distinct_items: number, truncated = false) => ({ summary: { distinct_items, open_lines: 9999, truncated }, items: [] })
const status = (latest: string | null) => ({ sources: [{ source: 'simpos', latest }] })

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  getPosStatus.mockResolvedValue(status(ago(5)))
  getUnresolvedLines.mockResolvedValue(queue(0))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const page = () => render(<MemoryRouter><HouseTonight houseId="house-1" /></MemoryRouter>)
const lines = () => screen.getAllByRole('listitem').map((li) => li.textContent)

describe('HouseTonight', () => {
  it('ticks a till that sent a sale in the last 2 days and a queue that is empty', async () => {
    page()
    await waitFor(() => expect(lines()).toEqual(['✓The till sent a sale in the last 2 days.', '✓Every wine on the till moves stock.']))
    expect(getPosStatus).toHaveBeenCalledWith('house-1')
  })

  it('a till quiet for more than 2 days is not ticked and links to the till', async () => {
    getPosStatus.mockResolvedValue(status(ago(49)))
    page()
    const link = await screen.findByRole('link', { name: 'Look at the till' })
    expect(link).toHaveAttribute('href', '/connections#till')
    expect(screen.queryByText(/sent a sale in the last 2 days\./)).toBeNull()
    expect(lines()[0]).toMatch(/^○/)
  })

  it('the count is the server total, and "at least" when the server says it stopped counting', async () => {
    getUnresolvedLines.mockResolvedValue(queue(1234, true))
    page()
    expect(await screen.findByText(/At least 1234 till items move no stock\./)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Link them' })).toHaveAttribute('href', '/inventory')
  })

  it('one item says "1 till item moves"', async () => {
    getUnresolvedLines.mockResolvedValue(queue(1))
    page()
    expect(await screen.findByText(/^1 till item moves no stock\./)).toBeInTheDocument()
  })

  it('a failed read says "We could not check this just now." and shows no tick', async () => {
    getPosStatus.mockRejectedValue(new Error('x'))
    getUnresolvedLines.mockRejectedValue(new Error('x'))
    page()
    await waitFor(() => expect(screen.getAllByText('We could not check this just now.')).toHaveLength(2))
    expect(screen.queryByText('✓')).toBeNull()
  })

  it('a status the gateway marks unavailable is a failed read, not a quiet till', async () => {
    getPosStatus.mockResolvedValue({ unavailable: true, sources: null })
    page()
    await waitFor(() => expect(screen.getAllByText('We could not check this just now.').length).toBeGreaterThan(0))
    expect(screen.queryByText(/has sent no sale/)).toBeNull()
  })

  it('unavailable wins even when the gateway also sent sources', async () => {
    getPosStatus.mockResolvedValue({ unavailable: true, sources: [{ source: 'simpos', latest: ago(1) }] })
    page()
    await waitFor(() => expect(screen.getAllByText('We could not check this just now.').length).toBeGreaterThan(0))
    expect(screen.queryByText(/The till sent a sale/)).toBeNull()
  })

  it('a queue answer with no count is a failed read, never "Every wine on the till moves stock"', async () => {
    getUnresolvedLines.mockResolvedValue({ items: [] })
    page()
    await waitFor(() => expect(screen.getAllByText('We could not check this just now.')).toHaveLength(1))
    expect(screen.queryByText(/Every wine on the till moves stock/)).toBeNull()
  })

  it('a house with no till says so and does not tick the queue', async () => {
    getPosStatus.mockResolvedValue({ sources: [] })
    page()
    expect(await screen.findByRole('link', { name: 'Connect the till' })).toBeInTheDocument()
    expect(screen.queryByText(/Every wine on the till moves stock/)).toBeNull()
    expect(lines()).toHaveLength(1)
  })

  it('[REVERT-FAILS] a day uploaded by hand (csv_import) is not a till that sent a sale', async () => {
    getPosStatus.mockResolvedValue({ sources: [{ source: 'csv_import', latest: ago(5) }] })
    page()
    expect(await screen.findByText(/No sale from the till in the last 30 days\./)).toBeInTheDocument()
    expect(screen.queryByText(/The till sent a sale/)).toBeNull()
    expect(lines()).toHaveLength(1)
  })

  it('[REVERT-FAILS] a push source still ticks beside an upload; the empty queue speaks of wine only', async () => {
    getPosStatus.mockResolvedValue({
      sources: [
        { source: 'csv_import', latest: ago(1) },
        { source: 'simpos', latest: ago(60) },
      ],
    })
    page()
    await waitFor(() =>
      expect(lines()).toEqual(['○The till has sent no sale in the last 2 days. Look at the till', '✓Every wine on the till moves stock.']),
    )
  })

  it('[REVERT-FAILS] a sale dated in the future is not a sale in the last 2 days', async () => {
    getPosStatus.mockResolvedValue({ sources: [{ source: 'simpos', latest: new Date(NOW + 3 * 365 * 86400_000).toISOString() }] })
    page()
    expect(await screen.findByText(/The till has sent no sale in the last 2 days\./)).toBeInTheDocument()
    expect(screen.queryByText(/The till sent a sale/)).toBeNull()
  })
})
