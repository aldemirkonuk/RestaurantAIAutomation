/**
 * Every door answers where it was pressed: the reason stands beside the field
 * it is about, focus goes there, the button is a real button again, and the
 * keyboards and password managers get the right hints.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const h = vi.hoisted(() => ({
  auth: {
    login: vi.fn(),
    clearError: vi.fn(),
    resolveSignInMethods: vi.fn(),
    signInWithSession: vi.fn(),
    registerAccount: vi.fn(),
    joinViaInvite: vi.fn(),
    error: null as string | null,
    user: { email: 'owner@house.test', emailVerified: false },
    loading: false,
    logout: vi.fn(),
  },
  get: vi.fn(),
  post: vi.fn(),
  axiosPost: vi.fn(),
  requestSignInCode: vi.fn(),
  signInWithEmailCode: vi.fn(),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => h.auth,
  LoginError: class LoginError extends Error {},
}))
vi.mock('../../services/api/passkeys', () => ({
  passkeysSupported: () => false,
  signInWithPasskey: vi.fn(),
  requestSignInCode: (...a: unknown[]) => h.requestSignInCode(...a),
  signInWithEmailCode: (...a: unknown[]) => h.signInWithEmailCode(...a),
}))
vi.mock('../../services/api/client', () => ({
  apiClient: { get: h.get, post: h.post },
  getErrorMessage: () => 'Request failed. Try again.',
}))
vi.mock('../../services/api/menus', () => ({ getOnboardingProgress: vi.fn() }))
vi.mock('../../components/auth/GoogleSignInButton', () => ({ GoogleSignInButton: () => null }))
vi.mock('axios', () => ({ default: { post: h.axiosPost, isAxiosError: () => false } }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

import { Login } from '../Login'
import { Register } from '../Register'
import { ResetPassword } from '../ResetPassword'
import { VerifyEmail } from '../VerifyEmail'

const at = (path: string, route: string, element: React.ReactElement) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={route} element={element} />
        <Route path="/verify-email" element={<VerifyEmail />} />
      </Routes>
    </MemoryRouter>,
  )
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const said = (input: HTMLElement) =>
  input.getAttribute('aria-describedby')?.split(' ').map((id) => document.getElementById(id)?.textContent).join(' ')

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  h.auth.resolveSignInMethods.mockResolvedValue({
    email: 'mira@house.test',
    methods: [{ id: 'password', label: 'Password', enabled: true, disabledReason: null }],
    unavailable: [],
    declared: [],
    noSignInMethod: false,
  })
  h.get.mockResolvedValue({ data: { available: true, email: 'x' } })
})

async function atPassword() {
  at('/login?email=mira%40house.test', '/login', <Login />)
  await screen.findByText('Change')
  return screen.getByLabelText('Password') as HTMLInputElement
}

describe('/login', () => {
  it('says a wrong password under the password, and puts the person back in it', async () => {
    h.auth.login.mockRejectedValue(new Error('no'))
    const password = await atPassword()
    fireEvent.change(password, { target: { value: 'wrong' } })
    const button = screen.getByRole('button', { name: 'Sign In' })
    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-busy', 'true')
    const alert = await screen.findByRole('alert')
    expect(password).toHaveFocus()
    expect(password).toBeInvalid()
    expect(said(password)).toContain(alert.textContent)
    expect(button).not.toBeDisabled()
  })

  it('shows and hides the password, and keeps it in the field', async () => {
    const password = await atPassword()
    fireEvent.change(password, { target: { value: 'kept' } })
    const eye = screen.getByRole('button', { name: 'Show password' })
    fireEvent.click(eye)
    expect(password.type).toBe('text')
    expect(eye).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(eye)
    expect(password.type).toBe('password')
    expect(password.value).toBe('kept')
  })

  it('gives password managers the address beside the password', async () => {
    const password = await atPassword()
    expect(password).toHaveAttribute('autocomplete', expect.stringContaining('current-password'))
    const user = password.form!.querySelector<HTMLInputElement>('input[autocomplete~="username"]')
    expect(user?.value).toBe('mira@house.test')
  })

  it('takes the emailed code from the keyboard, says a wrong one beside it, and says a second one was sent', async () => {
    h.requestSignInCode.mockResolvedValue({ message: 'On its way.' })
    h.signInWithEmailCode.mockRejectedValue({ response: { status: 401 } })
    await atPassword()
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in code' }))
    const code = await screen.findByLabelText(/sign-in code/i)
    expect(code).toHaveAttribute('autocomplete', 'one-time-code')
    expect(code).toHaveAttribute('inputmode', 'numeric')
    fireEvent.change(code, { target: { value: '123456' } })
    if (h.signInWithEmailCode.mock.calls.length === 0) fireEvent.click(screen.getByRole('button', { name: 'Sign In' }))
    await screen.findByRole('alert')
    expect(code).toHaveFocus()
    expect(code).toBeInvalid()
    fireEvent.click(screen.getByRole('button', { name: 'Send a new code' }))
    expect((await screen.findAllByText('Sent again')).length).toBeGreaterThan(0)
    expect(h.requestSignInCode).toHaveBeenCalledTimes(2)
  })
})

describe('/register', () => {
  const open = async () => {
    at('/register?type=new', '/register', <Register />)
    return screen.findByLabelText('Full Name *')
  }

  it('goes to the first field that is not right, says why there, and forgets it on typing', async () => {
    const name = await open()
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByText('Type your name.')).toBeInTheDocument()
    await waitFor(() => expect(name).toHaveFocus())
    expect(name).toBeInvalid()
    type('Full Name *', 'Deniz')
    expect(screen.queryByText('Type your name.')).not.toBeInTheDocument()
    expect(name).toBeValid()
    expect(h.auth.registerAccount).not.toHaveBeenCalled()
  })

  it('says a registration the server refused; it used to say nothing', async () => {
    h.auth.registerAccount.mockRejectedValue(new Error('The account was not made.'))
    await open()
    type('Full Name *', 'Deniz')
    type('Email *', 'deniz@house.test')
    type('Password *', 'long-enough-1')
    type('Confirm Password *', 'long-enough-1')
    await screen.findByText('Email is available', undefined, { timeout: 3000 })
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The account was not made.')
  })

  describe.each([
    ['create', '/register?type=new', /create account/i, h.auth.registerAccount],
    ['join', '/register?type=join', /^join/i, h.auth.joinViaInvite],
  ] as const)('a taken address corrected and sent at once (%s)', (path, url, press, send) => {
    const toTheForm = async () => {
      h.auth.registerAccount.mockResolvedValue(undefined)
      h.auth.joinViaInvite.mockResolvedValue(undefined)
      at(url, '/register', <Register />)
      if (path === 'join') {
        fireEvent.change(await screen.findByLabelText(/invite code/i), { target: { value: 'KAYA2026' } })
        const on = screen.getByRole('button', { name: /continue/i })
        await waitFor(() => expect(on).toBeEnabled(), { timeout: 3000 })
        fireEvent.click(on)
      }
      await screen.findByLabelText('Full Name *')
      type('Full Name *', 'Deniz')
      type('Password *', 'long-enough-1')
      type('Confirm Password *', 'long-enough-1')
      type('Email *', 'taken@house.test')
    }
    const answers = (check: (email: string) => unknown) =>
      h.get.mockImplementation(async (url: string) =>
        url.includes('check-email')
          ? check(new URL(url, 'http://x').searchParams.get('email')!)
          : { data: { valid: true, restaurantName: 'Kaya', role: 'staff' } },
      )

    it('is asked about again, and goes', async () => {
      answers((email) => ({ data: { available: email !== 'taken@house.test', email } }))
      await toTheForm()
      await screen.findByText(/already registered/, undefined, { timeout: 3000 })
      type('Email *', 'free@house.test')
      expect(screen.queryByText(/already registered/)).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: press }))
      await waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ email: 'free@house.test' })))
      expect(screen.queryByText(/already registered/)).toBeNull()
    })

    it('is not refused by the slow answer about the address before it', async () => {
      let late = () => {}
      answers((email) =>
        email === 'taken@house.test'
          ? new Promise((yes) => (late = () => yes({ data: { available: false, email } })))
          : { data: { available: true, email } },
      )
      await toTheForm()
      await waitFor(() => expect(h.get).toHaveBeenCalledWith(expect.stringContaining('taken')), { timeout: 3000 })
      type('Email *', 'free@house.test')
      await act(async () => late())
      expect(screen.queryByText(/already registered/)).toBeNull()
      expect(screen.getByLabelText('Email *')).toBeValid()
    })
  })

  it('goes to the taken address when it is sent as it is, and sends nothing', async () => {
    h.get.mockResolvedValue({ data: { available: false, email: 'x' } })
    await open()
    type('Full Name *', 'Deniz')
    type('Email *', 'taken@house.test')
    type('Password *', 'long-enough-1')
    type('Confirm Password *', 'long-enough-1')
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('already registered')
    expect(screen.getByLabelText('Email *')).toHaveFocus()
    expect(screen.getByLabelText('Email *')).toBeInvalid()
    expect(h.auth.registerAccount).not.toHaveBeenCalled()
  })

  it('goes to the next field on Enter, as the phone key says', async () => {
    const name = await open()
    expect(name).toHaveAttribute('enterkeyhint', 'next')
    name.focus()
    fireEvent.keyDown(name, { key: 'Enter' })
    expect(screen.getByLabelText('Email *')).toHaveFocus()
    expect(screen.getByLabelText('Password *')).toHaveAttribute('autocomplete', 'new-password')
  })
})

describe('/verify-email', () => {
  it('names the spam folder before the way to send again, and answers under the button', async () => {
    h.post.mockResolvedValue({ data: { success: true, sent: true, verificationMail: 'sent' } })
    at('/verify-email', '/verify-email', <VerifyEmail />)
    const spam = screen.getByText(/Check your spam folder/)
    const again = screen.getByRole('button', { name: 'Resend verification email' })
    expect(spam.compareDocumentPosition(again) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(again)
    const line = await screen.findByText(/was sent at/)
    expect(again.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('says a send that failed under the button too', async () => {
    h.post.mockRejectedValue(new Error('no'))
    at('/verify-email', '/verify-email', <VerifyEmail />)
    const again = screen.getByRole('button', { name: 'Resend verification email' })
    fireEvent.click(again)
    const line = await screen.findByRole('alert')
    expect(again.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('does not point below for a button that stands above', async () => {
    h.post.mockResolvedValue({ data: { success: true, sent: false, verificationMail: 'not_sent' } })
    at('/verify-email', '/verify-email', <VerifyEmail />)
    fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }))
    const line = await screen.findByRole('alert')
    expect(line).toHaveTextContent('Nothing was sent; try again in a minute.')
    expect(line).not.toHaveTextContent('below')
  })
})

describe('/reset-password', () => {
  it('says a mismatch under the second field, goes there, and sends nothing', async () => {
    at('/reset-password?token=t', '/reset-password', <ResetPassword />)
    type('New password', 'long-enough-1')
    type('Confirm new password', 'long-enough-2')
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Reset password' })))
    const second = screen.getByLabelText('Confirm new password')
    expect(second).toHaveFocus()
    expect(said(second)).toContain('Passwords do not match.')
    expect(h.axiosPost).not.toHaveBeenCalled()
  })
})

it('times nothing by hand: the doors use the house curves and lengths', () => {
  const css = readFileSync(resolve(__dirname, '../../components/auth/door.css'), 'utf8')
  for (const line of css.match(/(?:transition|animation):[^;]+;/g) ?? []) {
    expect(line).not.toMatch(/\d+m?s\b|cubic-bezier|\bease(?:-in|-out)?\b(?!-)/)
  }
})
