/**
 * r114-2 (ADR 0020, walk r113 W3/W4): Your people says what the mailer did,
 * and which line is not an address, before anything is sent.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { apiGet, apiPost } = vi.hoisted(() => ({ apiGet: vi.fn(), apiPost: vi.fn() }))

vi.mock('../../services/api/client', () => ({
  apiClient: { get: apiGet, post: apiPost },
  getErrorMessage: (e: unknown) => (e as Error)?.message ?? '',
}))
vi.mock('../../lib/mudavym/motion', () => ({ prefersReducedMotion: () => true }))

import { HousePeople, NOT_EMAILED, badLines, sayBadLines } from './HousePeople'

const invited = (line: number, email: string | null, invitationEmail?: unknown) => ({
  line,
  email,
  status: 'invited',
  inviteUrl: `https://m.test/invite/L${line}`,
  ...(invitationEmail === undefined ? {} : { invitationEmail }),
})

const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
}
const type = (n: number, value: string) =>
  fireEvent.change(screen.getByLabelText(`Email of person ${n}`), { target: { value } })

async function lines(...emails: string[]) {
  render(<HousePeople houseId="r1" role="owner" />)
  for (let i = 0; i < emails.length; i++) {
    if (i > 0) await press('Add another')
    type(i + 1, emails[i])
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  apiGet.mockResolvedValue({ data: [] })
})

describe('Your people tells the truth about each line', () => {
  it('a line the mailer did not send never says Invited or Emailed, and offers the link', async () => {
    apiPost.mockResolvedValue({
      data: {
        results: [
          invited(0, 'sent@x.com', 'sent'),
          invited(1, 'down@x.com', 'not_sent'),
          invited(2, 'busy@x.com', 'rate_limited_address'),
          invited(3, 'old@x.com'),
          invited(4, null, 'no_address'),
        ],
      },
    })
    await lines('sent@x.com', 'down@x.com', 'busy@x.com', 'old@x.com', '')
    await press('Send')
    const slots = screen.getAllByTestId('house-people-slot').map((s) => s.textContent ?? '')
    expect(slots[0]).toContain('Emailed sent@x.com')
    for (const i of [1, 2, 3]) {
      expect(slots[i]).toContain(NOT_EMAILED)
      expect(slots[i]).not.toMatch(/Invited|Emailed/)
    }
    expect(slots[4]).toContain('A link for one person')
    expect(slots[4]).not.toContain(NOT_EMAILED)
    expect(screen.getByRole('button', { name: 'Copy the invite for down@x.com' })).toBeTruthy()
  })

  it('a repeat of a line that was not emailed never says sent once', async () => {
    apiPost.mockResolvedValue({
      data: { results: [invited(0, 'a@x.com', 'not_sent'), { line: 1, email: 'a@x.com', status: 'duplicate', sameAsLine: 0 }] },
    })
    await lines('a@x.com', 'a@x.com')
    await press('Send')
    expect(screen.getAllByTestId('house-people-slot')[1].textContent).toBe('Same address as line 1: one link, on line 1.')
  })

  it('a line that is not an address blocks Send, is named by its number and gets the focus', async () => {
    await lines('good@x.com', 'chef@kitchen', 'also@x.com')
    await press('Send')
    expect(apiPost).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('Line 2 is not an email address.')
    expect(document.activeElement).toBe(screen.getByLabelText('Email of person 2'))
    type(2, 'chef@kitchen.com')
    apiPost.mockResolvedValue({ data: { results: [] } })
    await press('Send')
    expect(apiPost).toHaveBeenCalledTimes(1)
  })

  it('a blank line is a link, not a bad address; several bad lines are all named', () => {
    expect(badLines([{ email: '' }, { email: '  ' }, { email: 'a@b.co' }])).toEqual([])
    expect(badLines([{ email: 'x' }, { email: 'a@b.co' }, { email: 'a b@c.com' }, { email: 'a@b' }])).toEqual([0, 2, 3])
    expect(sayBadLines([0, 2, 3])).toBe('Lines 1, 3 and 4 are not email addresses.')
  })

  it('[REVERT-FAILS] an address the gateway accepts is never blocked here (IDN host, punycode tld)', () => {
    expect(badLines([{ email: 'ali@şirket.com.tr' }, { email: 'x@mail.xn--p1ai' }, { email: 'a@@b.co' }, { email: 'a@.co' }])).toEqual([2, 3])
  })

  it("the gateway's field path is mapped to a line number, never printed", async () => {
    apiPost.mockRejectedValue(
      Object.assign(new Error('people.2.email must be an email'), {
        response: { status: 400, data: { message: ['people.2.email must be an email'] } },
      }),
    )
    await lines('a@x.com', 'b@x.com', 'c@x.com')
    await press('Send')
    const alert = screen.getByRole('alert').textContent ?? ''
    expect(alert).toBe('Line 3 is not an email address.')
    expect(alert).not.toContain('people.')
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy()
  })
})
