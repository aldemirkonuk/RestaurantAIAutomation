/**
 * DoorFrame — the same component, at the door (ADR 0104 S10, D11).
 *
 * THE COUNT IS A WRITE (slice 3 stop 2). The `−  10  +` stepper of sketch 089
 * Direction C submits a `receiving_advice` — OUR document, ADR 0104 S6 — and,
 * on request, creates the delivery it belongs to. Before this, the frame showed
 * the vendor's numbers and could record nothing, which is the invoice-centric
 * three-way match ADR 0103 rejected wearing a phone-shaped screen.
 *
 * A LINE NOBODY TOUCHED IS NOT SUBMITTED (ADR 0103 A6). There is no zero, no
 * default and no "confirm all": the receiver counts the lines they counted, and
 * every other line keeps the words "not counted" it already carries. That is the
 * whole reason the modal case — nobody counts anything — stays honest here.
 *
 * MONEY IS SUPPRESSED BY ROLE, NOT BY BREAKPOINT (D11). Nothing here reads the
 * viewport. A receiver holding a phone at 07:41 and a manager who opened the
 * door tab on a 27-inch screen see the same thing, because the rule is about who
 * is looking and what they are deciding — not about how wide their screen is.
 * There is no unit price, no line total and no document total in this file, and
 * no prop that could carry one in.
 *
 * "EXPECTED" IS THE SHIPPED NUMBER, AND IT IS LABELLED AS THE VENDOR'S. The
 * door is not told what to find; it is told what the paperwork claims, which is
 * a different sentence and the one ADR 0103 A6 depends on.
 */

import { useState } from 'react'
import type { CanonicalDocument } from '../../services/api/canonical'
import type { DoorCountLine } from '../../services/api/deliveries'
import { EM, fmtQty, fmtReceived } from './canonical-format'

export interface DoorFrameProps {
  doc: CanonicalDocument
  /** Who counted, when the record names them. */
  countedBy?: string | null
  countedAt?: string | null
  /**
   * Submit the lines somebody counted. Absent = the frame is read-only, which is
   * what a document that is already a door count shows.
   */
  onSubmitCount?: (input: {
    lines: DoorCountLine[]
    signedBy?: string
    note?: string
  }) => Promise<void>
  busy?: boolean
  /** The gateway's own words when it refused. */
  error?: string | null
}

