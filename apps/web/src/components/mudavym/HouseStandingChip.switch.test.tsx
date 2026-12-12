/**
 * The header switches house in place (no navigation): the chip reads again for the new house and never
 * keeps the last house's count (onboarding-r114 fixer: it bypassed forgetHouseReads' rule).
 */
import { act, render, screen, waitFor, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ house: 'house-a' }))
const { getOnboardingProgress, houseCurrency, docsList, readEvidenceRecorded } = vi.hoisted(() => ({
  getOnboardingProgress: vi.fn(),
  houseCurrency: vi.fn(),
  docsList: vi.fn(),
  readEvidenceRecorded: vi.fn(),
}))

vi.mock('../../contexts/AuthContext', async () => {
  const React = await import('react')
  const AuthContext = React.createContext<unknown>(undefined)
  return { AuthContext, useAuth: () => ({ user: { role: 'owner' } }) }
})
vi.mock('../../guidance/useSetupNudge', () => ({ useSetupNudgeShowing: () => false }))
vi.mock('../../services/api/client', () => ({ getActiveRestaurantId: () => h.house }))
vi.mock('../../services/api/menus', () => ({ getOnboardingProgress }))
vi.mock('../../services/api/settings', () => ({ settingsApi: { houseCurrency } }))
vi.mock('../../services/api/documents', () => ({ documentsApi: { list: docsList } }))
vi.mock('../../services/api/arrival', () => ({ readEvidenceRecorded, skipFolio: vi.fn() }))

import { AuthContext } from '../../contexts/AuthContext'
import { useAuthStore } from '../../stores'
import { HouseStandingChip } from './HouseStandingChip'
import { dropHouseStandingReads } from '../../lib/houseStandingReads'

const progress = (vendor: boolean) => ({ menu_current: true, menu_uploaded: true, vendor_added: vendor, next_steps: { money_set: true } })

beforeEach(() => {
  vi.clearAllMocks()
  dropHouseStandingReads()
  h.house = 'house-a'
  useAuthStore.setState({ activeRestaurantId: 'house-a' })
  houseCurrency.mockResolvedValue({ readable: true, code: 'EUR' })
  readEvidenceRecorded.mockResolvedValue(false)
  docsList.mockResolvedValue([])
  getOnboardingProgress.mockResolvedValue(progress(false))
})
afterEach(cleanup)

const mount = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthContext.Provider value={{ user: { role: 'owner' } } as never}>
        <MemoryRouter initialEntries={['/orders']}>
          <HouseStandingChip />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )

describe('HouseStandingChip across a house switch', () => {
  it('[REVERT-FAILS] reads again for the new house: 2 of 4 in A, 3 of 4 in B', async () => {
    mount()
    expect(await screen.findByText('2 of 4 set')).toBeInTheDocument()
    getOnboardingProgress.mockResolvedValue(progress(true))
    await act(async () => {
      h.house = 'house-b'
      useAuthStore.setState({ activeRestaurantId: 'house-b' })
    })
    await waitFor(() => expect(screen.getByTestId('house-standing-chip')).toHaveTextContent('3 of 4 set'))
    expect(screen.queryByText('2 of 4 set')).toBeNull()
  })
})
