import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GoogleSignInButton } from '../GoogleSignInButton'

vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ loginWithGoogle: vi.fn(), registerAccountWithGoogle: vi.fn() }),
}))
vi.mock('../../../lib/googleIdentity', () => ({
  getGoogleClientId: () => 'test-client',
  loadGoogleIdentityScript: () => Promise.resolve(),
}))

const renderButton = vi.fn((parent: HTMLElement) => {
  parent.appendChild(document.createElement('iframe'))
})

beforeEach(() => {
  window.google = {
    accounts: { id: { initialize: vi.fn(), renderButton, prompt: vi.fn(), cancel: vi.fn() } },
  } as unknown as typeof window.google
})
afterEach(() => {
  Reflect.deleteProperty(window, 'google')
})

describe('GoogleSignInButton overlay', () => {
  it("lays Google's own button over ours so the click reaches it", async () => {
    render(<GoogleSignInButton onSuccess={vi.fn()} />)
    const overlay = screen.getByTestId('google-overlay')
    await waitFor(() => expect(overlay.querySelector('iframe')).not.toBeNull())
    await waitFor(() => expect(overlay.className).not.toContain('pointer-events-none'))
    expect(overlay.style.height).toBe('40px')
    await waitFor(() => expect(overlay.querySelector('iframe')!.tabIndex).toBe(-1))
  })

  it('takes no clicks while disabled', async () => {
    render(<GoogleSignInButton onSuccess={vi.fn()} disabled />)
    await waitFor(() => expect(renderButton).toHaveBeenCalled())
    expect(screen.getByTestId('google-overlay').className).toContain('pointer-events-none')
  })
})
