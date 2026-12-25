/**
 * DeliverySpine — Direction C's information architecture (ADR 0104 D13).
 *
 * The unit of record is the DELIVERY, so the documents on one event are cards
 * in time order — PO → despatch advice / e-İrsaliye → door count → invoice →
 * credit memo — with the state ladder above them. This is the only arrangement
 * whose screen grows the way the schema grows (D7: N documents per delivery),
 * and the only one that can state a line that exists on no document at all.
 *
 * COLLAPSED BY DEFAULT AT TWO OR FEWER DOCUMENTS, ABSENT AT NONE (D13, locked).
 * C's cost is chrome before the verdict; an invoice-only US delivery must open
 * as A's sheet. So the spine renders as one line of text until a person opens
 * it, and a document on no delivery renders nothing at all — `deliveries: []`.
 *
 * A NULL SPINE IS NOT AN EMPTY ONE. `deliveries === null` means the read failed
 * and is rendered as a failure, never as "this document is on no delivery"
 * (ADR 0067).
 */

import { useState } from 'react'
import type { DeliverySpine as Spine } from '../../services/api/canonical'
import {
  EM,
  ROLE_LABELS,
  STATE_LADDER,
  fmtDate,
  fmtMoney,
} from './canonical-format'

export interface DeliverySpineProps {
  /** `null` = the read failed. `[]` = the document is on no delivery. */
  deliveries: Spine[] | null
  failedRead?: string[]
  /** Which document the page is showing, so its card is marked. */
  selectedDocumentId: string
  onOpenDocument?: (documentId: string) => void
}

/** Where the delivery stands; an off-ladder state (ORDERED, LAPSED …) is said beside it by the caller. */
function Ladder({ state }: { state: string }) {
  const reached = STATE_LADDER.indexOf(state as (typeof STATE_LADDER)[number])
  return (
    <ol className="cd-ladder">
      {STATE_LADDER.map((s, i) => (
        <li key={s} data-done={reached >= 0 && i <= reached ? '' : undefined} aria-current={reached === i ? 'step' : undefined}>
          {s}
        </li>
      ))}
    </ol>
  )
}

function Card({
  doc,
  onOpen,
}: {
  doc: Spine['documents'][number]
  onOpen?: (id: string) => void
}) {
  const label = ROLE_LABELS[doc.role] ?? doc.role
  const words = (
    <>
      <span className="bk-main">
        <span className="bk-name">
          {label}
          {doc.isSelected ? ' · shown here' : ''}
        </span>
        <span className="bk-sub">
          {doc.docNumber ?? 'number not read'} · {fmtDate(doc.docDate ?? doc.createdAt)} ·{' '}
          {doc.status?.replace(/_/g, ' ') ?? 'status unrecorded'}
        </span>
      </span>
      <span className="bk-end">
        {doc.total == null ? (
          <span className="bk-sub" title="No money on this document">no money</span>
        ) : (
          <span className="bk-sum">{fmtMoney(doc.total, doc.currency)}</span>
        )}
      </span>
    </>
  )
  return (
    <li data-testid="spine-card" data-selected={doc.isSelected ? 'true' : 'false'}>
      {!doc.isSelected && onOpen ? (
        <button className="bk-row" type="button" title="Open this one" onClick={() => onOpen(doc.documentId)}>
          {words}
        </button>
      ) : (
        <div className="bk-row" data-open={doc.isSelected || undefined} style={{ cursor: 'default' }}>
          {words}
        </div>
      )}
    </li>
  )
}

export function DeliverySpine({
  deliveries,
  failedRead,
  selectedDocumentId,
  onOpenDocument,
}: DeliverySpineProps) {
  // Collapsed by default; opened when the event is big enough to be the story.
  const [openIds, setOpenIds] = useState<string[]>([])

  if (deliveries === null)
    return (
      <section
        data-testid="spine-failed"
        role="alert"
        className="cd-note cd-note--alarm"
      >
        <strong>The delivery could not be read.</strong> This document may well
        sit on one — this screen does not know.{' '}
        {failedRead?.length ? failedRead.join(' ') : ''}
      </section>
    )

  // ADR 0104 D13: absent when the document sits on no delivery. The sheet is
  // then the whole page, which is exactly A's frame.
  if (deliveries.length === 0) return null

  return (
    <section aria-label="The delivery" data-testid="spine" className="cd-spine">
      {deliveries.map((d) => {
        const collapsedByDefault = d.documents.length <= 2
        const open = openIds.includes(d.deliveryId) || !collapsedByDefault
        const offLadder = !STATE_LADDER.includes(
          d.state as (typeof STATE_LADDER)[number],
        )
        return (
          <div
            key={d.deliveryId}
            data-testid="spine-delivery"
            data-open={open ? 'true' : 'false'}
          >
            <h2 className="bk-head">
              One delivery
              <span className="bk-count">
                {d.documents.length} {d.documents.length === 1 ? 'document' : 'documents'} ·{' '}
                {d.deliveredAt ? fmtDate(d.deliveredAt) : 'not yet delivered'}
              </span>
            </h2>
            {d.provenance === 'UNORDERED' && (
              <strong data-testid="unordered-mark" className="cd-alarm" style={{ display: 'block', padding: '0 12px 8px' }}>
                UNORDERED · permanent
              </strong>
            )}
            <div className="cd-stand">
              <Ladder state={d.state} />
              {offLadder && <span>now {d.state}</span>}
              {collapsedByDefault && (
                <button
                  className="bk-link"
                  type="button"
                  aria-expanded={open}
                  onClick={() =>
                    setOpenIds((ids) =>
                      ids.includes(d.deliveryId)
                        ? ids.filter((x) => x !== d.deliveryId)
                        : [...ids, d.deliveryId],
                    )
                  }
                >
                  {open ? 'Hide the delivery' : 'Show the delivery'}
                </button>
              )}
            </div>

            {open && (
              <ul className="bk-list">
                {d.documents.map((doc) => (
                  <Card
                    key={doc.documentId}
                    doc={{
                      ...doc,
                      isSelected: doc.documentId === selectedDocumentId,
                    }}
                    onOpen={onOpenDocument}
                  />
                ))}
              </ul>
            )}
            {!open && (
              <p className="bk-sub" style={{ margin: 0, padding: '0 12px' }}>
                {d.documents
                  .map((doc) => ROLE_LABELS[doc.role] ?? doc.role)
                  .join(' · ') || EM}
              </p>
            )}
          </div>
        )
      })}
    </section>
  )
}

export default DeliverySpine
