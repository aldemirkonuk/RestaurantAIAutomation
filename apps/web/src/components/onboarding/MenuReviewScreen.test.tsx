/**
 * r111 menu-g6: the review's folds and end buttons use the house motion tokens.
 * Both chevrons turn on `ink` (transform, 160 ms, cubic-bezier(0.16, 1, 0.3, 1)),
 * neither fold animates height (MOTIONS.md: the detents do not animate; ADR 0112:
 * no exit), the content arrives at `ink` on open only, the "made current" line
 * settles as /menu's does, the end buttons are 44 px at 375, and under reduced
 * motion nothing moves, not even an opacity fade.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, render as rtlRender, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { MenuReviewScreen } from './MenuReviewScreen'
import { getMenuPlan, makeMenuCurrent } from '../../services/api/menus'

/** Every regex metacharacter escaped, backslash included: the text matches as written. */
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

vi.mock('../../hooks/queries/useHouseCurrencyCode', () => ({ useHouseCurrencyCode: () => 'TRY' }))
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRole: 'owner', user: { role: 'owner' } }) }))
vi.mock('../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../services/api/menus')>('../../services/api/menus')
  return { ...actual, makeMenuCurrent: vi.fn(), getMenuPlan: vi.fn(), addMenuItem: vi.fn(), reviewMenuItem: vi.fn() }
})

const css = readFileSync(join(__dirname, 'menu-review-source.css'), 'utf8')
const tsx = readFileSync(join(__dirname, 'MenuReviewScreen.tsx'), 'utf8')
const INK = 'cubic-bezier(0.16, 1, 0.3, 1)'

const clean = {
  menuItemId: 'i1', name: 'Adana Kebap', producer: null, vintage: null, category: 'main', region: null,
  bottlePrice: 450, byGlassPrice: null, rawText: null, matched: true, needsReview: false,
}
function render(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return rtlRender(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}
const mount = () =>
  render(<MenuReviewScreen result={{ menuId: 'm9', itemsExtracted: 1, submissionsCreated: 0, items: [clean] as never }} onConfirm={vi.fn()} onSkip={vi.fn()} />)

let animate: ReturnType<typeof vi.fn>
beforeEach(() => {
  animate = vi.fn()
  ;(Element.prototype as unknown as { animate: unknown }).animate = animate
})
afterEach(() => {
  delete (Element.prototype as unknown as { animate?: unknown }).animate
})

describe('the review folds on the house tokens', () => {
  it('the source chevron turns on ink at 160 ms and no old duration remains', () => {
    expect(css).toMatch(new RegExp(`\\.mdv-rsrc__chev \\{[^}]*transition: transform 160ms ${escapeRe(INK)}`))
    expect(css).not.toMatch(/220ms|280ms/)
    expect(tsx).not.toMatch(/duration-150/)
  })

  it('the clean-lines chevron is the same ink turn: rotate, 160 ms', () => {
    expect(css).toMatch(/\.mdv-rchev \{\s*transition: transform 160ms cubic-bezier\(0\.16, 1, 0\.3, 1\);/)
    expect(css).toMatch(/\.mdv-rchev\[data-open='true'\] \{\s*transform: rotate\(90deg\);/)
  })

  it('no fold animates a layout property: no grid-template-rows, no height transition, no visibility delay', () => {
    const live = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(live).not.toMatch(/grid-template-rows/)
    expect(live).not.toMatch(/transition:[^;]*(height|grid|visibility)/)
    expect(live).not.toMatch(/transition-delay/)
  })

  it('a shut source fold is not shown and an open one is, at once; the arrival is opacity at ink', () => {
    expect(css).toMatch(/\.mdv-rsrc__fold \{\s*display: none;/)
    expect(css).toMatch(/\.mdv-rsrc__fold\[data-open='true'\] \{\s*display: block;/)
    expect(css).toMatch(/\.mdv-rink \{\s*animation: mdv-rsrc-ink 160ms cubic-bezier\(0\.16, 1, 0\.3, 1\);/)
    expect(css).toMatch(/@keyframes mdv-rsrc-ink \{\s*from \{\s*opacity: 0;\s*\}\s*to \{\s*opacity: 1;/)
    expect(css.match(/@keyframes mdv-rsrc-ink \{[\s\S]*?\n\}\n/)![0]).not.toMatch(/transform/)
  })

  it('under reduced motion every one of them is still: transition none, animation none', () => {
    const block = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'))
    expect(block).toMatch(/\.mdv-rsrc__chev,\s*\.mdv-rchev\s*\{\s*transition: none/)
    expect(block).toMatch(/\.mdv-rsrc__fold\[data-open='true'\] > \.mdv-rsrc__fold-in,\s*\.mdv-rink\s*\{\s*animation: none/)
  })

  it('opening the clean fold mounts its lines in the ink class and calls no Element.animate', () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: /more look good/ }))
    const lines = screen.getByRole('button', { name: 'Adana Kebap' }).closest('.mdv-rink')
    expect(lines).not.toBeNull()
    expect(animate).not.toHaveBeenCalled()
  })
})

describe('the end buttons and the made-current line', () => {
  it('"Keep it, not current" and "Make this the current menu" reach 44 px at 375', () => {
    mount()
    expect(screen.getByRole('button', { name: 'Keep it, not current' }).className).toContain('max-sm:min-h-[44px]')
    expect(screen.getByRole('button', { name: /Make this the current menu/ }).className).toContain('max-sm:min-h-[44px]')
  })

  it('the line that says the menu is now current settles, as /menu\'s does', async () => {
    vi.mocked(getMenuPlan).mockResolvedValue({
      menuId: 'm9', current: false, generatedAt: '2026-09-21T12:00:00Z', fingerprint: 'fp', lines: [],
      counts: { change: 0, unchanged: 0, held_by_lock: 0, blank_kept: 0, blank_never_priced: 0, not_linked: 0, new_wine: 0 },
      dormantLocks: [], namesReadable: true, namesReason: null,
    } as never)
    vi.mocked(makeMenuCurrent).mockResolvedValue({ outcome: 'made_current', menuId: 'm9', previousMenuIds: [], lines: 2, priceSync: { changed: 1, failed: 1 }, flagged: 1, failed: [{ menuItemId: 'mi-2', name: 'Opus One', error: 'x' }] } as never)
    mount()
    fireEvent.click(screen.getByRole('button', { name: /Make this the current menu/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Make it current' }))
    const said = await screen.findByText(/^This is now the current menu/)
    expect(said.className).toContain('mdv-settle')
    expect(animate).not.toHaveBeenCalled()
  })
})
