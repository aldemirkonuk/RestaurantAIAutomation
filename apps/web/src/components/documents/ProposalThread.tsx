/**
 * ProposalThread — every position either side put on the record (ADR 0103 D7).
 *
 * WHY A THREAD AND NOT A FORM. The thing being built here is the evidence a
 * vendor argument rests on: who said what, when, about which line, with what
 * money at stake. A form that ended in "resolved: yes/no" would throw away the
 * only part that matters six months later. Every row stays; a counter points at
 * what it answers; an accept stamps who accepted and when.
 *
 * WRONG_VENUE IS MARKED AS A REJECTION, ON SCREEN. D7 says it never enters
 * RECONCILING — it is not a discrepancy to negotiate but a truck at the wrong
 * address — and the picker says so beside the option rather than letting someone
 * discover it from the state change afterwards.
 *
 * THE GATEWAY IS THE AUTHORITY ON EVERY REFUSAL. This component sends and shows
 * what comes back, verbatim. It does not decide whether a proposal may be filed,
 * because a client that re-implemented the rule would eventually disagree with
 * the server about what happened.
 */

import { useState } from 'react'
import type { Proposal, ReasonClass } from '../../services/api/deliveries'
import { REASON_CLASSES } from '../../services/api/deliveries'
import { EM, fmtStamp } from './canonical-format'

/** The sentence beside each reason, so the picker teaches rather than lists. */
const REASON_SENTENCES: Record<ReasonClass, string> = {
  SHORT_SHIP: 'fewer arrived than the paperwork says',
  OVER_SHIP: 'more arrived than the paperwork says',
  SUBSTITUTION: 'a different product arrived — a human has to accept the swap',
  VINTAGE_CHANGE: 'a different vintage — a substitution, never a tolerance',
  PRICE_VARIANCE: 'the price differs from what was agreed',
  DAMAGED: 'it arrived broken, leaking or spoiled',
  WRONG_VENUE: 'this is not our delivery — REJECTS the whole thing, never negotiated',
  DUPLICATE_DOCUMENT: 'we have already had this document',
  FREE_GOODS: 'supplied free under a deal — kept out of cost and price history',
  DEPOSIT_OR_FEE: 'refundable deposit or a fee, not goods',
}

export interface ProposalThreadProps {
  proposals: Proposal[] | null
  failedRead?: string | null
  jurisdiction?: string | null
  currency?: string | null
  /** Absent = read-only (no delivery, or the caller has no write path). */
  onPropose?: (body: {
    side: 'restaurant' | 'vendor'
    reason: ReasonClass
    lineNo?: number
    qtyProposedBottles?: number
    moneyAtRisk?: number
    note?: string
  }) => Promise<void>
  onCounter?: (proposalId: string, body: {
    side: 'restaurant' | 'vendor'
    reason: ReasonClass
    moneyAtRisk?: number
    note?: string
  }) => Promise<void>
  onAccept?: (proposalId: string) => Promise<void>
  /** The line the sheet has selected, pre-filled into a new proposal. */
  selectedLine?: number | null
  busy?: boolean
  error?: string | null
}

