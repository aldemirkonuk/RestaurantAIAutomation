import { PublicShell } from '../components/mudavym/PublicShell'
import '@/components/auth/door.css'
import { usePublicDesign } from '../lib/mudavym/publicDesign'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import axios from 'axios'
import { Lock, AlertCircle, CheckCircle2 } from 'lucide-react'
import { m } from 'framer-motion'
import { Button } from '../components/ui'
import { AuthShell, AuthCard } from '../components/brand/AuthShell'
import { FieldSay, goToField, nextOnEnter, sayProps } from '../components/auth/FieldSay'
import { PasswordInput } from '../components/auth/PasswordInput'
import { ActButton } from '../components/mudavym/ActButton'
import { useAct } from '../components/mudavym/useAct'

const API_URL = import.meta.env.VITE_API_GATEWAY_URL || 'http://localhost:4000'

const fieldClass =
  'block w-full pl-11 pr-3 py-3 rounded-xl border border-gray-200 bg-white text-gray-900 placeholder:text-gray-400 shadow-sm transition-all focus:outline-none focus:border-wine-600 focus:ring-4 focus:ring-wine-600/10 disabled:opacity-60'

export function ResetPassword() {
  const publicDesign = usePublicDesign()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token')

  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  /** The field the error is about; null when it is the gateway's answer. */
  const [errorAt, setErrorAt] = useState<'password' | 'confirmPassword' | null>(null)
  // Only a server-confirmed token failure (invalid/expired/already-used)
  // means the token itself is the problem. A client-side validation error
  // (too short, mismatched) says nothing about the token, so offering "Request
  // a new link" there sends someone to burn a perfectly good link.
  const [tokenError, setTokenError] = useState(false)
  const [success, setSuccess] = useState(false)

  const reset = useAct(async () => {
    setError(null)
    setErrorAt(null)
    setTokenError(false)
    const refuse = (at: 'password' | 'confirmPassword', say: string) => {
      setError(say)
      setErrorAt(at)
      goToField(at)
      return false
    }

    if (!token) {
      setError('This reset link is missing its token. Request a new one below.')
      setTokenError(true)
      return false
    }
    if (password.length < 8) return refuse('password', 'Password must be at least 8 characters.')
    if (password !== confirmPassword) return refuse('confirmPassword', 'Passwords do not match.')

    try {
      await axios.post(`${API_URL}/api/v1/auth/reset-password`, {
        token,
        newPassword: password,
      })
      setSuccess(true)
      setTimeout(() => navigate('/login', { replace: true }), 2500)
    } catch (err: any) {
      // Only a 400 is the server saying the link cannot be used (invalid,
      // expired, already used), and its message says which. Anything else
      // (no connection, the throttle, a server fault) says nothing about the
      // link, so it must not be called dead and must not send the person to
      // spend it and ask for another. The change may even have landed with
      // the answer lost, so the words say how to tell.
      if (err?.response?.status === 400) {
        setError(
          err?.response?.data?.message ||
            'This reset link is invalid or has expired. Request a new one below.',
        )
        setTokenError(true)
      } else if (err?.response?.status === 429) {
        setError('Too many tries. Wait a few minutes, then try again.')
      } else {
        setError(
          'We could not confirm the change. Try again; if it says the link was already used, sign in with the new password.',
        )
      }
      throw err
    }
  })
  const loading = reset.state === 'busy'
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    void reset.go()
  }

  if (publicDesign) {
    return (
      <PublicShell
        title={
          !token
            ? 'This link is incomplete'
            : success
              ? 'Password updated'
              : 'Choose a new password'
        }
        voice={
          !token
            ? undefined
            : success
              ? 'Redirecting you to sign in…'
              : 'Use at least eight characters.'
        }
        homeHref="/login"
        footer={
          <Link className="mdv-link" to="/login">
            Back to sign in
          </Link>
        }
      >
        <div className="mdv-pub__plate door-plate mdv-pub__stack">
          {!token ? (
            <Link className="mdv-btn mdv-btn--seal" to="/forgot-password">
              Request a new link
            </Link>
          ) : success ? (
            <p role="status" className="mdv-arrive">
              Your password has changed, and every session on Mudavym has
              been signed out.
            </p>
          ) : (
            <form
              className="mdv-pub__stack"
              onSubmit={handleSubmit}
              noValidate
              onKeyDown={nextOnEnter}
              aria-busy={loading}
            >
              <div>
                <label className="mdv-label" htmlFor="password">
                  New password
                </label>
                <PasswordInput
                  className="mdv-input"
                  id="password"
                  autoComplete="new-password"
                  enterKeyHint="next"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    if (errorAt) setError(null)
                  }}
                  {...sayProps('password-say', errorAt === 'password' && error)}
                />
                <FieldSay id="password-say" error={errorAt === 'password' && error} />
              </div>
              <div>
                <label className="mdv-label" htmlFor="confirmPassword">
                  Confirm new password
                </label>
                <PasswordInput
                  className="mdv-input"
                  id="confirmPassword"
                  autoComplete="new-password"
                  enterKeyHint="done"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value)
                    if (errorAt) setError(null)
                  }}
                  {...sayProps('confirm-say', errorAt === 'confirmPassword' && error)}
                />
                <FieldSay id="confirm-say" error={errorAt === 'confirmPassword' && error} />
              </div>
              <ActButton
                tone="seal"
                type="submit"
                state={reset.state}
                busyLabel="Updating…"
                doneLabel="Updated"
                failedLabel=""
              >
                Reset password
              </ActButton>
              {error && !errorAt && (
                <div>
                  <FieldSay id="reset-say" error={error} lines={0} />
                  {tokenError && (
                    <Link className="mdv-link" to="/forgot-password">
                      Request a new link
                    </Link>
                  )}
                </div>
              )}
            </form>
          )}
        </div>
      </PublicShell>
    )
  }

  if (!token) {
    return (
      <AuthShell title="Mudavym" subtitle="Reset your password">
        <AuthCard>
          <div className="flex flex-col items-center text-center gap-4 py-4">
            <div className="w-14 h-14 rounded-full bg-red-50 flex items-center justify-center">
              <AlertCircle
                className="w-7 h-7 text-red-600"
                strokeWidth={1.75}
              />
            </div>
            <div>
              <p className="text-base font-semibold text-gray-900">
                Invalid reset link
              </p>
              <p className="mt-1.5 text-sm text-gray-500 leading-relaxed">
                This link is missing its reset token. Request a new one to
                continue.
              </p>
            </div>
            <Link
              to="/forgot-password"
              className="text-sm font-medium text-wine-600 hover:text-wine-700 mt-2"
            >
              Request a new link
            </Link>
          </div>
        </AuthCard>
      </AuthShell>
    )
  }

  if (success) {
    return (
      <AuthShell title="Mudavym" subtitle="Password reset">
        <AuthCard>
          <div className="flex flex-col items-center text-center gap-4 py-4">
            <div className="w-14 h-14 rounded-full bg-emerald-50 flex items-center justify-center">
              <CheckCircle2
                className="w-7 h-7 text-emerald-600"
                strokeWidth={1.75}
              />
            </div>
            <div>
              <p className="text-base font-semibold text-gray-900">
                Password updated
              </p>
              <p className="mt-1.5 text-sm text-gray-500 leading-relaxed">
                Every session on Mudavym has been signed out. Redirecting
                you to sign in…
              </p>
            </div>
          </div>
        </AuthCard>
      </AuthShell>
    )
  }

  return (
    <AuthShell title="Mudavym" subtitle="Choose a new password">
      <AuthCard>
        {error && (
          <m.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-6 p-4 bg-red-50 border border-red-100 rounded-xl flex items-start gap-3"
          >
            <AlertCircle
              className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5"
              strokeWidth={1.75}
            />
            <p className="text-sm text-red-700">{error}</p>
          </m.div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label
              htmlFor="password"
              className="block text-sm font-medium text-gray-700 mb-2"
            >
              New Password
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                <Lock
                  className="h-[18px] w-[18px] text-wine-400"
                  strokeWidth={1.75}
                />
              </div>
              <input
                id="password"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={fieldClass}
                placeholder="••••••••"
                disabled={loading}
                autoFocus
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="confirmPassword"
              className="block text-sm font-medium text-gray-700 mb-2"
            >
              Confirm New Password
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                <Lock
                  className="h-[18px] w-[18px] text-wine-400"
                  strokeWidth={1.75}
                />
              </div>
              <input
                id="confirmPassword"
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className={fieldClass}
                placeholder="••••••••"
                disabled={loading}
              />
            </div>
          </div>

          <Button
            type="submit"
            variant="default"
            size="lg"
            className="w-full"
            disabled={loading}
          >
            {loading ? (
              <span className="flex items-center justify-center gap-2">
                <span className="w-4 h-4 border-2 border-white/80 border-t-transparent rounded-full animate-spin" />
                Updating...
              </span>
            ) : (
              'Reset Password'
            )}
          </Button>

          <p className="text-center text-sm text-gray-500">
            <Link
              to="/login"
              className="font-medium text-wine-600 hover:text-wine-700"
            >
              Back to sign in
            </Link>
          </p>
        </form>
      </AuthCard>
    </AuthShell>
  )
}
