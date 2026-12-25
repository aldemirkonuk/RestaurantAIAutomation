import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useLocation, Link } from 'react-router-dom'
// A bare /register shows the landing page (ADR 0344); this link asks for the form.
import { START } from './landing/doors'
import { useAuth, LoginError } from '../contexts/AuthContext'
import { Button } from '../components/ui/button'
import { Mail, ArrowRight, KeyRound, Fingerprint } from 'lucide-react'
import { EndpaperShell } from '../components/brand/EndpaperShell'
import '../components/brand/auth-house.css'
import '../components/auth/door.css'
import { FieldSay, goToField, sayProps } from '../components/auth/FieldSay'
import { PasswordInput } from '../components/auth/PasswordInput'
import { GoogleSignInButton, type GoogleSignInHandle } from '../components/auth/GoogleSignInButton'
import {
  passkeysSupported,
  requestSignInCode,
  signInWithEmailCode,
  signInWithPasskey,
} from '../services/api/passkeys'
import { getErrorMessage } from '../services/api/client'
import { sameSiteReturnPath } from './authorize-integration/consent-browser'
import {
  canRender,
  type IdentityProviderDescriptor,
  type SignInMethodsResult,
} from '../lib/identityProviders'
import { ActButton } from '../components/mudavym/ActButton'
import { useAct } from '../components/mudavym/useAct'

/*
 * The one look (r58: the legacy class fork is gone). Every colour here is a
 * token from mudavym.css, so both grounds resolve with the rest of the book:
 * grays are ink/paper, the wine scale is the seal, status hues (red, amber)
 * keep their classes because the house stylesheet has no status token, and
 * hand-drawn focus rings are dropped for the seal outline in auth-house.css.
 * `!` on a <p>/<h*> colour outranks globals.css's `.dark p` at (0,1,1).
 */
const houseFieldClass =
  'block w-full pr-3 py-3 border border-paper-2 bg-paper-0 text-inkm-1 placeholder:text-inkm-3 focus:outline-none'

/** The shared Button merges `className` last (tailwind-merge), so this replaces
 *  its wine fill and its literal-rgba shadow rather than stacking on them. */
const HOUSE_BUTTON = 'h-12 text-base bg-seal text-paper-0 hover:bg-seal-deep shadow-none hover:shadow-none'

/**
 * What a refused sign-in says on the house path, in the book's voice (sketch
 * 118 frames 06-07). Keyed on the gateway's status, never on its message
 * text, and only for a plain refusal: a structured `code` (OAUTH_ONLY,
 * NO_SIGNIN_METHOD) keeps the gateway's own words. The gateway answers 401
 * for a wrong password and an unknown address alike (an enumeration guard),
 * so "did not match" is the honest reading of either.
 */
type Refusal = 'mismatch' | 'throttled' | null
function signInNote(refusal: Refusal, message: string): { pause: boolean; title: string; detail?: string } {
  // "Forgot password?" stands on the same line as this one.
  if (refusal === 'mismatch') return { pause: false, title: 'That password did not match.' }
  if (refusal === 'throttled') {
    return {
      pause: true,
      title: 'Too many tries — wait a moment.',
      detail: 'To get in now, email yourself a sign-in code below.',
    }
  }
  return { pause: false, title: 'Sign-in didn’t go through.', detail: message }
}

/** The act that was refused, so its words stand beside it. `page` is a refusal
 *  about the account itself, said above whatever methods it turns out to have. */
type Where = 'page' | 'password' | 'code' | 'send' | 'passkey' | 'google'
type Problem = { at: Where; message: string; refusal: Refusal }

/**
 * Show every provider the registry declares but has not enabled (today:
 * Microsoft and Apple) as a greyed-out "coming soon" row on every sign-in.
 *
 * Off by default: two permanent dead rows in front of every user is noise, not
 * honesty, and the honest per-account signal — a provider genuinely linked to
 * *this* identity that cannot be used here — arrives in `unavailable` and is
 * always rendered. Flip this to `true` to advertise the roadmap.
 */
const SHOW_DECLARED_PROVIDERS = false

/**
 * Identity-first sign-in (ADR 0024).
 *
 * Enter an email, and the page shows the methods that identity *actually*
 * has — resolved from `password_hash` and `user_oauth_accounts` by
 * `POST /auth/sign-in-methods`, never inferred from the address.
 *
 * What this replaced, and why:
 *
 *  - A `@gmail.com` shortcut that opened Google's chooser before `login()`
 *    ever ran. Two of the ten production accounts on 2026-08-26 were gmail
 *    addresses holding a real password and NO linked Google account; the
 *    shortcut made their password unusable from this page. A domain is not an
 *    identity provider.
 *  - A backend that answered "which provider?" with "Google, probably". See
 *    auth.service.ts#validateUser.
 *
 * The page branches on no provider name of its own: it renders whatever the
 * registry sends back, looking each id up in `canRender`. Adding Apple or
 * Microsoft is a registry entry plus a button component.
 */
