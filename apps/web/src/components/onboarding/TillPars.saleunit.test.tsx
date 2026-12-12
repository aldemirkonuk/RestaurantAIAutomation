/** r114 onboarding-r114-g5: a missing sale unit is answered on the line that says it is missing. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  getHistoryParProposals: vi.fn(),
  keepHistoryPars: vi.fn(),
  matchHistoryItems: vi.fn(),
  setSaleUnits: vi.fn(),
}))
vi.mock('../../services/api/posHub', () => ({
  getHistoryParProposals: h.getHistoryParProposals,
  keepHistoryPars: h.keepHistoryPars,
  matchHistoryItems: h.matchHistoryItems,
  setSaleUnits: h.setSaleUnits,
}))
vi.mock('../../services/api/inventory', () => ({ getInventory: vi.fn() }))

import { TillPars, unitWords } from './TillPars'

const unitLine = (over: Record<string, unknown> = {}) => ({
  name: 'Rioja',
  why: "Rioja carafe: the till item's sale unit is not set (a bottle or a glass)",
  reason: 'sale_unit' as const,
  mappingId: 'm-1',
  itemName: 'Rioja carafe',
  bottleMl: 750,
  pourMl: 125,
  ...over,
})
const read = (noFigure: unknown[]) => ({
  days: 30,
  firstDay: '2026-10-01',
  lastDay: '2026-11-29',
  said: 'A week of what you sold over 30 days.',
  proposals: [],
  unmapped: [],
  noFigure,
})

beforeEach(() => {
  vi.clearAllMocks()
  h.getHistoryParProposals.mockResolvedValue(read([unitLine()]))
  h.setSaleUnits.mockResolvedValue({ results: [{ mapping_id: 'm-1', ok: true }] })
})

describe('the sale unit is answered where /house says it is missing', () => {
  it('[REVERT-FAILS] offers 44 px bottle and glass buttons that name the ml', async () => {
    render(<TillPars houseId="h1" />)
    const bottle = await screen.findByRole('button', { name: 'Rioja carafe: A bottle, 750 ml' })
    const glass = screen.getByRole('button', { name: 'Rioja carafe: A glass, 125 ml' })
    for (const b of [bottle, glass]) expect(b.className).toMatch(/min-h-11 min-w-11/)
  })

  it('[REVERT-FAILS] a press writes the unit to that mapping, then reads the pars again', async () => {
    render(<TillPars houseId="h1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Rioja carafe: A glass, 125 ml' }))
    await waitFor(() => expect(h.setSaleUnits).toHaveBeenCalledWith([{ mapping_id: 'm-1', sale_unit: 'glass' }], 'h1'))
    await waitFor(() => expect(h.getHistoryParProposals).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('Rioja carafe sells by the glass.')).toBeInTheDocument()
  })

  it('[REVERT-FAILS] a good with no size says so, and never shows a 750 or 150 the par would not use', async () => {
    h.getHistoryParProposals.mockResolvedValue(read([unitLine({ bottleMl: null, pourMl: null })]))
    render(<TillPars houseId="h1" />)
    expect(await screen.findByRole('button', { name: 'Rioja carafe: A bottle (size not set on the good)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rioja carafe: A glass (pour not set on the good)' })).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/750|150/)
  })

  it('a refused answer says so and reads nothing again', async () => {
    h.setSaleUnits.mockResolvedValue({ results: [{ mapping_id: 'm-1', ok: false, error: 'no' }] })
    render(<TillPars houseId="h1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Rioja carafe: A bottle, 750 ml' }))
    expect(await screen.findByText('Rioja carafe could not be set just now. Try again.')).toBeInTheDocument()
    expect(h.getHistoryParProposals).toHaveBeenCalledTimes(1)
  })

  it('a line missing something other than the unit has no buttons', async () => {
    h.getHistoryParProposals.mockResolvedValue(
      read([{ name: 'Lager', why: 'Lager: it is counted in case, not bottles' }]),
    )
    render(<TillPars houseId="h1" />)
    await screen.findByText(/counted in case/)
    expect(screen.queryByRole('button', { name: /A bottle|A glass/ })).toBeNull()
  })

  it('unitWords names a real size and says when there is none', () => {
    expect(unitWords('bottle', 700)).toBe('A bottle, 700 ml')
    expect(unitWords('glass', 0)).toBe('A glass (pour not set on the good)')
  })
})
