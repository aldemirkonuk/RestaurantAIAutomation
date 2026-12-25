/** onboarding-r111-g1: the first count drafts the first orders, and nothing is sent. */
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
import { firstOrderLines, toCountGood, type CountGood } from '../../lib/firstCount'

const good = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  wineName: name,
  uom: 'bottle',
  storage_location_id: null,
  lastCountedAt: null,
  isActive: true,
  thresholdMin: 6,
  providerId: null,
  ...over,
})

// The walk runs by name: Alpha, Bravo, Charlie, Delta, Echo, Foxtrot.
const SHELF = [
  good('g-a', 'Alpha', { providerId: 'p-own' }), // par 6, counted 2 -> 4
  good('g-b', 'Bravo', { thresholdMin: 4 }), // par 4, counted 1 -> 3, no vendor of its own
  good('g-c', 'Charlie'), // skipped: unknown, never 0
  good('g-d', 'Delta', { thresholdMin: null }), // no par
  good('g-e', 'Echo', { uom: 'kg', thresholdMin: 5 }), // not counted in bottles
  good('g-f', 'Foxtrot', { thresholdMin: 2 }), // counted 5: at par, qty 0
]
const WALK: Array<string | null> = ['2', '1', null, '0', '1', '5']
// What the server holds once the walk is written (r113-g1: the end reads it again).
const AFTER = SHELF.map((g, i) =>
  WALK[i] === null ? g : { ...g, lastCountedAt: new Date().toISOString(), stock_live: Number(WALK[i]) },
)

const page = (role: 'owner' | 'manager' | 'staff') =>
  render(
    <AuthContext.Provider value={{ user: { role, restaurantId: 'r1' } } as never}>
      <MemoryRouter>
        <HouseCount />
      </MemoryRouter>
    </AuthContext.Provider>,
  )

const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
}

async function walk() {
  await waitFor(() => expect(screen.getByTestId('house-count-card')).toBeTruthy())
  for (const typed of WALK) {
    if (typed === null) {
      await press('Skip')
    } else {
      fireEvent.change(screen.getByRole('textbox'), { target: { value: typed } })
      await press('Next')
    }
  }
  await waitFor(() => expect(screen.getByTestId('house-count-end')).toBeTruthy())
}

const useTheOne = () => press('Use The one vendor for these 1')

const posted = () => apiPost.mock.calls.map((c) => c[1] as Record<string, unknown>)

beforeEach(() => {
  vi.clearAllMocks()
  getInventory.mockResolvedValueOnce(SHELF).mockResolvedValue(AFTER)
  apiGet.mockResolvedValue({ data: [] })
  apiPost.mockResolvedValue({ data: {} })
  submitSpotCount.mockResolvedValue(undefined)
  fetchProviders.mockResolvedValue([{ id: 'v-only', name: 'The one vendor' }])
  getOnboardingProgress.mockResolvedValue({ threshold_configured: true })
})

