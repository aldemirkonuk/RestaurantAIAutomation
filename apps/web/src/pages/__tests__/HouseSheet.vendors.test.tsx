/**
 * /house/sheet (onboarding-r114-g2): the vendors the sheet names join the house's vendors,
 * only on the press; a typo of a vendor on the book is offered as that vendor.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { bulkCreateInventoryItems, fetchProviders, addCustomProvider, addProviderFromCatalogue, matchVendorCatalogue } =
  vi.hoisted(() => ({
    bulkCreateInventoryItems: vi.fn(),
    fetchProviders: vi.fn(),
    addCustomProvider: vi.fn(),
    addProviderFromCatalogue: vi.fn(),
    matchVendorCatalogue: vi.fn(),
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
vi.mock('../../services/api/vendors', () => ({ addCustomProvider, addProviderFromCatalogue, matchVendorCatalogue }))

import HouseSheet from '../HouseSheet'

const SUPPLY = '11111111-1111-1111-1111-111111111111'

beforeEach(() => {
  vi.clearAllMocks()
  fetchProviders.mockResolvedValue([{ id: SUPPLY, name: 'Ege Supply' }])
  matchVendorCatalogue.mockResolvedValue([])
  bulkCreateInventoryItems.mockImplementation(async (req: any) => ({
    created: 0, stockAdded: 0, reactivated: 0, failed: 0,
    results: req.items.map((_: any, index: number) => ({ index, status: 'created' })),
  }))
})

function load(rows: string[]) {
  render(<MemoryRouter><HouseSheet /></MemoryRouter>)
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  const text = ['Wine,Size,Par,Supplier', ...rows].join('\n')
  fireEvent.change(input, { target: { files: [new File([text], 'l.csv', { type: 'text/csv' })] } })
}

const sentProviders = () => bulkCreateInventoryItems.mock.calls.flatMap((c) => c[0].items.map((l: any) => l.providerId ?? null))

describe('HouseSheet vendors', () => {
  it('folds the names into one list and creates nothing before the press', async () => {
    load(['A,750 ml,1,Kuzey Wines', 'B,750 ml,1,  kuzey   WINES ', 'C,750 ml,1,Doğu Imports'])
    expect(await screen.findByText(/2 vendors on your sheet are not on your vendors: Kuzey Wines, Doğu Imports\./)).toBeInTheDocument()
    expect(addCustomProvider).not.toHaveBeenCalled()
    expect(matchVendorCatalogue).not.toHaveBeenCalled()
  })

  it('Add creates them one at a time and the goods then carry the vendor', async () => {
    let n = 0
    addCustomProvider.mockImplementation(async (d: any) => ({ id: `p-${++n}`, name: d.name }))
    load(['A,750 ml,1,Kuzey Wines', 'B,750 ml,1,kuzey wines', 'C,750 ml,1,Doğu Imports'])
    fireEvent.click(await screen.findByRole('button', { name: 'Add them' }))
    await waitFor(() => expect(screen.queryByTestId('sheet-vendors-ask')).toBeNull())
    expect(addCustomProvider.mock.calls.map((c) => c[0].name)).toEqual(['Kuzey Wines', 'Doğu Imports'])
    expect(matchVendorCatalogue).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: /^Add 3 goods$/ }))
    await waitFor(() => expect(bulkCreateInventoryItems).toHaveBeenCalled())
    expect(sentProviders()).toEqual(['p-1', 'p-1', 'p-2'])
  })

  it('Send waits while the names are being added', async () => {
    let release: (v: any) => void = () => {}
    addCustomProvider.mockReturnValue(new Promise((r) => (release = r)))
    load(['A,750 ml,1,Kuzey Wines'])
    fireEvent.click(await screen.findByRole('button', { name: 'Add them' }))
    expect(await screen.findByRole('button', { name: /^Add 1 good$/ })).toBeDisabled()
    release({ id: 'p-1', name: 'Kuzey Wines' })
    await waitFor(() => expect(screen.getByRole('button', { name: /^Add 1 good$/ })).toBeEnabled())
  })

  it('a name one edit from a vendor on the book is offered as it, never created', async () => {
    load(['A,750 ml,1,Ege Suply'])
    expect(await screen.findByText(/Ege Suply: is it Ege Supply\?/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add them' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Yes, Ege Supply' }))
    await waitFor(() => expect(screen.queryByTestId('sheet-vendors-ask')).toBeNull())
    expect(addCustomProvider).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /^Add 1 good$/ }))
    await waitFor(() => expect(bulkCreateInventoryItems).toHaveBeenCalled())
    expect(sentProviders()).toEqual([SUPPLY])
  })

  it('Add leaves a near name alone and creates only the new one', async () => {
    addCustomProvider.mockImplementation(async (d: any) => ({ id: 'p-9', name: d.name }))
    load(['A,750 ml,1,Ege Suply', 'B,750 ml,1,Kuzey Wines'])
    fireEvent.click(await screen.findByRole('button', { name: 'Add them' }))
    await waitFor(() => expect(addCustomProvider).toHaveBeenCalledTimes(1))
    expect(addCustomProvider.mock.calls[0][0].name).toBe('Kuzey Wines')
  })

  it('a 409 maps to the vendor the house already holds', async () => {
    addCustomProvider.mockRejectedValue({ response: { status: 409, data: { existingName: 'Ege Supply' } } })
    load(['A,750 ml,1,Ege Supplies Ltd'])
    fireEvent.click(await screen.findByRole('button', { name: 'Add them' }))
    await waitFor(() => expect(screen.queryByTestId('sheet-vendors-ask')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: /^Add 1 good$/ }))
    await waitFor(() => expect(bulkCreateInventoryItems).toHaveBeenCalled())
    expect(sentProviders()).toEqual([SUPPLY])
  })

  it('a name the catalogue knows exactly is added from the catalogue', async () => {
    matchVendorCatalogue.mockResolvedValue([{ id: 'cat-1', name: 'KUZEY wines' }])
    addProviderFromCatalogue.mockResolvedValue({ id: 'p-cat', name: 'Kuzey Wines' })
    load(['A,750 ml,1,Kuzey Wines'])
    fireEvent.click(await screen.findByRole('button', { name: 'Add them' }))
    await waitFor(() => expect(addProviderFromCatalogue).toHaveBeenCalledWith('cat-1'))
    expect(addCustomProvider).not.toHaveBeenCalled()
  })

  it('a failed add says so, keeps the ask and leaves the vendor unset', async () => {
    addCustomProvider.mockRejectedValue({ response: { status: 500 } })
    load(['A,750 ml,1,Kuzey Wines'])
    fireEvent.click(await screen.findByRole('button', { name: 'Add them' }))
    expect(await screen.findByText(/We could not add Kuzey Wines just now/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add them' })).toBeInTheDocument()
  })

  it('Skip keeps today: the vendors stay unset and the old note names the rows', async () => {
    load(['A,750 ml,1,Kuzey Wines'])
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }))
    expect(screen.queryByTestId('sheet-vendors-ask')).toBeNull()
    expect(screen.getByText(/Vendor not on your vendors, left unset: rows 2\./)).toBeInTheDocument()
    expect(addCustomProvider).not.toHaveBeenCalled()
  })

  it('no ask when the vendors could not be read', async () => {
    fetchProviders.mockRejectedValue(new Error('x'))
    load(['A,750 ml,1,Kuzey Wines'])
    await screen.findByTestId('sheet-vendors-unread')
    expect(screen.queryByTestId('sheet-vendors-ask')).toBeNull()
  })
})
