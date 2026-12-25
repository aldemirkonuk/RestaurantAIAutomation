/** onboarding-r113-g1: the first count split by shelf, one link per shelf. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getInventory, apiGet, apiPost, submitSpotCount, fetchProviders, getOnboardingProgress } = vi.hoisted(() => ({
  getOnboardingProgress: vi.fn(),
  getInventory: vi.fn(),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  submitSpotCount: vi.fn(),
  fetchProviders: vi.fn(),
}))

vi.mock('../../services/api/inventory', () => ({ getInventory }))
vi.mock('../../services/api/client', () => ({
  apiClient: { get: apiGet, post: apiPost },
  getActiveRestaurantId: () => 'r1',
}))
vi.mock('../../services/api/providers', () => ({ fetchProviders }))
vi.mock('../../services/api/menus', () => ({ getOnboardingProgress }))
vi.mock('../../lib/spotCountOutbox', () => ({ submitSpotCount, newClientCountId: () => 'key' }))
vi.mock('../../lib/mudavym/motion', async (actual) => ({ ...(await actual<object>()), prefersReducedMotion: () => true }))
vi.mock('../../components/brand/BrandMark', () => ({ BrandMark: () => <span>Mudavym</span> }))

import HouseCount from '../HouseCount'
import { AuthContext } from '../../contexts/AuthContext'
import { NO_SHELF, onShelf, shelfInHouse, shelvesOf, todaysOnHand, toCountGood, type CountGood } from '../../lib/firstCount'

const TODAY = new Date().toISOString()
const good = (id: string, name: string, shelf: string | null, over: Record<string, unknown> = {}) => ({
  id,
  wineName: name,
  uom: 'bottle',
  storage_location_id: shelf,
  lastCountedAt: null,
  isActive: true,
  thresholdMin: 6,
  providerId: 'p-own',
  stock_live: 0,
  ...over,
})

const HOUSE = [
  good('g-a', 'Alpha', 's-bar'),
  good('g-b', 'Bravo', 's-bar', { lastCountedAt: TODAY, stock_live: 4 }),
  good('g-c', 'Charlie', 's-cellar'),
  good('g-d', 'Delta', null),
]
const NAMES = [
  { id: 's-bar', name: 'Bar' },
  { id: 's-cellar', name: 'Cellar' },
]

const page = (path: string, role: 'owner' | 'manager' | 'staff' = 'owner') =>
  render(
    <AuthContext.Provider value={{ user: { role, restaurantId: 'r1' } } as never}>
      <MemoryRouter initialEntries={[path]}>
        <HouseCount />
      </MemoryRouter>
    </AuthContext.Provider>,
  )

const press = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
}

const card = () => screen.getByTestId('house-count-card').getAttribute('data-good')

async function count(typed: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: typed } })
  await press('Next')
}

beforeEach(() => {
  vi.clearAllMocks()
  getInventory.mockResolvedValue(HOUSE)
  apiGet.mockImplementation(async (url: string) => ({ data: url === '/storage-locations/r1' ? NAMES : [] }))
  apiPost.mockResolvedValue({ data: {} })
  submitSpotCount.mockResolvedValue(undefined)
  fetchProviders.mockResolvedValue([])
  getOnboardingProgress.mockResolvedValue({ threshold_configured: true })
})

describe('the shelf helpers', () => {
  const goods = HOUSE.map(toCountGood).filter((g): g is CountGood => g !== null)
  const names = new Map(NAMES.map((n) => [n.id, n.name]))

  it('one shelf per location, "Not on a shelf" last, each with k of n counted', () => {
    expect(shelvesOf(goods, names)).toEqual([
      { id: 's-bar', name: 'Bar', total: 2, counted: 1 },
      { id: 's-cellar', name: 'Cellar', total: 1, counted: 0 },
      { id: NO_SHELF, name: 'Not on a shelf', total: 1, counted: 0 },
    ])
  })

  it('a shelf holds only its own goods; "none" holds the goods with no shelf', () => {
    expect(onShelf(goods, 's-bar').map((g) => g.id)).toEqual(['g-a', 'g-b'])
    expect(onShelf(goods, NO_SHELF).map((g) => g.id)).toEqual(['g-d'])
  })

  it('a shelf is in the house when named, when a good sits on it, or when it is "none"', () => {
    expect(shelfInHouse('s-bar', [], names)).toBe(true)
    expect(shelfInHouse('s-unnamed', [{ ...goods[0], locationId: 's-unnamed' }], new Map())).toBe(true)
    expect(shelfInHouse(NO_SHELF, [], new Map())).toBe(true)
    expect(shelfInHouse('s-other-house', goods, names)).toBe(false)
  })

  it("today's counts are the server's on-hand of the goods counted today, never an older count", () => {
    const old = toCountGood(good('g-old', 'Old', null, { lastCountedAt: '2020-01-01T10:00:00Z', stock_live: 9 }))!
    const noStock = toCountGood(good('g-ns', 'NoStock', null, { lastCountedAt: TODAY, stock_live: null }))!
    expect(todaysOnHand([...goods, old, noStock])).toEqual({ 'g-b': 4 })
  })
})

describe('a shelf walk', () => {
  it('walks only that shelf of the session house, still read with getInventory(session house)', async () => {
    page('/house/count?shelf=s-cellar')
    await waitFor(() => expect(card()).toBe('g-c'))
    expect(getInventory).toHaveBeenCalledWith('r1')
    expect(screen.getByTestId('house-count-counter').textContent).toBe('1 of 1')
    expect(screen.getByText(/The first count · Cellar/)).toBeTruthy()
  })

  it('"none" walks the goods with no shelf', async () => {
    page(`/house/count?shelf=${NO_SHELF}`)
    await waitFor(() => expect(card()).toBe('g-d'))
    expect(screen.getByTestId('house-count-counter').textContent).toBe('1 of 1')
  })

  it('a shelf that is not in the house is refused in words', async () => {
    page('/house/count?shelf=s-of-another-house')
    expect((await screen.findByTestId('house-count-foreign')).textContent).toContain('This shelf is not in your house')
    expect(screen.queryByTestId('house-count-card')).toBeNull()
  })

  it('writes an absolute count, so two people on one link never add', async () => {
    page('/house/count?shelf=s-cellar')
    await waitFor(() => expect(card()).toBe('g-c'))
    await count('3')
    expect(submitSpotCount).toHaveBeenCalledTimes(1)
    expect(submitSpotCount.mock.calls[0][0]).toMatchObject({ itemId: 'g-c', restaurantId: 'r1', body: { countedQty: 3 } })
  })

  it('ends with "This shelf is counted" and drafts no orders', async () => {
    page('/house/count?shelf=s-cellar')
    await waitFor(() => expect(card()).toBe('g-c'))
    await count('0')
    expect((await screen.findByTestId('house-count-end')).textContent).toBe('This shelf is counted')
    await act(async () => {})
    expect(screen.queryByTestId('first-orders')).toBeNull()
    expect(getInventory).toHaveBeenCalledTimes(1)
    expect(apiPost).not.toHaveBeenCalled()
  })
})

describe('r114 W9: a walk resumed after a reload counts what was already counted', () => {
  const five = [
    good('g-1', 'One', 's-bar', { lastCountedAt: TODAY }),
    good('g-2', 'Two', 's-bar', { lastCountedAt: TODAY }),
    good('g-3', 'Three', 's-bar', { lastCountedAt: TODAY }),
    good('g-4', 'Four', 's-bar'),
    good('g-5', 'Five', 's-bar'),
  ]

  it('reads "4 of 5" on the first card left after 3 of 5, then "5 of 5"', async () => {
    getInventory.mockResolvedValue(five)
    page('/house/count')
    await waitFor(() => expect(card()).toBe('g-5'))
    expect(screen.getByTestId('house-count-counter').textContent).toBe('4 of 5')
    expect(screen.getByTestId('house-count-hairline').style.transform).toBe('scaleX(0.6)')
    await count('2')
    await waitFor(() => expect(screen.getByTestId('house-count-counter').textContent).toBe('5 of 5'))
  })

  it('a shelf resumed halfway reads k of n of that shelf', async () => {
    getInventory.mockResolvedValue(five)
    page('/house/count?shelf=s-bar')
    await waitFor(() => expect(card()).toBe('g-5'))
    expect(screen.getByTestId('house-count-counter').textContent).toBe('4 of 5')
  })
})

describe('the whole-house end', () => {
  it("drafts from the server's on-hand of today's counts, not from this walk's numbers", async () => {
    // The walk counts Alpha 1, Charlie 1, Delta 1; meanwhile someone on the
    // Bar link recounted Alpha to 5. The server holds 5: that is the count.
    const after = HOUSE.map((g) => ({ ...g, lastCountedAt: TODAY, stock_live: g.id === 'g-a' ? 5 : g.id === 'g-b' ? 4 : 1 }))
    getInventory.mockResolvedValueOnce(HOUSE).mockResolvedValue(after)
    page('/house/count')
    await waitFor(() => expect(card()).toBe('g-a'))
    await count('1')
    await count('1')
    await count('1')
    await waitFor(() => expect(screen.getByTestId('house-count-end')).toBeTruthy())
    expect(await screen.findByText("4 goods are under par from today's counts.")).toBeTruthy()
    await press('Draft the orders')
    await waitFor(() => expect(screen.getByText('4 drafted: 4 to the vendor on file.')).toBeTruthy())
    const qty = Object.fromEntries(apiPost.mock.calls.map((c) => [c[1].inventoryId, c[1].quantity]))
    expect(qty).toEqual({ 'g-a': 1, 'g-b': 2, 'g-c': 5, 'g-d': 5 })
  })

  it('with every good counted, the whole-house page offers the orders from today', async () => {
    getInventory.mockResolvedValue(HOUSE.map((g) => ({ ...g, lastCountedAt: TODAY, stock_live: 2 })))
    page('/house/count')
    expect(await screen.findByText('Every good is counted.', { exact: false })).toBeTruthy()
    expect(await screen.findByText("4 goods are under par from today's counts.")).toBeTruthy()
  })

  it('a shelf page with every good counted says the shelf is counted and offers no orders', async () => {
    getInventory.mockResolvedValue(HOUSE.map((g) => ({ ...g, lastCountedAt: TODAY, stock_live: 2 })))
    page('/house/count?shelf=s-bar')
    expect(await screen.findByText('This shelf is counted.', { exact: false })).toBeTruthy()
    await act(async () => {})
    expect(screen.queryByTestId('first-orders')).toBeNull()
  })
})
