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
})
