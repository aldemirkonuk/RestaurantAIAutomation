import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import {
  getGoogleClientId,
  loadGoogleIdentityScript,
  type GooglePromptNotification,
} from '../../lib/googleIdentity'

interface GoogleSignInButtonProps {
  /** Called after the session is established, so the caller can redirect. */
  onSuccess: () => void
  onError?: (message: string) => void
  disabled?: boolean
  /** Show Google One Tap (saved accounts) on mount — only on login/register. */
  enableOneTap?: boolean
  mode?: 'sign-in' | 'register'
}

export interface GoogleSignInHandle {
  /**
   * Programmatically open the Google account chooser — used to auto-redirect
   * a user who typed credentials for an account that only has Google sign-in.
   * Unlike clicking the visible <button>, this ignores the `disabled` prop
   * (e.g. while a password-login request is still in flight) and only
   * requires that the GSI script itself has finished loading.
   */
  open: () => boolean
}

/** Google draws its button 40px tall and never wider than 400px. */
const GSI_HEIGHT = 40
const GSI_MAX_WIDTH = 400

/** Official multicolor Google "G". */
function GoogleGlyph({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  )
}

/**
 * Google sign-in — Anthropic-style button + optional One Tap for saved accounts.
 * Google's own button lies invisible on top of ours, so a pointer click lands
 * on Google's button itself; ours is the picture underneath. In Chrome, Google
 * deletes its in-page button once its frame loads, so from then on the frame is
 * also the one keyboard stop and ours leaves the tab order.
 * The white Google popup (accounts.google.com) is hosted by Google; we cannot
 * restyle it. One Tap shows saved accounts on the Mudavym page when available.
 */
