import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { HoldToApprove } from '../mudavym/HoldToApprove'
import { isUnconfirmedWrite } from '../../services/api/client'
import {
  getPosStatus,
  dryRunTill,
  getTillKey,
  mintTillKey,
  tillWebhookUrl,
  type MintedTillKey,
  type TillDryRun,
  type TillKeyState,
} from '../../services/api/posHub'

/** How often the first-sale line asks, and for how long, while the page is seen. */
export const TILL_POLL_MS = 10_000
export const TILL_WAIT_MS = 15 * 60_000
const SOURCE = 'generic_webhook'

/**
 * A test sale, dated when it is shown and named so no till could mistake it for its own: it goes to the
 * dry-run address (read, never written), never to the live one.
 */
export function sampleCheck(now: Date): string {
  const closed = now.toISOString()
  return JSON.stringify(
    [
      {
        externalCheckId: `MUDAVYM-TEST-${now.getTime()}`,
        openedAt: new Date(now.getTime() - 34 * 60_000).toISOString(),
        closedAt: closed,
        items: [{ name: 'House Red, glass', qty: 2, price: 9 }],
      },
    ],
    null,
    2,
  )
}

const hhmm = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
/** "12/11 17:59": the day and the time a sale was opened, in the house's reader's clock. */
const dayAndTime = (d: Date) => `${d.getMonth() + 1}/${d.getDate()} ${hhmm(d)}`

/** What a reload says about sales: never a guess (ADR 0020). null = still reading. */
type Standing = { kind: 'last'; at: string } | { kind: 'none'; days: number } | { kind: 'unread' }

type Dry = { kind: 'idle' } | { kind: 'sending' } | { kind: 'read'; result: TillDryRun } | { kind: 'refused' }
const tap = 'inline-flex min-h-11 min-w-11 items-center font-sans text-sm underline underline-offset-4'

function CopyButton({ text, what }: { text: string; what: string }) {
  const [said, setSaid] = useState<string | null>(null)
  return (
    <button
      type="button"
      className={tap}
      onClick={() =>
        navigator.clipboard
          .writeText(text)
          .then(() => setSaid('Copied'))
          .catch(() => setSaid('Could not copy; select it by hand'))
      }
    >
      {said ?? `Copy the ${what}`}
    </button>
  )
}

type Line = { kind: 'waiting' } | { kind: 'arrived'; at: string } | { kind: 'quiet' }

/**
 * /house, the till row (r114 onboarding-r114-g1): "Send sales as they happen".
 * Owner only (the caller draws it for the owner; the gateway refuses anyone
 * else). The key is shown once, then the line waits for the first sale. No
 * spinner and no tween: the line swaps its words in a reserved slot, the same
 * with reduced motion.
 */
