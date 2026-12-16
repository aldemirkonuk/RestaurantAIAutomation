/**
 * /house/sheet (onboarding-r111-g2): a house brings the bottle list it already
 * keeps. CSV only; existing goods skipped untouched (createOnly); no stock.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({ role: 'owner' as string, houseId: 'house-1', stored: 'house-1' }))
const money = vi.hoisted(() => ({ code: 'EUR' as string | null }))
const { bulkCreateInventoryItems, fetchProviders } = vi.hoisted(() => ({
  bulkCreateInventoryItems: vi.fn(),
  fetchProviders: vi.fn(),
}))

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { role: auth.role, restaurantId: auth.houseId } }) }))
vi.mock('../../components/brand/BrandMark', () => ({ BrandMark: () => <span>Mudavym</span> }))
vi.mock('../../services/api/inventory', () => ({ bulkCreateInventoryItems, fetchRecentSheets: async () => [] }))
vi.mock('../../hooks/queries/useHouseCurrencyCode', () => ({ useHouseCurrencyCode: () => money.code }))
vi.mock('../../services/api/providers', () => ({ fetchProviders }))
vi.mock('../../services/api/client', () => ({
  getActiveRestaurantId: () => auth.stored,
  getErrorStatus: (e: any) => e?.response?.status ?? null,
  isUnconfirmedWrite: () => false,
}))
vi.mock('../../services/api/vendors', () => ({
  addCustomProvider: vi.fn(),
  addProviderFromCatalogue: vi.fn(),
  matchVendorCatalogue: vi.fn().mockResolvedValue([]),
}))
vi.mock('../../services/api/menus', () => ({ getOnboardingProgress: vi.fn().mockResolvedValue(null) }))

import HouseSheet from '../HouseSheet'
import HouseContents from '../HouseContents'

/** Answers every line as created, or by name from `statusOf`. */
function answer(statusOf: (name: string) => string = () => 'created') {
  bulkCreateInventoryItems.mockImplementation(async (req: any) => ({
    created: 0,
    stockAdded: 0,
    reactivated: 0,
    failed: 0,
    results: req.items.map((l: any, index: number) => ({ index, status: statusOf(l.wineDraft.name), wineName: l.wineDraft.name })),
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  auth.role = 'owner'
  auth.houseId = 'house-1'
  auth.stored = 'house-1'
  money.code = 'EUR'
  fetchProviders.mockResolvedValue([{ id: '11111111-1111-1111-1111-111111111111', name: 'Suvla Wines' }])
  answer()
})

const page = () => render(<MemoryRouter><HouseSheet /></MemoryRouter>)

function choose(text: string, name = 'list.csv') {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [new File([text], name, { type: 'text/csv' })] } })
}

const SHEET = [
  'Wine,Size,Par,Supplier,Qty,Cost',
  'Chianti Classico,750 ml,6,Suvla Wines,12,9.50',
  'chianti classico,75 cl,4,,3,9.50',
  'Rioja,750,six,Nobody Ltd,2,8',
  ',750 ml,1,,1,1',
].join('\n')

