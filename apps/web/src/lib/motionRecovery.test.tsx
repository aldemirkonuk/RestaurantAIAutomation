// @vitest-environment jsdom
/**
 * A failed motion-features chunk must never leave the page at its `initial`
 * (AuthShell's and Login's cards start at opacity 0). Stale: reload once.
 * Anything else, or stale again after that reload: report, and draw still.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { LazyMotion, m } from 'framer-motion'
import { errorTracking } from './error-tracking'
import { StillWhenMotionFails, recoverMotionFeatures } from './motionRecovery'

const reload = vi.fn()
const realLocation = window.location

beforeEach(() => {
  reload.mockReset()
  sessionStorage.clear()
  Object.defineProperty(window, 'location', { configurable: true, value: { ...realLocation, reload } })
})
afterEach(() => {
  Object.defineProperty(window, 'location', { configurable: true, value: realLocation })
  vi.restoreAllMocks()
})

const pending = (p: Promise<unknown>) =>
  Promise.race([p.then(() => 'settled'), new Promise((r) => setTimeout(() => r('pending'), 30))])

function Card({ load }: { load: ReturnType<typeof recoverMotionFeatures<never>> }) {
  return (
    <LazyMotion features={load.features}>
      <StillWhenMotionFails stopped={load.stopped}>
        <m.div data-testid="card" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
          Sign in
        </m.div>
      </StillWhenMotionFails>
    </LazyMotion>
  )
}

describe('recoverMotionFeatures', () => {
  it('a stale chunk reloads the page once and renders nothing new meanwhile', async () => {
    const load = recoverMotionFeatures<never>(Promise.reject(new Error('Failed to fetch dynamically imported module')))
    expect(await pending(load.features())).toBe('pending')
    expect(reload).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem('chunk_reload')).toBe('1')
    expect(await pending(load.stopped)).toBe('pending')
  })

  it('a stale chunk after the reload is reported, not reloaded again, and the page is drawn still', async () => {
    sessionStorage.setItem('chunk_reload', '1')
    const capture = vi.spyOn(errorTracking, 'captureException').mockReturnValue(null)
    const load = recoverMotionFeatures<never>(Promise.reject(new Error('Failed to fetch dynamically imported module')))
    expect(await load.stopped).toBe(true)
    expect(reload).not.toHaveBeenCalled()
    expect(capture).toHaveBeenCalledTimes(1)
    expect(await pending(load.features())).toBe('pending')
  })

  it('features that load are handed over, and the page is not drawn still', async () => {
    const features = { renderer: undefined } as never
    const load = recoverMotionFeatures<never>(Promise.resolve(features))
    expect(await load.features()).toBe(features)
    expect(await load.stopped).toBe(false)
  })

  it('a failed load leaves no card invisible: it is drawn where its animation ends', async () => {
    vi.spyOn(errorTracking, 'captureException').mockReturnValue(null)
    render(<Card load={recoverMotionFeatures<never>(Promise.reject(new Error('network down')))} />)
    await waitFor(() => expect(screen.getByTestId('card').style.opacity).toBe('1'))
    expect(reload).not.toHaveBeenCalled()
  })

  it('while the features are on their way the card waits at its initial, as before', async () => {
    render(<Card load={recoverMotionFeatures<never>(new Promise(() => {}))} />)
    expect(screen.getByTestId('card').style.opacity).toBe('0')
  })
})
