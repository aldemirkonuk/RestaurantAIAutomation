/**
 * ⌘K does not open the palette beneath another open overlay (r113 reports).
 *
 * The capture handler used to open the palette whatever was on screen. Under a
 * full-screen cutting (z 1e9) the palette (z-100) was invisible, yet it joined
 * `openStack` as the topmost overlay, so the cutting's V, D, arrows and Escape
 * all stopped acting and its focus trap pulled focus back to Back. Here the
 * other overlay is the real `Panel`, so it joins `openStack` the way every
 * house overlay does. The palette's own children are stubbed (auth and toast
 * contexts are not what is asserted).
 */

import { describe, it, expect, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { CommandProvider } from './CommandProvider'
import { Panel } from '../mudavym/Sheet'
import { openStack } from '../mudavym/overlayState'

vi.mock('./CommandPalette', () => ({
  CommandPalette: ({ open }: { open: boolean }) => (open ? <div data-testid="palette-open" /> : null),
}))
vi.mock('./ShortcutsSheet', () => ({ ShortcutsSheet: () => null }))
vi.mock('./RecentlyViewed', () => ({ RecentlyViewed: () => null }))

const cmdK = () =>
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true }))
  })

/** The palette is a lazy chunk: let it resolve before judging that it is absent. */
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))))

function mount(withPanel: boolean) {
  return render(
    <MemoryRouter>
      <CommandProvider>
        {withPanel && (
          <Panel open onClose={() => {}} label="Full screen" title="Full screen">
            <p>the overlay</p>
          </Panel>
        )}
      </CommandProvider>
    </MemoryRouter>,
  )
}

describe('⌘K under another overlay', () => {
  it('[REVERT-FAILS] opens nothing while a Panel is the topmost overlay, and the Panel stays on top', async () => {
    mount(true)
    expect(openStack.length).toBe(1)
    const top = openStack[openStack.length - 1]
    cmdK()
    await settle()
    expect(screen.queryByTestId('palette-open')).toBeNull()
    expect(openStack[openStack.length - 1]).toBe(top)
  })

  it('still opens, and closes, the palette when no other overlay is up', async () => {
    mount(false)
    expect(openStack.length).toBe(0)
    cmdK()
    expect(await screen.findByTestId('palette-open')).toBeInTheDocument()
    cmdK()
    await settle()
    expect(screen.queryByTestId('palette-open')).toBeNull()
  })
})
