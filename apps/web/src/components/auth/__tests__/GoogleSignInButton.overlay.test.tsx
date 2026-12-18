import { act, render, screen, waitFor } from '@testing-library/react'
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

let widthSpy: { mockRestore: () => void } | undefined

beforeEach(() => {
  renderButton.mockClear()
  window.google = {
    accounts: { id: { initialize: vi.fn(), renderButton, prompt: vi.fn(), cancel: vi.fn() } },
  } as unknown as typeof window.google
})
afterEach(() => {
  Reflect.deleteProperty(window, 'google')
  widthSpy?.mockRestore()
  vi.unstubAllGlobals()
})

describe('GoogleSignInButton overlay', () => {
  it("lays Google's own button over ours so the click reaches it", async () => {
    render(<GoogleSignInButton onSuccess={vi.fn()} />)
    const overlay = screen.getByTestId('google-overlay')
    await waitFor(() => expect(overlay.querySelector('iframe')).not.toBeNull())
    await waitFor(() => expect(overlay.className).not.toContain('pointer-events-none'))
    expect(overlay.style.height).toBe('40px')
    // Only the frame is left, so it is the keyboard stop and ours is not.
    const ours = document.getElementById('google-signin-btn')!
    await waitFor(() => expect(ours.tabIndex).toBe(-1))
    expect(overlay.getAttribute('aria-hidden')).toBeNull()
  })

  it('takes no clicks while disabled', async () => {
    render(<GoogleSignInButton onSuccess={vi.fn()} disabled />)
    await waitFor(() => expect(renderButton).toHaveBeenCalled())
    expect(screen.getByTestId('google-overlay').className).toContain('pointer-events-none')
  })

  it('draws Google\'s button again when the box gets its real width', async () => {
    const width = (widthSpy = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(0))
    let resize = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          resize = cb
        }
        observe() {}
        disconnect() {}
      },
    )
    render(<GoogleSignInButton onSuccess={vi.fn()} />)
    await waitFor(() => expect(renderButton).toHaveBeenCalled())
    width.mockReturnValue(390)
    act(() => resize())
    await waitFor(() =>
      expect(renderButton).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ width: 390 }),
      ),
    )
    expect(screen.getByTestId('google-overlay').querySelectorAll('iframe')).toHaveLength(1)
  })
})