describe('the first count end screen drafts the first orders', () => {
  it('says how many goods are under par and that nothing is sent, as the end screen paints', async () => {
    page('owner')
    await walk()
    expect(screen.getByText("2 goods are under par from today's counts.")).toBeTruthy()
    expect(screen.getByText('Nothing is sent. They wait on Orders for you.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Draft the orders' })).toBeTruthy()
  })

  it('posts one draftOnly order per good, from this walk, with no price', async () => {
    page('manager')
    await walk()
    await useTheOne()
    await press('Draft the orders')
    await waitFor(() => expect(screen.getByText('2 drafted: 1 to the vendor on file, 1 to The one vendor.')).toBeTruthy())
    expect(posted()).toEqual([
      { inventoryId: 'g-a', providerId: 'p-own', quantity: 4, draftOnly: true },
      { inventoryId: 'g-b', providerId: 'v-only', quantity: 3, draftOnly: true },
    ])
    expect(apiPost.mock.calls.every((c) => c[0] === '/procurement/orders')).toBe(true)
    expect(screen.getByRole('link', { name: 'Open Orders' }).getAttribute('href')).toBe('/orders')
  })

  it('[REVERT-FAILS] r115 F3: focus lands on the outcome when every order is drafted and the button is gone', async () => {
    page('manager')
    await walk()
    await useTheOne()
    await press('Draft the orders')
    await waitFor(() => expect(screen.getByText('2 drafted: 1 to the vendor on file, 1 to The one vendor.')).toBeTruthy())
    expect(screen.queryByRole('button', { name: /Draft the/ })).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('first-orders-outcome'))
  })

  it('r115 F3: focus is not taken from "Draft the rest" while that button stays', async () => {
    apiPost.mockImplementation(async (_url: string, body: { inventoryId: string }) => {
      if (body.inventoryId === 'g-a') throw new Error('503')
      return { data: {} }
    })
    page('owner')
    await walk()
    await useTheOne()
    await press('Draft the orders')
    await waitFor(() => expect(screen.getByText('Alpha did not draft.')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Draft the rest' })).toBeTruthy()
    expect(document.activeElement).not.toBe(screen.getByTestId('first-orders-outcome'))
  })

  it('never fills a vendor by guess: with one vendor on the book, Draft alone leaves the good for Orders', async () => {
    page('owner')
    await walk()
    await press('Draft the orders')
    await waitFor(() => expect(screen.getByText('Pick a vendor on Orders for Bravo.')).toBeTruthy())
    expect(posted()).toEqual([{ inventoryId: 'g-a', providerId: 'p-own', quantity: 4, draftOnly: true }])
  })

  it('lists a good with no vendor with a 44 px select, empty by default', async () => {
    page('owner')
    await walk()
    const pick = screen.getByRole('combobox', { name: 'Vendor for Bravo' }) as HTMLSelectElement
    expect(pick.value).toBe('')
    expect(pick.className).toContain('min-h-[44px]')
    expect(screen.getByRole('button', { name: 'Use The one vendor for these 1' }).className).toContain('min-h-[44px]')
    expect(screen.queryByRole('combobox', { name: 'Vendor for Alpha' })).toBeNull()
  })

  it('names each vendor in the outcome, and offers no one-vendor button on a book of two', async () => {
    fetchProviders.mockResolvedValue([
      { id: 'p-own', name: 'Ege Supply' },
      { id: 'v2', name: 'Kavak' },
    ])
    page('owner')
    await walk()
    expect(screen.queryByRole('button', { name: /^Use .* for these/ })).toBeNull()
    fireEvent.change(screen.getByRole('combobox', { name: 'Vendor for Bravo' }), { target: { value: 'v2' } })
    await press('Draft the orders')
    await waitFor(() => expect(screen.getByText('2 drafted: 1 to Ege Supply, 1 to Kavak.')).toBeTruthy())
    expect(posted()).toEqual([
      { inventoryId: 'g-a', providerId: 'p-own', quantity: 4, draftOnly: true },
      { inventoryId: 'g-b', providerId: 'v2', quantity: 3, draftOnly: true },
    ])
  })

  it('a book that cannot be read says so and drafts nothing for the good with no vendor', async () => {
    fetchProviders.mockRejectedValue(new Error('503'))
    page('owner')
    await walk()
    expect(await screen.findByText('We could not read your vendors, so pick them on Orders.')).toBeTruthy()
    await press('Draft the orders')
    await waitFor(() => expect(screen.getByText('Pick a vendor on Orders for Bravo.')).toBeTruthy())
    expect(posted()).toHaveLength(1)
  })

  it('staff never see the line', async () => {
    page('staff')
    await walk()
    expect(screen.queryByTestId('first-orders')).toBeNull()
  })

  it('with more than one vendor on the book, a good with none waits on Orders', async () => {
    fetchProviders.mockResolvedValue([{ id: 'v1' }, { id: 'v2' }])
    page('owner')
    await walk()
    await press('Draft the orders')
    await waitFor(() => expect(screen.getByText('Pick a vendor on Orders for Bravo.')).toBeTruthy())
    expect(posted()).toEqual([{ inventoryId: 'g-a', providerId: 'p-own', quantity: 4, draftOnly: true }])
  })

  it('a partial failure names the good, and Draft the rest posts only that one', async () => {
    apiPost.mockImplementation(async (_url: string, body: { inventoryId: string }) => {
      if (body.inventoryId === 'g-a') throw new Error('503')
      return { data: {} }
    })
    page('owner')
    await walk()
    await useTheOne()
    await press('Draft the orders')
    await waitFor(() => expect(screen.getByText('Alpha did not draft.')).toBeTruthy())
    expect(screen.getByText('1 drafted: 1 to The one vendor.')).toBeTruthy()
    apiPost.mockResolvedValue({ data: {} })
    apiPost.mockClear()
    await press('Draft the rest')
    await waitFor(() => expect(screen.getByText('2 drafted: 1 to The one vendor, 1 to the vendor on file.')).toBeTruthy())
    expect(posted().map((b) => b.inventoryId)).toEqual(['g-a'])
    expect(screen.queryByRole('button', { name: /Draft/ })).toBeNull()
  })

  it('is single-flight: a second press while drafting posts nothing more', async () => {
    let release: () => void = () => {}
    apiPost.mockImplementationOnce(() => new Promise((r) => (release = () => r({ data: {} }))))
    page('owner')
    await walk()
    await useTheOne()
    await press('Draft the orders')
    const busy = screen.getByRole('button', { name: 'Drafting the orders…' }) as HTMLButtonElement
    expect(busy.disabled).toBe(true)
    fireEvent.click(busy)
    await act(async () => release())
    await waitFor(() => expect(screen.getByText(/^2 drafted: /)).toBeTruthy())
    expect(apiPost).toHaveBeenCalledTimes(2)
  })
})

