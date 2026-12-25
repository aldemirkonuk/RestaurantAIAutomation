import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

/** /verify-email says "We wrote to" only for a mail the gateway said it sent. */
const h = vi.hoisted(() => ({
  post: vi.fn(),
  user: { userId: 'u1', email: 'owner@house.test', emailVerified: false },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: h.user, loading: false, logout: vi.fn(), signInWithSession: vi.fn(), refreshUser: vi.fn() }),
}))
vi.mock('../services/api/client', () => ({
  apiClient: { get: vi.fn(), post: h.post },
  getErrorMessage: () => 'Request failed. Try again.',
}))
vi.mock('../services/api/menus', () => ({ getOnboardingProgress: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
import { VerifyEmail } from './VerifyEmail'

const mount = (outcome?: string) => {
  if (outcome)
    sessionStorage.setItem('mudavym:verification-mail', JSON.stringify({ outcome, email: h.user.email }))
  render(
    <MemoryRouter initialEntries={['/verify-email']}>
      <VerifyEmail />
    </MemoryRouter>,
  )
}
const namesTheAccountOnly = () => {
  expect(screen.queryByText(/We wrote to/)).not.toBeInTheDocument()
  expect(screen.getByText(/^Account:/)).toHaveTextContent('Account: owner@house.test')
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('VITE_MUDAVYM_PUBLIC', '')
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem('mudavym.design.public', 'true')
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

it('not_sent: names the account, and the title does not send them to look for a mail', () => {
  mount('not_sent')
  namesTheAccountOnly()
  expect(screen.getByRole('alert')).toHaveTextContent('Nothing was sent')
  expect(screen.queryByText('Check your email')).not.toBeInTheDocument()
})

it.each(['unconfirmed', undefined])('%s: names the account and claims no send', (outcome) => {
  mount(outcome)
  namesTheAccountOnly()
})

it('sent: says where we wrote', () => {
  mount('sent')
  expect(screen.getByText(/^We wrote to/)).toHaveTextContent('We wrote to owner@house.test')
})

it('a resend that did not leave takes the claim back', async () => {
  h.post.mockResolvedValueOnce({ data: { success: true, sent: false, verificationMail: 'not_sent' } })
  mount('sent')
  fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }))
  await screen.findByRole('alert')
  namesTheAccountOnly()
})

it('the room held for the poll says what it is for', () => {
  mount('sent')
  const slot = screen.getByTestId('verify-poll-slot')
  expect(slot).toHaveTextContent('Once verified, this page moves on.')
  expect(slot.querySelector('[role="status"]')).toHaveTextContent('')
})
