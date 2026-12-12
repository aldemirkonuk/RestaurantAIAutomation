/** r112 onboarding g1: after the import, the till's sales offer each good a par; nothing is written without a tick. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { firstOrderLines, toCountGood, type CountGood } from '../../lib/firstCount'

const h = vi.hoisted(() => ({
  importTillHistory: vi.fn(),
  getHistoryParProposals: vi.fn(),
  keepHistoryPars: vi.fn(),
  matchHistoryItems: vi.fn(),
  getInventory: vi.fn(),
}))
vi.mock('../../services/api/posHub', () => ({
  importTillHistory: h.importTillHistory,
  getHistoryParProposals: h.getHistoryParProposals,
  keepHistoryPars: h.keepHistoryPars,
  matchHistoryItems: h.matchHistoryItems,
}))
vi.mock('../../services/api/inventory', () => ({ getInventory: h.getInventory }))

import { TillHistory } from './TillHistory'

const answer = (over: Record<string, unknown> = {}) => ({
  daysRead: 30,
  salesSaved: 60,
  rowsRead: 60,
  refused: [],
  refusedCount: 0,
  netDropped: false,
  stockMoved: false,
  fileRefused: null,
  errors: [],
  ...over,
})
const proposals = (over: Record<string, unknown> = {}) => ({
  days: 30,
  firstDay: '2026-10-01',
  lastDay: '2026-11-29',
  said: 'A week of what you sold over 30 days.',
  proposals: [
    { inventoryId: 'g1', name: 'Rioja', soldPerWeek: 14, proposedPar: 14, currentPar: 3, tillNames: ['Rioja'] },
    { inventoryId: 'g2', name: 'Txakoli', soldPerWeek: 2.3, proposedPar: 3, currentPar: null, tillNames: ['Txakoli gl'] },
  ],
  unmapped: [],
  noFigure: [],
  ...over,
})

const importNow = async () => {
  render(<TillHistory houseId="h1" />)
  fireEvent.change(screen.getByLabelText("Your till's item sales export"), {
    target: { files: [new File(['Date,Item,Qty\n'], 'x.csv', { type: 'text/csv' })] },
  })
  // the mount read, then the read that follows the import
  await waitFor(() => expect(h.getHistoryParProposals).toHaveBeenCalledTimes(2))
  await screen.findByTestId('house-till-pars')
}

beforeEach(() => {
  vi.clearAllMocks()
  h.importTillHistory.mockResolvedValue(answer())
  h.getHistoryParProposals.mockResolvedValue(proposals())
  h.keepHistoryPars.mockResolvedValue({ kept: 1, failed: [] })
  h.matchHistoryItems.mockResolvedValue(undefined)
  h.getInventory.mockResolvedValue([{ id: 'g1', wineName: 'Rioja' }])
})

describe("/house: the till's 90 days propose pars", () => {
  it('after the import, lists each good with sold per week, proposed par and par now, for this house', async () => {
    await importNow()
    expect(h.getHistoryParProposals).toHaveBeenCalledWith('h1')
    expect(screen.getByText('A week of what you sold over 30 days.')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Keep a par of 14 for Rioja' })).not.toBeChecked()
    expect(screen.getByText('2.3')).toBeInTheDocument()
    expect(screen.getByText('none')).toBeInTheDocument()
  })

  it('writes nothing without a tick, then keeps only the ticked par', async () => {
    await importNow()
    const keep = screen.getByRole('button', { name: 'Keep these' })
    expect(keep).toBeDisabled()
    fireEvent.click(keep)
    expect(h.keepHistoryPars).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Keep a par of 3 for Txakoli' }))
    fireEvent.click(keep)
    await waitFor(() => expect(h.keepHistoryPars).toHaveBeenCalledWith('h1', [{ inventoryId: 'g2', par: 3 }]))
    expect(await screen.findByText('1 par kept.')).toBeInTheDocument()
  })

  it('says why a good has no par instead of guessing one', async () => {
    h.getHistoryParProposals.mockResolvedValue(
      proposals({ proposals: [], noFigure: [{ name: 'Rioja', why: "Rioja carafe: the till item's sale unit is not set (a bottle or a glass)" }] }),
    )
    await importNow()
    expect(screen.getByTestId('house-till-pars-nofigure')).toHaveTextContent('sale unit is not set')
    expect(screen.queryByRole('button', { name: 'Keep these' })).toBeNull()
  })

  it('too few days says so and offers nothing to keep', async () => {
    h.getHistoryParProposals.mockResolvedValue(proposals({ days: 9, said: '9 days of sales is too few to propose a par; 14 are needed.', proposals: [] }))
    await importNow()
    expect(screen.getByText(/too few to propose a par/)).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

})

describe('/house after a reload: the till already read is not forgotten', () => {
  it('reads the days from the server on mount and offers the pars without a new upload', async () => {
    render(<TillHistory houseId="h1" />)
    expect(await screen.findByTestId('house-till-pars')).toBeInTheDocument()
    expect(h.getHistoryParProposals).toHaveBeenCalledWith('h1')
    expect(h.importTillHistory).not.toHaveBeenCalled()
    expect(screen.getByText('30 days read; stock was not moved.')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Keep a par of 14 for Rioja' })).toBeInTheDocument()
  })

  it('a till with no days read draws nothing extra', async () => {
    h.getHistoryParProposals.mockResolvedValue(proposals({ days: 0, said: 'No days read.', proposals: [] }))
    render(<TillHistory houseId="h1" />)
    await waitFor(() => expect(h.getHistoryParProposals).toHaveBeenCalled())
    expect(screen.queryByTestId('house-till-pars')).toBeNull()
  })

  it('a failed read says it could not be read, not that nothing is held', async () => {
    h.getHistoryParProposals.mockRejectedValue(new Error('down'))
    render(<TillHistory houseId="h1" />)
    expect(await screen.findByTestId('house-till-held-failed')).toHaveTextContent('could not be read just now')
  })
})

describe('a kept par is chosen, even at a default value', () => {
  const good = (row: Record<string, unknown>): CountGood => toCountGood({ id: 'g1', wine_name: 'Rioja', uom: 'bottle', threshold_min: 3, ...row })!

  it('a stated par of 3 drafts an order while the house has not confirmed its pars', () => {
    const stated = good({ par_stated_at: '2026-12-03T10:00:00Z' })
    expect(firstOrderLines([stated], { g1: 1 }, null, false)).toEqual([
      { goodId: 'g1', name: 'Rioja', qty: 2, providerId: null },
    ])
  })

  it('an unstated par of 3 is still a default the house never chose', () => {
    expect(firstOrderLines([good({})], { g1: 1 }, null, false)).toEqual([])
  })
})

describe('r114 W6: the shelf is not said to be uncounted once it is counted', () => {
  const ask = () => render(<TillHistory houseId="h1" />)

  it('says the shelf has not been counted while no good has a count', async () => {
    h.getInventory.mockResolvedValue([{ id: 'g1', wineName: 'Rioja', lastCountedAt: null }])
    ask()
    expect(await screen.findByText(/the shelf has not been counted yet/)).toBeInTheDocument()
  })

  it('drops that clause once a good has been counted', async () => {
    h.getInventory.mockResolvedValue([{ id: 'g1', wineName: 'Rioja', lastCountedAt: '2026-12-01T10:00:00Z' }])
    ask()
    expect(await screen.findByText('Sales are kept by day and item. Stock is not moved.')).toBeInTheDocument()
    expect(screen.queryByText(/has not been counted yet/)).toBeNull()
  })

  it('claims neither way when the goods could not be read', async () => {
    h.getInventory.mockRejectedValue(new Error('down'))
    ask()
    expect(await screen.findByText('Sales are kept by day and item. Stock is not moved.')).toBeInTheDocument()
    expect(screen.queryByText(/has not been counted yet/)).toBeNull()
  })
})

