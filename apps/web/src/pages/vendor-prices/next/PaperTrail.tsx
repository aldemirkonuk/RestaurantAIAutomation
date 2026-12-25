/**
 * Every price behind the figures, newest first, across every class; one set
 * aside stays on the trail, marked. It draws the compare read the record made
 * on opening, which is never served from a cache. An absence is the gateway's
 * own sentence, never a guess made here (ADR 0020).
 */

import type { VendorObservationRow } from '../../../services/api/vendorIntel'
import { dateWords } from './vp-format'
import { provenanceOf } from './vp-register'
import { ProvenanceList } from './ProvenanceList'
import './vendor-prices.css'

/** Newest first; ties keep the order the gateway sent. Exported for tests. */
export function trailOrder(rows: VendorObservationRow[]): VendorObservationRow[] {
  return rows
    .map((r, i) => ({ r, i, t: Date.parse(r.observedAt) }))
    .sort((a, b) => {
      const at = Number.isNaN(a.t) ? -Infinity : a.t
      const bt = Number.isNaN(b.t) ? -Infinity : b.t
      return bt - at || a.i - b.i
    })
    .map((x) => x.r)
}

/** The words a badge carries. The words themselves ("landed", "agreed") are
 * the build's current labels; the founder's ADR 0054-wording question is
 * listed as open in `vendor-prices.md`, so each badge also says the literal
 * fact it stands for, which holds whichever label is chosen. */
function badgeFact(paper: 'landed' | 'agreed'): string {
  return paper === 'landed' ? 'receipt verified by this house' : 'order confirmed by the vendor'
}

export function PaperTrail({
  rows,
  windowDays,
  complete,
  onOpen,
}: {
  rows: VendorObservationRow[]
  windowDays: number
  complete: boolean
  onOpen: (row: VendorObservationRow) => void
}) {
  const ordered = trailOrder(rows)
  return (
    <section aria-labelledby="vp-trail-heading" style={{ marginTop: 20 }}>
      <h3 id="vp-trail-heading">Paper trail</h3>
      {!complete && <p className="vp-note vp-note--bad">The read stopped at the gateway’s cap, so older lines may be missing.</p>}

      {ordered.length === 0 ? (
        <p className="vp-quiet">
          No paper on this bottle in the last {windowDays} days. That is an empty trail, not an unread one.
        </p>
      ) : (
        <ol className="vp-trail">
          {ordered.map((r) => {
            const p = provenanceOf(r)
            return (
              <li key={r.id} data-testid="vp-trail-line">
                <div className="vp-trail__top">
                  <strong>{p.vendor}</strong>
                  <span style={{ fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>{p.asQuoted}</span>
                </div>
                <div style={{ color: 'var(--ink-4)' }}>
                  {dateWords(r.observedAt)} · <span>{p.eyebrow}</span>
                  {p.paper && <span title={p.paper}> · {badgeFact(p.paper)}</span>}
                  {r.isOutlier && (
                    <>
                      {' · '}
                      <span>set aside</span>
                    </>
                  )}
                </div>
                <ProvenanceList lines={p.lines} />
                {p.unlinked && <span style={{ color: 'var(--ink-4)' }}>{p.unlinked}</span>}
                <div className="vp-trail__acts">
                  {p.orderId && <a href={`/receiving/${p.orderId}/door`}>Open the order and its receipt</a>}
                  {p.sourceUrl && (
                    <a href={p.sourceUrl} target="_blank" rel="noreferrer">
                      Open the source
                    </a>
                  )}
                  <button type="button" className="vp-link" onClick={() => onOpen(r)} aria-label={`Open the sighting from ${p.vendor}, ${dateWords(r.observedAt)}`}>
                    Details
                  </button>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
