/** r113 onboarding-5: the "Link them" sheet speaks the house's words and every control is 44 px. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  getHistoryParProposals: vi.fn(),
  keepHistoryPars: vi.fn(),
  matchHistoryItems: vi.fn(),
  getMatchProposals: vi.fn(),
  approveProposals: vi.fn(),
  rejectProposal: vi.fn(),
  getInventory: vi.fn(),
}))
vi.mock('../../services/api/posHub', () => ({
  getHistoryParProposals: h.getHistoryParProposals,
  keepHistoryPars: h.keepHistoryPars,
  matchHistoryItems: h.matchHistoryItems,
  getMatchProposals: h.getMatchProposals,
  approveProposals: h.approveProposals,
  rejectProposal: h.rejectProposal,
}))
vi.mock('../../services/api/inventory', () => ({ getInventory: h.getInventory }))

import { TillPars } from './TillPars'

const HEX = 'a'.repeat(64)
const read = {
  days: 30,
  firstDay: '2026-10-01',
  lastDay: '2026-11-29',
  said: 'A week of what you sold over 30 days.',
  proposals: [],
  unmapped: [{ itemName: 'Rioja gl', externalItemId: `hist-item:${HEX}` }],
  noFigure: [],
}
const proposal = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  source: 'history',
  external_item_id: `hist-item:${HEX}`,
  item_name: 'Rioja gl',
  candidate_inventory_id: 'g1',
  candidate_master_wine_id: null,
  confidence: 0.88,
  match_method: 'trigram',
  status: 'pending',
  created_at: '2026-12-01T00:00:00Z',
  ...over,
})

const open = async () => {
  render(<TillPars houseId="h1" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Link them' }))
  return screen.findByRole('dialog')
}

beforeEach(() => {
  vi.clearAllMocks()
  h.getHistoryParProposals.mockResolvedValue(read)
  h.matchHistoryItems.mockResolvedValue(undefined)
  h.getInventory.mockResolvedValue([{ id: 'g1', wineName: 'Rioja', bottleSizeMl: 750, pourSizeMl: 150 }])
  h.getMatchProposals.mockResolvedValue([proposal()])
  h.approveProposals.mockResolvedValue({ requested: 1, approved: 1, failed: 0, results: [{ proposal_id: 'p1', ok: true }] })
  h.rejectProposal.mockResolvedValue(undefined)
})

describe('Link them sheet', () => {
  it('names the till item beside the good, with no percent, no id, no method and no jargon', async () => {
    const sheet = await open()
    await within(sheet).findByText('Rioja gl')
    expect(sheet).toHaveTextContent('looks like Rioja')
    const text = sheet.textContent ?? ''
    expect(text).not.toMatch(/%/)
    expect(text).not.toMatch(/hist-item/)
    expect(text).not.toMatch(new RegExp(HEX))
    expect(text).not.toMatch(/trigram/i)
    expect(text).not.toMatch(/POS buttons|→|stock\b.*button/i)
    expect(h.getMatchProposals).toHaveBeenCalledWith('h1', 'pending')
  })

  it('every control is 44 px or more', async () => {
    const sheet = await open()
    await within(sheet).findByText('Rioja gl')
    for (const b of within(sheet).getAllByRole('button')) expect(b.className).toMatch(/min-h-11/)
    for (const c of within(sheet).getAllByRole('checkbox')) expect(c.closest('label')?.className).toMatch(/min-h-11 min-w-11/)
  })

  // r114 onboarding-r114-g5: a ticked row is linked only with its size
  // (TillLinkSheet.size.test.tsx); r113's "unanswered stays unanswered" left a
  // link that moved no stock and gave its good no par.
  it('links only the ticked item, with the size picked for it', async () => {
    const sheet = await open()
    await within(sheet).findByText('Rioja gl')
    fireEvent.click(within(sheet).getByRole('checkbox', { name: 'Link Rioja gl' }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'A bottle' }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Link the ticked' }))
    await waitFor(() =>
      expect(h.approveProposals).toHaveBeenCalledWith([{ proposal_id: 'p1', sale_unit: 'bottle', sale_volume_ml: null }], 'h1'),
    )
    expect(await within(sheet).findByText('1 linked.')).toBeInTheDocument()
  })

  it.each([
    ['A glass', 'glass'],
    ['A bottle', 'bottle'],
  ])('the unit the person chose travels with the link, never a guessed volume (%s)', async (name, unit) => {
    // The list's bottle and pour sizes are defaults, not confirmed facts: an
    // explicit ml would outrank the good's own size and confirmed pour.
    h.getInventory.mockResolvedValue([{ id: 'g1', wineName: 'Rioja', bottleSizeMl: null, pourSizeMl: null }])
    const sheet = await open()
    await within(sheet).findByText('Rioja gl')
    fireEvent.click(within(sheet).getByRole('button', { name }))
    fireEvent.click(within(sheet).getByRole('checkbox', { name: 'Link Rioja gl' }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Link the ticked' }))
    await waitFor(() =>
      expect(h.approveProposals).toHaveBeenCalledWith([{ proposal_id: 'p1', sale_unit: unit, sale_volume_ml: null }], 'h1'),
    )
    expect(sheet).not.toHaveTextContent(/\d+ ml/)
  })

  it('a failed read says it failed, not that nothing waits', async () => {
    h.getMatchProposals.mockRejectedValue(new Error('down'))
    const sheet = await open()
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('could not be read just now')
    expect(sheet).not.toHaveTextContent('No till items are waiting')
  })

  it('shows only the till history items, not the live catalog queue', async () => {
    h.getMatchProposals.mockResolvedValue([proposal(), proposal({ id: 'p2', source: 'simpos', item_name: 'Live button' })])
    const sheet = await open()
    await within(sheet).findByText('Rioja gl')
    expect(sheet).not.toHaveTextContent('Live button')
  })
})
