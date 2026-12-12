import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { apiClient, getErrorMessage } from '../../services/api/client'
import { prefersReducedMotion } from '../../lib/mudavym/motion'

type Role = 'owner' | 'manager' | 'staff'
type Person = { email: string; role: Role }

/** One line's answer from POST /auth/invite/batch (the gateway's InviteBatchOutcome). */
export type BatchLine =
  | { line: number; email: string | null; status: 'invited'; inviteUrl: string; invitationEmail?: unknown }
  | { line: number; email: string | null; status: 'duplicate'; sameAsLine: number }
  | { line: number; email: string | null; status: 'already_member' }
  | { line: number; email: string | null; status: 'refused' | 'failed'; reason: string }

/** A result line arrives in its reserved slot: opacity 0 -> 1, 160 ms ease-out; nothing under reduced motion. */
export const RESULT_ENTER = { ms: 160, easing: 'ease-out' } as const
export const MAX_PEOPLE = 20

const ROLE_WORDS: Record<Role, string> = { owner: 'Owner', manager: 'Manager', staff: 'Staff' }

/**
 * r114-2 (ADR 0020): the line says what the mailer answered. Only `sent` is
 * "Emailed"; `not_sent`, every `rate_limited*` and anything unknown (an older
 * gateway sends none) is "Not emailed", because the person has nothing yet.
 */
export const NOT_EMAILED = 'Not emailed. Send this link yourself.'

/**
 * The address check before Send is only the shape every address has: one @, no spaces, a dotted
 * domain whose last part is two or more characters. It is looser than the gateway's `@IsEmail` on
 * purpose: a stricter pattern turned away addresses the gateway takes (a Turkish `ali@şirket.com.tr`,
 * a punycode `x@mail.xn--p1ai`). A line the gateway still refuses is mapped back by number.
 */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/u
export function badLines(people: { email: string }[]): number[] {
  return people.flatMap((p, i) => (p.email.trim() && !EMAIL_SHAPE.test(p.email.trim()) ? [i] : []))
}
export function sayBadLines(lines: number[]): string {
  const n = lines.map((i) => i + 1)
  if (n.length === 1) return `Line ${n[0]} is not an email address.`
  return `Lines ${n.slice(0, -1).join(', ')} and ${n[n.length - 1]} are not email addresses.`
}
/** A gateway 400 names `people.N.email`; never print the field path. */
function linesFromRefusal(e: unknown): number[] {
  const msg = (e as { response?: { data?: { message?: unknown } } })?.response?.data?.message
  const text = Array.isArray(msg) ? msg.join('\n') : typeof msg === 'string' ? msg : String((e as Error)?.message ?? '')
  return [...new Set([...text.matchAll(/people\.(\d+)\.email/g)].map((m) => Number(m[1])))].sort((a, b) => a - b)
}

