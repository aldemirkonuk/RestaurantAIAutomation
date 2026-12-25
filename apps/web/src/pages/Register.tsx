import { useState, useEffect, useRef, useCallback, type Dispatch, type SetStateAction } from 'react'
import { DraftKeptNote } from '../components/onboarding/DraftKeptNote'
import { clearRegisterDraft, readRegisterDraft, writeRegisterDraft, type RegisterDraft } from '../lib/registerDraft'
import { useNavigate, useSearchParams, useLocation, Link } from 'react-router-dom'
import { readLandingHouseName } from '../lib/landingHouseName'
import { readInviteMailSecret } from '../lib/inviteMailSecret'
import { motion, AnimatePresence } from 'framer-motion'
import { useAuth } from '../contexts/AuthContext'
import { ArrowLeft, ArrowRight, Check, Wine, X } from 'lucide-react'
import { EndpaperShell } from '../components/brand/EndpaperShell'
import { Button } from '../components/ui/button'
import { apiClient } from '../services/api/client'
import { prefersReducedMotion } from '../lib/mudavym/motion'
import { GoogleSignInButton } from '../components/auth/GoogleSignInButton'
import '../components/brand/auth-house.css'
import '../components/auth/door.css'
import { FieldSay, goToField, nextOnEnter, sayProps } from '../components/auth/FieldSay'
import { PasswordInput } from '../components/auth/PasswordInput'
import { useAct } from '../components/mudavym/useAct'
import { Pending } from '@/components/onboarding/Pending'

/** Height the valid-invite card takes (16 px gap included), measured in the r102 walk at 375 px. */
const INVITE_CARD_ROOM_PX = 142

/** ADR 0112 / DD-r102-3: reduced motion is no animation, opacity fades included. */
const HOUSE_EASE = [0.16, 1, 0.3, 1] as const
const dur = (seconds: number) => (prefersReducedMotion() ? 0 : seconds)

/**
 * The line under the email field. Its slot is always there, one text line tall,
 * so "Email is available" arriving 500 ms after blur moves nothing below it
 * (r108 walk: it used to push the password box down 20 px). There is no exit
 * animation, and the entrance is not drawn at all under reduced motion (ADR 0112).
 * A taken email's longer line may wrap; the slot grows for it, which is a
 * correction the person is waiting for, not a surprise.
 */
function EmailAvailabilityLine({ id, check, refused }: { id: string; check: EmailAvailability; refused?: string | null }) {
  const enter = prefersReducedMotion() ? false : { opacity: 0, y: -4 }
  const to = { opacity: 1, y: 0, transition: { duration: dur(0.18), ease: HOUSE_EASE } }
  const taken = check.available === false && check.error
  return (
    <div className="door-say mt-1 min-h-5" data-testid="email-availability-slot">
      {taken || refused ? (
        <motion.p id={id} role="alert" initial={enter} animate={to} className="door-say__bad">
          {taken || refused}{' '}
          {taken && <Link to="/login">Sign in</Link>}
        </motion.p>
      ) : check.available === true ? (
        <motion.p id={id} initial={enter} animate={to} className="!text-seal">
          Email is available
        </motion.p>
      ) : null}
    </div>
  )
}

/*
 * THE HOUSE PATH is the one look (r58: the legacy class fork is gone); the
 * rules each swap
 * follows are written out in Login.tsx. Two more that only this page needs:
 *   - white-alpha on the seal fill is the same alpha of `--paper-0`, the ink
 *     that sits on the seal, through `color-mix`.
 *   - literal İznik shadows keep their geometry and take `--seal-ring` or
 *     `--seal-tint` as colour.
 */
/** The shared Button merges `className` last (tailwind-merge), so this replaces
 *  its wine fill and its literal-rgba shadow rather than stacking on them. */
const HOUSE_BUTTON = 'h-12 text-base bg-seal text-paper-0 hover:bg-seal-deep shadow-none hover:shadow-none'
// The wordmark this file drew above the old single card is the endpaper's
// now (`MarkDraws.tsx`, drawn once per page load; sketch 118).

// Email availability check result
type EmailAvailability = {
  /** The address this answer is about. */
  email: string
  checking: boolean
  available: boolean | null
  error: string | null
}

