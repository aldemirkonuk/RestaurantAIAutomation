/** onboarding-r113-g1 part 2: Share the count, and each shelf on the /house row. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
import { HouseCountRow } from '../../components/onboarding/HouseCountRow'
import { AuthContext } from '../../contexts/AuthContext'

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

beforeEach(() => {
  vi.clearAllMocks()
  getInventory.mockResolvedValue(HOUSE)
  apiGet.mockImplementation(async (url: string) => ({ data: url === '/storage-locations/r1' ? NAMES : [] }))
  apiPost.mockResolvedValue({ data: {} })
  submitSpotCount.mockResolvedValue(undefined)
  fetchProviders.mockResolvedValue([])
  getOnboardingProgress.mockResolvedValue({ threshold_configured: true })
})

afterEach(() => {
  Reflect.deleteProperty(navigator, 'share')
})

describe('Share the count', () => {
  it('one link per shelf with goods left, the shelfless goods included, through the share sheet', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'share', { value: share, configurable: true })
    page('/house/count')
    await waitFor(() => expect(card()).toBe('g-a'))
    await press('Share the count')
    const rows = [...screen.getByTestId('share-count').querySelectorAll('li')].map((li) => li.textContent)
    expect(rows).toEqual([
      'Bar · 1 of 2 countedShare',
      'Cellar · 0 of 1 countedShare',
      'Not on a shelf · 0 of 1 countedShare',
    ])
    await press('Share the link for Not on a shelf')
    expect(share).toHaveBeenCalledWith({ title: 'Count Not on a shelf', url: `${window.location.origin}/house/count?shelf=none` })
  })

  it('without a share sheet, Copy writes the link and says Copied', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    page('/house/count')
    await waitFor(() => expect(card()).toBe('g-a'))
    await press('Share the count')
    await press('Copy the link for Bar')
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/house/count?shelf=s-bar`)
    expect(screen.getByRole('button', { name: 'Copy the link for Bar' }).textContent).toBe('Copied')
  })

  it('a shelf walk offers no share list', async () => {
    page('/house/count?shelf=s-bar')
    await waitFor(() => expect(card()).toBe('g-a'))
    expect(screen.queryByTestId('share-count')).toBeNull()
  })
})

describe('the /house count row', () => {
  const row = (role: 'owner' | 'staff' = 'owner') =>
    render(
      <AuthContext.Provider value={{ user: { role, restaurantId: 'r1' } } as never}>
        <MemoryRouter>
          <HouseCountRow />
        </MemoryRouter>
      </AuthContext.Provider>,
    )

  it('reads each shelf as k of n counted, each opening its own walk', async () => {
    row()
    const list = await screen.findByTestId('house-count-shelves')
    const links = [...list.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])
    expect(links).toEqual([
      ['Bar1 of 2 counted', '/house/count?shelf=s-bar'],
      ['Cellar0 of 1 counted', '/house/count?shelf=s-cellar'],
      ['Not on a shelf0 of 1 counted', '/house/count?shelf=none'],
    ])
  })

  it('once every shelf is counted today, an owner is sent to the first orders; staff see no row', async () => {
    getInventory.mockResolvedValue(HOUSE.map((g) => ({ ...g, lastCountedAt: TODAY })))
    const { unmount } = row('owner')
    expect((await screen.findByTestId('house-count-row')).textContent).toContain('Draft the first orders')
    unmount()
    row('staff')
    await act(async () => {})
    expect(screen.queryByTestId('house-count-row')).toBeNull()
  })
})
