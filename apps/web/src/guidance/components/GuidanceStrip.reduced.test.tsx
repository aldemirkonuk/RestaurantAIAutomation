import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { GuidanceStrip } from './GuidanceStrip'

/**
 * ADR 0112: reduced motion is no animation at all, the opacity fade included (r103 mail-8). The strip
 * arrives by the shared `mdv-arrive`; without that class it has no motion of its own.
 */
const props = {
  title: 'A tip',
  body: 'Say what the page does.',
  primaryLabel: 'Take tour',
  onPrimary: () => {},
  onLater: () => {},
  onDismissForever: () => {},
  dismissForeverLabel: "Don't show again",
  ariaLabel: 'Page tip',
  'data-guidance': 'tip-strip',
}

function stubMotion(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    (query: string) => ({
      matches: reduce && query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    }),
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('the page tip strip', () => {
  it('arrives once when motion is allowed', () => {
    stubMotion(false)
    render(<GuidanceStrip {...props} />)
    expect(screen.getByRole('region', { name: 'Page tip' })).toHaveClass('mdv-arrive')
  })

  it('is simply there, with no fade, when the person asked for reduced motion', () => {
    stubMotion(true)
    render(<GuidanceStrip {...props} />)
    const strip = screen.getByRole('region', { name: 'Page tip' })
    expect(strip).not.toHaveClass('mdv-arrive')
    expect(strip.getAttribute('style') ?? '').toBe('')
  })
})
