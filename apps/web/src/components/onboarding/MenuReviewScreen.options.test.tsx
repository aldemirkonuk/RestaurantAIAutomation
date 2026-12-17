/**
 * r113 menu-g2b (DD-r112-36): the review shows the options a line prints, read-only,
 * in the house money. Nothing on the row edits or carries them.
 */
import { describe, expect, it, vi } from 'vitest'
import { render as rtlRender, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { MenuReviewScreen } from './MenuReviewScreen'
import type { MenuImportReviewItem } from '../../services/api/menus'
import { formatMoney } from '../../lib/currency'

vi.mock('../../hooks/queries/useHouseCurrencyCode', () => ({ useHouseCurrencyCode: () => 'TRY' }))
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRole: 'owner', user: { role: 'owner' } }) }))
vi.mock('../../services/api/menus', async () => {
  const actual = await vi.importActual<typeof import('../../services/api/menus')>('../../services/api/menus')
  return { ...actual, makeMenuCurrent: vi.fn(), addMenuItem: vi.fn(), reviewMenuItem: vi.fn(), getMenuPlan: vi.fn() }
})
function render(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return rtlRender(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}
const item = (over: Partial<MenuImportReviewItem>): MenuImportReviewItem => ({
  menuItemId: 'mi-1', submissionId: null, name: 'Burger', producer: null, category: 'mains', vintage: null, region: null,
  grapeVariety: null, byGlassPrice: null, bottlePrice: 300, rawText: 'Burger 300 add cheddar +40', matched: true, needsReview: true,
  ...over,
})

describe('MenuReviewScreen -- the options a line prints', () => {
  it('shows them under the line, read-only, in the house money; a line without shows none', () => {
    render(
      <MenuReviewScreen
        result={{
          menuId: 'm9', itemsExtracted: 2, submissionsCreated: 0,
          items: [
            item({ printedOptions: [{ label: 'add cheddar', delta_minor: 4000, price_kind: 'add' }] }),
            item({ menuItemId: 'mi-2', name: 'Ayran', bottlePrice: 30, rawText: 'Ayran 30', printedOptions: null }),
          ],
        }}
        onConfirm={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    const said = screen.getAllByTestId('menu-review-options')
    expect(said).toHaveLength(1)
    expect(said[0].textContent).toBe(`Options: add cheddar +${formatMoney(40, 'TRY')}`)
    expect(within(said[0]).queryByRole('textbox')).toBeNull()
    expect(within(said[0]).queryByRole('button')).toBeNull()
  })

  // r115: ADR 0403 item 5, the rule of the guest page, /menu and /menu/print.
  const glass = { label: 'extra glass', delta_minor: 900, price_kind: 'add' as const }
  const saidBy = (over: Partial<MenuImportReviewItem>) => {
    render(
      <MenuReviewScreen
        result={{ menuId: 'm9', itemsExtracted: 1, submissionsCreated: 0, items: [item({ name: 'Chianti', rawText: null, printedOptions: [glass], ...over })] }}
        onConfirm={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    return screen.getByTestId('menu-review-options').textContent
  }
  const withDelta = `Options: extra glass +${formatMoney(9, 'TRY')}`

  it('a line no price was read for says the option alone, never a delta beside nothing', () => {
    expect(saidBy({ bottlePrice: null, byGlassPrice: null })).toBe('Options: extra glass')
    expect(screen.getByTestId('review-line-meta').textContent).toContain('No price was read.')
  })

  it('one printed size is not shown on the row, so it is not a price beside the option', () => {
    expect(saidBy({ bottlePrice: null, printedSizes: [{ label: '75 cl', ml: 750, price: 300 }] })).toBe('Options: extra glass')
  })

  it.each<[string, Partial<MenuImportReviewItem>]>([
    ['a bottle price', { bottlePrice: 300 }],
    ['a glass price only', { bottlePrice: null, byGlassPrice: 80 }],
    ['two printed sizes only', { bottlePrice: null, printedSizes: [{ label: 'Half', ml: null, price: 160 }, { label: 'Full', ml: null, price: 300 }] }],
  ])('beside %s the delta is said', (_, over) => {
    expect(saidBy(over)).toBe(withDelta)
  })
})