describe('HouseSheet', () => {
  it('staff are told who brings the list, and get no file input', () => {
    auth.role = 'staff'
    page()
    expect(screen.getByText(/An owner or a manager brings the house/)).toBeInTheDocument()
    expect(document.querySelector('input[type="file"]')).toBeNull()
    expect(fetchProviders).not.toHaveBeenCalled()
  })

  it('previews what goes in and lists what it could not read', async () => {
    page()
    choose(SHEET)
    expect(await screen.findByTestId('sheet-count')).toHaveTextContent('2 goods to add, from 4 rows.')
    const notes = screen.getByTestId('sheet-notes')
    expect(notes).toHaveTextContent('1 row has no name')
    expect(notes).toHaveTextContent('1 row repeats a name and size above')
    expect(notes).toHaveTextContent('Size not read, left unset: rows 4')
    expect(notes).toHaveTextContent('Par not a whole number, left unset: rows 4')
    expect(await screen.findByText(/Vendor not on your vendors, left unset: rows 4/)).toBeInTheDocument()
  })

  it('sends create-only lines with no stock, the cost only as statedCost, then says what went in', async () => {
    answer((name) => (name === 'Rioja' ? 'skipped_existing' : 'created'))
    page()
    choose(SHEET)
    fireEvent.click(await screen.findByRole('button', { name: 'Add 2 goods' }))
    await screen.findByText('1 good added to your list.')
    expect(screen.getByText(/1 was already on your list and was left as it is/)).toBeInTheDocument()

    expect(bulkCreateInventoryItems).toHaveBeenCalledTimes(1)
    const req = bulkCreateInventoryItems.mock.calls[0][0]
    expect(req.createOnly).toBe(true)
    expect(req.source).toBe('sheet')
    expect(req.items).toEqual([
      {
        wineDraft: { name: 'Chianti Classico' },
        thresholdMin: 6,
        bottleSizeMl: 750,
        providerId: '11111111-1111-1111-1111-111111111111',
        statedCost: 9.5,
      },
      { wineDraft: { name: 'Rioja' }, thresholdMin: 0, statedCost: 8 },
    ])
    for (const l of req.items) {
      expect(l).not.toHaveProperty('stockLive')
      expect(l).not.toHaveProperty('costPerBottle')
    }
  })

  it("lists a cost it could not read, in another money, and sends that good with no cost (ADR 0405)", async () => {
    page()
    choose(['Wine,Cost', 'Barolo,€18,50', 'Rioja,$9', 'Cava,1,234.50'].join('\n').replace('€18,50', '"€18,50"').replace('1,234.50', '"1,234.50"'))
    expect(await screen.findByTestId('sheet-cost-unread')).toHaveTextContent('Cost not read, left unset: rows 3, 4.')
    fireEvent.click(screen.getByRole('button', { name: 'Add 3 goods' }))
    await screen.findByText('3 goods added to your list.')
    const items = bulkCreateInventoryItems.mock.calls[0][0].items
    expect(items.map((l: any) => l.statedCost)).toEqual([18.5, undefined, undefined])
  })

  it('says how many costs were kept, and when the house has no money, that they were not', async () => {
    bulkCreateInventoryItems.mockImplementation(async (req: any) => ({
      created: 0, stockAdded: 0, reactivated: 0, failed: 0,
      results: req.items.map((l: any, index: number) => ({
        index,
        status: 'created',
        wineName: l.wineDraft.name,
        ...(l.statedCost !== undefined ? { costKept: l.wineDraft.name === 'Barolo' } : {}),
      })),
    }))
    page()
    choose(['Wine,Cost', 'Barolo,18', 'Rioja,9', 'Cava,'].join('\n'))
    fireEvent.click(await screen.findByRole('button', { name: 'Add 3 goods' }))
    await screen.findByText('3 goods added to your list.')
    expect(screen.getByTestId('sheet-costs-kept')).toHaveTextContent("1 cost was kept; each good's first count books its cost.")
    expect(screen.getByTestId('sheet-costs-not-kept')).toHaveTextContent('The house has no money set, so 1 cost was not kept.')
  })

  it('with no money known on the page, a cost with a sign is unread and a bare one is still sent', async () => {
    money.code = null
    page()
    choose(['Wine,Cost', 'Barolo,"€18,50"', 'Rioja,9'].join('\n'))
    expect(await screen.findByTestId('sheet-cost-unread')).toHaveTextContent('rows 2.')
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 goods' }))
    await screen.findByText('2 goods added to your list.')
    expect(bulkCreateInventoryItems.mock.calls[0][0].items.map((l: any) => l.statedCost)).toEqual([undefined, 9])
  })

  it('uses the session house, not the stored one: cold storage still reads vendors and sends', async () => {
    auth.stored = ''
    auth.houseId = 'session-house'
    page()
    choose(SHEET)
    fireEvent.click(await screen.findByRole('button', { name: 'Add 2 goods' }))
    await screen.findByText('2 goods added to your list.')
    expect(fetchProviders).toHaveBeenCalledWith('session-house')
    expect(bulkCreateInventoryItems.mock.calls[0][1]).toBe('session-house')
    expect(bulkCreateInventoryItems.mock.calls[0][0].items[0].providerId).toBe('11111111-1111-1111-1111-111111111111')
  })

  it('a magnum of the same wine is told as one size per wine and stays out of the preview', async () => {
    page()
    choose(['Wine,Size,Par', 'Barolo,750 ml,6', 'Barolo,1500 ml,2'].join('\n'))
    expect(await screen.findByTestId('sheet-count')).toHaveTextContent('1 good to add, from 2 rows.')
    expect(screen.getByTestId('sheet-other-size')).toHaveTextContent('One size per wine; row 3 stays out.')
  })

  it('a line the gateway resolves onto a good this run created is the sheet repeating, not "already on your list"', async () => {
    bulkCreateInventoryItems.mockImplementation(async (req: any) => ({
      created: 0, stockAdded: 0, reactivated: 0, failed: 0,
      results: req.items.map((l: any, index: number) => ({
        index,
        status: index === 0 ? 'created' : 'skipped_existing',
        inventoryId: 'inv-1',
        wineName: l.wineDraft.name,
      })),
    }))
    page()
    choose(['Wine,Par', 'Barolo,6', 'Barolo Riserva,2'].join('\n'))
    fireEvent.click(await screen.findByRole('button', { name: 'Add 2 goods' }))
    await screen.findByText('1 good added to your list.')
    expect(screen.getByText(/1 row named a wine this sheet had already added/)).toBeInTheDocument()
    expect(screen.queryByText(/already on your list and/)).toBeNull()
  })

  it('a good the house removed is said as removed, with where to bring it back', async () => {
    answer((name) => (name === 'Rioja' ? 'skipped_removed' : 'created'))
    page()
    choose(['Wine,Par', 'Rioja,3', 'Cava,2'].join('\n'))
    fireEvent.click(await screen.findByRole('button', { name: 'Add 2 goods' }))
    await screen.findByText('1 good added to your list.')
    expect(screen.getByTestId('sheet-removed')).toHaveTextContent('1 good was removed from your list earlier and stays removed')
    expect(screen.queryByText(/already on your list and/)).toBeNull()
  })

  it('sends 250 goods as 100, 100 and 50, one request at a time, once', async () => {
    const rows = Array.from({ length: 250 }, (_, i) => `Wine ${i}`)
    let open = 0
    let most = 0
    bulkCreateInventoryItems.mockImplementation(async (req: any) => {
      open += 1
      most = Math.max(most, open)
      await new Promise((r) => setTimeout(r, 5))
      open -= 1
      return { created: 0, stockAdded: 0, reactivated: 0, failed: 0, results: req.items.map((_: any, index: number) => ({ index, status: 'created', wineName: '' })) }
    })
    page()
    choose('Name\n' + rows.join('\n'))
    const add = await screen.findByRole('button', { name: 'Add 250 goods' })
    fireEvent.click(add)
    fireEvent.click(add)
    await screen.findByText('250 goods added to your list.')
    expect(bulkCreateInventoryItems.mock.calls.map((c) => c[0].items.length)).toEqual([100, 100, 50])
    expect(most).toBe(1)
  })

  it('names the goods that did not go in, stops at a dropped request, and names the rest', async () => {
    const rows = Array.from({ length: 250 }, (_, i) => `Wine ${i}`)
    bulkCreateInventoryItems
      .mockImplementationOnce(async (req: any) => ({
        created: 0, stockAdded: 0, reactivated: 0, failed: 1,
        results: req.items.map((l: any, index: number) => ({ index, status: index === 3 ? 'failed' : 'created', wineName: l.wineDraft.name })),
      }))
      .mockRejectedValueOnce(Object.assign(new Error('down'), { response: { status: 503 } }))
      .mockImplementation(async (req: any) => ({
        created: 0, stockAdded: 0, reactivated: 0, failed: 0,
        results: req.items.map((_: any, index: number) => ({ index, status: 'created', wineName: '' })),
      }))
    page()
    choose('Name\n' + rows.join('\n'))
    fireEvent.click(await screen.findByRole('button', { name: 'Add 250 goods' }))
    expect(await screen.findByTestId('sheet-failed')).toHaveTextContent('These did not go in: Wine 3.')
    expect(screen.getByTestId('sheet-not-sent')).toHaveTextContent('The connection dropped, so these were not sent: Wine 100, Wine 101')
    expect(screen.getByTestId('sheet-not-sent')).toHaveTextContent('and 130 more')
    expect(screen.getByText('99 goods added to your list.')).toBeInTheDocument()
    // The third request was never made: the next would meet the same drop.
    expect(bulkCreateInventoryItems).toHaveBeenCalledTimes(2)

    // A retry sends only those 151, and adds to the count.
    answer()
    fireEvent.click(screen.getByRole('button', { name: 'Try those again' }))
    await screen.findByText('250 goods added to your list.')
    expect(bulkCreateInventoryItems.mock.calls.slice(2).map((c) => c[0].items.length)).toEqual([100, 51])
  })

  it('refuses a sheet over 500 rows in words, and a spreadsheet file', async () => {
    page()
    choose('Name\n' + Array.from({ length: 501 }, (_, i) => `W${i}`).join('\n'))
    expect(await screen.findByRole('alert')).toHaveTextContent('This sheet has 501 rows. Bring up to 500 at a time')
    choose('x', 'list.xlsx')
    expect(await screen.findByRole('alert')).toHaveTextContent('This is a spreadsheet file, not a CSV.')
    expect(bulkCreateInventoryItems).not.toHaveBeenCalled()
  })

  it('says how to save a sheet as CSV', () => {
    page()
    expect(screen.getByTestId('sheet-csv-help')).toHaveTextContent('Save it as CSV')
  })
})

describe('the /house row', () => {
  it('owners and managers see "Bring the sheet"; staff do not', async () => {
    const { unmount } = render(<MemoryRouter><HouseContents /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Bring the sheet' })).toHaveAttribute('href', '/house/sheet')
    unmount()
    auth.role = 'staff'
    render(<MemoryRouter><HouseContents /></MemoryRouter>)
    await waitFor(() => expect(screen.queryByTestId('house-sheet-row')).toBeNull())
  })
})