export function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const { login, error: authError, clearError, resolveSignInMethods, signInWithSession } = useAuth()
  const googleRef = useRef<GoogleSignInHandle>(null)

  const searchParams = new URLSearchParams(location.search)
  const redirectQuery = searchParams.get('redirect')
  // BC-08: the query is attacker-writable, so only a same-origin relative path may be followed.
  const from = sameSiteReturnPath(redirectQuery || (location.state as { from?: { pathname: string } })?.from?.pathname || null, '/')
  const prefilledEmail = searchParams.get('email') ?? ''

  const [email, setEmail] = useState(prefilledEmail)
  const [password, setPassword] = useState('')
  const [identity, setIdentity] = useState<SignInMethodsResult | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  // The two doors that are not a password (ADR 0222 / ADR 0229; founder
  // 2026-09-25, item 29): a passkey on this device, or an emailed code.
  const canUsePasskey = passkeysSupported()
  const [codeSentTo, setCodeSentTo] = useState<{ email: string; notice: string } | null>(null)
  const [code, setCode] = useState('')

  const resetNotes = () => {
    setProblem(null)
    clearError()
  }
  /** Puts the refusal beside its act and hands it on, so the button shakes. */
  const refused = (at: Where, err: unknown, message = getErrorMessage(err)): never => {
    setProblem({ at, message, refusal: null })
    throw err
  }
  const fieldFor: Partial<Record<Where, string>> = { password: 'password', code: 'sign-in-code' }
  useEffect(() => {
    const field = problem && fieldFor[problem.at]
    if (field) goToField(field)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problem])

  const passkey = useAct(async () => {
    resetNotes()
    try {
      await signInWithSession(await signInWithPasskey())
      navigate(from, { replace: true })
    } catch (err: any) {
      // A prompt the person closed, or a device with no passkey for Mudavym:
      // not a fault, and the way forward is the emailed code.
      const closed = err?.name === 'NotAllowedError' || err?.name === 'AbortError'
      setProblem({
        at: 'passkey',
        message: closed
          ? 'No passkey was used. If this device has none, continue with your email and choose “Email me a sign-in code”.'
          : getErrorMessage(err),
        refusal: null,
      })
      if (closed) return false
      throw err
    }
  })

  const sendCode = async (address: string) => {
    resetNotes()
    try {
      const res = await requestSignInCode(address)
      setCodeSentTo({ email: address, notice: res.message })
      setCode('')
    } catch (err) {
      refused('send', err)
    }
  }
  const firstCode = useAct(sendCode)
  const newCode = useAct(sendCode)

  const codeSignIn = useAct(async () => {
    if (!codeSentTo) return false
    resetNotes()
    try {
      await signInWithSession(await signInWithEmailCode(codeSentTo.email, code))
      navigate(from, { replace: true })
    } catch (err) {
      refused('code', err)
    }
  })

  const lookUp = useAct(async (address: string) => {
    resetNotes()
    setIdentity(await resolveSignInMethods(address))
  })
  const resolve = lookUp.go

  // A bookmarked deep link may carry the address (`/login?email=…&redirect=…`),
  // e.g. the "set a password" hand-off below. Resolve it straight away so that
  // user lands on the method step, not on a form they have to retype.
  useEffect(() => {
    if (prefilledEmail) void resolve(prefilledEmail)
    // Intentionally mount-only: re-resolving on every render would hammer the
    // rate limit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const signIn = useAct(async () => {
    resetNotes()
    try {
      await login(email, password)
      navigate(from, { replace: true })
    } catch (err: any) {
      // The gateway sends a structured `{ code, provider, providers }` for an
      // account with no password. Branch on the code, never on message text.
      // `OAUTH_ONLY` now means "these providers are genuinely linked to this
      // row", so redirecting into one is safe; `NO_SIGNIN_METHOD` means the
      // account has none at all and the only way forward is setting a password.
      if (err instanceof LoginError && err.code === 'OAUTH_ONLY') {
        if (err.provider === 'google' && googleRef.current?.open()) {
          // `login()` stashes the raw message in context error state before
          // throwing — clear it so it never flashes before the redirect fires.
          clearError()
          return false
        }
      }
      // Re-resolve so the page catches up with whatever the backend just
      // learned about this identity (e.g. a provider linked in another tab).
      const aboutTheAccount = err instanceof LoginError && (err.code === 'OAUTH_ONLY' || err.code === 'NO_SIGNIN_METHOD')
      if (aboutTheAccount) await resolve(email)
      setProblem({
        at: aboutTheAccount ? 'page' : 'password',
        message: err.message || 'Login failed',
        refusal:
          err instanceof LoginError && !err.code
            ? err.status === 401
              ? 'mismatch'
              : err.status === 429
                ? 'throttled'
                : null
            : null,
      })
      throw err
    }
  })

  const methods = identity?.methods ?? []
  const renderable = methods.filter((m) => canRender(m.id))
  const showPassword = renderable.some((m) => m.id === 'password')
  const showGoogle = renderable.some((m) => m.id === 'google')
  const atMethodStep = identity !== null
  // A method the registry offers but this page has no control for. Naming it
  // beats silently dropping it — the user would otherwise see a shorter list
  // with no explanation.
  const unrenderable = methods.filter((m) => !canRender(m.id))
  // Providers linked to this identity but not usable here, plus — behind the
  // flag below — every declared-but-disabled provider.
  const greyedOut = SHOW_DECLARED_PROVIDERS
    ? (identity?.declared ?? []).filter((p) => !p.enabled)
    : (identity?.unavailable ?? [])
  const nothingWorks =
    atMethodStep &&
    !showPassword &&
    !showGoogle &&
    !identity?.noSignInMethod &&
    unrenderable.length === 0 &&
    greyedOut.length === 0
  const setPasswordHref = `/forgot-password?email=${encodeURIComponent(identity?.email ?? email)}`

  const note = (p: Problem): ReactNode => {
    const { pause, title, detail } = signInNote(p.refusal, p.message)
    return (
      <>
        <p className={pause ? 'door-say__pause' : undefined}>{title}</p>
        {detail && <p className="door-say__more">{detail}</p>}
      </>
    )
  }
  const beside = (at: Where) => (problem?.at === at ? (at === 'password' ? note(problem) : <p>{problem.message}</p>) : null)
  // An error the session kept with nothing on this page to pin it to.
  const page = problem?.at === 'page' ? problem.message : problem ? null : authError
  const busy = signIn.state === 'busy' || codeSignIn.state === 'busy' || firstCode.state === 'busy'

  const content = (
    <>
      {page && (
        <div role="alert" className="mdv-ep-note border-red-700">
          <p className="mdv-ep-note-title !text-red-800">Sign-in didn’t go through.</p>
          <p className="mdv-ep-note-detail">{page}</p>
        </div>
      )}

      {/* ── Step 1: who are you? ─────────────────────────────────── */}
      {!atMethodStep && (
          <form onSubmit={(e) => { e.preventDefault(); void lookUp.go(email) }} className="space-y-5">
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-inkm-2 mb-2">
                Email Address
              </label>
              <input
                id="email"
                type="email"
                required
                autoFocus
                autoComplete="username"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="next"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={houseFieldClass}
                placeholder="you@restaurant.com"
              />
            </div>

            <Button type="submit" variant="default" size="lg" state={lookUp.state} className={`w-full ${HOUSE_BUTTON}`}>
              <span className="flex items-center justify-center gap-2">
                Continue
                <ArrowRight className="h-4 w-4" strokeWidth={2} />
              </span>
            </Button>
          </form>
        )}

        {/* A passkey names nobody in advance: the device offers the one it
            holds, so it needs no address. Drawn only where the browser can
            run the ceremony at all. */}
        {!atMethodStep && canUsePasskey && (
          <ActButton
            tone="none"
            state={passkey.state}
            busyLabel="Waiting for your device…"
            doneLabel="Signed in"
            onClick={() => void passkey.go()}
            className="door-quiet mt-3"
          >
            <Fingerprint className="h-[18px] w-[18px] text-seal" strokeWidth={1.75} />
            Sign in with a passkey
          </ActButton>
        )}

        {/* ── Step 2: the methods this identity actually has ───────── */}
        {atMethodStep && (
          <div className="space-y-5">
            <div className="door-who">
              <span>{identity?.email}</span>
              <button
                type="button"
                onClick={() => {
                  setIdentity(null)
                  setPassword('')
                  setCodeSentTo(null)
                  setCode('')
                  resetNotes()
                }}
                className="door-link shrink-0"
              >
                Change
              </button>
            </div>

            {/* The honest state: a real account with nothing to sign in with.
                This is the aldemirkonuk@hotmail.com case — no password_hash,
                no user_oauth_accounts row. It used to be told to use Google. */}
            {identity?.noSignInMethod && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                <div className="flex items-start gap-3">
                  <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" strokeWidth={1.75} />
                  <div className="space-y-2">
                    <p className="text-sm font-medium !text-amber-900">
                      This account has no sign-in method set up
                    </p>
                    <p className="text-sm !text-amber-800">
                      It has no password and no connected provider. Email yourself a sign-in code
                      below, or set a password.
                    </p>
                    {/* A status plate has no token, so its link keeps a fixed dark
                        seal: under `.dark`, globals.css lifts `.text-wine-700`
                        to #5FB0BC, which reads 2.40:1 on amber-50. wine-800 is
                        outside that remap (10.63:1). */}
                    <Link
                      to={setPasswordHref}
                      className="inline-flex min-h-11 items-center text-sm font-semibold text-wine-800 underline hover:text-wine-900"
                    >
                      Set a password
                    </Link>
                  </div>
                </div>
              </div>
            )}

            {codeSentTo && (
              <form onSubmit={(e) => { e.preventDefault(); void codeSignIn.go() }}>
                <div className="mb-5">
                  <p className="text-sm !text-inkm-2">{codeSentTo.notice}</p>
                  <p className="door-aside mt-1">Not there in a minute? Look in your spam folder.</p>
                </div>
                <div>
                  <label htmlFor="sign-in-code" className="block text-sm font-medium text-inkm-2 mb-2">
                    Sign-in code
                  </label>
                  <input
                    id="sign-in-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    enterKeyHint="go"
                    required
                    autoFocus
                    maxLength={7}
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value)
                      if (problem?.at === 'code') resetNotes()
                    }}
                    className={houseFieldClass}
                    placeholder="123456"
                    {...sayProps('sign-in-code-say', beside('code'))}
                  />
                  <FieldSay id="sign-in-code-say" error={beside('code')} className="pb-2" />
                </div>
                <Button
                  type="submit"
                  variant="default"
                  size="lg"
                  state={codeSignIn.state}
                  className={`w-full ${HOUSE_BUTTON}`}
                  disabled={code.replace(/\s+/g, '').length !== 6}
                >
                  Sign In
                </Button>
                <div className="mt-2 flex flex-wrap justify-between gap-x-4">
                  <ActButton
                    tone="none"
                    state={newCode.state}
                    doneLabel="Sent again"
                    onClick={() => void newCode.go(codeSentTo.email)}
                    className="door-link"
                  >
                    Send a new code
                  </ActButton>
                  <button
                    type="button"
                    onClick={() => {
                      setCodeSentTo(null)
                      setCode('')
                      resetNotes()
                    }}
                    className="door-link"
                  >
                    Sign in another way
                  </button>
                </div>
                <FieldSay id="new-code-say" error={beside('send')} lines={0} />
              </form>
            )}

            {!codeSentTo && showPassword && (
              <form onSubmit={(e) => { e.preventDefault(); void signIn.go() }}>
                {/* The address, for a password manager that saves the pair. */}
                <input type="email" name="username" autoComplete="username" value={identity?.email ?? email} readOnly hidden />
                <label htmlFor="password" className="block text-sm font-medium text-inkm-2 mb-2">
                  Password
                </label>
                <PasswordInput
                  id="password"
                  required
                  autoFocus
                  autoComplete="current-password"
                  enterKeyHint="go"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    if (problem?.at === 'password' && problem.refusal !== 'throttled') resetNotes()
                  }}
                  className={houseFieldClass}
                  placeholder="••••••••"
                  {...sayProps('password-say', beside('password'))}
                />
                {/*
                  "Remember me" was removed 2026-07-31 (v3.0 task 44.15) and stays
                  removed: it had no `checked`/`onChange`, and binding it would need a
                  variable refresh-token TTL the backend does not have (fixed 7d token).
                  A bound control that changes nothing is worse than none.

                  "Forgot password?" is restored 2026-08-05 (v3.0 task 20). It now has
                  a real destination: /forgot-password -> POST
                  /auth/request-password-reset -> emailed link -> /reset-password ->
                  POST /auth/reset-password. See password-reset.dto.ts and
                  AuthService#requestPasswordReset for the enumeration-resistance
                  reasoning behind the always-succeeds response — that endpoint stays
                  enumeration-safe even though this page reveals methods (ADR 0024).
                */}
                <div className="mb-1 flex items-start justify-between gap-4">
                  <FieldSay id="password-say" error={beside('password')} className="pt-3" />
                  <Link to={setPasswordHref} className="door-link shrink-0">
                    Forgot password?
                  </Link>
                </div>
                <Button type="submit" variant="default" size="lg" state={signIn.state} className={`w-full ${HOUSE_BUTTON}`}>
                  Sign In
                </Button>
              </form>
            )}

            {!codeSentTo && showPassword && showGoogle && (
              <div className="door-or" aria-hidden>or</div>
            )}

            {/* Linked to this account but unusable here. Stated, not hidden:
                a method silently missing from the list is how the fabricated
                "use Google" message managed to look plausible. */}
            {greyedOut.length > 0 && (
              <div className="space-y-2">
                {greyedOut.map((p: IdentityProviderDescriptor) => (
                  <div
                    key={p.id}
                    className="flex min-h-11 w-full items-center justify-center rounded-lg border border-dashed border-paper-2 px-4 py-2 text-center text-[13px] text-inkm-3"
                    title={p.disabledReason ?? undefined}
                  >
                    {p.disabledReason ?? `${p.label} sign-in isn't available yet.`}
                  </div>
                ))}
              </div>
            )}

            {unrenderable.length > 0 && (
              <p className="text-center text-xs !text-inkm-3">
                {unrenderable.map((p) => p.label).join(', ')} sign-in is linked to this account but has
                no button on this page yet.
              </p>
            )}

            {nothingWorks && (
              <div className="rounded-xl border border-paper-2 bg-paper-0 p-4 text-sm text-inkm-4">
                Nothing on this account works from this page yet. Email yourself a
                sign-in code below, or{' '}
                <Link to={setPasswordHref} className="font-semibold text-seal-deep underline">
                  set a password
                </Link>
                .
              </div>
            )}

            {/* The emailed code: always offered once an address is typed.
                The gateway answers the same whether or not the address has
                an account (ADR 0229), so offering it reveals nothing. */}
            {!codeSentTo && (
              <div>
                <ActButton
                  tone="none"
                  state={firstCode.state}
                  doneLabel="Sent"
                  onClick={() => void firstCode.go(identity?.email ?? email)}
                  className="door-quiet"
                >
                  <Mail className="h-[18px] w-[18px] text-seal" strokeWidth={1.75} />
                  Email me a sign-in code
                </ActButton>
                <FieldSay id="send-code-say" error={beside('send')} lines={0} />
              </div>
            )}
          </div>
        )}

        {/*
          Mounted at both steps, hidden off-screen until Google is one of the
          resolved methods. It must stay mounted: the Google Identity script
          initialises here, One Tap (saved accounts) only fires on mount, and
          `googleRef.open()` needs `ready === true` to redirect an OAuth-only
          account after a failed password attempt. Off-screen rather than
          `display: none` so the GSI host stays clickable programmatically.
        */}
        {/* "Continue with Google" also sits on the first page,
            under the address (founder, 2026-09-19). A Google account with no
            Mudavym account is refused by the gateway exactly as before. */}
        {!atMethodStep && (
          <div className="door-or-room">
            <div className="door-or" aria-hidden style={beside('passkey') ? { visibility: 'hidden' } : undefined}>or</div>
            <FieldSay id="passkey-say" error={beside('passkey')} lines={0} />
          </div>
        )}
        <div
          className={
            !atMethodStep || showGoogle
              ? (atMethodStep ? 'mt-3' : '')
              : 'pointer-events-none absolute h-0 w-0 overflow-hidden opacity-0'
          }
          aria-hidden={atMethodStep && !showGoogle}
        >
          <GoogleSignInButton
            ref={googleRef}
            enableOneTap
            disabled={busy}
            onSuccess={() => navigate(from, { replace: true })}
            onError={(message) => {
              // A Google refusal is its own message: never let a password
              // mismatch from earlier on this step dress it as one.
              clearError()
              setProblem({ at: 'google', message, refusal: null })
            }}
          />
        </div>

        <FieldSay id="google-say" error={beside('google')} lines={0} />

        <div className="door-foot">
          No account yet?
          <Link to={START} className="door-link">Create one now</Link>
        </div>
    </>
  )

  // sketch 118 · Direction B (the endpaper), the founder's 2026-09-19 pick —
  // ADR 0149 row 35.
  return (
    <EndpaperShell
      kicker="The house"
      houseLine="Kept, page by page."
      pageKey={atMethodStep ? 'methods' : 'address'}
      frontMatter
    >
      <h1 className="mdv-ep-leaf-title">Welcome back.</h1>
      <p className="mdv-ep-leaf-lede">{codeSentTo ? 'Type the code from your email.' : atMethodStep ? 'Choose how to sign in.' : 'Sign in with your email.'}</p>
      {content}
    </EndpaperShell>
  )
}
