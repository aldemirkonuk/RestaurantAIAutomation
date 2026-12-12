/**
 * r115 onboarding-r115-2 (DD-r114-21): a sheet just brought in can be taken
 * back, holding to confirm. Every part of the sheet is taken back; the goods
 * that stay are named with why, in the house's words.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { bulkCreateInventoryItems, takeBackGoodsImport, fetchProviders } = vi.hoisted(() => ({
  bulkCreateInventoryItems: vi.fn(),
  takeBackGoodsImport: vi.fn(),
  fetchProviders: vi.fn(),
}))

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { role: 'owner', restaurantId: 'house-1' } }) }))
vi.mock('../../components/brand/BrandMark', () => ({ BrandMark: () => <span>Mudavym</span> }))
vi.mock('../../services/api/inventory', () => ({ bulkCreateInventoryItems, takeBackGoodsImport }))
vi.mock('../../hooks/queries/useHouseCurrencyCode', () => ({ useHouseCurrencyCode: () => 'EUR' }))
vi.mock('../../services/api/providers', () => ({ fetchProviders }))
vi.mock('../../services/api/client', () => ({
  getActiveRestaurantId: () => 'house-1',
  getErrorStatus: (e: any) => e?.response?.status ?? null,
  getErrorMessage: (e: any) => e?.message ?? 'failed',
}))
vi.mock('../../services/api/vendors', () => ({
  addCustomProvider: vi.fn(),
  addProviderFromCatalogue: vi.fn(),
  matchVendorCatalogue: vi.fn().mockResolvedValue([]),
}))

import HouseSheet from '../HouseSheet'
import { keptWhy } from '../../components/onboarding/TakeBackSheet'

/** Every line created; the gateway names the sheet part `imp-<n>`. */
function answerCreated(withImport = true) {
  let part = 0
  bulkCreateInventoryItems.mockImplementation(async (req: any) => {
    part += 1
    return {
      created: req.items.length,
      stockAdded: 0,
      reactivated: 0,
      failed: 0,
      ...(withImport ? { importId: `imp-${part}` } : {}),
      results: req.items.map((l: any, index: number) => ({ index, status: 'created', wineName: l.wineDraft.name })),
    }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  fetchProviders.mockResolvedValue([])
  answerCreated()
})

async function bringIn(rows: string[]) {
  render(<MemoryRouter><HouseSheet /></MemoryRouter>)
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [new File([['Wine', ...rows].join('\n')], 'goods.csv', { type: 'text/csv' })] } })
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^Add ${rows.length} goods?$`) }))
  await screen.findByText(new RegExp(`${rows.length} goods? added to your list`))
}

/** HoldToApprove's keyboard path: press to arm, press again to confirm. */
function holdToTakeBack() {
  const button = screen.getByRole('button', { name: 'Hold to take back this sheet' })
  fireEvent.keyDown(button, { key: 'Enter' })
  fireEvent.keyDown(button, { key: 'Enter' })
}

describe('take back a sheet', () => {
  it('the sheet carries its file name, and the take-back names the sheet the gateway kept', async () => {
    takeBackGoodsImport.mockResolvedValue({ removed: [{ id: 'g1', name: 'Rioja' }, { id: 'g2', name: 'Cava' }], kept: [] })
    await bringIn(['Rioja', 'Cava'])
    expect(bulkCreateInventoryItems.mock.calls[0][0].fileName).toBe('goods.csv')
    expect(screen.getByText(/Wrong sheet\? You can take it back for 7 days/)).toBeInTheDocument()

    holdToTakeBack()
    await waitFor(() => expect(takeBackGoodsImport).toHaveBeenCalledWith('imp-1'))
    expect(await screen.findByText('2 goods were taken off your list.')).toBeInTheDocument()
  })

  it('names every good that stays, with why, in the house words', async () => {
    takeBackGoodsImport.mockResolvedValue({
      removed: [{ id: 'g1', name: 'Rioja' }],
      kept: [
        { id: 'g2', name: 'Cava', why: 'counted' },
        { id: 'g3', name: 'Txakoli', why: 'pos_item_mappings' },
        { id: 'g4', name: 'Barolo', why: 'some_future_table' },
      ],
    })
    await bringIn(['Rioja', 'Cava', 'Txakoli', 'Barolo'])
    holdToTakeBack()
    const kept = await screen.findByTestId('sheet-take-back-kept')
    expect(kept).toHaveTextContent(
      '3 goods stay: Cava (counted), Txakoli (linked to the till), Barolo (in use elsewhere in the house).',
    )
    expect(screen.getByText('1 good was taken off your list.')).toBeInTheDocument()
  })

  it('a sheet sent in parts is taken back part by part', async () => {
    takeBackGoodsImport.mockImplementation(async (id: string) => ({ removed: [{ id: `${id}-g`, name: id }], kept: [] }))
    // 201 rows go in more than one request (SHEET_CHUNK)
    await bringIn(Array.from({ length: 201 }, (_, i) => `Wine ${i + 1}`))
    expect(bulkCreateInventoryItems.mock.calls.length).toBeGreaterThan(1)
    holdToTakeBack()
    await waitFor(() => expect(takeBackGoodsImport).toHaveBeenCalledTimes(bulkCreateInventoryItems.mock.calls.length))
    expect(takeBackGoodsImport.mock.calls.map((c) => c[0])).toEqual(
      bulkCreateInventoryItems.mock.calls.map((_, i) => `imp-${i + 1}`),
    )
  })

  it('when nothing could be taken back it says so and seals nothing', async () => {
    takeBackGoodsImport.mockRejectedValue(new Error('down'))
    await bringIn(['Rioja'])
    holdToTakeBack()
    expect(await screen.findByText(/could not be taken back just now\. Nothing was removed/)).toBeInTheDocument()
    expect(screen.queryByText(/taken off your list/)).toBeNull()
  })

  it('a gateway that kept no sheet offers no take-back', async () => {
    answerCreated(false)
    await bringIn(['Rioja'])
    expect(screen.queryByTestId('sheet-take-back')).toBeNull()
  })

  it('keptWhy says the known reasons plainly', () => {
    expect(keptWhy('stock')).toBe('holds stock')
    expect(keptWhy('on the menu')).toBe('its price was set since')
    expect(keptWhy('recipe_lines')).toBe('in a recipe')
    expect(keptWhy('procurement_order_items')).toBe('on an order')
  })
})
