/**
 * The setup chip in the shell (onboarding-r114-g3): "k of 4 set" for an owner or a manager while the
 * house is counted below four; never on /house, never for staff, never on a read still going or failed.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen, waitFor, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const s = vi.hoisted(() => ({ role: 'owner' as string | null, nudge: false }))
const { getOnboardingProgress, houseCurrency, docsList, readEvidenceRecorded } = vi.hoisted(() => ({
  getOnboardingProgress: vi.fn(),
  houseCurrency: vi.fn(),
  docsList: vi.fn(),
  readEvidenceRecorded: vi.fn(),
}))

vi.mock('../../contexts/AuthContext', async () => {
  const React = await import('react')
  const AuthContext = React.createContext<unknown>(undefined)
  return { AuthContext, useAuth: () => ({ user: s.role ? { role: s.role } : null }) }
})
vi.mock('../../guidance/useSetupNudge', () => ({ useSetupNudgeShowing: () => s.nudge }))
vi.mock('../../services/api/client', () => ({ getActiveRestaurantId: () => 'house-1' }))
vi.mock('../../services/api/menus', () => ({ getOnboardingProgress }))
vi.mock('../../services/api/settings', () => ({ settingsApi: { houseCurrency } }))
vi.mock('../../services/api/documents', () => ({ documentsApi: { list: docsList } }))
vi.mock('../../services/api/arrival', () => ({ readEvidenceRecorded, skipFolio: vi.fn() }))

import { AuthContext } from '../../contexts/AuthContext'
import { HouseStandingChip } from './HouseStandingChip'
import { dropHouseStandingReads } from '../../lib/houseStandingReads'

function mount(path = '/orders') {
  const user = s.role ? { role: s.role } : null
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthContext.Provider value={{ user } as never}>
        <MemoryRouter initialEntries={[path]}>
          <HouseStandingChip />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
}

/** menu current + money set = 2 of 4; no vendor, no invoice. */
function twoOfFour() {
  getOnboardingProgress.mockResolvedValue({ menu_current: true, menu_uploaded: true, vendor_added: false, next_steps: { money_set: true } })
  readEvidenceRecorded.mockResolvedValue(false)
  docsList.mockResolvedValue([])
}

beforeEach(() => {
  vi.clearAllMocks()
  dropHouseStandingReads()
  s.role = 'owner'
  s.nudge = false
  houseCurrency.mockResolvedValue({ readable: true, code: 'EUR' })
  twoOfFour()
})
afterEach(cleanup)

describe('HouseStandingChip', () => {
  it('says "2 of 4 set", links to /house and fills half the hairline', async () => {
    mount()
    const chip = await screen.findByTestId('house-standing-chip')
    expect(chip).toHaveTextContent('2 of 4 set')
    expect(chip).toHaveAttribute('href', '/house')
    expect(screen.getByTestId('house-standing-chip-fill')).toHaveStyle({ transform: 'scaleX(0.5)' })
  })

  it('a manager sees it too', async () => {
    s.role = 'manager'
    mount()
    expect(await screen.findByTestId('house-standing-chip')).toBeInTheDocument()
  })

  it('draws nothing, and reads nothing, for staff', async () => {
    s.role = 'staff'
    mount()
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByTestId('house-standing-chip')).toBeNull()
    expect(getOnboardingProgress).not.toHaveBeenCalled()
  })

  it.each(['/house', '/house/sheet'])('is hidden on %s and reads nothing', async (path) => {
    mount(path)
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByTestId('house-standing-chip')).toBeNull()
    expect(getOnboardingProgress).not.toHaveBeenCalled()
  })

  it('is hidden while the finish-setup banner shows', async () => {
    s.nudge = true
    mount()
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByTestId('house-standing-chip')).toBeNull()
  })

  it('is gone when the house is set (4 of 4)', async () => {
    getOnboardingProgress.mockResolvedValue({ menu_current: true, menu_uploaded: true, vendor_added: true, next_steps: { money_set: true } })
    readEvidenceRecorded.mockResolvedValue(true)
    mount()
    await waitFor(() => expect(readEvidenceRecorded).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByTestId('house-standing-chip')).toBeNull()
  })

  it('draws nothing while the reading goes on', async () => {
    getOnboardingProgress.mockReturnValue(new Promise(() => {}))
    mount()
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByTestId('house-standing-chip')).toBeNull()
  })

  it('a failed read never says 0 of 4, or any number', async () => {
    getOnboardingProgress.mockRejectedValue(new Error('down'))
    houseCurrency.mockResolvedValue({ readable: true, code: null })
    readEvidenceRecorded.mockResolvedValue(false)
    mount()
    await waitFor(() => expect(getOnboardingProgress).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByTestId('house-standing-chip')).toBeNull()
    expect(screen.queryByText(/of 4/)).toBeNull()
  })

  it('a route change makes no new request: the chip returns at once from what was read', async () => {
    const first = mount('/orders')
    await screen.findByTestId('house-standing-chip')
    first.unmount()
    mount('/inventory')
    expect(screen.getByTestId('house-standing-chip')).toHaveTextContent('2 of 4 set')
    expect(getOnboardingProgress).toHaveBeenCalledTimes(1)
    expect(docsList).toHaveBeenCalledTimes(1)
  })

  it('a failed read is never kept: the next mount reads again and may then count', async () => {
    getOnboardingProgress.mockRejectedValueOnce(new Error('down'))
    houseCurrency.mockResolvedValueOnce({ readable: false, code: null })
    const first = mount('/orders')
    await waitFor(() => expect(getOnboardingProgress).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByTestId('house-standing-chip')).toBeNull()
    first.unmount()
    twoOfFour()
    mount('/inventory')
    expect(await screen.findByTestId('house-standing-chip')).toHaveTextContent('2 of 4 set')
    expect(getOnboardingProgress).toHaveBeenCalledTimes(2)
  })

  it('the hairline tweens scaleX only (240 ms), from the left, from the right in rtl, and not under reduced motion', () => {
    const css = readFileSync(join(__dirname, 'house-header.css'), 'utf8')
    const fill = css.slice(css.indexOf('.mdv-hdr__setup-fill {'))
    expect(fill).toMatch(/transform-origin: left/)
    expect(fill).toMatch(/transition: transform 240ms cubic-bezier\(0\.16, 1, 0\.3, 1\)/)
    expect(css).toMatch(/\[dir='rtl'\] \.mdv-hdr__setup-fill \{\s*transform-origin: right/)
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.mdv-hdr__setup-fill \{\s*transition: none/)
  })
})
