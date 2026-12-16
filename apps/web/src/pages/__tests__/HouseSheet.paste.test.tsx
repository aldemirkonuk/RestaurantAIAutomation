/** onboarding-r113-g3: /house/sheet takes pasted cells through the same preview and createOnly write. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { bulkCreateInventoryItems, fetchProviders } = vi.hoisted(() => ({
  bulkCreateInventoryItems: vi.fn(),
  fetchProviders: vi.fn(),
}))

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { role: 'owner', restaurantId: 'house-1' } }) }))
vi.mock('../../components/brand/BrandMark', () => ({ BrandMark: () => <span>Mudavym</span> }))
vi.mock('../../services/api/inventory', () => ({ bulkCreateInventoryItems, fetchRecentSheets: async () => [] }))
vi.mock('../../hooks/queries/useHouseCurrencyCode', () => ({ useHouseCurrencyCode: () => 'EUR' }))
vi.mock('../../services/api/providers', () => ({ fetchProviders }))
vi.mock('../../services/api/client', () => ({
  getActiveRestaurantId: () => 'house-1',
  getErrorStatus: (e: any) => e?.response?.status ?? null,
  isUnconfirmedWrite: () => false,
}))

import HouseSheet from '../HouseSheet'

beforeEach(() => {
  vi.clearAllMocks()
  fetchProviders.mockResolvedValue([])
  bulkCreateInventoryItems.mockImplementation(async (req: any) => ({
    created: 0,
    stockAdded: 0,
    reactivated: 0,
    failed: 0,
    results: req.items.map((l: any, index: number) => ({ index, status: 'created', wineName: l.wineDraft.name })),
  }))
})

const page = () => render(<MemoryRouter><HouseSheet /></MemoryRouter>)
const paste = (text: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: /paste the cells/i }), { target: { value: text } })

const CELLS = ['Wine\tSize\tPar\tCost', 'Chianti\t750 ml\t6\t12,50 EUR', 'Rioja\t75 cl\t4\t$9.00', '\t\t\t'].join('\n')

describe('HouseSheet paste', () => {
  it('previews pasted cells and writes them create-only through the CSV path', async () => {
    page()
    paste(CELLS)
    expect(await screen.findByTestId('sheet-count')).toHaveTextContent('2 goods to add, from 2 rows.')
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 goods' }))
    await waitFor(() => expect(bulkCreateInventoryItems).toHaveBeenCalledTimes(1))
    const req = bulkCreateInventoryItems.mock.calls[0][0]
    expect(req.createOnly).toBe(true)
    expect(req.source).toBe('sheet')
    expect(req.items.map((l: any) => l.wineDraft.name)).toEqual(['Chianti', 'Rioja'])
  })

  it('a one-column paste is refused: copy the header row too', async () => {
    page()
    paste('Chianti\nRioja')
    expect(await screen.findByRole('alert')).toHaveTextContent('copy the header row too')
    expect(screen.queryByTestId('sheet-count')).toBeNull()
  })

  it('the spreadsheet-file refusal points at pasting', async () => {
    page()
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'list.xlsx')] } })
    expect(await screen.findByRole('alert')).toHaveTextContent('copy the cells and paste them below')
  })
})
