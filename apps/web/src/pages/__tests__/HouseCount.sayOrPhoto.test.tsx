/** r112 onboarding g3: the first count can be said or photographed; both only fill the field. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  getInventory: vi.fn(),
  estimateCountFromPhoto: vi.fn(),
  getDataTerms: vi.fn(),
  apiGet: vi.fn(),
  submitSpotCount: vi.fn(),
}))

vi.mock('../../services/api/inventory', () => ({ getInventory: h.getInventory, estimateCountFromPhoto: h.estimateCountFromPhoto }))
vi.mock('../../services/api/dataTerms', () => ({ getDataTerms: h.getDataTerms }))
vi.mock('../../services/api/client', () => ({ apiClient: { get: h.apiGet }, getActiveRestaurantId: () => 'stored-other-house' }))
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { restaurantId: 'r1' } }) }))
vi.mock('../../lib/spotCountOutbox', () => ({ submitSpotCount: h.submitSpotCount, newClientCountId: () => 'k1' }))
vi.mock('../../lib/mudavym/motion', () => ({ prefersReducedMotion: () => true }))
vi.mock('../../components/brand/BrandMark', () => ({ BrandMark: () => <span>Mudavym</span> }))

import HouseCount from '../HouseCount'
import { readSpokenCount } from '../../components/onboarding/CountAssist'

class FakeRecognition {
  static last: FakeRecognition | null = null
  lang = ''
  continuous = true
  interimResults = true
  onresult: ((e: unknown) => void) | null = null
  onerror: (() => void) | null = null
  onend: (() => void) | null = null
  start = vi.fn()
  stop = vi.fn()
  constructor() {
    FakeRecognition.last = this
  }
  say(text: string) {
    this.onresult?.({ results: [[{ transcript: text }]] })
    this.onend?.()
  }
}

const page = async () => {
  render(<MemoryRouter><HouseCount /></MemoryRouter>)
  await screen.findByTestId('house-count-card')
}
const field = () => screen.getByRole('textbox') as HTMLInputElement
const photo = async () => {
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Photograph the shelf'), {
      target: { files: [new File(['x'], 'shelf.jpg', { type: 'image/jpeg' })] },
    })
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  h.getInventory.mockResolvedValue([{ id: 'g1', wineName: 'Rakı', uom: 'bottle', lastCountedAt: null, isActive: true }])
  h.apiGet.mockResolvedValue({ data: [] })
  h.getDataTerms.mockResolvedValue({ readable: true, current: true })
  ;(window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = FakeRecognition
})
afterEach(() => {
  delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition
})

describe('the first count: say the number or photograph the shelf', () => {
  it('both stay hidden until the house has accepted its data terms', async () => {
    h.getDataTerms.mockResolvedValue({ readable: true, current: false })
    await page()
    await waitFor(() => expect(h.getDataTerms).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Say the number' })).toBeNull()
    expect(screen.queryByLabelText('Photograph the shelf')).toBeNull()
  })

  it('"Say the number" shows only when the browser can listen', async () => {
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition
    await page()
    await screen.findByLabelText('Photograph the shelf')
    expect(screen.queryByRole('button', { name: 'Say the number' })).toBeNull()
  })

  it('the photo control takes any image and asks for no camera', async () => {
    await page()
    const input = (await screen.findByLabelText('Photograph the shelf')) as HTMLInputElement
    expect(input.accept).toBe('image/*')
    expect(input.hasAttribute('capture')).toBe(false)
    expect(screen.getByText(/A photo goes to our counting model; what you say goes to your browser's speech service/)).toBeInTheDocument()
  })

  it('a photo asks for the session house, fills the field and says open bottles count as whole; nothing is written', async () => {
    h.estimateCountFromPhoto.mockResolvedValue({ suggestedQty: 7, confidence: 'high', note: 'ok' })
    await page()
    await screen.findByLabelText('Photograph the shelf')
    await photo()
    await waitFor(() => expect(field().value).toBe('7'))
    expect(h.estimateCountFromPhoto).toHaveBeenCalledWith('g1', expect.any(String), 'r1')
    expect(screen.getByTestId('house-count-assist-note')).toHaveTextContent('Open bottles count as whole here; check it.')
    expect(h.submitSpotCount).not.toHaveBeenCalled()
  })

  it('a low-confidence or empty answer fills nothing and shows the note', async () => {
    h.estimateCountFromPhoto.mockResolvedValue({ suggestedQty: 4, confidence: 'low', note: 'The shelf is too dark to count.' })
    await page()
    await screen.findByLabelText('Photograph the shelf')
    await photo()
    expect(await screen.findByText('The shelf is too dark to count.')).toBeInTheDocument()
    expect(field().value).toBe('')
  })

  it('a spoken whole number fills the field, and Next still writes it', async () => {
    await page()
    fireEvent.click(await screen.findByRole('button', { name: 'Say the number' }))
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('Listening')
    act(() => FakeRecognition.last!.say('twenty four'))
    expect(field().value).toBe('24')
    expect(h.submitSpotCount).not.toHaveBeenCalled()
  })

  it('a spoken fraction or a number past 99 fills nothing', async () => {
    await page()
    fireEvent.click(await screen.findByRole('button', { name: 'Say the number' }))
    act(() => FakeRecognition.last!.say('two and a half'))
    expect(field().value).toBe('')
    expect(screen.getByTestId('house-count-assist-note')).toHaveTextContent('Say one whole number up to 99')
  })
})

describe('readSpokenCount', () => {
  it.each([
    ['12', 12],
    ['seven', 7],
    ['ninety nine', 99],
    ['forty-two bottles', 42],
    ['100', null],
    ['2.5', null],
    ['three and a half', null],
    ['five twenty', null],
    ['1 and 2', null],
    ['', null],
  ])('%s -> %s', (said, n) => {
    expect(readSpokenCount(said)).toBe(n)
  })
})
