/**
 * `/login?redirect=` may only carry a same-origin relative path (BC-08).
 *
 * The page used to hand the raw query value to `navigate()`. React Router
 * keeps an absolute `//host` path as written, so the post-sign-in navigation
 * asked the browser to move to another origin (a SecurityError that left the
 * person stuck on /login after a successful sign-in) and the link was a
 * phishing carrier. The destination now goes through `sameSiteReturnPath`.
 */

import { createElement, forwardRef } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

const h = vi.hoisted(() => ({
  auth: {
    login: vi.fn(),
    clearError: vi.fn(),
    resolveSignInMethods: vi.fn(),
    signInWithSession: vi.fn(),
    error: null as string | null,
  },
  signInWithPasskey: vi.fn(),
}))

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => h.auth,
  LoginError: class LoginError extends Error {},
}))

vi.mock('../../services/api/passkeys', () => ({
  passkeysSupported: () => true,
  signInWithPasskey: (...a: unknown[]) => h.signInWithPasskey(...a),
  requestSignInCode: vi.fn(),
  signInWithEmailCode: vi.fn(),
}))

vi.mock('../../components/auth/GoogleSignInButton', () => ({
  GoogleSignInButton: forwardRef(function FakeGoogle() {
    return createElement('span', null, 'google host')
  }),
}))

import { Login } from '../Login'
import { PUBLIC_OVERRIDE_KEY } from '../../lib/mudavym/publicDesign'

function Landed() {
  const { pathname, search } = useLocation()
  return createElement('p', null, `landed ${pathname}${search}`)
}

async function signInVia(redirect: string) {
  render(
    createElement(
      MemoryRouter,
      { initialEntries: [`/login?redirect=${encodeURIComponent(redirect)}`] },
      createElement(
        Routes,
        null,
        createElement(Route, { path: '/login', element: createElement(Login) }),
        createElement(Route, { path: '*', element: createElement(Landed) }),
      ),
    ),
  )
  h.signInWithPasskey.mockResolvedValue({ accessToken: 'a.b.c', refreshToken: 'r' })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in with a passkey' }))
  return screen.findByText(/^landed /)
}

beforeEach(() => {
  window.localStorage.setItem(PUBLIC_OVERRIDE_KEY, 'on')
  vi.clearAllMocks()
  h.auth.signInWithSession.mockResolvedValue(undefined)
})

describe('/login?redirect= (BC-08)', () => {
  it('keeps a same-origin path, with its query', async () => {
    expect((await signInVia('/orders?tab=open')).textContent).toBe('landed /orders?tab=open')
  })

  it.each(['//evil.example/x', '/\\evil.example', 'https://evil.example/', 'javascript:alert(1)', '/ok\n/evil'])(
    'sends %j to the home page instead',
    async (redirect) => {
      expect((await signInVia(redirect)).textContent).toBe('landed /')
    },
  )
})
