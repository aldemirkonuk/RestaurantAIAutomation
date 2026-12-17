/** r114 onboarding-r114-g1: /house "Send sales as they happen" — a key shown once, then the first sale. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { completeHold } from '../../__tests__/utils/seal'

const h = vi.hoisted(() => ({
  getTillKey: vi.fn(),
  mintTillKey: vi.fn(),
  getPosStatus: vi.fn(),
  dryRunTill: vi.fn(),
}))
vi.mock('../../services/api/posHub', () => ({
  getTillKey: h.getTillKey,
  mintTillKey: h.mintTillKey,
  getPosStatus: h.getPosStatus,
  dryRunTill: h.dryRunTill,
  tillWebhookUrl: (path: string) => `https://gw.test/api/v1${path}`,
}))

import { TILL_POLL_MS, TILL_WAIT_MS, TillLive, sampleCheck } from './TillLive'

const HOUSE = 'h1'
const MINTED = {
  provider: 'generic_webhook',
  path: `/pos-hub/webhook/generic_webhook/${HOUSE}`,
  secret: 'f'.repeat(64),
  rotated: false,
  signing: 'X-Pos-Hub-Signature: hex HMAC-SHA256',
}
const status = (checks: number) => ({
  unavailable: false,
  totalChecks: checks,
  sources: checks ? [{ source: 'generic_webhook', checks, open: 0, latest: null }] : [],
})
const hhmm = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })

beforeEach(() => {
  vi.clearAllMocks()
  h.getTillKey.mockResolvedValue({ exists: false, provider: null, createdAt: null, rotatedAt: null })
  h.mintTillKey.mockResolvedValue(MINTED)
  h.getPosStatus.mockResolvedValue(status(0))
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true })
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
})
afterEach(() => {
  vi.useRealTimers()
})

async function makeKey() {
  render(<TillLive houseId={HOUSE} />)
  fireEvent.click(await screen.findByRole('button', { name: "Make the till's key" }))
  await screen.findByTestId('house-till-key')
}

describe('TillLive', () => {
  it('[REVERT-FAILS] shows the address and the key once, each with a 44 px Copy', async () => {
    await makeKey()
    expect(h.mintTillKey).toHaveBeenCalledWith(HOUSE)
    expect(screen.getByText(`https://gw.test/api/v1/pos-hub/webhook/generic_webhook/${HOUSE}`)).toBeTruthy()
    expect(screen.getByTestId('house-till-secret').textContent).toBe(MINTED.secret)
    for (const name of ['Copy the address', 'Copy the key', 'Copy the sample']) {
      const b = screen.getByRole('button', { name })
      expect(b.className).toContain('min-h-11')
      expect(b.className).toContain('min-w-11')
    }
    fireEvent.click(screen.getByRole('button', { name: 'Copy the key' }))
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(MINTED.secret))
    expect(screen.getByText(/"externalCheckId": "MUDAVYM-TEST-\d+"/)).toBeTruthy()
  })

  it('[REVERT-FAILS] says Waiting, then First sale arrived HH:MM when a check comes in; no spinner, no tween', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    h.getPosStatus.mockResolvedValueOnce(status(3)).mockResolvedValueOnce(status(3)).mockResolvedValue(status(4))
    await makeKey()
    const line = screen.getByTestId('house-till-first-sale')
    expect(line.textContent).toBe('Waiting for the first sale')
    expect(line.className).toContain('min-h-6')
    expect(line.className).not.toMatch(/animate-|transition/)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TILL_POLL_MS)
    })
    expect(line.textContent).toBe('Waiting for the first sale')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TILL_POLL_MS)
    })
    expect(line.textContent).toBe(`First sale arrived ${hhmm(new Date())}`)
    const asked = h.getPosStatus.mock.calls.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TILL_POLL_MS * 3)
    })
    expect(h.getPosStatus.mock.calls.length).toBe(asked)
    expect(screen.getByTestId('house-till-live').querySelector('[class*="animate-spin"]')).toBeNull()
  })

  it('[REVERT-FAILS] stops asking after 15 minutes and offers Look again', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    await makeKey()
    // A literal 15 minutes and 10 s, not the exported constants: a longer
    // wait or a slower ask must fail here.
    expect([TILL_WAIT_MS, TILL_POLL_MS]).toEqual([15 * 60_000, 10_000])
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15 * 60_000)
    })
    expect(screen.getByTestId('house-till-first-sale').textContent).toBe('No sale has arrived in 15 minutes.')
    const asked = h.getPosStatus.mock.calls.length
    expect(asked).toBeLessThanOrEqual(TILL_WAIT_MS / TILL_POLL_MS + 1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TILL_POLL_MS * 5)
    })
    expect(h.getPosStatus.mock.calls.length).toBe(asked)
    fireEvent.click(screen.getByRole('button', { name: 'Look again' }))
    expect(screen.getByTestId('house-till-first-sale').textContent).toBe('Waiting for the first sale')
  })

  it('asks nothing while the page is not seen', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    await makeKey()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TILL_POLL_MS * 3)
    })
    expect(h.getPosStatus).not.toHaveBeenCalled()
  })

  it('[REVERT-FAILS] a house that has a key is not re-keyed by a tap: making a new one is a hold', async () => {
    h.getTillKey.mockResolvedValue({ exists: true, provider: 'generic_webhook', createdAt: '2029-10-01T10:00:00Z', rotatedAt: null })
    render(<TillLive houseId={HOUSE} />)
    await screen.findByText(/The till has its own key since/)
    expect(screen.queryByRole('button', { name: "Make the till's key" })).toBeNull()
    const hold = screen.getByRole('button', { name: /Hold to make a new key/ })
    fireEvent.click(hold)
    expect(h.mintTillKey).not.toHaveBeenCalled()
    completeHold(hold)
    await waitFor(() => expect(h.mintTillKey).toHaveBeenCalledWith(HOUSE))
    expect((await screen.findByTestId('house-till-secret')).textContent).toBe(MINTED.secret)
  })

  it('a refused mint says nothing changed and shows no key', async () => {
    h.mintTillKey.mockRejectedValue(Object.assign(new Error('403'), { response: { status: 403 } }))
    render(<TillLive houseId={HOUSE} />)
    fireEvent.click(await screen.findByRole('button', { name: "Make the till's key" }))
    expect((await screen.findByRole('alert')).textContent).toBe('The key was not made. Nothing changed; try again.')
    expect(screen.queryByTestId('house-till-secret')).toBeNull()
  })

  it('[REVERT-FAILS] the sample is a test sale for the dry-run address: dated now, never a real-looking check', async () => {
    const now = new Date('2026-12-12T10:00:00Z')
    const [check] = JSON.parse(sampleCheck(now))
    expect(check.externalCheckId).toBe(`MUDAVYM-TEST-${now.getTime()}`)
    expect(check.closedAt).toBe('2026-12-12T10:00:00.000Z')
    expect(Date.parse(check.openedAt)).toBeLessThan(now.getTime())
    await makeKey()
    const text = document.body.textContent ?? ''
    expect(text).toContain('/dry-run')
    expect(text).toContain(`generic_webhook:${HOUSE}:dry-run.`)
    expect(text).not.toContain('T-1001')
    expect(text).not.toContain('2029')
  })
})

describe('TillLive: what a reload says about sales (r115 onb-5)', () => {
  const keyed = { exists: true, provider: 'generic_webhook', createdAt: '2026-12-01T10:00:00Z', rotatedAt: null }

  it('[REVERT-FAILS] reads the status on load and names the last sale', async () => {
    h.getTillKey.mockResolvedValue(keyed)
    const at = new Date(2026, 11, 11, 17, 59)
    h.getPosStatus.mockResolvedValue({
      unavailable: false,
      windowDays: 30,
      sources: [{ source: 'generic_webhook', checks: 3, open: 0, latest: at.toISOString() }],
    })
    render(<TillLive houseId={HOUSE} />)
    await waitFor(() => expect(screen.getByTestId('house-till-standing').textContent).toBe('Last sale 12/11 17:59'))
    expect(h.getPosStatus).toHaveBeenCalledWith(HOUSE)
  })

  it('says no sale yet, with the window it read, when none has arrived', async () => {
    h.getTillKey.mockResolvedValue(keyed)
    render(<TillLive houseId={HOUSE} />)
    await waitFor(() =>
      expect(screen.getByTestId('house-till-standing').textContent).toBe('No sale yet in the last 30 days.'),
    )
  })

  it('a sale from another source is not this till\'s last sale', async () => {
    h.getTillKey.mockResolvedValue(keyed)
    h.getPosStatus.mockResolvedValue({
      unavailable: false,
      sources: [{ source: 'toast', checks: 9, open: 0, latest: '2026-12-10T10:00:00Z' }],
    })
    render(<TillLive houseId={HOUSE} />)
    await waitFor(() => expect(screen.getByTestId('house-till-standing').textContent).toMatch(/^No sale yet/))
  })

  it.each([
    ['a failed read', () => h.getPosStatus.mockRejectedValue(new Error('down'))],
    ['an unavailable read', () => h.getPosStatus.mockResolvedValue({ unavailable: true, sources: null })],
  ])('%s says it could not read, never "No sale yet"', async (_name, arrange) => {
    h.getTillKey.mockResolvedValue(keyed)
    arrange()
    render(<TillLive houseId={HOUSE} />)
    await waitFor(() =>
      expect(screen.getByTestId('house-till-standing').textContent).toMatch(/could not read whether a sale/),
    )
    expect(screen.getByTestId('house-till-standing').textContent).not.toMatch(/No sale yet/)
  })
})

describe('TillLive: the dry-run button (r115 onb-5)', () => {
  it('[REVERT-FAILS] signs the sample with the key on screen and says what was read, writing nothing', async () => {
    h.dryRunTill.mockResolvedValue({ checks: 1, lines: 1, linked: 0, unlinked: 1 })
    await makeKey()
    fireEvent.click(screen.getByRole('button', { name: 'Try the sample here' }))
    await waitFor(() =>
      expect(screen.getByTestId('house-till-dry').textContent).toBe(
        'Read 1 sale, 1 line: 0 matched to goods, 1 not matched yet. Nothing was written.',
      ),
    )
    expect(h.dryRunTill).toHaveBeenCalledWith(MINTED.path, MINTED.secret, MINTED.provider, HOUSE, expect.stringContaining('MUDAVYM-TEST-'))
  })

  it('says a refused sample was not read', async () => {
    h.dryRunTill.mockRejectedValue(new Error('401'))
    await makeKey()
    fireEvent.click(screen.getByRole('button', { name: 'Try the sample here' }))
    await waitFor(() => expect(screen.getByTestId('house-till-dry').textContent).toMatch(/not accepted/))
  })
})