describe('a count the outbox is still holding', () => {
  it('is drafted from the number typed, and the page says it has not reached Mudavym', async () => {
    // Alpha was counted offline: the server lacks it at the end.
    getInventory.mockReset()
    getInventory.mockResolvedValueOnce(SHELF).mockResolvedValue([SHELF[0], ...AFTER.slice(1)])
    submitSpotCount.mockImplementation(async (e: { itemId: string }) => ({ synced: e.itemId !== 'g-a' }))
    page('owner')
    await walk()
    expect(screen.getByTestId('house-count-queued').textContent).toContain('1 count is saved on this phone and has not reached Mudavym yet.')
    expect(screen.getByText("2 goods are under par from today's counts.")).toBeTruthy()
    await useTheOne()
    await press('Draft the orders')
    await waitFor(() => expect(screen.getByText(/^2 drafted: /)).toBeTruthy())
    expect(posted().map((b) => [b.inventoryId, b.quantity])).toEqual([['g-a', 4], ['g-b', 3]])
  })

  it('says nothing about the phone when every count arrived', async () => {
    submitSpotCount.mockResolvedValue({ synced: true })
    page('owner')
    await walk()
    expect(screen.queryByTestId('house-count-queued')).toBeNull()
  })
})

describe('pars the house never chose draft nothing', () => {
  it('threshold_configured false: par 6 goods are left out, a par of 4 still drafts, and the page says so', async () => {
    getOnboardingProgress.mockResolvedValue({ threshold_configured: false })
    page('owner')
    await walk()
    // Alpha (par 6) is a system par; Bravo (par 4) is not one of the defaults.
    expect(await screen.findByText("1 good is under par from today's counts.")).toBeTruthy()
    expect(screen.getByTestId('first-orders-unchosen').textContent).toContain('1 good has a par set by Mudavym, not by you')
    await useTheOne()
    await press('Draft the orders')
    await waitFor(() => expect(screen.getByText('1 drafted: 1 to The one vendor.')).toBeTruthy())
    expect(posted()).toEqual([{ inventoryId: 'g-b', providerId: 'v-only', quantity: 3, draftOnly: true }])
  })

  it('threshold_configured false and every par a default: no button, no post, only the words', async () => {
    getOnboardingProgress.mockResolvedValue({ threshold_configured: false })
    getInventory.mockReset()
    getInventory
      .mockResolvedValueOnce(SHELF.map((g) => ({ ...g, thresholdMin: 3 })))
      .mockResolvedValue(AFTER.map((g) => ({ ...g, thresholdMin: 3 })))
    page('owner')
    await walk()
    expect(await screen.findByTestId('first-orders-unchosen')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Draft/ })).toBeNull()
    expect(apiPost).not.toHaveBeenCalled()
  })

  it('an unreadable answer is said, and is treated as not confirmed', async () => {
    getOnboardingProgress.mockRejectedValue(new Error('down'))
    page('owner')
    await walk()
    expect((await screen.findByTestId('first-orders-unchosen')).textContent).toContain('could not check')
  })
})

describe('firstOrderLines', () => {
  it('with the pars unconfirmed, a par equal to a system default gives no line', () => {
    const g = SHELF.map(toCountGood).filter((x): x is CountGood => x !== null)
    const lines = firstOrderLines(g, { 'g-a': 1, 'g-b': 1 }, null, false)
    expect(lines.map((l) => l.goodId)).toEqual(['g-b'])
  })
  const goods = SHELF.map(toCountGood).filter((g): g is CountGood => g !== null)
  it('par minus counted, in bottles; skipped, no-par, other units and qty 0 are left out', () => {
    const lines = firstOrderLines(goods, { 'g-a': 2, 'g-b': 1, 'g-d': 0, 'g-e': 1, 'g-f': 5 }, 'v-only')
    expect(lines).toEqual([
      { goodId: 'g-a', name: 'Alpha', qty: 4, providerId: 'p-own' },
      { goodId: 'g-b', name: 'Bravo', qty: 3, providerId: 'v-only' },
    ])
  })
  it('a count of 0 is a count: the whole par is drafted', () => {
    expect(firstOrderLines(goods, { 'g-c': 0 })).toEqual([{ goodId: 'g-c', name: 'Charlie', qty: 6, providerId: null }])
  })
})
