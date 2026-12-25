/**
 * r111 onboarding g3: sign-up for a new house says whose account it is when the
 * landing carried a name; an invite's join path and a bare visit do not.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: null, loading: false, signIn: vi.fn(), signInWithSession: vi.fn(), refreshUser: vi.fn() }),
}))
vi.mock('../../components/brand/BrandMark', () => ({ BrandMark: () => <span>Mudavym</span> }))

import { Register } from '../Register'

const KEY = 'mudavym:landing-house-name'
const at = (url: string) => render(<MemoryRouter initialEntries={[url]}><Register /></MemoryRouter>)
const head = (level: number) => screen.getByRole('heading', { level }).textContent

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  sessionStorage.setItem(KEY, JSON.stringify({ name: 'Meyhane Fethiye', at: Date.now() }))
})
afterEach(cleanup)

describe('Register: the heading with a landing name', () => {
  it('a new house reads "Create the account for {name}"', () => {
    at('/register?type=new')
    expect(head(2)).toBe('Create the account for Meyhane Fethiye')
  })

  it('the join path does not take the name', () => {
    at('/register?type=join')
    expect(screen.queryByText(/Create the account for/)).toBeNull()
  })

  it('with no landing name it says what the form is for', () => {
    sessionStorage.clear()
    at('/register?type=new')
    expect(head(2)).toBe('Create your account')
  })

  it('a browser that once switched the public design off gets the same one look (r58 retired the plain page)', () => {
    localStorage.setItem('mudavym.design.public', '0')
    at('/register?type=new')
    expect(head(2)).toBe('Create the account for Meyhane Fethiye')
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
  })
})
