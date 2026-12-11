/** r111 onboarding-g4: "Stuck? Ask a person" on the signed-in onboarding pages. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { apiGet, apiPost, terms, motion } = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  terms: { busy: false },
  motion: { reduced: true, animate: vi.fn() },
}))

// setup.ts draws the line as nothing for the page suites; this suite is the line.
vi.unmock('./SetupQuestion')
vi.mock('../../services/api/client', () => ({ apiClient: { get: apiGet, post: apiPost } }))
vi.mock('../../hooks/queries/useDataTerms', () => ({ useDataTermsSignInBusy: () => terms.busy }))
vi.mock('../../lib/mudavym/motion', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/mudavym/motion')>()
  return {
    ...actual,
    useReducedMotion: () => motion.reduced,
    animate: (...args: Parameters<typeof actual.animate>) => {
      motion.animate(...args)
      return actual.animate(...args)
    },
  }
})

import { SetupQuestion } from './SetupQuestion'

const line = () => screen.queryByRole('button', { name: 'Stuck? Ask a person' })

beforeEach(() => {
  vi.clearAllMocks()
  terms.busy = false
  motion.reduced = true
  apiGet.mockResolvedValue({ data: { available: true } })
  apiPost.mockResolvedValue({ data: { sentTo: 'owner@house.test' } })
})

describe('SetupQuestion', () => {
  it('no inbox ({ available: false }) hides the line, and its slot is still held', async () => {
    apiGet.mockResolvedValue({ data: { available: false } })
    render(<SetupQuestion step="house" />)
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/support/setup-question'))
    await act(async () => {})
    expect(line()).toBeNull()
    expect(screen.getByTestId('setup-question').className).toContain('min-h-[44px]')
  })

  it('an answer that does not say available hides the line', async () => {
    apiGet.mockResolvedValue({ data: {} })
    render(<SetupQuestion step="house" />)
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/support/setup-question'))
    await act(async () => {})
    expect(line()).toBeNull()
  })

  it('a 404 (an older gateway) hides the line, and its slot is still held', async () => {
    apiGet.mockRejectedValue({ response: { status: 404 } })
    render(<SetupQuestion step="house" />)
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/support/setup-question'))
    await act(async () => {})
    expect(line()).toBeNull()
    expect(screen.getByTestId('setup-question').className).toContain('min-h-[44px]')
  })

  it('asks a person: says what is sent, posts the step and the words, and answers in the held slot', async () => {
    render(<SetupQuestion step="house-menu" />)
    await waitFor(() => expect(line()).toBeTruthy())
    fireEvent.click(line()!)
    expect(screen.getByText('We send your question and where you are in setup.')).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox', { name: 'Your question' }), { target: { value: '  The photo will not read  ' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    })
    expect(apiPost).toHaveBeenCalledWith('/support/setup-question', { step: 'house-menu', text: 'The photo will not read' })
    expect(apiPost.mock.calls[0][1]).not.toHaveProperty('restaurantId')
    expect(screen.getByTestId('setup-question-answer').textContent).toBe('We write back to owner@house.test within a day.')
  })

  it('waits while the data-terms sheet is up, then opens: one overlay on top', async () => {
    terms.busy = true
    const view = render(<SetupQuestion step="get-started" />)
    await waitFor(() => expect(line()).toBeTruthy())
    fireEvent.click(line()!)
    expect(screen.queryByRole('dialog')).toBeNull()
    terms.busy = false
    view.rerender(<SetupQuestion step="get-started" />)
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy())
  })

  // Under reduced motion the Panel opens with no animation, and leaves on the
  // plain fade the exit token keeps for reduced motion (motion.ts `reducedMs`;
  // #1861, Sheet.exit.test): opacity only, never any travel (train B4 seam).
  it('under reduced motion the Panel opens with no animation and closes with a fade that never travels', async () => {
    const elAnimate = vi.fn()
    ;(HTMLElement.prototype as unknown as { animate: unknown }).animate = elAnimate
    render(<SetupQuestion step="house" />)
    await waitFor(() => expect(line()).toBeTruthy())
    fireEvent.click(line()!)
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy())
    expect(motion.animate).not.toHaveBeenCalled()
    expect(elAnimate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    for (const [, frames] of motion.animate.mock.calls as unknown as [Element, Keyframe[]][]) {
      for (const f of frames) expect(f.transform === undefined || f.transform === 'none').toBe(true)
    }
  })

  it('three this hour: the page says the limit in its own words, not the gateway\'s; any other failure says it did not leave', async () => {
    apiPost.mockRejectedValueOnce({
      response: { status: 429, data: { message: 'You have asked three times this hour. We have your questions and write back soon.' } },
    })
    apiPost.mockRejectedValueOnce({ response: { status: 503 } })
    render(<SetupQuestion step="verify-email" />)
    await waitFor(() => expect(line()).toBeTruthy())
    fireEvent.click(line()!)
    fireEvent.change(screen.getByRole('textbox', { name: 'Your question' }), { target: { value: 'no code' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    })
    expect(screen.getByTestId('setup-question-answer').textContent).toBe('Three questions an hour is all we can take. Try again in a little while.')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    })
    expect(screen.getByTestId('setup-question-answer').textContent).toBe('Your question did not leave. Try Send again.')
  })
})