function ResultLine({ result, first, onCopy }: { result: BatchLine; first?: BatchLine; onCopy: (url: string) => Promise<boolean> }) {
  const el = useRef<HTMLParagraphElement | null>(null)
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  useLayoutEffect(() => {
    const node = el.current
    if (node && typeof node.animate === 'function' && !prefersReducedMotion()) {
      node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: RESULT_ENTER.ms, easing: RESULT_ENTER.easing })
    }
  }, [])
  const who = result.email ?? 'This link'
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  let body: ReactNode
  if (result.status === 'invited') {
    const emailed = result.invitationEmail === 'sent'
    body = (
      <>
        {result.email === null ? (
          <span className="min-w-0 truncate">A link for one person</span>
        ) : emailed ? (
          <span className="min-w-0 truncate">{`Emailed ${result.email}`}</span>
        ) : (
          <span className="flex min-w-0 flex-col" data-testid="house-people-not-emailed">
            <span className="truncate">{result.email}</span>
            <span className="text-[#8a4b12]">{NOT_EMAILED}</span>
          </span>
        )}
        {copied === 'no' ? <span className="select-all break-all text-xs text-[#6d685f]">{result.inviteUrl}</span> : null}
        <button
          type="button"
          aria-label={`${canShare ? 'Share' : 'Copy'} the invite for ${who}`}
          onClick={async () => {
            if (canShare) {
              try {
                await navigator.share({ title: 'Join our house on Mudavym', url: result.inviteUrl })
              } catch {
                // Closed the share sheet: nothing was sent.
              }
              return
            }
            setCopied((await onCopy(result.inviteUrl)) ? 'yes' : 'no')
          }}
          className="min-h-[44px] min-w-[44px] shrink-0 px-3 text-[#1a5e6b] underline underline-offset-4"
        >
          {canShare ? 'Share' : copied === 'yes' ? 'Copied' : 'Copy'}
        </button>
      </>
    )
  } else if (result.status === 'duplicate') {
    // Worded from the first line's real outcome: "sent once" only if it was.
    const n = result.sameAsLine + 1
    // r114-2: "sent once" only if the mailer said so; a link-only first line says where the link is.
    body = (
      <span>
        {first && first.status !== 'invited'
          ? `Same address as line ${n}, which was not invited.`
          : first && first.invitationEmail !== 'sent'
            ? `Same address as line ${n}: one link, on line ${n}.`
            : `Same address as line ${n}: sent once.`}
      </span>
    )
  } else if (result.status === 'already_member') {
    body = <span>{`${who} is already in your house.`}</span>
  } else {
    body = <span className="text-red-700">{result.reason}</span>
  }
  return (
    <p ref={el} className="flex min-h-[44px] items-center justify-between gap-2 text-sm" data-testid="house-people-result">
      {body}
    </p>
  )
}

/**
 * onboarding-r113-g2: "Your people" on /house. Optional: not one of the
 * HOUSE_ROWS. Owner or manager only (staff do not see it; the gateway route
 * refuses them too). Email + role rows, Add another (up to 20) and Send,
 * through POST /auth/invite/batch; each line answers in its own reserved
 * 44 px slot with its own single-use link to Share or Copy. Below, the
 * house's book: who has joined and how many invites wait.
 */
