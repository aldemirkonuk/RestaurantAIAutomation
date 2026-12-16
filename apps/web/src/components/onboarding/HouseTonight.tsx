import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getHouseReadiness, getPosStatus, getUnresolvedLines, type HouseReadiness } from '../../services/api/posHub'

/**
 * "Will the house run tonight?" (onboarding-r114-g4): what the house is set up to do once it is set.
 * Shown to an owner or a manager when the four rows are done. Each line comes from a read that
 * exists, and links to where it is fixed. A read that failed says so and never ticks (ADR 0020).
 * Counts are the server's own totals. The queue holds wine lines only (ingest skips the rest), so
 * its empty line speaks of wine, never of every item. Motion: none; a tick is a swap of the glyph.
 *
 * Lines 3 and 4 (r115 onb-7) come from GET /inventory/:house/readiness: goods with no par, and the
 * vendors goods are bought from that hold no address, both exact server totals. They do not depend on
 * the till, so a house with no till still sees them.
 *
 * A webhook sale of a wine nobody has linked is queued like an uploaded one (pos-hub.service.spec.ts,
 * "queues an unmapped wine line"), so it turns line 2 off. A dish or a drink with no recipe is never
 * queued (ingest skips them for stock), which is why line 2 speaks of wine and nothing else (r114 F8).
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

  const [readiness, setReadiness] = useState<Read<HouseReadiness>>({ kind: 'reading' })

  useEffect(() => {
    let live = true
    getHouseReadiness(houseId).then(
      (r) => {
        if (!live) return
        const ok = r && [r.goodsWithoutPar, r.vendorsWithoutEmail, r.goodsOnThoseVendors].every((n) => Number.isInteger(n) && n >= 0)
        setReadiness(ok ? { kind: 'ok', value: r } : { kind: 'failed' })
      },
      () => live && setReadiness({ kind: 'failed' }),
    )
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
            <Link to="/connections#till" className="underline underline-offset-4">
              Connect the till
            </Link>
          </Line>
        ) : fresh ? (
          <Line glyph="✓">The till sent a sale in the last 2 days.</Line>
        ) : (
          <Line glyph="○">
            The till has sent no sale in the last 2 days.{' '}
            <Link to="/connections#till" className="underline underline-offset-4">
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
            <Link to="/inventory" className="underline underline-offset-4">
              Link them
            </Link>
          </Line>
        )}
        {readiness.kind === 'reading' ? (
          <Line glyph="·">Checking the pars…</Line>
        ) : readiness.kind === 'failed' ? (
          <Line glyph="–">{CANNOT}</Line>
        ) : readiness.value.goodsWithoutPar === 0 ? (
          <Line glyph="✓">Every good has a par.</Line>
        ) : (
          <Line glyph="○">
            {readiness.value.goodsWithoutPar === 1 ? '1 good has' : `${readiness.value.goodsWithoutPar} goods have`} no par, so
            it is never called low.{' '}
            <Link to="/inventory" className="underline underline-offset-4">
              Set the pars
            </Link>
          </Line>
        )}
        {readiness.kind === 'reading' ? (
          <Line glyph="·">Checking the vendors…</Line>
        ) : readiness.kind === 'failed' ? (
          <Line glyph="–">{CANNOT}</Line>
        ) : readiness.value.vendorsWithoutEmail === 0 ? (
          <Line glyph="✓">Every vendor your goods come from has an email.</Line>
        ) : (
          <Line glyph="○">
            {readiness.value.vendorsWithoutEmail === 1 ? '1 vendor has' : `${readiness.value.vendorsWithoutEmail} vendors have`} no
            email, so an order to {readiness.value.vendorsWithoutEmail === 1 ? 'it' : 'them'} cannot be sent (
            {readiness.value.goodsOnThoseVendors === 1 ? '1 good' : `${readiness.value.goodsOnThoseVendors} goods`}).{' '}
            <Link to="/vendors" className="underline underline-offset-4">
              Add the emails
            </Link>
          </Line>
        )}
      </ul>
    </section>
  )
}
