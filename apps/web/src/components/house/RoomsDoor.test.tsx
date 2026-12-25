/** One shell for every room: `/` and the rest share a layout, and the root still has its three readers (ADR 0320). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useEffect } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useAuth } from '../../contexts/AuthContext'
import { RoomsDoor, RootDoor } from './RoomsDoor'

const shell = vi.hoisted(() => ({ mounts: 0 }))
vi.mock('../../contexts/AuthContext', () => ({ useAuth: vi.fn() }))
vi.mock('../layout/DashboardLayout', async () => {
  const { Outlet } = await import('react-router-dom')
  return {
    DashboardLayout: function Shell() {
      useEffect(() => void (shell.mounts += 1), [])
      return (
        <div data-testid="layout">
          <Outlet />
        </div>
      )
    },
  }
})
vi.mock('../mudavym/HousePageLoader', () => ({ HousePageLoader: () => <div data-testid="loader" /> }))

const auth = (v: Partial<ReturnType<typeof useAuth>>) => (useAuth as Mock).mockReturnValue(v)
const person = { user: { id: 'u1', restaurantId: 'r1', emailVerified: true, role: 'owner' } as never, loading: false, isAuthenticated: true }

function mount(at = '/') {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route element={<RoomsDoor />}>
          <Route path="/" element={<RootDoor landing={<div data-testid="landing" />} />}>
            <Route index element={<Link to="/orders">home</Link>} />
          </Route>
          <Route path="/orders" element={<Link to="/">orders</Link>} />
        </Route>
        <Route path="/login" element={<div data-testid="login" />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('RoomsDoor', () => {
  beforeEach(() => void (shell.mounts = 0))
  afterEach(() => window.localStorage.removeItem('accessToken'))

  it('keeps the shell mounted from the home page to a room and back', () => {
    auth(person)
    mount()
    fireEvent.click(screen.getByRole('link', { name: 'home' }))
    fireEvent.click(screen.getByRole('link', { name: 'orders' }))
    expect(screen.getByRole('link', { name: 'home' })).toBeInTheDocument()
    expect(shell.mounts).toBe(1)
  })

  it('shows a stranger the landing page at the root and the sign-in door elsewhere', () => {
    auth({ user: null, loading: false, isAuthenticated: false })
    const { unmount } = mount()
    expect(screen.getByTestId('landing')).toBeInTheDocument()
    unmount()
    mount('/orders')
    expect(screen.getByTestId('login')).toBeInTheDocument()
    expect(shell.mounts).toBe(0)
  })

  it('holds the loader at the root while a stored session is read', () => {
    window.localStorage.setItem('accessToken', 'stored')
    auth({ user: null, loading: true, isAuthenticated: false })
    mount()
    expect(screen.getByTestId('loader')).toBeInTheDocument()
    expect(screen.queryByTestId('landing')).toBeNull()
  })

  it('is what App.tsx puts the home page and the other rooms under', () => {
    const app = readFileSync(join(__dirname, '../../App.tsx'), 'utf8')
    const group = app.slice(app.indexOf('<RoomsDoor'), app.indexOf('<SignedOutNotFound>'))
    expect(group).toMatch(/path="\/" element=\{<RootDoor landing=\{<Landing \/>\} \/>\}>\s*<Route index element=\{<PageGate page="dashboard"/)
    expect(group).toMatch(/path="\/orders"/)
  })
})