export function HousePeople({ houseId, role }: { houseId: string | null | undefined; role: string | null | undefined }) {
  const allowed = role === 'owner' || role === 'manager'
  const grantable: Role[] = role === 'owner' ? ['owner', 'manager', 'staff'] : ['manager', 'staff']
  const [people, setPeople] = useState<Person[]>([{ email: '', role: 'staff' }])
  const [results, setResults] = useState<BatchLine[] | null>(null)
  const [sending, setSending] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [book, setBook] = useState<{ joined: number; waiting: number } | 'unread' | null>(null)
  const [asked, setAsked] = useState(0)

  useEffect(() => {
    if (!allowed || !houseId) return
    let live = true
    Promise.all([
      apiClient.get(`/restaurants/${houseId}/members`),
      apiClient.get(`/restaurants/${houseId}/invites`),
    ])
      .then(([members, invites]) => {
        if (!live) return
        const m = Array.isArray(members.data) ? members.data.length : 0
        setBook({ joined: Math.max(0, m - 1), waiting: Array.isArray(invites.data) ? invites.data.length : 0 })
      })
      .catch(() => live && setBook('unread'))
    return () => {
      live = false
    }
  }, [allowed, houseId, asked])

  if (!allowed || !houseId) return null

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      return true
    } catch {
      return false
    }
  }

  const refuseLines = (lines: number[]) => {
    setRefusal(sayBadLines(lines))
    document.getElementById(`house-people-email-${lines[0]}`)?.focus()
  }

  const send = async () => {
    if (sending) return
    const bad = badLines(people)
    if (bad.length > 0) {
      refuseLines(bad)
      return
    }
    setSending(true)
    setRefusal(null)
    try {
      const { data } = await apiClient.post<{ results: BatchLine[] }>('/auth/invite/batch', {
        restaurantId: houseId,
        people: people.map((p) => (p.email.trim() ? { email: p.email.trim(), role: p.role } : { role: p.role })),
      })
      setResults(Array.isArray(data?.results) ? data.results : [])
      setAsked((n) => n + 1)
    } catch (e) {
      const lines = linesFromRefusal(e)
      if (lines.length > 0) refuseLines(lines)
      else setRefusal(getErrorMessage(e) || 'No invite was sent. Try Send again.')
    } finally {
      setSending(false)
    }
  }

  const byLine = new Map((results ?? []).map((r) => [r.line, r]))
  const locked = results !== null

  return (
    <section className="py-6" data-testid="house-people">
      <h2 className="font-serif text-2xl">Your people</h2>
      <p className="mt-1 text-sm text-[#6d685f]">We email each address we can; if one is not sent, its line says so.</p>
      <fieldset disabled={locked || sending} className="mt-3">
        <legend className="sr-only">The people to invite</legend>
        <ul>
          {people.map((p, i) => (
            <li key={i} className="border-b border-[#211f1b]/10 py-1">
              <span className="flex flex-wrap items-center gap-2">
                <input
                  id={`house-people-email-${i}`}
                  type="email"
                  aria-label={`Email of person ${i + 1}`}
                  placeholder="Email (or leave it for a link)"
                  autoComplete="off"
                  value={p.email}
                  onChange={(event) => {
                    const email = event.target.value
                    setPeople((all) => all.map((q, j) => (j === i ? { ...q, email } : q)))
                  }}
                  className="min-h-[44px] min-w-0 flex-1 border-b border-[#211f1b]/25 bg-transparent outline-none"
                />
                <select
                  aria-label={`Role of person ${i + 1}`}
                  value={p.role}
                  onChange={(event) => {
                    const next = event.target.value as Role
                    setPeople((all) => all.map((q, j) => (j === i ? { ...q, role: next } : q)))
                  }}
                  className="min-h-[44px] bg-transparent"
                >
                  {grantable.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_WORDS[r]}
                    </option>
                  ))}
                </select>
              </span>
              {/* Held open: the answer lands without moving the page. */}
              <div className="min-h-[44px]" data-testid="house-people-slot">
                {byLine.has(i) ? <ResultLine
                    result={byLine.get(i)!}
                    first={(() => {
                      const r = byLine.get(i)!
                      return r.status === 'duplicate' ? byLine.get(r.sameAsLine) : undefined
                    })()}
                    onCopy={copy}
                  /> : null}
              </div>
            </li>
          ))}
        </ul>
      </fieldset>
      {/* Held open; the alert exists only while there is something to say. */}
      <p className="mt-2 min-h-[1.25rem] text-sm text-red-700">{refusal ? <span role="alert">{refusal}</span> : null}</p>
      <div className="mt-2 flex flex-wrap gap-3">
        {locked ? (
          <button
            type="button"
            onClick={() => {
              setResults(null)
              setPeople([{ email: '', role: 'staff' }])
            }}
            className="min-h-[44px] border border-[#211f1b]/25 px-5"
          >
            Bring more people
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setPeople((all) => [...all, { email: '', role: 'staff' }])}
              disabled={people.length >= MAX_PEOPLE || sending}
              className="min-h-[44px] border border-[#211f1b]/25 px-5 disabled:opacity-40"
            >
              Add another
            </button>
            <button
              type="button"
              onClick={() => void send()}
              disabled={sending}
              className="min-h-[44px] bg-[#1a5e6b] px-5 text-white disabled:opacity-40"
            >
              {sending ? 'Sending…' : 'Send'}
            </button>
          </>
        )}
      </div>
      <p className="mt-3 text-sm tabular-nums text-[#6d685f]" data-testid="house-people-book">
        {book === null
          ? ''
          : book === 'unread'
            ? 'We could not read who has joined just now.'
            : `${book.joined} joined, ${book.waiting} waiting`}
      </p>
    </section>
  )
}
