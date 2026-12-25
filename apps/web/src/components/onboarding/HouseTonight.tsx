import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getPosStatus, getUnresolvedLines } from '../../services/api/posHub'

/**
 * "Will the house run tonight?" (onboarding-r114-g4): what the house is set up to do once it is set.
 * Shown to an owner or a manager when the four rows are done. Each line comes from a read that
 * exists, and links to where it is fixed. A read that failed says so and never ticks (ADR 0020).
 * Counts are the server's own totals. The queue holds wine lines only (ingest skips the rest), so
 * its empty line speaks of wine, never of every item. Motion: none; a tick is a swap of the glyph.
 *
 * Two of the four lines the brief asked for are not here: goods with no par and vendors with no
 * email have no read that gives an exact server total (see the PR).
 */
const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000
/** A day uploaded by hand is not a till: only a source the till pushes says the till is live. */
const UPLOAD_SOURCE = 'csv_import'
const CLOCK_SKEW_MS = 5 * 60 * 1000

type Read<T> = { kind: 'reading' } | { kind: 'failed' } | { kind: 'ok'; value: T }

function Line({ glyph, children }: { glyph: string; children: React.ReactNode }) {
  return (
    <li className="flex min-h-[44px] items-center gap-3 text-base">
      <span aria-hidden="true" className="w-4 shrink-0 text-center text-[#1a5e6b]">
        {glyph}
      </span>
      <span>{children}</span>
    </li>
  )
}

const CANNOT = 'We could not check this just now.'

export function HouseTonight({ houseId }: { houseId: string }) {
  const [status, setStatus] = useState<Read<{ sources: number; latest: string | null }>>({ kind: 'reading' })
  const [queue, setQueue] = useState<Read<{ items: number; atLeast: boolean }>>({ kind: 'reading' })

  useEffect(() => {
    let live = true
    getPosStatus(houseId).then(
      (s) => {
        if (!live) return
        const sources = Array.isArray(s?.sources) ? s.sources : null
        if (s?.unavailable === true || sources === null) return setStatus({ kind: 'failed' })
        const pushed = sources.filter((x) => x.source !== UPLOAD_SOURCE)
        // A sale dated in the future (a clock set wrong, a test) is not a sale in the last 2 days.
        const times = pushed
          .map((x) => (x.latest ? Date.parse(x.latest) : NaN))
          .filter((t) => Number.isFinite(t) && t <= Date.now() + CLOCK_SKEW_MS)
        const latest = times.length ? new Date(Math.max(...times)).toISOString() : null
        setStatus({ kind: 'ok', value: { sources: pushed.length, latest } })
      },
      () => live && setStatus({ kind: 'failed' }),
    )
    getUnresolvedLines(houseId).then(
      (r) => {
        if (!live) return
        const n = r?.summary?.distinct_items
        if (typeof n !== 'number') return setQueue({ kind: 'failed' })
        setQueue({ kind: 'ok', value: { items: n, atLeast: r.summary.truncated === true } })
      },
      () => live && setQueue({ kind: 'failed' }),
    )
    return () => {
      live = false
    }
  }, [houseId])

  const till = status.kind === 'ok' ? status.value : null
  const fresh = till?.latest != null && Date.now() - Date.parse(till.latest) <= TWO_DAYS_MS

  return (
    <section className="mt-10" aria-label="Will the house run tonight?" data-testid="house-tonight">
      <h2 className="font-serif text-xl">Will the house run tonight?</h2>
      <ul className="mt-2 font-sans">
        {status.kind === 'reading' ? (
          <Line glyph="·">Checking the till…</Line>
        ) : status.kind === 'failed' ? (
          <Line glyph="–">{CANNOT}</Line>
        ) : till!.sources === 0 ? (
          <Line glyph="○">
            No sale from the till in the last 30 days.{' '}
            <Link to="/connections#till" className="inline-flex min-h-11 items-center underline underline-offset-4">
              Connect the till
            </Link>
          </Line>
        ) : fresh ? (
          <Line glyph="✓">The till sent a sale in the last 2 days.</Line>
        ) : (
          <Line glyph="○">
            The till has sent no sale in the last 2 days.{' '}
            <Link to="/connections#till" className="inline-flex min-h-11 items-center underline underline-offset-4">
              Look at the till
            </Link>
          </Line>
        )}
        {status.kind === 'ok' && status.value.sources === 0 ? null : queue.kind === 'reading' ? (
          <Line glyph="·">Checking the till&apos;s items…</Line>
        ) : queue.kind === 'failed' ? (
          <Line glyph="–">{CANNOT}</Line>
        ) : queue.value.items === 0 ? (
          <Line glyph="✓">Every wine on the till moves stock.</Line>
        ) : (
          <Line glyph="○">
            {queue.value.atLeast ? 'At least ' : ''}
            {queue.value.items === 1 ? '1 till item moves' : `${queue.value.items} till items move`} no stock.{' '}
            <Link to="/inventory" className="inline-flex min-h-11 items-center underline underline-offset-4">
              Link them
            </Link>
          </Line>
        )}
      </ul>
    </section>
  )
}
