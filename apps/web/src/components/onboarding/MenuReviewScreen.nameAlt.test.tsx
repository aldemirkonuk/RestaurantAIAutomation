import { readFileSync } from 'node:fs'
import { join } from 'node:path'
/**
 * r111 menu-g3: a review row shows and corrects the line's second printed name ("Also printed as").
 */
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { MenuReviewScreen } from './MenuReviewScreen'
import { reviewMenuItem } from '../../services/api/menus'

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

const item = (over: Record<string, unknown>) => ({
  menuItemId: 'mi-1',
  submissionId: null,
  name: 'Mercimek çorbası',
  producer: null,
  category: 'Çorbalar',
  vintage: null,
  region: null,
  grapeVariety: null,
  byGlassPrice: null,
  bottlePrice: 180,
  rawText: null,
  matched: false,
  needsReview: true,
  ...over,
})

describe('MenuReviewScreen — Also printed as (r111 menu-g3)', () => {
  it('prints a saved second name at 12 px muted, the first name at its own size (r113 menu-r113-4d)', async () => {
    const result = { menuId: 'm9', itemsExtracted: 1, submissionsCreated: 0, items: [item({ nameAlt: 'Lentil soup' })] }
    render(<MenuReviewScreen result={result} onConfirm={vi.fn()} onSkip={vi.fn()} />)
    const names = await screen.findByTestId('menu-review-names')
    const alt = within(names).getByText('Lentil soup')
    expect(alt).toHaveClass('text-xs')
    expect(alt).toHaveClass('text-inkm-3')
    expect(alt).not.toHaveClass('text-inkm-1')
    const first = within(names).getByText('Mercimek çorbası')
    expect(first).toHaveClass('text-inkm-1')
    expect(first).not.toHaveClass('text-xs')
  })

  it('shows the second printed name under the name, and a correction saves printed_name_alt', async () => {
    vi.mocked(reviewMenuItem).mockResolvedValue({} as never)
    const result = { menuId: 'm9', itemsExtracted: 1, submissionsCreated: 0, items: [item({ nameAlt: 'Lentil soup' })] }
    render(<MenuReviewScreen result={result} onConfirm={vi.fn()} onSkip={vi.fn()} />)
    const names = await screen.findByTestId('menu-review-names')
    expect(within(names).getAllByRole('button').map((b) => b.textContent)).toEqual(['Mercimek çorbası', 'Lentil soup'])
    fireEvent.click(within(names).getByRole('button', { name: 'Lentil soup' }))
    const input = within(names).getByRole('textbox')
    fireEvent.change(input, { target: { value: 'Red lentil soup' } })
    fireEvent.blur(input)
    await waitFor(() => expect(reviewMenuItem).toHaveBeenCalledWith('mi-1', 'printed_name_alt', 'Red lentil soup'))
    expect(await within(names).findByRole('button', { name: 'Red lentil soup' })).toBeInTheDocument()
  })

  it('clearing the second name saves an empty value and shows the cell empty, with what the gateway stored', async () => {
    vi.mocked(reviewMenuItem).mockReset().mockResolvedValue({ menuItemId: 'mi-1', fieldName: 'printed_name_alt', newValue: '' } as never)
    const result = { menuId: 'm9', itemsExtracted: 1, submissionsCreated: 0, items: [item({ nameAlt: 'Wrong alt' })] }
    render(<MenuReviewScreen result={result} onConfirm={vi.fn()} onSkip={vi.fn()} />)
    const names = await screen.findByTestId('menu-review-names')
    fireEvent.click(within(names).getByRole('button', { name: 'Wrong alt' }))
    const input = within(names).getByRole('textbox')
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)
    await waitFor(() => expect(reviewMenuItem).toHaveBeenCalledWith('mi-1', 'printed_name_alt', ''))
    expect(await within(names).findByText('Also printed as')).toBeInTheDocument()
    expect(screen.queryByText('Wrong alt')).not.toBeInTheDocument()
  })

  it('a refused correction is said in words and the old value stays; never a silent revert', async () => {
    vi.mocked(reviewMenuItem).mockReset().mockRejectedValue({ response: { data: { message: 'The second name can be at most 200 characters; this one is 300. Nothing was changed.' } } })
    const result = { menuId: 'm9', itemsExtracted: 1, submissionsCreated: 0, items: [item({ nameAlt: 'Lentil soup' })] }
    render(<MenuReviewScreen result={result} onConfirm={vi.fn()} onSkip={vi.fn()} />)
    const names = await screen.findByTestId('menu-review-names')
    fireEvent.click(within(names).getByRole('button', { name: 'Lentil soup' }))
    const input = within(names).getByRole('textbox')
    fireEvent.change(input, { target: { value: 'x'.repeat(300) } })
    fireEvent.blur(input)
    expect(await screen.findByRole('alert')).toHaveTextContent('at most 200 characters')
    expect(within(names).getByRole('button', { name: 'Lentil soup' })).toBeInTheDocument()
    // A failure with no sentence from the gateway still says that nothing was saved.
    vi.mocked(reviewMenuItem).mockReset().mockRejectedValue(new Error('Network Error'))
    fireEvent.click(within(names).getByRole('button', { name: 'Lentil soup' }))
    const again = within(names).getByRole('textbox')
    fireEvent.change(again, { target: { value: 'Other' } })
    fireEvent.blur(again)
    // Train B2 (car 3): the cell's failure line is the integ's notSavedWords ("Not saved: <why>").
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Not saved: Network Error'))
  })

  it('a line with one printed name offers the empty cell', async () => {
    const result = { menuId: 'm9', itemsExtracted: 1, submissionsCreated: 0, items: [item({ nameAlt: null })] }
    render(<MenuReviewScreen result={result} onConfirm={vi.fn()} onSkip={vi.fn()} />)
    const names = await screen.findByTestId('menu-review-names')
    expect(within(names).getAllByRole('button')[1]).toHaveTextContent('Also printed as')
  })

  it('a CSV read offers a quiet button, not an empty box, on a line without a second name, and keeps the cell on one that has it', async () => {
    const result = {
      menuId: 'm9', itemsExtracted: 2, submissionsCreated: 0, notes: [],
      items: [item({ menuItemId: 'a', nameAlt: null }), item({ menuItemId: 'b', name: 'Şarap', nameAlt: 'Wine' })],
    }
    render(<MenuReviewScreen result={result} onConfirm={vi.fn()} onSkip={vi.fn()} />)
    const rows = await screen.findAllByTestId('menu-review-names')
    expect(rows.map((r) => within(r).getAllByRole('button').map((b) => b.textContent))).toEqual([
      ['Mercimek çorbası', 'Add a second name'],
      ['Şarap', 'Wine'],
    ])
    expect(screen.queryAllByText('Also printed as')).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Add a second name' }).className).toContain('min-h-[44px]')
  })

  it('a scan read shows the cell on every line', async () => {
    const result = { menuId: 'm9', itemsExtracted: 1, submissionsCreated: 0, items: [item({ nameAlt: null })] }
    render(<MenuReviewScreen result={result} onConfirm={vi.fn()} onSkip={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Add a second name' })).toBeNull()
    expect(await screen.findByRole('button', { name: 'Also printed as' })).toBeInTheDocument()
  })

  it('Add a second name opens the cell with the cursor in it, on the house ink and no other motion, and saves printed_name_alt', async () => {
    vi.mocked(reviewMenuItem).mockResolvedValue({} as never)
    const result = { menuId: 'm9', itemsExtracted: 1, submissionsCreated: 0, notes: [], items: [item({ nameAlt: null })] }
    render(<MenuReviewScreen result={result} onConfirm={vi.fn()} onSkip={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Add a second name' }))
    const input = screen.getByRole('textbox')
    expect(input).toHaveFocus()
    expect(input.closest('.mdv-altink')).not.toBeNull()
    fireEvent.change(input, { target: { value: 'Lentil soup' } })
    fireEvent.blur(input)
    await waitFor(() => expect(reviewMenuItem).toHaveBeenCalledWith('mi-1', 'printed_name_alt', 'Lentil soup'))
  })

  it('mdv-altink is opacity only at 160 ms and none under reduced motion', () => {
    const css = readFileSync(join(__dirname, 'menu-alt-name.css'), 'utf8')
    expect(css).toMatch(/\.mdv-altink\s*\{\s*animation: mdv-altink 160ms cubic-bezier\(0\.16, 1, 0\.3, 1\);/)
    expect(css).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*\.mdv-altink\s*\{\s*animation: none;/)
  })
})