export const GoogleSignInButton = forwardRef<GoogleSignInHandle, GoogleSignInButtonProps>(function GoogleSignInButton({
  onSuccess,
  onError,
  disabled,
  enableOneTap = false,
  mode = 'sign-in',
}, ref) {
  const { loginWithGoogle, registerAccountWithGoogle } = useAuth()
  const gsiHostRef = useRef<HTMLDivElement>(null)
  const oneTapShownRef = useRef(false)
  const [ready, setReady] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [signingIn, setSigningIn] = useState(false)

  const clientId = getGoogleClientId()
  const [boxWidth, setBoxWidth] = useState(0)
  const boxRef = useRef<HTMLDivElement>(null)
  const gsiWidth = Math.min(boxWidth || 360, GSI_MAX_WIDTH)

  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const measure = () => setBoxWidth(box.offsetWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [unavailable])

  // True once Google's frame is all there is to press: our button cannot pass
  // a key press or a click on to it.
  const [frameOnly, setFrameOnly] = useState(false)
  useEffect(() => {
    const host = gsiHostRef.current
    if (!host || typeof MutationObserver === 'undefined') return
    const look = () =>
      setFrameOnly(!!host.querySelector('iframe') && !host.querySelector('[role="button"], button'))
    look()
    const observer = new MutationObserver(look)
    observer.observe(host, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [unavailable])

  const handlersRef = useRef({ onSuccess, onError, loginWithGoogle, registerAccountWithGoogle, mode })
  useEffect(() => {
    handlersRef.current = { onSuccess, onError, loginWithGoogle, registerAccountWithGoogle, mode }
  }, [onSuccess, onError, loginWithGoogle, registerAccountWithGoogle, mode])

  const handleCredential = useCallback(async (credential: string) => {
    setSigningIn(true)
    try {
      if (handlersRef.current.mode === 'register') {
        await handlersRef.current.registerAccountWithGoogle(credential)
      } else {
        await handlersRef.current.loginWithGoogle(credential)
      }
      handlersRef.current.onSuccess()
    } catch (e: any) {
      handlersRef.current.onError?.(e?.message || 'Google sign-in failed')
    } finally {
      setSigningIn(false)
    }
  }, [])

  const showOneTap = useCallback(() => {
    if (!window.google?.accounts?.id || oneTapShownRef.current) return
    oneTapShownRef.current = true
    window.google.accounts.id.prompt((notification: GooglePromptNotification) => {
      if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
        oneTapShownRef.current = false
      }
    })
  }, [])

  useEffect(() => {
    if (!clientId) {
      setUnavailable(true)
      return
    }

    let cancelled = false
    loadGoogleIdentityScript()
      .then(() => {
        if (cancelled || !window.google?.accounts?.id || !gsiHostRef.current) return
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (response) => void handleCredential(response.credential),
          auto_select: false,
          cancel_on_tap_outside: true,
          context: 'signin',
          itp_support: true,
          use_fedcm_for_prompt: true,
        })
        setReady(true)
        if (enableOneTap) showOneTap()
      })
      .catch(() => setUnavailable(true))

    return () => {
      cancelled = true
      window.google?.accounts?.id?.cancel()
    }
  }, [clientId, handleCredential, enableOneTap, showOneTap])

  // Google draws at a fixed width, and Login mounts this inside a zero-width
  // box before showing it, so draw again whenever the measured width changes.
  useEffect(() => {
    const host = gsiHostRef.current
    if (!ready || !host) return
    host.replaceChildren()
    window.google?.accounts?.id?.renderButton(host, {
      type: 'standard',
      theme: 'outline',
      size: 'large',
      text: 'signin_with',
      shape: 'rectangular',
      width: gsiWidth,
    })
  }, [ready, gsiWidth])

  const openGoogleChooser = useCallback(() => {
    const gsiButton = gsiHostRef.current?.querySelector<HTMLElement>(
      'div[role="button"], button, [tabindex="0"]',
    )
    gsiButton?.click()
    return !!gsiButton
  }, [])

  useImperativeHandle(ref, () => ({
    open: () => {
      // Ignore `disabled`/`signingIn` — a caller redirecting a
      // Google-only account after a failed password attempt must still be
      // able to open the chooser even though the login form is mid-submit.
      if (!ready) return false
      return openGoogleChooser()
    },
  }), [ready, openGoogleChooser])

  if (unavailable) {
    return (
      <p className="text-center text-xs text-gray-400">
        Google sign-in isn&apos;t configured on this deployment yet.
      </p>
    )
  }

  return (
    <div>
      <div ref={boxRef} className="group relative mx-auto w-full max-w-[400px]">
        <button
          id="google-signin-btn"
          type="button"
          disabled={disabled || signingIn || !ready}
          onClick={openGoogleChooser}
          tabIndex={frameOnly && !(disabled || signingIn) ? -1 : undefined}
          aria-hidden={frameOnly && !(disabled || signingIn) ? true : undefined}
          className="flex h-10 w-full items-center justify-center gap-3 rounded-lg border border-[#DADCE0] bg-white px-4 text-[15px] font-medium text-[#3C4043] shadow-none transition-colors group-hover:bg-[#F8F9FA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300 focus-visible:ring-offset-1 group-active:bg-[#F1F3F4] group-focus-within:ring-2 group-focus-within:ring-gray-300 group-focus-within:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {signingIn ? (
            <>
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-gray-400 border-t-transparent" />
              Signing in…
            </>
          ) : (
            <>
              <GoogleGlyph className="h-5 w-5 shrink-0" />
              {mode === 'register' ? 'Continue with Google' : 'Sign in with Google'}
            </>
          )}
        </button>
        <div
          ref={gsiHostRef}
          aria-hidden={frameOnly ? undefined : true}
          // Without this a disabled overlay could still be reached by Tab.
          {...(disabled || signingIn ? { inert: '' } : {})}
          data-testid="google-overlay"
          className={`absolute left-0 top-0 overflow-hidden opacity-[0.001] ${
            disabled || signingIn || !ready ? 'pointer-events-none' : ''
          }`}
          style={{
            width: gsiWidth,
            height: GSI_HEIGHT,
          }}
        />
      </div>

      {!ready && !signingIn && (
        <p className="mt-2 text-center text-xs text-gray-400">Loading Google sign-in…</p>
      )}
    </div>
  )
})
