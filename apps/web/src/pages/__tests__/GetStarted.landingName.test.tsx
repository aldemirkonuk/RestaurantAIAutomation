/**
 * r111 onboarding g3: the name typed on the landing opens /get-started filled,
 * once; a name already typed on /get-started wins over it.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => navigate }
})
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { name: 'Selin Kaya', userId: 'u1', restaurantId: '', role: null, emailVerified: true },
    loading: false,
    createFirstHouse: vi.fn(),
    signInWithSession: vi.fn(),
  }),
}))
vi.mock('../../services/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/api/client')>()),
  apiClient: { patch: vi.fn() },
}))
vi.mock('../../services/api/menus', () => ({ importMenu: vi.fn() }))
vi.mock('../../lib/browserTimezone', () => ({ getBrowserTimezone: () => 'America/New_York' }))
vi.mock('../../components/brand/BrandMark', () => ({ BrandMark: () => <span>Mudavym</span> }))
vi.mock('../../lib/googleMaps', () => ({ isMapsConfigured: () => false }))
vi.mock('../../components/ui/PlacesAutocomplete', () => ({ warmPlaces: vi.fn(), PlacesAutocomplete: () => null }))
vi.mock('../../components/ui/CountryCombobox', () => ({
  CountryCombobox: ({ value }: { value: string }) => <input aria-label="Country" value={value} readOnly />,
}))
vi.mock('../../components/onboarding/MenuCsvUpload', () => ({ MenuCsvUpload: () => null }))
vi.mock('../../components/onboarding/MenuScanUpload', () => ({ MenuScanUpload: () => null }))
vi.mock('../../components/onboarding/MenuManualEntry', () => ({ MenuManualEntry: () => null }))

import GetStarted from '../GetStarted'

const LANDING = 'mudavym:landing-house-name'
const DRAFT = 'mudavym:get-started-draft'
const name = () => (screen.getByLabelText('Restaurant name') as HTMLInputElement).value
const page = () => render(<MemoryRouter><GetStarted /></MemoryRouter>)

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
})
afterEach(cleanup)

describe('GetStarted: the name from the landing', () => {
  it('opens with the landing name filled', () => {
    sessionStorage.setItem(LANDING, JSON.stringify({ name: 'Meyhane Fethiye', at: Date.now() }))
    page()
    expect(name()).toBe('Meyhane Fethiye')
  })

  it('is read once: leaving the page clears it', () => {
    sessionStorage.setItem(LANDING, JSON.stringify({ name: 'Meyhane Fethiye', at: Date.now() }))
    page().unmount()
    expect(sessionStorage.getItem(LANDING)).toBeNull()
  })

  it('a name already kept in this tab\'s draft wins over the landing\'s', () => {
    sessionStorage.setItem(LANDING, JSON.stringify({ name: 'Landing house', at: Date.now() }))
    sessionStorage.setItem(
      DRAFT,
      JSON.stringify({ restaurantName: 'Typed house', u: 'u1', at: Date.now(), currencyChoice: null, pickedZone: '' }),
    )
    page()
    expect(name()).toBe('Typed house')
  })

  it('with no landing name the field is empty, as today', () => {
    page()
    expect(name()).toBe('')
  })
})
