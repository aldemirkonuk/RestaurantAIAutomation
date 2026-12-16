/**
 * "Will the house run tonight?" (onboarding-r114-g4): each line from a read, with the link to fix it;
 * a failed read says so and never ticks (ADR 0020); counts are the server's totals.
 */
import { render, screen, waitFor, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { getPosStatus, getUnresolvedLines, getHouseReadiness } = vi.hoisted(() => ({
  getPosStatus: vi.fn(),
  getUnresolvedLines: vi.fn(),
  getHouseReadiness: vi.fn(),
}))
vi.mock('../../services/api/posHub', () => ({ getPosStatus, getUnresolvedLines, getHouseReadiness }))

import { HouseTonight } from './HouseTonight'

const NOW = Date.parse('2026-12-11T12:00:00Z')
const ago = (h: number) => new Date(NOW - h * 3600_000).toISOString()
const queue = (distinct_items: number, truncated = false) => ({ summary: { distinct_items, open_lines: 9999, truncated }, items: [] })
const ready = (over: Record<string, number> = {}) => ({ goodsWithoutPar: 0, vendorsWithoutEmail: 0, goodsOnThoseVendors: 0, ...over })
const status = (latest: string | null) => ({ sources: [{ source: 'simpos', latest }] })

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  getPosStatus.mockResolvedValue(status(ago(5)))
  getUnresolvedLines.mockResolvedValue(queue(0))
  getHouseReadiness.mockResolvedValue(ready())
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const page = () => render(<MemoryRouter><HouseTonight houseId="house-1" /></MemoryRouter>)
const everyLine = () => screen.getAllByRole('listitem').map((li) => li.textContent)
// The first two lines are the till's; the pars and emails lines are tested on their own below.
const lines = () => everyLine().slice(0, 2)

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

describe('HouseTonight lines 3 and 4 (r115 onb-7)', () => {
  it('[REVERT-FAILS] ticks every good has a par and every vendor has an email when the server counts none', async () => {
    page()
    await waitFor(() => expect(everyLine().slice(2)).toEqual(['✓Every good has a par.', '✓Every vendor your goods come from has an email.']))
    expect(getHouseReadiness).toHaveBeenCalledWith('house-1')
  })

  it('[REVERT-FAILS] says how many goods have no par and links to Inventory; the count is the server total', async () => {
    getHouseReadiness.mockResolvedValue(ready({ goodsWithoutPar: 17 }))
    page()
    await screen.findByText(/17 goods have no par/)
    expect(screen.getByRole('link', { name: 'Set the pars' })).toHaveAttribute('href', '/inventory')
    expect(everyLine()[2]).toMatch(/^○/)
  })

  it('[REVERT-FAILS] says how many vendors have no email, with the goods behind them, and links to Vendors', async () => {
    getHouseReadiness.mockResolvedValue(ready({ vendorsWithoutEmail: 2, goodsOnThoseVendors: 5 }))
    page()
    await screen.findByText(/2 vendors have no email, so an order to them cannot be sent \(5 goods\)\./)
    expect(screen.getByRole('link', { name: 'Add the emails' })).toHaveAttribute('href', '/vendors')
  })

  it('says it in the singular for one', async () => {
    getHouseReadiness.mockResolvedValue(ready({ goodsWithoutPar: 1, vendorsWithoutEmail: 1, goodsOnThoseVendors: 1 }))
    page()
    await screen.findByText(/1 good has no par, so it is never called low\./)
    expect(screen.getByText(/1 vendor has no email, so an order to it cannot be sent \(1 good\)\./)).toBeTruthy()
  })

  it('a failed read says it could not check, on both lines, and ticks neither', async () => {
    getHouseReadiness.mockRejectedValue(new Error('503'))
    page()
    await waitFor(() => expect(everyLine().slice(2)).toEqual(['–We could not check this just now.', '–We could not check this just now.']))
  })

  it('an answer that is not counts is a failed read, never a tick', async () => {
    getHouseReadiness.mockResolvedValue({ goodsWithoutPar: null, vendorsWithoutEmail: 'x' })
    page()
    await waitFor(() => expect(everyLine().slice(2)).toEqual(['–We could not check this just now.', '–We could not check this just now.']))
  })

  it('a house with no till still sees them', async () => {
    getPosStatus.mockResolvedValue({ sources: [] })
    getHouseReadiness.mockResolvedValue(ready({ goodsWithoutPar: 3 }))
    page()
    await screen.findByText(/3 goods have no par/)
  })
})
