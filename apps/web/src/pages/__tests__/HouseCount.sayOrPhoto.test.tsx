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
vi.mock('../../lib/mudavym/motion', async (actual) => ({ ...(await actual<object>()), prefersReducedMotion: () => true }))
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
  abort = vi.fn()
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

describe('an answer that arrives after the person has moved on', () => {
  const two = () =>
    h.getInventory.mockResolvedValue([
      { id: 'g1', wineName: 'Rakı', uom: 'bottle', lastCountedAt: null, isActive: true },
      { id: 'g2', wineName: 'Gin', uom: 'bottle', lastCountedAt: null, isActive: true },
    ])

  it('a photo read after Next fills neither the next card nor the card left behind, and keeps the next refusal', async () => {
    two()
    let resolve!: (v: unknown) => void
    h.estimateCountFromPhoto.mockReturnValue(new Promise((r) => (resolve = r)))
    h.submitSpotCount.mockResolvedValue(undefined)
    await page()
    await screen.findByLabelText('Photograph the shelf')
    await photo()
    fireEvent.change(field(), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(h.submitSpotCount).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId('house-count-counter')).toHaveTextContent('2 of 2'))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Type what is on the shelf')
    await act(async () => resolve({ suggestedQty: 7, confidence: 'high', note: 'ok' }))
    expect(field().value).toBe('')
    expect(screen.getByRole('alert')).toHaveTextContent('Type what is on the shelf')
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    await waitFor(() => expect(screen.getByTestId('house-count-counter')).toHaveTextContent('1 of 2'))
    expect(field().value).toBe('5')
    expect(h.submitSpotCount).toHaveBeenCalledTimes(1)
  })

  it('a spoken number that lands after Skip fills nothing, and the microphone is aborted', async () => {
    two()
    await page()
    fireEvent.click(await screen.findByRole('button', { name: 'Say the number' }))
    const heard = FakeRecognition.last!
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    await waitFor(() => expect(screen.getByTestId('house-count-counter')).toHaveTextContent('2 of 2'))
    expect(heard.abort).toHaveBeenCalled()
    act(() => heard.say('seven'))
    expect(field().value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    await waitFor(() => expect(screen.getByTestId('house-count-counter')).toHaveTextContent('1 of 2'))
    expect(field().value).toBe('')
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
    ['one hundred', null],
    ['a hundred and twenty', null],
    ['twelve hundred', null],
    ['two dozen', null],
    ['minus three', null],
    ['a thousand', null],
    ['2 dozen', null],
    ['-3', null],
    ['twenty and five', 25],
    ['', null],
  ])('%s -> %s', (said, n) => {
    expect(readSpokenCount(said)).toBe(n)
  })
})
