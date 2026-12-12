/** r114 onboarding-r114-g5: a till item is never linked without its size. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  getMatchProposals: vi.fn(),
  approveProposals: vi.fn(),
  rejectProposal: vi.fn(),
}))
vi.mock('../../services/api/posHub', () => ({
  getMatchProposals: h.getMatchProposals,
  approveProposals: h.approveProposals,
  rejectProposal: h.rejectProposal,
}))

import { TillLinkSheet } from './TillLinkSheet'

const proposal = (id: string, item_name: string) => ({
  id,
  source: 'history',
  external_item_id: `hist-item:${id}`,
  item_name,
  candidate_inventory_id: 'g1',
  candidate_master_wine_id: null,
  confidence: 0.9,
  match_method: 'trigram',
  status: 'pending',
  created_at: '2026-12-01T00:00:00Z',
})

const open = async () => {
  render(
    <TillLinkSheet
      houseId="h1"
      goods={[{ id: 'g1', wineName: 'Rioja' } as never]}
      onClose={() => undefined}
      onChanged={() => undefined}
    />,
  )
  const sheet = await screen.findByRole('dialog')
  await within(sheet).findByText('Rioja gl')
  return sheet
}

beforeEach(() => {
  vi.clearAllMocks()
  h.getMatchProposals.mockResolvedValue([proposal('p1', 'Rioja gl'), proposal('p2', 'Rioja btl')])
  h.approveProposals.mockResolvedValue({ requested: 1, approved: 1, failed: 0, results: [] })
})

describe('Link the ticked waits for a size on every ticked row', () => {
  it('[REVERT-FAILS] a ticked row with no size holds the press and says how many', async () => {
    const sheet = await open()
    fireEvent.click(within(sheet).getByRole('checkbox', { name: 'Link Rioja gl' }))
    const press = within(sheet).getByRole('button', { name: 'Link the ticked' })
    expect(press).toBeDisabled()
    expect(within(sheet).getByTestId('till-link-unsized')).toHaveTextContent('Pick bottle or glass for 1 ticked')
    fireEvent.click(press)
    expect(h.approveProposals).not.toHaveBeenCalled()
  })

  it('[REVERT-FAILS] counts only the ticked rows still without a size', async () => {
    const sheet = await open()
    fireEvent.click(within(sheet).getByRole('checkbox', { name: 'Link Rioja gl' }))
    fireEvent.click(within(sheet).getByRole('checkbox', { name: 'Link Rioja btl' }))
    expect(within(sheet).getByTestId('till-link-unsized')).toHaveTextContent('for 2 ticked')
    const rows = within(sheet).getAllByRole('listitem')
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'A glass' }))
    expect(within(sheet).getByTestId('till-link-unsized')).toHaveTextContent('for 1 ticked')
    expect(within(sheet).getByRole('button', { name: 'Link the ticked' })).toBeDisabled()
  })

  it('once every ticked row has its size, the link sends each unit and no volume', async () => {
    const sheet = await open()
    const rows = within(sheet).getAllByRole('listitem')
    fireEvent.click(within(sheet).getByRole('checkbox', { name: 'Link Rioja gl' }))
    fireEvent.click(within(sheet).getByRole('checkbox', { name: 'Link Rioja btl' }))
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'A glass' }))
    fireEvent.click(within(rows[1]).getByRole('button', { name: 'A bottle' }))
    expect(within(sheet).queryByTestId('till-link-unsized')).toBeNull()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Link the ticked' }))
    await waitFor(() =>
      expect(h.approveProposals).toHaveBeenCalledWith(
        [
          { proposal_id: 'p1', sale_unit: 'glass', sale_volume_ml: null },
          { proposal_id: 'p2', sale_unit: 'bottle', sale_volume_ml: null },
        ],
        'h1',
      ),
    )
  })

  it('a size picked on an unticked row does not count', async () => {
    const sheet = await open()
    const rows = within(sheet).getAllByRole('listitem')
    fireEvent.click(within(rows[1]).getByRole('button', { name: 'A bottle' }))
    expect(within(sheet).queryByTestId('till-link-unsized')).toBeNull()
    expect(within(sheet).getByRole('button', { name: 'Link the ticked' })).toBeDisabled()
  })
})
