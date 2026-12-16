/**
 * r115 onboarding-r115-2 (DD-r114-21): a sheet just brought in can be taken
 * back, holding to confirm. Every part of the sheet is taken back; the goods
 * that stay are named with why, in the house's words.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { bulkCreateInventoryItems, takeBackGoodsImport, fetchRecentSheets, fetchProviders } = vi.hoisted(() => ({
  fetchRecentSheets: vi.fn(),
  bulkCreateInventoryItems: vi.fn(),
  takeBackGoodsImport: vi.fn(),
  fetchProviders: vi.fn(),
}))

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { role: 'owner', restaurantId: 'house-1' } }) }))
vi.mock('../../components/brand/BrandMark', () => ({ BrandMark: () => <span>Mudavym</span> }))
vi.mock('../../services/api/inventory', () => ({ bulkCreateInventoryItems, takeBackGoodsImport, fetchRecentSheets }))
vi.mock('../../hooks/queries/useHouseCurrencyCode', () => ({ useHouseCurrencyCode: () => 'EUR' }))
vi.mock('../../services/api/providers', () => ({ fetchProviders }))
vi.mock('../../services/api/client', () => ({
  getActiveRestaurantId: () => 'house-1',
  getErrorStatus: (e: any) => e?.response?.status ?? null,
  getErrorMessage: (e: any) => e?.message ?? 'failed',
  isUnconfirmedWrite: (e: any) => (e?.response?.status ?? 500) >= 500,
}))
vi.mock('../../services/api/vendors', () => ({
  addCustomProvider: vi.fn(async ({ name }: { name: string }) => ({ id: `v-${name}`, name })),
  addProviderFromCatalogue: vi.fn(),
  matchVendorCatalogue: vi.fn().mockResolvedValue([]),
}))

import HouseSheet from '../HouseSheet'
import { addCustomProvider } from '../../services/api/vendors'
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
  fetchRecentSheets.mockResolvedValue([])
  answerCreated()
})

const refusal = (status: number, message: string) => Object.assign(new Error(message), { response: { status } })
const TWICE = 'This sheet was already taken back. A sheet can be taken back once only.'

async function bringIn(rows: string[]) {
  render(<MemoryRouter><HouseSheet /></MemoryRouter>)
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [new File([['Wine', ...rows].join('\n')], 'goods.csv', { type: 'text/csv' })] } })
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^Add ${rows.length} goods?$`) }))
  await screen.findByText(new RegExp(`${rows.length} goods? added to your list`))
}

const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString()
const sheet = (over: Record<string, unknown>) => ({
  id: 'imp', fileName: 'goods.csv', createdAt: at(0), goods: 1, names: ['Rioja'], takenBackAt: null, removed: 0, open: true, ...over,
})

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

  it('a lost answer after the sheet went: the list says it went, and how much', async () => {
    takeBackGoodsImport.mockRejectedValueOnce(new Error('Network Error'))
    await bringIn(['Rioja', 'Cava', 'Barolo'])
    fetchRecentSheets.mockResolvedValue([sheet({ id: 'imp-1', goods: 1, removed: 2, takenBackAt: at(0), open: false })])
    holdToTakeBack()
    expect(await screen.findByText('2 goods were taken off your list.')).toBeInTheDocument()
    expect(screen.getByTestId('sheet-take-back-unnamed')).toHaveTextContent('1 good of it was in use and stays on your list.')
    expect(screen.queryByText(/could not tell|has not been taken back/)).toBeNull()
    expect(takeBackGoodsImport).toHaveBeenCalledTimes(1)
  })

  it('a lost answer when nothing went: it says so, with the reason, and holding again takes it', async () => {
    const why = 'The sheet could not be taken back just now. Nothing was removed. Try again.'
    takeBackGoodsImport
      .mockRejectedValueOnce(refusal(503, why))
      .mockResolvedValue({ removed: [{ id: 'g1', name: 'Rioja' }], kept: [] })
    await bringIn(['Rioja'])
    fetchRecentSheets.mockResolvedValue([sheet({ id: 'imp-1' })])
    holdToTakeBack()
    expect(await screen.findByText(`So far the sheet has not been taken back. ${why} Hold again to take it back.`)).toBeInTheDocument()
    holdToTakeBack()
    expect(await screen.findByText('1 good was taken off your list.')).toBeInTheDocument()
    expect(screen.queryByText(/has not been taken back/)).toBeNull()
  })

  it('goods that came in after the sheet went are named as such, and holding again takes them', async () => {
    takeBackGoodsImport
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockResolvedValue({ removed: [{ id: 'late', name: 'Late' }], kept: [] })
    await bringIn(['Rioja'])
    fetchRecentSheets.mockResolvedValue([sheet({ id: 'imp-1', removed: 4, takenBackAt: at(0), open: true })])
    holdToTakeBack()
    expect(await screen.findByText(/More goods of it came in after it was taken back/)).toBeInTheDocument()
    expect(screen.getByText('4 goods were taken off your list.')).toBeInTheDocument()
    holdToTakeBack()
    expect(await screen.findByText('5 goods were taken off your list.')).toBeInTheDocument()
  })

  it('when the list cannot be read either it says it cannot tell, and the hold stays to find out', async () => {
    takeBackGoodsImport.mockRejectedValueOnce(new Error('Network Error')).mockRejectedValueOnce(refusal(409, TWICE))
    await bringIn(['Rioja'])
    fetchRecentSheets.mockRejectedValue(new Error('Network Error'))
    holdToTakeBack()
    expect(await screen.findByText(/could not tell whether the sheet was taken back\. Hold again/)).toBeInTheDocument()
    expect(screen.queryByText(/Nothing was removed|taken off your list/)).toBeNull()
    // It had gone: holding again says so.
    holdToTakeBack()
    expect(await screen.findByText(TWICE)).toBeInTheDocument()
  })

  it('a lost part is tried again alone; the part that went is not sent twice', async () => {
    takeBackGoodsImport
      .mockResolvedValueOnce({ removed: [{ id: 'a', name: 'a' }], kept: [] })
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockResolvedValue({ removed: [{ id: 'b', name: 'b' }], kept: [] })
    await bringIn(Array.from({ length: 101 }, (_, i) => `Wine ${i + 1}`))
    fetchRecentSheets.mockResolvedValue([sheet({ id: 'imp-2' })])
    holdToTakeBack()
    expect(await screen.findByText(/So far part of the sheet has not been taken back/)).toBeInTheDocument()
    expect(screen.getByText('1 good was taken off your list.')).toBeInTheDocument()
    holdToTakeBack()
    expect(await screen.findByText('2 goods were taken off your list.')).toBeInTheDocument()
    expect(takeBackGoodsImport.mock.calls.map((c) => c[0])).toEqual(['imp-1', 'imp-2', 'imp-2'])
  })

  it.each([
    [409, 'This sheet is more than 7 days old, so it can no longer be taken back. Remove its goods one by one on Inventory.'],
    [404, "That sheet is not one of this house's."],
    [403, 'Only an owner or a manager can do this.'],
  ])('a refusal that cannot change (%i) is said in the house words and the hold goes', async (status, words) => {
    takeBackGoodsImport.mockRejectedValue(refusal(status, words))
    await bringIn(['Rioja'])
    holdToTakeBack()
    const said = await screen.findByTestId('sheet-take-back-refused')
    expect(said).toHaveTextContent(words)
    await waitFor(() => expect(document.activeElement).toContainElement(said))
    expect(document.activeElement).not.toBe(document.body)
    expect(screen.queryByRole('button', { name: /take back this sheet|Sheet taken back/ })).toBeNull()
    expect(screen.queryByText(/You can take it back for 7 days/)).toBeNull()
  })

  it('when every good stays it says nothing went, seals nothing, and can be tried again', async () => {
    takeBackGoodsImport.mockResolvedValueOnce({ removed: [], kept: [{ id: 'g1', name: 'Rioja', why: 'counted' }] })
    await bringIn(['Rioja'])
    holdToTakeBack()
    expect(await screen.findByText('Nothing was taken off your list.')).toBeInTheDocument()
    expect(screen.getByTestId('sheet-take-back-kept')).toHaveTextContent('1 good stays: Rioja (counted).')
    expect(screen.queryByText('Sheet taken back')).toBeNull()
    takeBackGoodsImport.mockResolvedValue({ removed: [{ id: 'g1', name: 'Rioja' }], kept: [] })
    holdToTakeBack()
    expect(await screen.findByText('1 good was taken off your list.')).toBeInTheDocument()
    expect(screen.queryByTestId('sheet-take-back-kept')).toBeNull()
  })

  it('a part that had already gone is counted with what went', async () => {
    takeBackGoodsImport
      .mockRejectedValueOnce(refusal(409, TWICE))
      .mockResolvedValue({ removed: [{ id: 'g', name: 'x' }], kept: [] })
    await bringIn(Array.from({ length: 101 }, (_, i) => `Wine ${i + 1}`))
    fetchRecentSheets.mockResolvedValue([sheet({ id: 'imp-1', goods: 0, removed: 100, takenBackAt: at(0), open: false })])
    holdToTakeBack()
    expect(await screen.findByText('101 goods were taken off your list.')).toBeInTheDocument()
    expect(screen.queryByText(TWICE)).toBeNull()
  })

  it('the vendors the sheet added stay after a take-back, and it says so', async () => {
    takeBackGoodsImport.mockResolvedValue({ removed: [{ id: 'g1', name: 'Rioja' }], kept: [] })
    render(<MemoryRouter><HouseSheet /></MemoryRouter>)
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['Wine,Vendor\nRioja,Ege Supply'], 'goods.csv', { type: 'text/csv' })] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Add them' }))
    await waitFor(() => expect(screen.queryByTestId('sheet-vendors-ask')).toBeNull())
    fireEvent.click(await screen.findByRole('button', { name: 'Add 1 good' }))
    await screen.findByText(/1 good added to your list/)
    expect(screen.getByTestId('sheet-take-back')).toHaveTextContent('The vendors you added from it stay too.')
    holdToTakeBack()
    expect(await screen.findByTestId('sheet-take-back-vendors')).toHaveTextContent(
      'The vendor you added from it stays on your vendors: Ege Supply.',
    )
  })

  it('a vendor the house already held is not named as added from the sheet', async () => {
    vi.mocked(addCustomProvider).mockRejectedValueOnce(
      Object.assign(new Error('held'), { response: { status: 409, data: { existingName: 'Ege Supply' } } }),
    )
    fetchProviders
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ id: 'held-1', name: 'Ege Supply' }])
    render(<MemoryRouter><HouseSheet /></MemoryRouter>)
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['Wine,Vendor\nRioja,Ege Supply'], 'goods.csv', { type: 'text/csv' })] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Add them' }))
    await waitFor(() => expect(screen.queryByTestId('sheet-vendors-ask')).toBeNull())
    fireEvent.click(await screen.findByRole('button', { name: 'Add 1 good' }))
    await screen.findByText(/1 good added to your list/)
    expect(screen.getByTestId('sheet-take-back')).not.toHaveTextContent(/vendor/i)
  })

  it('a vendor added from a sheet that was swapped for another is not named on the second one', async () => {
    render(<MemoryRouter><HouseSheet /></MemoryRouter>)
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['Wine,Vendor\nRioja,Ege Supply'], 'a.csv', { type: 'text/csv' })] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Add them' }))
    await waitFor(() => expect(screen.queryByTestId('sheet-vendors-ask')).toBeNull())
    fireEvent.change(input, { target: { files: [new File(['Wine\nCava'], 'b.csv', { type: 'text/csv' })] } })
    await screen.findByText('Cava')
    fireEvent.click(await screen.findByRole('button', { name: 'Add 1 good' }))
    await screen.findByText(/1 good added to your list/)
    expect(screen.getByTestId('sheet-take-back')).not.toHaveTextContent(/vendor/i)
  })

  it('a sheet that added no vendor says nothing about vendors', async () => {
    takeBackGoodsImport.mockResolvedValue({ removed: [{ id: 'g1', name: 'Rioja' }], kept: [] })
    await bringIn(['Rioja'])
    expect(screen.getByTestId('sheet-take-back')).not.toHaveTextContent(/vendor/i)
    holdToTakeBack()
    await screen.findByText('1 good was taken off your list.')
    expect(screen.queryByTestId('sheet-take-back-vendors')).toBeNull()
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
    expect(keptWhy('menu_items')).toBe('on the menu')
    expect(keptWhy('wine_location_mappings')).toBe('placed in a storage zone')
    expect(keptWhy('till')).toBe('linked to the till')
    expect(keptWhy('procurement_order_items')).toBe('on an order')
  })
})

describe('sheets from the last 7 days', () => {
  const open = () => render(<MemoryRouter><HouseSheet /></MemoryRouter>)

  it('a sheet brought in earlier is found and taken back after the page was left', async () => {
    fetchRecentSheets.mockResolvedValue([
      sheet({ id: 'old', fileName: 'wrong.csv', createdAt: at(3), goods: 5, names: ['Rioja', 'Cava', 'Barolo'] }),
      sheet({ id: 'gone', fileName: 'before.csv', createdAt: at(5), goods: 2, removed: 9, takenBackAt: at(1), open: false }),
    ])
    takeBackGoodsImport.mockResolvedValue({ removed: [{ id: 'g1', name: 'Rioja' }], kept: [] })
    open()
    const rows = await screen.findAllByTestId('recent-sheet')
    expect(rows[0]).toHaveTextContent('wrong.csv, 3 days ago5 goods: Rioja, Cava, Barolo, and 2 more')
    expect(rows[1]).toHaveTextContent('before.csv, 5 days agoTaken back yesterday: 9 goods went, 2 stay on your list.')
    fireEvent.click(screen.getByRole('button', { name: /^Take back wrong\.csv/ }))
    holdToTakeBack()
    await waitFor(() => expect(takeBackGoodsImport).toHaveBeenCalledWith('old'))
    expect(await screen.findByText('1 good was taken off your list.')).toBeInTheDocument()
  })

  it('a part whose answer never came is offered, and is not called "not sent"', async () => {
    const created = bulkCreateInventoryItems.getMockImplementation()!
    bulkCreateInventoryItems.mockImplementation((req: any) =>
      bulkCreateInventoryItems.mock.calls.length === 1 ? created(req) : Promise.reject(new Error('timeout')))
    open()
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    const rows = Array.from({ length: 101 }, (_, i) => `Wine ${i + 1}`)
    fireEvent.change(input, { target: { files: [new File([['Wine', ...rows].join('\n')], 'goods.csv', { type: 'text/csv' })] } })
    const add = await screen.findByRole('button', { name: 'Add 101 goods' })
    fetchRecentSheets.mockResolvedValue([sheet({ id: 'lost', names: ['Wine 101'] }), sheet({ id: 'imp-1', goods: 100 })])
    fireEvent.click(add)
    expect(await screen.findByTestId('sheet-not-sent')).toHaveTextContent(/^No answer came, so some of these may be on your list already: Wine 101\./)
    // the answered part is offered above; only the lost one is in the list
    const shown = await screen.findAllByTestId('recent-sheet')
    expect(shown).toHaveLength(1)
    expect(shown[0]).toHaveTextContent('1 good: Wine 101')
  })

  it('a list that cannot be read says so, and Look again reads it', async () => {
    fetchRecentSheets.mockRejectedValueOnce(new Error('down'))
    open()
    expect(await screen.findByText(/could not be read just now/)).toBeInTheDocument()
    fetchRecentSheets.mockResolvedValue([sheet({ id: 'old' })])
    fireEvent.click(screen.getByRole('button', { name: 'Look again' }))
    expect(await screen.findByTestId('recent-sheet')).toBeInTheDocument()
    expect(screen.queryByText(/could not be read just now/)).toBeNull()
  })

  it('a house with no recent sheet sees no list', async () => {
    open()
    await waitFor(() => expect(fetchRecentSheets).toHaveBeenCalled())
    expect(screen.queryByText('Sheets from the last 7 days')).toBeNull()
  })
})
