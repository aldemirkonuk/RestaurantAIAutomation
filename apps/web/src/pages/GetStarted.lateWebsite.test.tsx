/** The website field stays put when the picked place answers late. */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { navigate, createFirstHouse, importMenuFromUrl, nextPlace, pick, maps } = vi.hoisted(() => ({
  maps: { on: true },
  navigate: vi.fn(),
  createFirstHouse: vi.fn(),
  importMenuFromUrl: vi.fn(),
  nextPlace: { current: null as Record<string, unknown> | null },
  pick: { current: (_place: unknown) => {} },
}))

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => navigate }
})
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { name: 'Selin Kaya', restaurantId: '', role: null, emailVerified: true },
    loading: false,
    createFirstHouse,
    signInWithSession: vi.fn(),
  }),
}))
vi.mock('../services/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/api/client')>()),
  apiClient: { patch: vi.fn().mockResolvedValue({}) },
}))
vi.mock('../services/api/menus', () => ({ importMenu: vi.fn(), importMenuFromUrl }))
vi.mock('../lib/browserTimezone', () => ({ getBrowserTimezone: () => 'Europe/Istanbul' }))
vi.mock('../components/brand/BrandMark', () => ({ BrandMark: () => <span>Mudavym</span> }))
vi.mock('../lib/googleMaps', () => ({ isMapsConfigured: () => maps.on }))
vi.mock('../components/ui/PlacesAutocomplete', () => ({
  warmPlaces: vi.fn(),
  PlacesAutocomplete: (props: { onPlaceSelect: (place: unknown) => void }) => {
    pick.current = props.onPlaceSelect
    return (
      <button type="button" onClick={() => props.onPlaceSelect(nextPlace.current)}>
        Pick the place
      </button>
    )
  },
}))
vi.mock('../components/ui/CountryCombobox', () => ({
  CountryCombobox: ({ value, onChange }: { value: string; onChange: (next: string) => void }) => (
    <input aria-label="Country" value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}))
vi.mock('../components/onboarding/MenuCsvUpload', () => ({ MenuCsvUpload: () => null }))
vi.mock('../components/onboarding/MenuScanUpload', () => ({ MenuScanUpload: () => null }))
vi.mock('../components/onboarding/MenuManualEntry', () => ({ MenuManualEntry: () => null }))

import GetStarted from './GetStarted'

const place = (over: Record<string, unknown>) => ({
  placeName: 'Meyhane',
  streetAddress: '1 House Street',
  city: 'Istanbul',
  stateProvince: '',
  postalCode: '',
  country: 'Türkiye',
  countryCode: 'TR',
  neighborhood: '',
  latitude: 41,
  longitude: 29,
  googlePlaceId: 'place-1',
  phone: '+90 212 555 0000',
  utcOffsetMinutes: 180,
  ...over,
})

async function openTheMenuStep(website?: string | null) {
  nextPlace.current = place(website === undefined ? {} : { websiteUri: website })
  render(<MemoryRouter><GetStarted /></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: 'Pick the place' }))
  fireEvent.click(screen.getByRole('button', { name: 'This is us' }))
  await screen.findByRole('heading', { name: 'Your menu' })
}

const offer = () => screen.queryByRole('button', { name: /^Read the menu from / })

beforeEach(() => {
  vi.clearAllMocks()
  maps.on = true
  sessionStorage.clear()
  createFirstHouse.mockResolvedValue({ detailsLoaded: true })
})

describe('GetStarted: a website that arrives late', () => {
  it('a place answered after the step opened keeps the same field on the page', async () => {
    await openTheMenuStep(null)
    const field = screen.getByLabelText('Or the menu on your website')
    act(() => pick.current(place({ websiteUri: 'https://meyhane.com.tr' })))
    expect(screen.getByLabelText('Or the menu on your website')).toBe(field)
    expect(offer()).toHaveTextContent('Read the menu from meyhane.com.tr')
  })
})