export function TillLive({ houseId }: { houseId: string }) {
  const [key, setKey] = useState<TillKeyState | null>(null)
  const [minted, setMinted] = useState<MintedTillKey | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [line, setLine] = useState<Line>({ kind: 'waiting' })
  const [round, setRound] = useState(0)
  const [standing, setStanding] = useState<Standing | null>(null)
  const [dry, setDry] = useState<Dry>({ kind: 'idle' })
  const baseline = useRef<number | null>(null)
  const sample = useMemo(() => sampleCheck(new Date()), [minted])

  useEffect(() => {
    getTillKey(houseId).then(setKey, () => setFailed("We could not read whether the till has a key. Try again later."))
  }, [houseId])

  // Once the row is known to hold a key: whether a sale has arrived through it. The first-sale line below
  // lives only in the session that minted; this is what a reload says. A house with no key yet asks nothing.
  const keyed = key?.exists === true
  useEffect(() => {
    if (!keyed) return
    let live = true
    getPosStatus(houseId).then(
      (status) => {
        if (!live) return
        if (status.unavailable || !Array.isArray(status.sources)) return setStanding({ kind: 'unread' })
        const latest = status.sources.find((s) => s.source === SOURCE)?.latest
        const at = latest ? new Date(latest) : null
        if (at && !Number.isNaN(at.getTime())) setStanding({ kind: 'last', at: dayAndTime(at) })
        else setStanding({ kind: 'none', days: typeof status.windowDays === 'number' ? status.windowDays : 30 })
      },
      () => live && setStanding({ kind: 'unread' }),
    )
    return () => {
      live = false
    }
  }, [houseId, keyed])

  const tryTheSample = useCallback(async () => {
    if (!minted) return
    setDry({ kind: 'sending' })
    try {
      setDry({ kind: 'read', result: await dryRunTill(minted.path, minted.secret, minted.provider, houseId, sample) })
    } catch {
      setDry({ kind: 'refused' })
    }
  }, [minted, houseId, sample])

  const mint = useCallback(async () => {
    setFailed(null)
    try {
      const made = await mintTillKey(houseId)
      baseline.current = null
      setDry({ kind: 'idle' })
      setLine({ kind: 'waiting' })
      setMinted(made)
      setRound((n) => n + 1)
    } catch (cause) {
      setFailed(
        isUnconfirmedWrite(cause)
          ? 'We could not tell whether a key was made: the connection dropped. Read this row again before trying.'
          : 'The key was not made. Nothing changed; try again.',
      )
      throw new Error('not made')
    }
  }, [houseId])

  // The first-sale line: asks every 10 s while the page is seen, for 15 minutes.
  useEffect(() => {
    if (!minted) return
    let stopped = false
    const started = Date.now()
    const ask = async () => {
      if (stopped || document.visibilityState !== 'visible') return
      if (Date.now() - started >= TILL_WAIT_MS) {
        stopped = true
        setLine({ kind: 'quiet' })
        return
      }
      try {
        const status = await getPosStatus(houseId)
        const n = status.sources?.find((s) => s.source === SOURCE)?.checks ?? 0
        if (baseline.current === null) baseline.current = n
        else if (n > baseline.current) {
          stopped = true
          setLine({ kind: 'arrived', at: hhmm(new Date()) })
        }
      } catch {
        // A failed ask leaves the line as it was; the next one may answer.
      }
    }
    void ask()
    const timer = setInterval(() => void ask(), TILL_POLL_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [minted, houseId, round])

  const hold = (
    <HoldToApprove
      label="Hold to make a new key"
      approvedLabel="New key made"
      onApprove={mint}
      copy={{
        armed: 'Enter again to make a new key',
        armedHint: 'Press Enter again to make a new key. The old one stops within a minute. Esc cancels.',
        pending: 'Making the key…',
        unconfirmed: 'No new key.',
      }}
    />
  )

  return (
    <div className="py-6 font-serif text-2xl" data-testid="house-till-live">
      <span className="block text-xs uppercase tracking-[0.12em] text-[#1a5e6b]">Optional · the till, live</span>
      <span className="mt-2 block">Send sales as they happen</span>
      {failed && (
        <p role="alert" className="mt-2 font-sans text-sm text-red-700">
          {failed}
        </p>
      )}
      {!minted && key && !key.exists && (
        <button type="button" className={tap} onClick={() => void mint().catch(() => undefined)}>
          Make the till&apos;s key
        </button>
      )}
      {!minted && key?.exists && (
        <div className="mt-2 font-sans text-base">
          <p>
            The till has its own key since {new Date(key.rotatedAt ?? key.createdAt ?? '').toLocaleDateString()}. We
            keep only a locked copy. Lost it? Make a new one; the old one stops within a minute.
          </p>
          <p className="mt-2 min-h-6 text-sm" role="status" data-testid="house-till-standing">
            {standing?.kind === 'last' && `Last sale ${standing.at}`}
            {standing?.kind === 'none' && `No sale yet in the last ${standing.days} days.`}
            {standing?.kind === 'unread' && 'We could not read whether a sale has arrived. Reload to try again.'}
          </p>
          <div className="mt-2">{hold}</div>
        </div>
      )}
      {minted && (
        <div className="mt-2 font-sans text-base" data-testid="house-till-key">
          <p>Put these in the till&apos;s webhook settings. The key is shown this once.</p>
          <p className="mt-2 break-all font-mono text-sm">{tillWebhookUrl(minted.path)}</p>
          <CopyButton text={tillWebhookUrl(minted.path)} what="address" />
          <p className="mt-2 break-all font-mono text-sm" data-testid="house-till-secret">
            {minted.secret}
          </p>
          <CopyButton text={minted.secret} what="key" />
          <p className="mt-2 text-sm text-[#6d685f]">Sign each sale: {minted.signing}.</p>
          <p className="mt-2 text-sm text-[#6d685f]">
            To try it first, send this test sale to the same address ending in /dry-run. Sign it over &quot;
            {minted.provider}:{houseId}:dry-run.&quot; followed by the body. It is read and never written, and
            moves no stock:
          </p>
          <pre className="mt-1 overflow-x-auto text-xs">{sample}</pre>
          <CopyButton text={sample} what="sample" />
          <button type="button" className={tap} disabled={dry.kind === 'sending'} onClick={() => void tryTheSample()}>
            {dry.kind === 'sending' ? 'Trying the sample…' : 'Try the sample here'}
          </button>
          <p className="min-h-6 text-sm" role="status" data-testid="house-till-dry">
            {dry.kind === 'read' &&
              `Read ${dry.result.checks} ${dry.result.checks === 1 ? 'sale' : 'sales'}, ${dry.result.lines} ${dry.result.lines === 1 ? 'line' : 'lines'}: ${dry.result.linked} matched to goods, ${dry.result.unlinked} not matched yet. Nothing was written.`}
            {dry.kind === 'refused' && 'The sample was not accepted, so nothing was read. Nothing was written.'}
          </p>
          <p className="mt-2 min-h-6 text-sm" role="status" data-testid="house-till-first-sale">
            {line.kind === 'waiting' && 'Waiting for the first sale'}
            {line.kind === 'arrived' && `First sale arrived ${line.at}`}
            {line.kind === 'quiet' && 'No sale has arrived in 15 minutes.'}
          </p>
          {line.kind === 'quiet' && (
            <button
              type="button"
              className={tap}
              onClick={() => {
                setLine({ kind: 'waiting' })
                setRound((n) => n + 1)
              }}
            >
              Look again
            </button>
          )}
          <div className="mt-2">{hold}</div>
        </div>
      )}
    </div>
  )
}
