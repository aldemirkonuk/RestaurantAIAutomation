/** onboarding-r114-4 (DD-r113-17): an empty house starts from another of its owner's. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { apiGet, apiPost } = vi.hoisted(() => ({ apiGet: vi.fn(), apiPost: vi.fn() }))
vi.mock('../../services/api/client', () => ({
  apiClient: { get: apiGet, post: apiPost },
  getErrorMessage: (e: unknown) => (e as Error)?.message ?? '',
}))

import { StartFromHouse, sayStarted, type StartedHouse } from './StartFromHouse'

const NEW = '11111111-1111-4111-8111-111111111111'
const KADIKOY = { id: '22222222-2222-4222-8222-222222222222', name: 'Ege Kadıköy' }
const BODRUM = { id: '33333333-3333-4333-8333-333333333333', name: 'Ege Bodrum' }
const DONE: StartedHouse = {
  goods: 14,
  menus: 2,
  menuLines: 31,
  linesWithoutGood: 3,
  vendors: 1,
  pricesCopied: true,
  pricesLeftUnset: false,
}

const press = async (name: string) => {
  const button = await screen.findByRole('button', { name })
  await act(async () => {
    fireEvent.click(button)
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  apiGet.mockResolvedValue({ data: [{ id: NEW, name: 'Ege Moda' }, KADIKOY] })
  apiPost.mockResolvedValue({ data: DONE })
})

describe('Start from another of your houses', () => {
  it('an owner of an empty house starts it from the other house, and is told what came and what did not', async () => {
    const onStarted = vi.fn()
    render(<StartFromHouse houseId={NEW} role="owner" empty onStarted={onStarted} />)
    await press('Start from Ege Kadıköy')
    expect(apiPost).toHaveBeenCalledWith(`/organizations/locations/${NEW}/start-from/${KADIKOY.id}`)
    const done = screen.getByTestId('start-from-done').textContent ?? ''
    expect(done).toContain('Started from Ege Kadıköy: 14 goods, 2 menus (31 lines) and 1 vendor.')
    expect(done).toContain('Menu prices came along')
    expect(done).toContain('3 menu lines have no good here yet.')
    expect(done).toContain('Not copied: stock, pars, costs, counts and people.')
    expect(onStarted).toHaveBeenCalledTimes(1)
  })

  it('with several other houses the owner picks which one; this house is never offered to itself', async () => {
    apiGet.mockResolvedValue({ data: [KADIKOY, { id: NEW, name: 'Ege Moda' }, BODRUM] })
    render(<StartFromHouse houseId={NEW} role="owner" empty onStarted={() => {}} />)
    const select = (await screen.findByLabelText('The house to start from')) as HTMLSelectElement
    expect([...select.options].map((o) => o.value)).toEqual([KADIKOY.id, BODRUM.id])
    fireEvent.change(select, { target: { value: BODRUM.id } })
    await press('Start from Ege Bodrum')
    expect(apiPost).toHaveBeenCalledWith(`/organizations/locations/${NEW}/start-from/${BODRUM.id}`)
  })

  it('a refusal is said in the gateway words, inline, and nothing claims a start', async () => {
    apiPost.mockRejectedValue(new Error('Only an owner of the organisation can start a new house from another.'))
    render(<StartFromHouse houseId={NEW} role="owner" empty onStarted={() => {}} />)
    await press('Start from Ege Kadıköy')
    expect(screen.getByRole('alert').textContent).toBe('Only an owner of the organisation can start a new house from another.')
    expect(screen.queryByTestId('start-from-done')).toBeNull()
    expect(screen.getByRole('button', { name: 'Start from Ege Kadıköy' })).toBeTruthy()
  })

  it('not offered to a manager or staff, to a house that already has a menu, or with no other house', async () => {
    const { unmount } = render(<StartFromHouse houseId={NEW} role="manager" empty onStarted={() => {}} />)
    unmount()
    const second = render(<StartFromHouse houseId={NEW} role="owner" empty={false} onStarted={() => {}} />)
    second.unmount()
    expect(apiGet).not.toHaveBeenCalled()
    apiGet.mockResolvedValue({ data: [{ id: NEW, name: 'Ege Moda' }] })
    render(<StartFromHouse houseId={NEW} role="owner" empty onStarted={() => {}} />)
    await waitFor(() => expect(apiGet).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId('start-from')).toBeNull()
  })

  it('prices in other money are said as left unset; no menu lines, no price sentence', () => {
    expect(sayStarted('A', { ...DONE, pricesCopied: false, pricesLeftUnset: true })).toContain(
      'Menu prices were left unset: the two houses keep different money.',
    )
    const goodsOnly = sayStarted('A', { ...DONE, menus: 0, menuLines: 0, linesWithoutGood: 0 })
    expect(goodsOnly.join(' ')).not.toMatch(/Menu prices/)
    expect(goodsOnly[0]).toBe('Started from A: 14 goods, 0 menus (0 lines) and 1 vendor.')
  })
})

describe('r115 onb-6 F3: focus follows the pressed button', () => {
  it('[REVERT-FAILS] lands on the result once the offer is gone, not on the body', async () => {
    render(<StartFromHouse houseId={NEW} role="owner" empty onStarted={() => {}} />)
    const button = await screen.findByRole('button', { name: 'Start from Ege Kadıköy' })
    button.focus()
    await act(async () => {
      fireEvent.click(button)
    })
    const done = screen.getByTestId('start-from-done')
    expect(done.getAttribute('role')).toBe('status')
    expect(document.activeElement).toBe(done)
  })
})
