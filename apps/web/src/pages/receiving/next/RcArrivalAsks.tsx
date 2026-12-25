/**
 * "Did it arrive?" for orders past their expected date (ADR 0207, round 3).
 *
 * An order past its date is ASKED about before it counts against its vendor.
 * Three answers: receive it (the door), not yet (counted late from its own
 * window), or cancel (the sealed cancellation, `never_arrived`). Thirty days
 * on it moves to Incomplete orders under Documents & Reports.
 *
 * Folded to one line on arrival; the page's status carries the count. A failed
 * read is said in the gateway's words, never as an empty list.
 */

import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { Collapse } from '@/components/mudavym/Collapse';
import { useReflow } from '@/lib/mudavym/pageMotion';
import { SealedRejectDie } from '@/components/orders/SealedRejectDie';
import { PressAct } from './PressAct';
import { fmtDate } from './rc-format';
import { useAnswerNotYet, useArrivalAsks } from './useArrivalAsks';
import type { ArrivalAsk } from './useArrivalAsks';

function message(e: unknown, fallback: string): string {
  const m = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
  return typeof m === 'string' && m.trim() ? m : fallback;
}

/** A date with no time is a calendar day: read as UTC it prints the day before, west of Greenwich. */
const localDay = (d: string | null) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T00:00:00` : d);

function Ask({ a }: { a: ArrivalAsk }) {
  const notYet = useAnswerNotYet();
  const name = a.orderNumber ?? 'This order';
  const receive = a.choices.find((c) => c.key === 'receive');
  const canSayNotYet = a.choices.some((c) => c.key === 'not_yet');
  // ADR 0207 round 4 — "It never arrived — cancel", in place, replacing the
  // link to Orders (the rebuilt page had no act for a CONFIRMED/IN_TRANSIT
  // order at all). reasonCode is locked: this ask exists only for an order
  // already past its deadline, so never_arrived is always the true category.
  const [cancelling, setCancelling] = useState(false);
  const [cancelledNote, setCancelledNote] = useState<string | null>(null);
  return (
    <li data-testid="arrival-ask" data-key={a.orderId} className="rcv-item" style={{ padding: 16 }}>
      <h3>
        {name}
        {a.providerName ? ` · ${a.providerName}` : ''}
      </h3>
      <p style={{ marginTop: 4 }}>
        {a.daysPast} {a.daysPast === 1 ? 'day' : 'days'} late · due {fmtDate(localDay(a.expectedDate))}
      </p>
      <p className="rcv__cap" style={{ marginTop: 4 }}>
        {a.standing === 'unconfirmed'
          ? 'Not counted against the vendor yet.'
          : `Someone said not yet on ${fmtDate(a.answeredAt)}: it counts as late.`}
      </p>
      <div className="rcv-acts" style={{ marginTop: 12 }}>
        {receive && 'route' in receive && (
          <Link to={receive.route} className="rcv-btn">
            Receive it
          </Link>
        )}
        {canSayNotYet && (
          <PressAct className="rcv-btn" doneLabel="Noted" onAct={() => notYet.mutateAsync(a.orderId)}>
            Not yet
          </PressAct>
        )}
        {!cancelling && (
          <button type="button" className="rcv-btn rcv-btn--quiet" onClick={() => setCancelling(true)}>
            Never came: cancel
          </button>
        )}
      </div>
      {notYet.isError && (
        <p role="alert" style={{ marginTop: 8, color: 'var(--alarm)' }}>
          {message(notYet.error, 'The answer could not be recorded. Nothing was changed.')}
        </p>
      )}
      <Collapse open={cancelling} unmountWhenClosed>
        <div style={{ paddingTop: 12 }}>
          <SealedRejectDie
            orderId={a.orderId}
            reasonCode="never_arrived"
            label="Hold to cancel"
            totalCost={a.totalCost}
            currency={a.currency}
            onRejected={() => setCancelling(false)}
            onCreditClaimOpened={(r) =>
              setCancelledNote(
                r.ok
                  ? r.result.alreadyOpen
                    ? 'A claim for this order was already open. Nothing was opened twice.'
                    : `A credit claim for this order was opened, chasing the vendor for ${r.result.claim.claimedAmount}${r.result.claim.currency ? ` ${r.result.claim.currency}` : ''}.`
                  : r.message,
              )
            }
          />
        </div>
      </Collapse>
      {cancelledNote && (
        <p role="status" style={{ marginTop: 8 }}>
          {cancelledNote}
        </p>
      )}
    </li>
  );
}

export function RcArrivalAsks({ enabled }: { enabled: boolean }) {
  const q = useArrivalAsks(enabled);
  const [open, setOpen] = useState(false);
  const id = useId();
  const asks = q.data?.asks ?? [];
  const reflow = useReflow<HTMLUListElement>(asks.map((a) => a.orderId).join('|'));
  if (!enabled) return null;
  const worst = asks.reduce((n, a) => Math.max(n, a.daysPast), 0);
  return (
    <section data-testid="arrival-asks" aria-label="Orders past their date">
      {q.isError ? (
        <div role="alert" className="rcv-note rcv-note--warn">
          <div className="rcv-failed">
            <p>
              <strong>Late orders could not be read</strong>
              <span>{message(q.error, 'No reason was given.')} So this list is unknown, not empty.</span>
            </p>
            <PressAct
              className="rcv-btn"
              aria-label="Read the late orders again"
              doneLabel="Read"
              onAct={() => q.refetch({ throwOnError: true })}
            >
              Try again
            </PressAct>
          </div>
        </div>
      ) : !q.data ? (
        <p aria-busy="true" className="rcv__cap">
          Reading the orders past their date…
        </p>
      ) : !q.data.forYou ? (
        <p className="rcv__cap">{q.data.sentence}</p>
      ) : asks.length === 0 ? (
        <p data-testid="arrival-asks-empty" className="rcv__cap">
          No order is late. After 30 days, find it in{' '}
          <span>Incomplete orders under Documents &amp; Reports</span>.
        </p>
      ) : (
        <div className="rcv-list">
          <button type="button" className="rcv-row" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
            <span>
              <span className="rcv-strong">Did {asks.length === 1 ? 'it' : 'they'} arrive?</span>
              <span>
                {asks.length} {asks.length === 1 ? 'order' : 'orders'} late
              </span>
            </span>
            <span className="rcv__num" style={{ color: 'var(--warn, var(--ink-2))', fontWeight: 600 }}>
              {worst} {worst === 1 ? 'day' : 'days'}
            </span>
            <span className="rcv-row__turn" aria-hidden="true" />
          </button>
          <div id={id}>
            <Collapse open={open}>
              <ul ref={reflow} style={{ borderTop: '1px solid var(--paper-2)' }}>
                {asks.map((a) => (
                  <Ask key={a.orderId} a={a} />
                ))}
              </ul>
            </Collapse>
          </div>
        </div>
      )}
    </section>
  );
}

export default RcArrivalAsks;
