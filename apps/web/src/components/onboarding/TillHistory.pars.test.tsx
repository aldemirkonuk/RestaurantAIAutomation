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
  panel: vi.fn(),
}))
vi.mock('../../services/api/posHub', () => ({
  importTillHistory: h.importTillHistory,
  getHistoryParProposals: h.getHistoryParProposals,
  keepHistoryPars: h.keepHistoryPars,
  matchHistoryItems: h.matchHistoryItems,
}))
vi.mock('../../services/api/inventory', () => ({ getInventory: h.getInventory }))
vi.mock('../inventory/PosMappingPanel', () => ({
  PosMappingPanel: (props: { restaurantId?: string; inventory: unknown[] }) => {
    h.panel(props)
    return <div data-testid="mapping-panel" />
  },
}))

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

  it('unlinked till items open the mapping panel after queueing them, for this house', async () => {
    h.getHistoryParProposals.mockResolvedValue(proposals({ unmapped: [{ itemName: 'Mystery', externalItemId: 'hist-item:x' }] }))
    await importNow()
    fireEvent.click(screen.getByRole('button', { name: 'Link them' }))
    expect(await screen.findByTestId('mapping-panel')).toBeInTheDocument()
    expect(h.matchHistoryItems).toHaveBeenCalledWith('h1')
    expect(h.panel).toHaveBeenCalledWith(expect.objectContaining({ restaurantId: 'h1', inventory: [{ id: 'g1', wineName: 'Rioja' }] }))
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

describe('the till note and the count', () => {
  it('says the shelf is uncounted only when no good has been counted', () => {
    const { rerender } = render(<TillHistory houseId="h1" counted={false} />)
    expect(screen.getByText(/the shelf has not been counted yet/)).toBeTruthy()
    rerender(<TillHistory houseId="h1" counted={true} />)
    expect(screen.queryByText(/has not been counted yet/)).toBeNull()
    expect(screen.getByText(/Stock is not moved\./)).toBeTruthy()
    rerender(<TillHistory houseId="h1" counted={null} />)
    expect(screen.queryByText(/has not been counted yet/)).toBeNull()
  })
})