export function DoorFrame({
  doc,
  countedBy,
  countedAt,
  onSubmitCount,
  busy,
  error,
}: DoorFrameProps) {
  const adjudicated = new Map(doc.layer3.lines.map((l) => [l.lineIndex, l]))
  const anyCounted = doc.layer3.lines.some((l) => l.received !== 'not_counted')
  /**
   * Counts keyed by line index, and ABSENT means untouched.
   *
   * Deliberately not `Record<number, number>` seeded with zeros: a seeded zero
   * is a count of nothing, and it would be submitted as one.
   */
  const [counts, setCounts] = useState<Record<number, number>>({})
  const [signedBy, setSignedBy] = useState('')
  const [note, setNote] = useState('')

  const touched = Object.keys(counts).length

  const submit = async () => {
    if (!onSubmitCount) return
    const lines: DoorCountLine[] = Object.entries(counts).map(([i, qty]) => {
      const idx = Number(i)
      const line = doc.layer1.lines[idx]
      return {
        lineNo: idx + 1,
        description: line?.description.value ?? undefined,
        vendorSku: line?.sellerItemId.value ?? undefined,
        qty,
        uom: line?.unit.value ?? 'bottle',
        ...(line?.vintage.value != null ? { vintage: line.vintage.value } : {}),
        ...(line?.formatMl.value != null ? { formatMl: line.formatMl.value } : {}),
      }
    })
    await onSubmitCount({
      lines,
      ...(signedBy.trim() ? { signedBy: signedBy.trim() } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    })
    setCounts({})
    setSignedBy('')
    setNote('')
  }

  return (
    <section
      data-testid="door-frame"
      aria-label="The door view"
      className="cd-door"
    >
      <div>
        <h3>{doc.layer1.seller.name.value ?? 'This delivery'}</h3>
        <p>
          {countedBy ? `Counted by ${countedBy}` : 'Nobody has counted this yet'}
          {countedAt ? ` · ${countedAt.slice(0, 16).replace('T', ' ')}` : ''}
        </p>
        <p className="bk-sub">At the door · no prices on this screen</p>
      </div>

      <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
        {doc.layer1.lines.map((line, i) => {
          const adj = adjudicated.get(i)
          const short =
            typeof adj?.received === 'number' &&
            adj.shipped != null &&
            adj.received < adj.shipped
          return (
            <li
              key={i}
              data-testid="door-line"
            >
              <span className="bk-main">
                <span className="bk-sub">
                  Line {i + 1} of {doc.layer1.lines.length}
                </span>
                <strong>{line.description.value ?? EM}</strong>
                <span>
                  The paperwork says{' '}
                  <strong>
                    {fmtQty(adj?.shipped ?? adj?.billed ?? null)}{' '}
                    {line.unit.value ?? ''}
                  </strong>
                </span>
              </span>
              <span className="cd-count">
                <span>Received</span>
                {onSubmitCount ? (
                  /* The stepper. Untouched means untouched: pressing − on a
                     line nobody has counted starts at 0 because the receiver
                     said 0, and clearing it removes the line from the
                     submission entirely rather than sending a zero. */
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <button className="bk-btn"
                      type="button"
                      data-testid="door-minus"
                      aria-label={`One fewer on line ${i + 1}`}
                      onClick={() =>
                        setCounts((c) => ({
                          ...c,
                          [i]: Math.max(0, (c[i] ?? 0) - 1),
                        }))
                      }
                    >
                      −
                    </button>
                    <input className="bk-field"
                      data-testid="door-count-input"
                      aria-label={`Counted on line ${i + 1}`}
                      value={counts[i] ?? ''}
                      inputMode="numeric"
                      placeholder="—"
                      onChange={(e) => {
                        const raw = e.target.value.trim()
                        setCounts((c) => {
                          const next = { ...c }
                          if (raw === '') delete next[i]
                          else {
                            const n = Number(raw)
                            if (Number.isFinite(n) && n >= 0) next[i] = n
                          }
                          return next
                        })
                      }}
                    />
                    <button className="bk-btn"
                      type="button"
                      data-testid="door-plus"
                      aria-label={`One more on line ${i + 1}`}
                      onClick={() =>
                        setCounts((c) => ({ ...c, [i]: (c[i] ?? 0) + 1 }))
                      }
                    >
                      +
                    </button>
                  </span>
                ) : (
                  <span
                    data-testid="door-received"
                    style={{
                      fontSize: adj?.received === 'not_counted' ? 14 : 16,
                      fontWeight: 600,
                      color:
                        adj?.received === 'not_counted'
                          ? 'var(--ink-4, #665D50)'
                          : 'var(--ink-1, #211C16)',
                    }}
                  >
                    {fmtReceived(adj?.received ?? null)}
                  </span>
                )}
              </span>
              {short && (
                <strong className="cd-alarm">
                  Short of what the paperwork says.
                </strong>
              )}
            </li>
          )
        })}
      </ul>

      {onSubmitCount ? (
        <div className="cd-form" style={{ padding: 0 }}>
          <label>
            Who signed the vendor’s ticket
            <input className="bk-field"
              data-testid="door-signed-by"
              value={signedBy}
              placeholder="nobody signed"
              onChange={(e) => setSignedBy(e.target.value)}
            />
          </label>
          <label>
            Anything worth saying
            <input className="bk-field"
              data-testid="door-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          {error && (
            <p data-testid="door-error" role="alert" className="cd-alarm">
              {error}
            </p>
          )}
          <p className="bk-sub">
            {touched === 0
              ? 'Nothing counted yet. A line you do not touch is not a zero — it stays “not counted”, and the delivery says so.'
              : `${touched} of ${doc.layer1.lines.length} line(s) counted. The rest stay “not counted”.`}
          </p>
          <button className="bk-btn bk-btn--main"
            type="button"
            data-testid="door-submit"
            disabled={busy || touched === 0}
            onClick={() => void submit()}
          >
            {busy ? 'Recording the count…' : 'Record this count'}
          </button>
        </div>
      ) : (
        <p className="bk-sub">
          {anyCounted
            ? 'This count is on the record. Correcting it means recording another one — a count is never edited.'
            : 'Nothing has been counted at this door. Every “received” above says so in words, and none of them is a zero.'}
        </p>
      )}
    </section>
  )
}

export default DoorFrame