export function ProposalThread({
  proposals,
  failedRead,
  jurisdiction,
  currency,
  onPropose,
  onCounter,
  onAccept,
  selectedLine,
  busy,
  error,
}: ProposalThreadProps) {
  const [open, setOpen] = useState(false)
  const [counteringId, setCounteringId] = useState<string | null>(null)
  const [side, setSide] = useState<'restaurant' | 'vendor'>('restaurant')
  const [reason, setReason] = useState<ReasonClass>('SHORT_SHIP')
  const [qty, setQty] = useState('')
  const [money, setMoney] = useState('')
  const [note, setNote] = useState('')

  // A FAILED READ IS NOT AN EMPTY THREAD (ADR 0067). "Nobody has disputed
  // anything" is exactly the sentence an agreement would be argued from.
  if (proposals === null)
    return (
      <section
        data-testid="thread-failed"
        className="cd-note cd-note--alarm"
      >
        The positions on this delivery could not be read
        {failedRead ? ` — ${failedRead}` : ''}. This is not “nobody has disputed
        anything”: it is a question this screen cannot answer right now.
      </section>
    )

  const submit = async () => {
    const body = {
      side,
      reason,
      ...(selectedLine != null ? { lineNo: selectedLine + 1 } : {}),
      ...(qty.trim() ? { qtyProposedBottles: Number(qty.replace(',', '.')) } : {}),
      ...(money.trim() ? { moneyAtRisk: Number(money.replace(',', '.')) } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    }
    if (counteringId && onCounter) await onCounter(counteringId, body)
    else if (onPropose) await onPropose(body)
    setQty('')
    setMoney('')
    setNote('')
    setCounteringId(null)
    setOpen(false)
  }

  return (
    <section
      data-testid="proposal-thread"
      aria-label="Positions on this delivery"
      className="cd-thread"
    >
      <h2 className="bk-head">
        Positions on the record <span className="bk-count">{proposals.length}</span>
      </h2>

      {proposals.length === 0 && (
        <p
          data-testid="thread-empty"
          className="cd-quiet"
        >
          Nobody has disputed anything on this delivery. Agreement still needs both
          sides on the record — a document the vendor issued counts as theirs.
        </p>
      )}

      <ol>
        {proposals.map((p) => (
          <li
            key={p.id}
            data-testid="proposal-row"
            data-side={p.side}
            data-status={p.status}
          >
            <span className="bk-name">
              {p.side === 'vendor' ? 'The vendor' : 'We'} ·{' '}
              {p.reason.replace(/_/g, ' ').toLowerCase()}
              {p.line_no != null ? ` · line ${p.line_no}` : ''}
            </span>
            <span>
              {p.note ?? REASON_SENTENCES[p.reason] ?? EM}
              {p.qty_proposed != null ? ` · ${p.qty_proposed}` : ''}
              {p.money_at_risk != null
                ? ` · ${currency === 'TRY' ? '₺' : ''}${p.money_at_risk}`
                : ''}
            </span>
            <span className="bk-sub">
              {fmtStamp(p.proposed_at, jurisdiction, currency)} · {p.status}
              {p.counters_proposal_id ? ' · answers an earlier position' : ''}
            </span>

            {p.status === 'open' && (onAccept || onCounter) && (
              <span className="cd-no-print" style={{ display: 'flex', gap: 24 }}>
                {onAccept && (
                  <button className="bk-link"
                    type="button"
                    data-testid="accept-proposal"
                    disabled={busy}
                    onClick={() => void onAccept(p.id)}
                  >
                    Accept it
                  </button>
                )}
                {onCounter && (
                  <button className="bk-link"
                    type="button"
                    data-testid="counter-proposal"
                    onClick={() => {
                      setCounteringId(p.id)
                      setSide(p.side === 'vendor' ? 'restaurant' : 'vendor')
                      setReason(p.reason)
                      setOpen(true)
                    }}
                  >
                    Answer it
                  </button>
                )}
              </span>
            )}
          </li>
        ))}
      </ol>

      {(onPropose || onCounter) && !open && (
        <button
          type="button"
          data-testid="open-proposal-form"
          className="bk-link cd-no-print cd-inset"
          onClick={() => {
            setCounteringId(null)
            setOpen(true)
          }}
        >
          Put a position on the record
        </button>
      )}

      {open && (
        <div data-testid="proposal-form" className="cd-form">
          <strong>
            {counteringId ? 'Answering a position' : 'A new position'}
            {selectedLine != null ? ` · line ${selectedLine + 1}` : ' · the whole delivery'}
          </strong>

          <label>
            Whose position
            <select className="bk-field"
              data-testid="proposal-side"
              value={side}
              onChange={(e) => setSide(e.target.value as 'restaurant' | 'vendor')}
            >
              <option value="restaurant">Ours</option>
              <option value="vendor">The vendor’s (record what they said)</option>
            </select>
          </label>

          <label>
            What is wrong
            <select className="bk-field"
              data-testid="proposal-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value as ReasonClass)}
            >
              {REASON_CLASSES.map((r) => (
                <option key={r} value={r}>
                  {r.replace(/_/g, ' ').toLowerCase()} — {REASON_SENTENCES[r]}
                </option>
              ))}
            </select>
          </label>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <label style={{ flex: '1 1 160px' }}>
              How many arrived (bottle-equivalents)
              <input className="bk-field"
                data-testid="proposal-qty"
                value={qty}
                inputMode="decimal"
                onChange={(e) => setQty(e.target.value)}
              />
            </label>
            <label style={{ flex: '1 1 160px' }}>
              Money at risk
              <input className="bk-field"
                data-testid="proposal-money"
                value={money}
                inputMode="decimal"
                onChange={(e) => setMoney(e.target.value)}
              />
            </label>
          </div>

          <label>
            In your words
            <textarea className="bk-field"
              data-testid="proposal-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>

          {error && (
            <p data-testid="proposal-error" role="alert" className="cd-alarm">
              {error}
            </p>
          )}

          <span style={{ display: 'flex', gap: 16, justifyContent: 'flex-end' }}>
            <button className="bk-link" type="button" onClick={() => setOpen(false)} >
              Cancel
            </button>
            <button className="bk-btn bk-btn--main"
              type="button"
              data-testid="submit-proposal"
              disabled={busy}
              onClick={() => void submit()}
            >
              {busy ? 'Recording…' : 'Record it'}
            </button>
          </span>
        </div>
      )}
    </section>
  )
}

export default ProposalThread