const NOT_ASKED: EmailAvailability = { email: '', checking: false, available: null, error: null }

type Path = 'join' | 'create'
type PathAStep = 1 | 2
type Field = 'name' | 'email' | 'password' | 'confirm-password'

/** The first thing wrong with an account form, top to bottom. */
function firstMissing(name: string, email: string, password: string, confirm: string): { at: Field; say: string } | null {
  if (!name.trim()) return { at: 'name', say: 'Type your name.' }
  if (!/^\S+@\S+$/.test(email.trim())) return { at: 'email', say: 'Type your email address.' }
  if (password.length < 8) return { at: 'password', say: 'Password must be at least 8 characters' }
  if (password !== confirm) return { at: 'confirm-password', say: 'Passwords do not match' }
  return null
}

interface InvitePreview {
  valid: boolean
  organization?: string
  restaurant?: string
  city?: string
  inviter?: string
  role?: string
  reason?: 'not_found' | 'expired' | 'used'
}

export function Register() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  // ADR 0229 fork 9 (item 77): the invite mail's secret, carried here from
  // /invite/<code> as a fragment. Sent with the join; without it the new
  // account is unverified.
  const inviteMailSecret = readInviteMailSecret(useLocation().hash)
  const { registerAccount, joinViaInvite } = useAuth()

  // Read the address before the first paint. The two-card chooser is retired
  // (ADR 0344): RegisterDoor sends a bare /register to the landing page, so
  // this form is only ever reached with `?type=new`, `?type=join` or an
  // invite, and anything else opens the new-house form the landing's "Start
  // free" asks for.
  const [path, setPath] = useState<Path>(() => {
    const type = searchParams.get('type')
    if (searchParams.get('invite') || type === 'join') return 'join'
    return 'create'
  })
  // A draft typed before a reload or a trip to /verify-email and back. Read
  // once, before the first paint, so restoring replays nothing and moves nothing.
  const [draft] = useState(() => readRegisterDraft(path))
  const draftDone = useRef(false)
  // The note says a draft was kept; Start over (below) clears it and the fields.
  const [draftNote, setDraftNote] = useState(draft !== null)
  // The name typed on the landing page; only a new house's sign-up says it (r111 g3).
  const [landingName] = useState(() => (path === 'create' ? readLandingHouseName() : null))
  const [pathAStep, setPathAStep] = useState<PathAStep>(1)
  // One refusal at a time, beside the field it is about. `form` is the
  // gateway's own answer, `google` belongs to Google's button.
  const [refused, setRefused] = useState<{ at: Field | 'form' | 'google'; say: string } | null>(null)
  const saying = (at: Field | 'form' | 'google') => (refused?.at === at ? refused.say : null)

  // Path A state
  // An invite link carries its code; read it before the first paint so the
  // card's room is held from the first frame, not one commit later (r103).
  const [inviteCode, setInviteCode] = useState(() => (searchParams.get('invite') ?? '').toUpperCase())
  const [invitePreview, setInvitePreview] = useState<InvitePreview | null>(null)
  const [validating, setValidating] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Path A account fields
  const [joinName, setJoinName] = useState(path === 'join' ? draft?.name ?? '' : '')
  const [joinEmail, setJoinEmail] = useState(path === 'join' ? draft?.email ?? '' : '')
  const [joinPassword, setJoinPassword] = useState('')
  const [joinConfirm, setJoinConfirm] = useState('')

  // Path B account fields
  const [createName, setCreateName] = useState(path === 'create' ? draft?.name ?? '' : '')
  const [createEmail, setCreateEmail] = useState(path === 'create' ? draft?.email ?? '' : '')
  const [createPassword, setCreatePassword] = useState('')
  const [createConfirm, setCreateConfirm] = useState('')

  // Write what was typed, 400 ms after the last key, and again as the page
  // goes away. Only the allow-listed non-secret fields reach registerDraft.
  // The restaurant form is gone from this page (the house is opened on
  // /get-started), so the restaurant fields of the draft stay empty.
  const typed: RegisterDraft = {
    mode: path,
    name: path === 'join' ? joinName : createName,
    email: path === 'join' ? joinEmail : createEmail,
    restaurantName: '',
    address: '',
    city: '',
    country: '',
    postalCode: '',
    phone: '',
  }
  const typedRef = useRef(typed)
  typedRef.current = typed
  const typedKey = JSON.stringify(typed)
  useEffect(() => {
    const t = setTimeout(() => {
      if (!draftDone.current) writeRegisterDraft(typedRef.current)
    }, 400)
    return () => clearTimeout(t)
  }, [typedKey])
  useEffect(() => {
    const flush = () => {
      if (!draftDone.current) writeRegisterDraft(typedRef.current)
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [])
  /** The sign-up went through: the draft has done its work. */
  const finishDraft = () => {
    draftDone.current = true
    clearRegisterDraft()
  }

  // Email availability checking state
  const [joinEmailAnswer, setJoinEmailCheck] = useState<EmailAvailability>(NOT_ASKED)
  const [createEmailAnswer, setCreateEmailCheck] = useState<EmailAvailability>(NOT_ASKED)
  // An answer counts only for the address it was given for, never for the one typed over it.
  const joinEmailCheck = joinEmailAnswer.email === joinEmail ? joinEmailAnswer : NOT_ASKED
  const createEmailCheck = createEmailAnswer.email === createEmail ? createEmailAnswer : NOT_ASKED
  const emailDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Email availability check — returns true=available, false=taken, null=error/unknown
  const checkEmailAvailability = useCallback(async (
    email: string,
    setEmailCheck: Dispatch<SetStateAction<EmailAvailability>>,
  ): Promise<boolean | null> => {
    if (emailDebounceRef.current) clearTimeout(emailDebounceRef.current)
    if (!email || !email.includes('@')) {
      setEmailCheck(NOT_ASKED)
      return null
    }

    setEmailCheck({ email, checking: true, available: null, error: null })
    // A slow answer about an earlier address must not replace a newer one.
    const settle = (answer: Omit<EmailAvailability, 'email' | 'checking'>) =>
      setEmailCheck((now) => (now.email === email ? { email, checking: false, ...answer } : now))

    try {
      const { data } = await apiClient.get<{ available: boolean; email: string }>(
        `/auth/check-email?email=${encodeURIComponent(email)}`,
      )
      settle({
        available: data.available,
        error: data.available ? null : 'This email is already registered. Please sign in instead.',
      })
      return data.available
    } catch {
      // Network / server error — don't block registration, let the backend validate
      settle({ available: null, error: null })
      return null
    }
  }, [])

  // Debounced email check for Path A (join)
  const debouncedCheckJoinEmail = useCallback((email: string) => {
    if (emailDebounceRef.current) clearTimeout(emailDebounceRef.current)
    emailDebounceRef.current = setTimeout(() => {
      checkEmailAvailability(email, setJoinEmailCheck)
    }, 400)
  }, [checkEmailAvailability])

  // Debounced email check for Path B (create)
  const debouncedCheckCreateEmail = useCallback((email: string) => {
    if (emailDebounceRef.current) clearTimeout(emailDebounceRef.current)
    emailDebounceRef.current = setTimeout(() => {
      checkEmailAvailability(email, setCreateEmailCheck)
    }, 400)
  }, [checkEmailAvailability])

  // A check still waiting on its 400 ms must not fire after the page is left:
  // the sign-up press probes at once, then moves on to /verify-email.
  useEffect(
    () => () => {
      if (emailDebounceRef.current) clearTimeout(emailDebounceRef.current)
    },
    [],
  )

  // Auto-route from URL params on mount (D-09):
  // ?invite=CODE  → Path A (join) with code pre-filled
  // ?type=join    → Path A (join), no code pre-filled
  // ?type=new     → Path B (create restaurant)
  useEffect(() => {
    const code = searchParams.get('invite')
    const type = searchParams.get('type')
    if (code) {
      setInviteCode(code.toUpperCase())
      setPath('join')
    } else if (type === 'join') {
      setPath('join')
    } else if (type === 'new') {
      setPath('create')
    }
  }, [searchParams])

  // Inline invite validation — debounced 400ms (D-08).
  // The check follows the code in the box (r102 review): a code change drops
  // the previous code's card at once, and an answer that belongs to an older
  // code is ignored, so it can never put its house on the newer code.
  useEffect(() => {
    let live = true
    setInvitePreview(null)
    setValidating(false)
    if (inviteCode.length !== 8) return
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(async () => {
      setValidating(true)
      try {
        const { data } = await apiClient.get<InvitePreview>(
          `/auth/invite/${inviteCode.toUpperCase()}`,
        )
        if (live) setInvitePreview(data)
      } catch {
        if (live) setInvitePreview({ valid: false, reason: 'not_found' })
      } finally {
        if (live) setValidating(false)
      }
    }, 400)
    return () => {
      live = false
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [inviteCode])

  // PATH A — Step 1: Invite code entry
  const pathAStep1 = () => (
    <div key="pathA-1">
      {/* Back */}
      <button
        type="button"
        onClick={() => navigate('/register')}
        className="door-link min-h-11 mb-3"
      >
        <ArrowLeft className="w-4 h-4" /> Back
      </button>

      {/* Code input */}
      <div className="mb-4">
        <div className="mdv-ep-caps flex justify-between items-center mb-2">
          Invite Code
          <span>Checked as you type</span>
        </div>
        <div className="relative">
          <input
            id="invite-code"
            type="text"
            aria-label="Invite Code"
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value.toUpperCase().slice(0, 8))}
            className={[
              'block w-full py-4 px-[18px] pr-[50px]',
              'font-mono text-2xl font-bold tracking-[0.2em] uppercase text-center',
              'border-2 rounded-xl outline-none transition-all motion-reduce:transition-none',
              // House path: the status border stays (no status token), and
              // the three hand-drawn focus halos go — the seal outline comes
              // from auth-house.css.
              'mdv-ep-code',
              invitePreview?.valid === true
                ? 'border-seal'
                : invitePreview?.valid === false
                  ? 'border-red-400'
                  : 'border-paper-2',
            ].join(' ')}
            placeholder="········"
            maxLength={8}
            autoFocus
            autoComplete="off"
            autoCapitalize="characters"
            enterKeyHint="next"
            spellCheck={false}
          />
          {/* Status icon */}
          {validating && (
            <div className="absolute right-4 top-1/2 -translate-y-1/2">
              <Pending decorative size="md" className="text-inkm-3" />
            </div>
          )}
          {!validating && invitePreview?.valid === true && (
            <div className="door-code-mark absolute right-4 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-seal flex items-center justify-center">
              <Check className="w-[10px] h-[10px] text-white stroke-[3]" />
            </div>
          )}
          {!validating && invitePreview?.valid === false && (
            <div className="door-code-mark absolute right-4 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-red-500 flex items-center justify-center">
              <X className="w-[10px] h-[10px] text-white stroke-[3]" />
            </div>
          )}
        </div>
        {/* The ring in the box is decorative; under reduced motion these words are the whole signal. */}
        {validating && (
          <Pending className="mt-2 text-xs text-inkm-3" label="Checking the code…" />
        )}
      </div>

      {/* r103: the card that arrives after the preview read pushed Continue from
          451 to 593 px (CLS 0.02 at 375). The card and the invalid note share
          one slot that holds the card's room from the eighth character until
          the next keystroke, so a used or unknown code (a note of about 48 px)
          does not pull Continue up with no input. */}
      <div
        aria-hidden={invitePreview === null ? true : undefined}
        data-testid="invite-card-room"
        style={inviteCode.length === 8 ? { minHeight: INVITE_CARD_ROOM_PX } : undefined}
      >
      {/* Trust card (valid) */}
      <AnimatePresence>
        {invitePreview?.valid === true && (
          <motion.div
            key="trust-card"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0, transition: { duration: dur(0.18), ease: HOUSE_EASE } }}
            exit={{ opacity: 0, y: -6, transition: { duration: dur(0.13), ease: HOUSE_EASE } }}
            className="mb-4 border border-paper-2 rounded-lg overflow-hidden"
          >
            {/* Green top — on the house path, a paper plate: the seal marks it good */}
            <div className="bg-paper-1 px-4 py-3 flex items-center gap-3">
              <div className="w-[38px] h-[38px] rounded-[3px] bg-paper-0 border border-paper-2 flex items-center justify-center flex-shrink-0">
                <Wine className="w-[18px] h-[18px] text-seal" />
              </div>
              <div>
                <p className="font-display font-bold !text-inkm-1 text-[15px]">
                  {invitePreview.restaurant}
                  {invitePreview.city && `, ${invitePreview.city}`}
                </p>
              </div>
              <div className="ml-auto shrink-0 w-6 h-6 rounded-full bg-seal flex items-center justify-center">
                <Check className="w-[11px] h-[11px] text-paper-0 stroke-[3]" />
              </div>
            </div>
            {/* White bottom */}
            <div className="bg-paper-0 px-4 py-3 flex justify-between gap-3">
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-xs text-inkm-4">Invited by</span>
                <span className="text-xs font-semibold text-inkm-1">{invitePreview.inviter}</span>
              </div>
              <div className="w-px shrink-0 bg-paper-2" />
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-xs text-inkm-4">Your Role</span>
                <span className="text-xs font-semibold text-seal">{invitePreview.role}</span>
              </div>
              <div className="w-px shrink-0 bg-paper-2" />
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-xs text-inkm-4">Expires</span>
                <span className="text-xs font-semibold text-inkm-1">7 days</span>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Invalid card */}
      <AnimatePresence>
        {invitePreview?.valid === false && (
          <motion.div
            key="invalid-card"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: dur(0.2) }}
            className="mdv-ep-note border-red-700"
          >
            <span className="mdv-ep-note-title !text-red-800">
              {invitePreview.reason === 'expired'
                ? 'This invite code has expired. Contact the restaurant owner for a new one.'
                : invitePreview.reason === 'used'
                  ? 'This invite code has already been used.'
                  : 'Code not found, expired, or already used'}
            </span>
          </motion.div>
        )}
      </AnimatePresence>
      </div>

      <Button
        className={`w-full h-12 motion-reduce:transition-none ${HOUSE_BUTTON}`}
        disabled={!invitePreview?.valid}
        type="button"
        onClick={() => setPathAStep(2)}
      >
        Continue <ArrowRight className="w-4 h-4 ml-1" />
      </Button>
    </div>
  )

  // PATH A — Step 2: Account fields + submit
  /** Says the first refusal beside its field and goes there; false when nothing was wrong. */
  const refuse = (what: { at: Field | 'form'; say: string } | null) => {
    setRefused(what)
    if (!what) return false
    if (what.at !== 'form') goToField(`${path}-${what.at}`)
    return true
  }

  const joining = useAct(async () => {
    if (refuse(firstMissing(joinName, joinEmail, joinPassword, joinConfirm))) return false
    // If the debounced check hasn't settled, ask now, before the join.
    const available = joinEmailCheck.available ?? (await checkEmailAvailability(joinEmail, setJoinEmailCheck))
    if (available === false) {
      // The check itself says so under the field, for as long as that address is in it.
      goToField(`${path}-email`)
      return false
    }
    try {
      await joinViaInvite({
        code: inviteCode,
        name: joinName,
        email: joinEmail,
        password: joinPassword,
        ...(inviteMailSecret ? { emailSecret: inviteMailSecret } : {}),
      })
      finishDraft()
      navigate('/', { replace: true })
    } catch (err: unknown) {
      refuse({ at: 'form', say: err instanceof Error ? err.message : 'Failed to join restaurant' })
      throw err
    }
  })

  const creating = useAct(async () => {
    if (refuse(firstMissing(createName, createEmail, createPassword, createConfirm))) return false
    const available = createEmailCheck.available ?? (await checkEmailAvailability(createEmail, setCreateEmailCheck))
    if (available === false) {
      // The check itself says so under the field, for as long as that address is in it.
      goToField(`${path}-email`)
      return false
    }
    try {
      await registerAccount({ name: createName, email: createEmail, password: createPassword })
      finishDraft()
      navigate('/verify-email', { replace: true })
    } catch (err: unknown) {
      refuse({ at: 'form', say: err instanceof Error ? err.message : 'Registration failed' })
      throw err
    }
  })

  const pathAStep2 = () => (
    <form key="pathA-2" noValidate onKeyDown={nextOnEnter} onChange={() => setRefused(null)} onSubmit={(e) => { e.preventDefault(); void joining.go() }}>
      <button
        type="button"
        onClick={() => setPathAStep(1)}
        className="door-link min-h-11 mb-3"
      >
        <ArrowLeft className="w-4 h-4" /> Back
      </button>
      {/* On the house path the endpaper carries the house's name and who is
          expecting you, and the leaf's title says what this page is — so the
          banner and the "Your Account" heading are today's page only. */}
      <div className="space-y-2">
        {/* Full Name */}
        <div>
          <label htmlFor="join-name" className="block text-sm font-medium text-inkm-2 mb-1">Full Name *</label>
          <div className="relative">
            <input
              id="join-name"
              {...sayProps('join-name-say', saying('name'))}
              autoComplete="name" enterKeyHint="next"
              type="text"
              value={joinName}
              onChange={(e) => setJoinName(e.target.value)}
              placeholder="Jane Smith"
              className="block w-full pr-3 py-3 border border-paper-2 bg-paper-0 focus:outline-none"
            />
          </div>
          <FieldSay id="join-name-say" error={saying('name')} />
        </div>

        {/* Email with availability check */}
        <div>
          <label htmlFor="join-email" className="block text-sm font-medium text-inkm-2 mb-1">Email *</label>
          <div className="relative">
            <input
              id="join-email"
              {...sayProps('join-email-say', joinEmailCheck.available === false || saying('email'), joinEmailCheck.available === true)}
              autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} enterKeyHint="next"
              type="email"
              value={joinEmail}
              onChange={(e) => {
                setJoinEmail(e.target.value)
                debouncedCheckJoinEmail(e.target.value)
              }}
              placeholder="jane@restaurant.com"
              className={[
                'block w-full pr-10 py-3 border bg-paper-0 focus:outline-none transition-all motion-reduce:transition-none',
                joinEmailCheck.available === false
                  ? 'border-red-400'
                  : joinEmailCheck.available === true
                    ? 'border-seal'
                    : 'border-paper-2'
              ].join(' ')}
            />
            {/* Status icon */}
            {joinEmailCheck.checking && (
              <div className="absolute right-3 top-1/2 -translate-y-1/2">
                <Pending decorative className="text-inkm-3" />
              </div>
            )}
            {!joinEmailCheck.checking && joinEmailCheck.available === true && (
              <div className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-seal flex items-center justify-center">
                <Check className="w-3 h-3 text-paper-0 stroke-[3]" />
              </div>
            )}
            {!joinEmailCheck.checking && joinEmailCheck.available === false && (
              <div className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-red-500 flex items-center justify-center">
                <X className="w-3 h-3 text-white stroke-[3]" />
              </div>
            )}
          </div>
          <EmailAvailabilityLine id="join-email-say" check={joinEmailCheck} refused={saying('email')} />
        </div>

        {/* Password */}
        <div>
          <label htmlFor="join-password" className="block text-sm font-medium text-inkm-2 mb-1">Password *</label>
          <PasswordInput
            id="join-password"
            {...sayProps('join-password-say', saying('password'), true)}
            autoComplete="new-password" enterKeyHint="next"
            value={joinPassword}
            onChange={(e) => setJoinPassword(e.target.value)}
            placeholder="••••••••"
            className="block w-full pr-3 py-3 border border-paper-2 bg-paper-0 focus:outline-none"
          />
          <FieldSay id="join-password-say" error={saying('password')} hint="Min. 8 characters" />
        </div>

        {/* Confirm Password */}
        <div>
          <label htmlFor="join-confirm-password" className="block text-sm font-medium text-inkm-2 mb-1">Confirm Password *</label>
          <PasswordInput
            id="join-confirm-password"
            {...sayProps('join-confirm-password-say', saying('confirm-password'))}
            autoComplete="new-password" enterKeyHint="done"
            value={joinConfirm}
            onChange={(e) => setJoinConfirm(e.target.value)}
            placeholder="••••••••"
            className="block w-full pr-3 py-3 border border-paper-2 bg-paper-0 focus:outline-none"
          />
          <FieldSay id="join-confirm-password-say" error={saying('confirm-password') ?? saying('form')} />
        </div>
      </div>
      <Button
        type="submit"
        state={joining.state}
        className={`w-full h-12 mt-2 motion-reduce:transition-none ${HOUSE_BUTTON}`}
      >
        Join Restaurant
      </Button>
    </form>
  )

  // PATH B — Step 1: Account fields — called as a function
  const pathBStep1 = () => (
    <form key="pathB-1" noValidate onKeyDown={nextOnEnter} onChange={() => setRefused(null)} onSubmit={(e) => { e.preventDefault(); void creating.go() }}>
      <button
        type="button"
        onClick={() => navigate('/register')}
        className="door-link min-h-11 mb-3"
      >
        <ArrowLeft className="w-4 h-4" /> Back
      </button>
      {/* Step indicator (simple bar for Path B step 1). On the house path the
          leaf's folio carries the step and its title names the page. */}
      <div className="space-y-2">
        {/* Full Name */}
        <div>
          <label htmlFor="create-name" className="block text-sm font-medium text-inkm-2 mb-1">Full Name *</label>
          <div className="relative">
            <input
              id="create-name"
              {...sayProps('create-name-say', saying('name'))}
              autoComplete="name" enterKeyHint="next"
              type="text"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder="John Smith"
              className="block w-full pr-3 py-3 border border-paper-2 bg-paper-0 focus:outline-none"
            />
          </div>
          <FieldSay id="create-name-say" error={saying('name')} />
        </div>

        {/* Email with availability check */}
        <div>
          <label htmlFor="create-email" className="block text-sm font-medium text-inkm-2 mb-1">Email *</label>
          <div className="relative">
            <input
              id="create-email"
              {...sayProps('create-email-say', createEmailCheck.available === false || saying('email'), createEmailCheck.available === true)}
              autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} enterKeyHint="next"
              type="email"
              value={createEmail}
              onChange={(e) => {
                setCreateEmail(e.target.value)
                debouncedCheckCreateEmail(e.target.value)
              }}
              placeholder="john@myrestaurant.com"
              className={[
                'block w-full pr-10 py-3 border bg-paper-0 focus:outline-none transition-all motion-reduce:transition-none',
                createEmailCheck.available === false
                  ? 'border-red-400'
                  : createEmailCheck.available === true
                    ? 'border-seal'
                    : 'border-paper-2'
              ].join(' ')}
            />
            {/* Status icon */}
            {createEmailCheck.checking && (
              <div className="absolute right-3 top-1/2 -translate-y-1/2">
                <Pending decorative className="text-inkm-3" />
              </div>
            )}
            {!createEmailCheck.checking && createEmailCheck.available === true && (
              <div className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-seal flex items-center justify-center">
                <Check className="w-3 h-3 text-paper-0 stroke-[3]" />
              </div>
            )}
            {!createEmailCheck.checking && createEmailCheck.available === false && (
              <div className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-red-500 flex items-center justify-center">
                <X className="w-3 h-3 text-white stroke-[3]" />
              </div>
            )}
          </div>
          <EmailAvailabilityLine id="create-email-say" check={createEmailCheck} refused={saying('email')} />
        </div>

        {/* Password */}
        <div>
          <label htmlFor="create-password" className="block text-sm font-medium text-inkm-2 mb-1">Password *</label>
          <PasswordInput
            id="create-password"
            {...sayProps('create-password-say', saying('password'), true)}
            autoComplete="new-password" enterKeyHint="next"
            value={createPassword}
            onChange={(e) => setCreatePassword(e.target.value)}
            placeholder="••••••••"
            className="block w-full pr-3 py-3 border border-paper-2 bg-paper-0 focus:outline-none"
          />
          <FieldSay id="create-password-say" error={saying('password')} hint="Min. 8 characters" />
        </div>

        {/* Confirm Password */}
        <div>
          <label htmlFor="create-confirm-password" className="block text-sm font-medium text-inkm-2 mb-1">Confirm Password *</label>
          <PasswordInput
            id="create-confirm-password"
            {...sayProps('create-confirm-password-say', saying('confirm-password'))}
            autoComplete="new-password" enterKeyHint="done"
            value={createConfirm}
            onChange={(e) => setCreateConfirm(e.target.value)}
            placeholder="••••••••"
            className="block w-full pr-3 py-3 border border-paper-2 bg-paper-0 focus:outline-none"
          />
          <FieldSay id="create-confirm-password-say" error={saying('confirm-password') ?? saying('form')} />
        </div>
      </div>
      <Button
        type="submit"
        state={creating.state}
        className={`w-full h-12 mt-2 motion-reduce:transition-none ${HOUSE_BUTTON}`}
      >
        <span className="inline-flex items-center">Create account <ArrowRight className="w-4 h-4 ml-1" /></span>
      </Button>
      <div className="door-or">or</div>
      <GoogleSignInButton
        mode="register"
        onSuccess={() => {
          // The sign-up went through: the typed name and email must not stay
          // behind for the next person at this till (r107 g2).
          finishDraft()
          navigate('/get-started', { replace: true })
        }}
        onError={(say) => setRefused({ at: 'google', say })}
      />
      <FieldSay id="register-google-say" error={saying('google')} lines={0} />
    </form>
  )

  // Single step key — AnimatePresence fires ONLY when the user actually navigates between steps
  const stepKey = `${path}-${path === 'join' ? pathAStep : 1}`

  const startOver = () => {
    setJoinName('')
    setJoinEmail('')
    setCreateName('')
    setCreateEmail('')
    clearRegisterDraft()
    setDraftNote(false)
    // The first field of the step the note sat on.
    setTimeout(() => document.getElementById(path === 'join' ? 'join-name' : 'create-name')?.focus(), 0)
  }
  // Said on the step that holds the restored name: the create step (its only
  // step since #1930), join step 2.
  const noteHere = draftNote && (path === 'join' ? pathAStep === 2 : path === 'create')

  const content = (() => {
    const note = noteHere ? <DraftKeptNote onStartOver={startOver} /> : null
    if (path === 'join') return pathAStep === 1 ? pathAStep1() : <>{note}{pathAStep2()}</>
    if (path === 'create') return <>{note}{pathBStep1()}</>
  })()

  // sketch 118 · Direction B, the founder's pick (2026-09-19; ADR 0149 row 35,
  // his build directions in the sketch README). The endpaper holds still
  // across every register screen: its kicker is the page's, its line is house
  // voice until the form knows the house's name, and then it is that name —
  // the one place the endpaper changes. The leaf carries everything that
  // changes per screen, and the folio is the only place a step is counted.
  // Derived from the existing path/pathAStep state; the flow above
  // is untouched.
  const endpaperFor = (): { houseLine: string; tag: string; folio: string; title: string; lede: string } => {
    const voice = { houseLine: 'Every house keeps its own.', tag: 'Open one, or join one that already exists.' }
    if (path === 'join') {
      const named = invitePreview?.valid ? invitePreview.restaurant : undefined
      const expecting =
        pathAStep === 2 && invitePreview?.valid && invitePreview.inviter && invitePreview.role
          ? `${invitePreview.inviter} is expecting you, as a ${invitePreview.role}.`
          : undefined
      return {
        houseLine: named ?? voice.houseLine,
        tag: expecting ?? voice.tag,
        folio: pathAStep === 1 ? 'Join · 1 of 2' : 'Join · 2 of 2',
        title: pathAStep === 1 ? 'Join your restaurant' : 'Who is joining?',
        lede:
          pathAStep === 1
            ? 'Type the code from your invite.'
            : `You are joining ${named ?? 'the house'}.`,
      }
    }
    return {
      ...voice,
      folio: '',
      title: landingName ? `Create the account for ${landingName}` : 'Create your account',
      lede: 'Your account first, then your restaurant.',
    }
  }

  const ep = endpaperFor()
  return (
    <EndpaperShell
      kicker="A new set of books"
      houseLine={ep.houseLine}
      tag={ep.tag}
      folio={ep.folio}
      pageKey={stepKey}
    >
      <h2 className="mdv-ep-leaf-title">{ep.title}</h2>
      <p className="mdv-ep-leaf-lede">{ep.lede}</p>
      {content}
    </EndpaperShell>
  )
}
