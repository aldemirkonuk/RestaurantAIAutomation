/**
 * B3 walk: /get-started saved a hand-typed slip ("United States12 Test Street")
 * as the house's country, so the money stayed empty and the menu step read
 * "currency not recorded". A typed country the list does not know is now said
 * once before the house opens; a second press keeps it (the list has no row
 * for every place a house can stand), and a country from a picked place passes.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { navigate, createFirstHouse, patch, placeProps, nextPlace, browserZone, maps, who, houseCurrency } = vi.hoisted(() => ({
  who: { current: { name: 'Selin Kaya', restaurantId: '', role: null as string | null, emailVerified: true } },
  houseCurrency: vi.fn(),
  maps: { on: true },
  navigate: vi.fn(),
  createFirstHouse: vi.fn(),
  patch: vi.fn(),
  placeProps: { current: null as Record<string, unknown> | null },
  nextPlace: { current: null as Record<string, unknown> | null },
  browserZone: { current: 'America/New_York' as string | undefined },
}))

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => navigate }
})
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: who.current,
    loading: false,
    createFirstHouse,
    signInWithSession: vi.fn(),
  }),
}))
vi.mock('../../services/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/api/client')>()),
  apiClient: { patch },
}))
vi.mock('../../services/api/menus', () => ({ importMenu: vi.fn() }))
vi.mock('../../services/api/settings', () => ({ settingsApi: { houseCurrency } }))
vi.mock('../../lib/browserTimezone', () => ({ getBrowserTimezone: () => browserZone.current }))
vi.mock('../../components/brand/BrandMark', () => ({ BrandMark: () => <span>Mudavym</span> }))
vi.mock('../../lib/googleMaps', () => ({ isMapsConfigured: () => maps.on }))
vi.mock('../../components/ui/PlacesAutocomplete', () => ({
  warmPlaces: vi.fn(),
  PlacesAutocomplete: (props: { onPlaceSelect: (place: unknown) => void }) => {
    placeProps.current = props as unknown as Record<string, unknown>
    return (
      <button type="button" onClick={() => props.onPlaceSelect(nextPlace.current)}>
        Pick the place
      </button>
    )
  },
}))
vi.mock('../../components/ui/CountryCombobox', () => ({
  CountryCombobox: ({ value, onChange }: { value: string; onChange: (next: string) => void }) => (
    <label>
      Country: {value}
      <input aria-label="Country" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  ),
}))
vi.mock('../../components/onboarding/MenuCsvUpload', () => ({ MenuCsvUpload: () => null }))
vi.mock('../../components/onboarding/MenuScanUpload', () => ({ MenuScanUpload: () => null }))
vi.mock('../../components/onboarding/MenuManualEntry', () => ({
  MenuManualEntry: ({ currency }: { currency?: string | null }) => <output data-testid="typed-money">{currency ?? 'none'}</output>,
}))

import GetStarted from '../GetStarted'
import { countryByName } from '../../lib/countries'

const page = () => <MemoryRouter><GetStarted /></MemoryRouter>

beforeEach(() => {
  vi.clearAllMocks()
  maps.on = false
  browserZone.current = 'Europe/Istanbul'
  who.current = { name: 'Selin Kaya', restaurantId: '', role: null, emailVerified: true }
  sessionStorage.clear()
  createFirstHouse.mockResolvedValue({ detailsLoaded: true })
  patch.mockResolvedValue({})
  houseCurrency.mockResolvedValue({ restaurantId: 'r1', code: 'TRY', country: 'TR', readable: true, reason: null, statedAt: null })
})

const fill = (country: string) => {
  fireEvent.change(screen.getByLabelText('Restaurant name'), { target: { value: 'Meyhane' } })
  fireEvent.change(screen.getByLabelText('Address'), { target: { value: '12 Test Street' } })
  fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Lansing' } })
  fireEvent.change(screen.getByLabelText('Country'), { target: { value: country } })
}
const press = () => fireEvent.click(screen.getByRole('button', { name: 'This is us' }))
const SLIP = 'United States12 Test Street'

describe('GetStarted: a typed country the list does not know', () => {
  it('is said before the house opens, and nothing is created', async () => {
    render(page())
    fill(SLIP)
    press()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(
      `"${SLIP}" is not on the country list, so the house cannot take its clock or money from it. Choose the country from the list, or press "This is us" again to keep it as typed.`,
    )
    expect(createFirstHouse).not.toHaveBeenCalled()
  })

  it('a second press keeps it as typed', async () => {
    render(page())
    fill(SLIP)
    press()
    await screen.findByRole('alert')
    press()
    await screen.findByRole('heading', { name: 'Your menu' })
    expect(createFirstHouse).toHaveBeenCalledTimes(1)
    expect(createFirstHouse).toHaveBeenCalledWith(expect.objectContaining({ country: SLIP, currency: undefined }))
  })

  it('a changed text is asked about again: only the text that was kept passes', async () => {
    render(page())
    fill(SLIP)
    press()
    await screen.findByRole('alert')
    fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'Narnia' } })
    press()
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/^"Narnia" is not on the country list/))
    expect(createFirstHouse).not.toHaveBeenCalled()
  })

  it('a country the list knows by another spelling opens on the first press, with its money', async () => {
    browserZone.current = 'America/Detroit'
    render(page())
    fill('usa')
    press()
    await screen.findByRole('heading', { name: 'Your menu' })
    // The money is the table's own for the country, read rather than pinned.
    const money = countryByName('United States')?.currency
    expect(money).toBeTruthy()
    expect(createFirstHouse).toHaveBeenCalledWith(expect.objectContaining({ country: 'usa', currency: money }))
  })

  it('a picked place passes even where the list has no row for its country', async () => {
    maps.on = true
    nextPlace.current = {
      placeName: 'Dim Sum House', streetAddress: '1 Queen\'s Road', city: 'Hong Kong', stateProvince: '',
      postalCode: '', country: 'Hong Kong', countryCode: 'HK', neighborhood: '', latitude: 22.28,
      longitude: 114.16, googlePlaceId: 'place-hk', phone: '', utcOffsetMinutes: 480,
    }
    browserZone.current = 'Asia/Hong_Kong'
    render(page())
    fireEvent.click(screen.getByRole('button', { name: 'Pick the place' }))
    press()
    await screen.findByRole('heading', { name: 'Your menu' })
    expect(createFirstHouse).toHaveBeenCalledWith(expect.objectContaining({ country: 'Hong Kong' }))
  })
})
