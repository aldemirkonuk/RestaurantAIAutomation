/**
 * r110 mail-r110-7. Under prefers-reduced-motion the page tip draws its end state on
 * the first frame: no opacity fade, no slide (ADR 0112, MOTIONS.md). The walk (r108 F8)
 * listed ?:opacity on the strip at 375 and 1440 under reduce.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const reduce = vi.hoisted(() => ({ on: false }))
// framer-motion is read at its props: what it is TOLD to animate is the contract.
vi.mock('framer-motion', () => ({
  useReducedMotion: () => reduce.on,
  motion: {
    div: ({ initial, transition, children, ...rest }: Record<string, unknown>) => (
      <div
        role={rest.role as string}
        aria-label={rest['aria-label'] as string}
        data-initial={JSON.stringify(initial)}
        data-transition={JSON.stringify(transition)}
      >
        {children as never}
      </div>
    ),
  },
}))

import { GuidanceStrip } from './GuidanceStrip'

function media(on: boolean) {
  reduce.on = on
}

const props = {
  title: 'Mail.',
  body: 'Every letter.',
  primaryLabel: 'Take tour',
  onPrimary: () => {},
  onLater: () => {},
  onDismissForever: () => {},
  dismissForeverLabel: "Don't show again",
  ariaLabel: 'Page tip',
  'data-guidance': 'tip-strip',
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('GuidanceStrip motion', () => {
  it('starts at its end state, with no tween, under reduced motion', () => {
    media(true)
    render(<GuidanceStrip {...props} />)
    const el = screen.getByRole('region', { name: 'Page tip' })
    expect(el.dataset.initial).toBe('false')
    expect(JSON.parse(el.dataset.transition as string).duration).toBe(0)
  })

  it('still fades in when motion is allowed', () => {
    media(false)
    render(<GuidanceStrip {...props} />)
    const el = screen.getByRole('region', { name: 'Page tip' })
    expect(JSON.parse(el.dataset.initial as string)).toEqual({ opacity: 0, y: -4 })
  })
})
