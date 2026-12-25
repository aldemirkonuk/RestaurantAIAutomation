import { useState } from 'react'
import { toast } from 'sonner'
import { apiClient, getErrorMessage } from '../../services/api/client'
import { ActButton } from '../mudavym/ActButton'
import { useAct } from '../mudavym/useAct'
import { FieldSay, goToField, sayProps } from './FieldSay'

type SessionPair = { accessToken: string; refreshToken: string }

/** The gateway's own words for the two refusals a person can act on. */
function refusalSentence(err: unknown): string {
  const response = (err as { response?: { status?: number; data?: { code?: string } } })?.response
  if (response?.data?.code === 'EMAIL_TAKEN')
    return 'That address already has an account. Sign in with it, or type a different one.'
  if (response?.status === 429 || response?.data?.code === 'ADDRESS_CHANGE_RATE_LIMITED')
    return 'Wait a minute before changing the address again.'
  if (response?.data?.code === 'EMAIL_ALREADY_VERIFIED')
    return 'This address is already verified, so it cannot be changed here.'
  return getErrorMessage(err)
}

/**
 * "Wrong address? Change it" (r104 onboarding gap 2). A typo at sign-up left
 * the person with a Resend to the wrong address and nothing else. This moves
 * the unverified account to the right one; the gateway mails it a fresh link
 * and ends the old one, and hands back a session that carries the new address.
 * The field opens in place, with nothing but the way out below it.
 */
export function WrongAddress({
  signInWithSession,
  onChanged,
}: {
  signInWithSession: (pair: SessionPair) => Promise<void>
  onChanged: (email: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)

  const change = useAct(async () => {
    const next = email.trim()
    if (!next) return false
    setError(null)
    try {
      const { data } = await apiClient.post<SessionPair & { email: string }>(
        '/auth/change-unverified-email',
        { email: next },
      )
      await signInWithSession({ accessToken: data.accessToken, refreshToken: data.refreshToken })
      toast.success(`A new verification email is on its way to ${data.email}.`)
      setOpen(false)
      setEmail('')
      onChanged(data.email)
    } catch (err) {
      setError(refusalSentence(err))
      goToField('wrong-address-email')
      throw err
    }
  })
  const busy = change.state === 'busy'

  if (!open) {
    return (
      <button
        type="button"
        className="mdv-link"
        // A text link is 22 px tall; this is a thumb target (r106).
        style={{ minHeight: 44, display: 'inline-flex', alignItems: 'center' }}
        onClick={() => setOpen(true)}
      >
        Wrong address? Change it
      </button>
    )
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void change.go()
      }}
      className="door-open mdv-arrive"
      aria-label="Change the address"
    >
      <label className="mdv-label" htmlFor="wrong-address-email">
        The address you meant
      </label>
      <input
        id="wrong-address-email"
        className="mdv-input"
        type="email"
        autoComplete="email"
        inputMode="email"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="send"
        autoFocus
        value={email}
        onChange={(e) => {
          setEmail(e.target.value)
          setError(null)
        }}
        {...sayProps('wrong-address-say', error)}
      />
      <FieldSay id="wrong-address-say" error={error} />
      <ActButton type="submit" state={change.state} busyLabel="Changing…" doneLabel="Sent" failedLabel="" disabled={!email.trim()}>
        Send it to this address
      </ActButton>
      <button type="button" className="mdv-link" onClick={() => setOpen(false)} disabled={busy}>
        Keep the old address
      </button>
    </form>
  )
}
