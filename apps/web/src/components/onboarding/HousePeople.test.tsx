/** onboarding-r113-g2: "Your people" on /house, several invites at once. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { apiGet, apiPost, reduced } = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  reduced: { on: false },
}))

vi.mock('../../services/api/client', () => ({
  apiClient: { get: apiGet, post: apiPost },
  getErrorMessage: (e: unknown) => (e as Error)?.message ?? '',
}))
vi.mock('../../lib/mudavym/motion', () => ({ prefersReducedMotion: () => reduced.on }))

import { HousePeople, MAX_PEOPLE, RESULT_ENTER } from './HousePeople'

const animate = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  reduced.on = false
  apiGet.mockImplementation(async (url: string) => ({
    data: url.endsWith('/members') ? [{ id: 'me' }, { id: 'u2' }, { id: 'u3' }] : [{ id: 'i1' }],
  }))
  apiPost.mockResolvedValue({
    data: {
      results: [
        { line: 0, email: 'a@x.com', status: 'invited', inviteUrl: 'https://m.test/invite/AAAA2222', invitationEmail: 'sent' },
        { line: 1, email: 'boss@x.com', status: 'refused', reason: 'As manager of this house you can invite someone as manager or staff, not as owner.' },
      ],
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true, writable: true })
})

afterEach(() => {
  Reflect.deleteProperty(navigator, 'share')
})

const press = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
}

async function fillTwo() {
  fireEvent.change(screen.getByLabelText('Email of person 1'), { target: { value: ' a@x.com ' } })
  await press('Add another')
  fireEvent.change(screen.getByLabelText('Email of person 2'), { target: { value: 'boss@x.com' } })
  fireEvent.change(screen.getByLabelText('Role of person 2'), { target: { value: 'manager' } })
}

describe('Your people', () => {
  it('staff do not see the row, and nothing is read', () => {
    render(<HousePeople houseId="r1" role="staff" />)
    expect(screen.queryByTestId('house-people')).toBeNull()
    expect(apiGet).not.toHaveBeenCalled()
  })

  it('a manager is offered manager and staff, an owner every role', () => {
    const { unmount } = render(<HousePeople houseId="r1" role="manager" />)
    const roles = () => [...(screen.getByLabelText('Role of person 1') as HTMLSelectElement).options].map((o) => o.value)
    expect(roles()).toEqual(['manager', 'staff'])
    unmount()
    render(<HousePeople houseId="r1" role="owner" />)
    expect(roles()).toEqual(['owner', 'manager', 'staff'])
  })

  it('says the consent line and the book: n joined, m waiting', async () => {
    render(<HousePeople houseId="r1" role="owner" />)
    expect(screen.getByText('We email each address we can; if one is not sent, its line says so.')).toBeTruthy()
    await waitFor(() => expect(screen.getByTestId('house-people-book').textContent).toBe('2 joined, 1 waiting'))
    expect(apiGet).toHaveBeenCalledWith('/restaurants/r1/members')
    expect(apiGet).toHaveBeenCalledWith('/restaurants/r1/invites')
  })

  it('sends every line in one batch; a line with no address goes without one', async () => {
    render(<HousePeople houseId="r1" role="owner" />)
    await fillTwo()
    await press('Add another')
    await press('Send')
    expect(apiPost).toHaveBeenCalledTimes(1)
    expect(apiPost.mock.calls[0]).toEqual([
      '/auth/invite/batch',
      {
        restaurantId: 'r1',
        people: [
          { email: 'a@x.com', role: 'staff' },
          { email: 'boss@x.com', role: 'manager' },
          { role: 'staff' },
        ],
      },
    ])
  })

  it('each line answers in its own slot: a link to copy, a refusal in its words', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<HousePeople houseId="r1" role="owner" />)
    await fillTwo()
    await press('Send')
    const slots = screen.getAllByTestId('house-people-slot')
    expect(slots[0].textContent).toContain('Emailed a@x.com')
    expect(slots[1].textContent).toContain('not as owner')
    await press('Copy the invite for a@x.com')
    expect(writeText).toHaveBeenCalledWith('https://m.test/invite/AAAA2222')
    expect(screen.getByRole('button', { name: 'Copy the invite for a@x.com' }).textContent).toBe('Copied')
  })

  it('shares through the phone sheet when it has one', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'share', { value: share, configurable: true })
    render(<HousePeople houseId="r1" role="owner" />)
    await fillTwo()
    await press('Send')
    await press('Share the invite for a@x.com')
    expect(share).toHaveBeenCalledWith({ title: 'Join our house on Mudavym', url: 'https://m.test/invite/AAAA2222' })
  })

  it('a duplicate of an invited line says it was sent once', async () => {
    apiPost.mockResolvedValue({
      data: {
        results: [
          { line: 0, email: 'a@x.com', status: 'invited', inviteUrl: 'https://m.test/invite/AAAA2222', invitationEmail: 'sent' },
          { line: 1, email: 'a@x.com', status: 'duplicate', sameAsLine: 0 },
        ],
      },
    })
    render(<HousePeople houseId="r1" role="owner" />)
    await fillTwo()
    await press('Send')
    expect(screen.getAllByTestId('house-people-slot')[1].textContent).toBe('Same address as line 1: sent once.')
  })

  it('a duplicate of a line that was not invited never says it was sent', async () => {
    apiPost.mockResolvedValue({
      data: {
        results: [
          { line: 0, email: 'a@x.com', status: 'refused', reason: 'Not as owner.' },
          { line: 1, email: 'a@x.com', status: 'duplicate', sameAsLine: 0 },
        ],
      },
    })
    render(<HousePeople houseId="r1" role="owner" />)
    await fillTwo()
    await press('Send')
    const slots = screen.getAllByTestId('house-people-slot')
    expect(slots[1].textContent).toBe('Same address as line 1, which was not invited.')
    expect(slots[1].textContent).not.toMatch(/sent once/)
  })

  it('a member is said, not invited', async () => {
    apiPost.mockResolvedValue({ data: { results: [{ line: 0, email: 'a@x.com', status: 'already_member' }] } })
    render(<HousePeople houseId="r1" role="owner" />)
    await fillTwo()
    await press('Send')
    expect(screen.getAllByTestId('house-people-slot')[0].textContent).toBe('a@x.com is already in your house.')
  })

  it('Add another stops at 20 lines', async () => {
    render(<HousePeople houseId="r1" role="owner" />)
    for (let i = 1; i < MAX_PEOPLE + 3; i++) await press('Add another')
    expect(screen.getAllByTestId('house-people-slot')).toHaveLength(MAX_PEOPLE)
  })

  it('every slot is held open before any answer, so a result moves nothing', () => {
    render(<HousePeople houseId="r1" role="owner" />)
    for (const slot of screen.getAllByTestId('house-people-slot')) expect(slot.className).toContain('min-h-[44px]')
  })

  it('a result fades in over 160 ms ease-out; under reduced motion it appears with no animation', async () => {
    const { unmount } = render(<HousePeople houseId="r1" role="owner" />)
    await fillTwo()
    await press('Send')
    expect(animate).toHaveBeenCalledWith([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' })
    expect(RESULT_ENTER).toEqual({ ms: 160, easing: 'ease-out' })
    unmount()
    animate.mockClear()
    reduced.on = true
    render(<HousePeople houseId="r1" role="owner" />)
    await fillTwo()
    await press('Send')
    expect(screen.getAllByTestId('house-people-result')).toHaveLength(2)
    expect(animate).not.toHaveBeenCalled()
  })

  it('a refused batch says why, and the lines stay to send again', async () => {
    apiPost.mockRejectedValue(new Error('Only an owner or a manager of this house can invite someone.'))
    render(<HousePeople houseId="r1" role="owner" />)
    await fillTwo()
    await press('Send')
    expect(screen.getByRole('alert').textContent).toContain('Only an owner or a manager')
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy()
  })
})
