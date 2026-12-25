/**
 * One line of the order ledger.
 *
 * Motion contract (MOTIONS.md):
 * - expand/collapse is the `settle` token on grid-template-rows 0fr→1fr, and
 *   the chevron turns on the same token — one curve, one duration, one event
 *   (both in orders.css);
 * - the expanded body shows the working for the total, drawn from the unit the
 *   PRICE is stated in rather than assumed per bottle (ADR 0119) — and the
 *   server's listed total when the two disagree, because a disagreement is
 *   said, never averaged away. A price whose unit is UNSTATED gets no working
 *   at all and the register's refusal instead: the per-bottle convention would
 *   print a case price twelve times over, which is the error this ADR ends;
 * - approving is the ceremony: HoldToApprove completing into the Seal landing
 *   on the stamp spring, wired to the REAL approve mutation. A refusal from
 *   the gateway is stated in place and the die resets — the row never
 *   pretends.
 *
 * Marking delivered is deliberately NOT a ceremony — the house spends its wax
 * on approval only; delivery confirmation is a plain button on `ink`.
 */

import { useState } from 'react';
import { ActButton, HoldToApprove } from '@/components/mudavym';
import { Why } from '@/components/mudavym/Why';
import { useApproveOrder, useMarkOrderDelivered } from '@/hooks/queries/useOrderQueries';
import { alreadyDeliveredRefusal, alreadyDeliveredWords } from '@/services/api/orders';
import * as ordersApi from '@/services/api/orders';
import { EM, fmtDate, fmtMoney } from './format';
import {
  PRICE_UOM_LABEL,
  ROW_FEES_NOT_READ,
  ROW_PRICE_UNIT_NOT_READ,
  ROW_UNSTATED_PRICE_UNIT,
  describeFees,
  describeStatedPrice,
  uomCountWord,
} from './price-unit';
import { STAGE_LABEL, type ApprovalGateRow, type OrderRowVM } from './useOrdersNextData';
import './orders.css';

export interface LedgerRowProps {
  row: OrderRowVM;
  expanded: boolean;
  onToggle: () => void;
  /** Bulk selection — only offered on pending rows, while the page is choosing several. */
  selecting?: boolean;
  selected: boolean;
  onSelectChange: (next: boolean) => void;
  /** True while a bulk run is executing, so per-row dies stay quiet. */
  bulkRunning: boolean;
  /**
   * This house's approval verdict for this row, from
   * `GET /procurement/order-approval-gate`.
   *
   * `undefined` means the gate has not answered — not "unrestricted". The
   * ceremony renders exactly as it did before ADR 0116 in that case, and the
   * gateway still refuses independently, which the row prints.
   */
  approval?: ApprovalGateRow;
  /**
   * Open the responses sheet on this order.
   *
   * The sheet is owned by the PAGE, not by the row: it does a per-order read
   * (`GET /procurement/orders/:id/conversations`) and one mounted instance per
   * row would be one query subscription per row, all but one of them disabled.
   *
   * The control is offered on every live row rather than only on rows known to
   * have an answer, because nothing on this page knows which those are: the
   * list route returns the order header and says nothing about correspondence,
   * and the only house-wide conversation read is capped at 100 rows — so a row
   * hidden on that basis would be a claim of "no answer" the page cannot make.
   * The sheet asks the route built for the question and answers it there, in
   * three distinct states: answers, none, or unreadable.
   */
  onOpenResponses?: () => void;
  /**
   * Open the recurrence sheet for this order. Offered on every row, including
   * one that already repeats — the sheet is where a rule is read, paused and
   * ended as well as set, and it prints its own refusal for an order nobody
   * has approved rather than the row hiding the control and saying nothing.
   */
  onOpenRecurrence?: () => void;
  /**
   * Open this order's receipt — the canonical document — in a right sheet.
   * Offered inside every expanded row: the order carries no document id, and
   * the sheet asks the deliveries that fulfil it and says so when there is none.
   *
   * On a row whose order has been DELIVERED it is also what the bare row click
   * does (OD-152, founder 2026-09-25) — see `rowOpensReceipt`.
   */
  onOpenReceipt?: () => void;
  /** Why the gate could not be read. Said in words above the ceremony. */
  approvalGateError?: string | null;
  /** An approval or a delivery is in flight, or has been answered. */
  onActing?: (on: boolean) => void;
  /** The gateway accepted it. */
  onDone?: (what: 'approved' | 'delivered') => void;
  /** The gateway did not accept it, in the words the row prints. */
  onRefused?: (words: string) => void;
  /** The page is still waiting for this order's answer, whichever mount asked. */
  acting?: boolean;
  /** The last refusal, kept by the page across a remount. */
  refusal?: string | null;
}

/** What stands under the amount: what this order waits for, or when it last moved. */
function standing(row: OrderRowVM, held: ApprovalGateRow | null): { text: string; held?: boolean } {
  if (held) return { text: held.requiredRole === 'owner' ? 'Needs an owner' : 'Needs a manager', held: true };
  if (row.stage === 'cancelled') return { text: 'Cancelled' };
  if (row.stage === 'pending') return { text: fmtDate(row.requestedAt) };
  if (row.stage === 'delivered') return { text: fmtDate(row.deliveredAt) };
  if (row.expectedArrival) {
    // A bare day read as midnight here, not in UTC: a house west of it would see the day before.
    const day = fmtDate(`${row.expectedArrival.date}T00:00:00`);
    return row.expectedArrival.state === 'date_passed'
      ? { text: `Was expected ${day}`, held: true }
      : { text: `Expected ${day}` };
  }
  return { text: STAGE_LABEL[row.stage] };
}

/**
 * Does the bare row click open this order's receipt, rather than expand the row?
 *
 * OD-152, founder 2026-09-25: "depends on state" — the click opens the receipt
 * sheet when a receipt exists, and expands the row while the order is still
 * being worked (the approve hold and "Mark delivered" live in the expansion).
 *
 * "A receipt exists" is read from what the row ALREADY carries, and the row
 * carries no document: `OrderResponseDto` (procurement.dto.ts) has no document
 * id and no delivery id, and a receipt is found only by asking the deliveries
 * that fulfil the order (`deliveriesApi.receiptForOrder`). What the row does
 * carry is its stage, and `delivered` (delivered / partially_received /
 * verified / completed) is the only stage at which goods — and therefore the
 * paper that came with them — have been booked against the order. So the rule
 * is the stage, and the sheet keeps its three states: a document, "No receipt
 * has been attached to this order yet", or a read that failed. A delivered order
 * with no document opens a sheet that says so — that is the honest answer to
 * the click, not a reason to guess per row with one delivery read each.
 *
 * Every other stage expands: pending (the approve hold), approved, ordered
 * ("Mark delivered"), cancelled. "Open the receipt" stays inside the expansion
 * for all of them, because an invoice can arrive before the goods do.
 */
export function rowOpensReceipt(row: Pick<OrderRowVM, 'stage'>): boolean {
  return row.stage === 'delivered';
}

export function LedgerRow({
  row,
  expanded,
  onToggle,
  selecting = true,
  selected,
  onSelectChange,
  bulkRunning,
  approval,
  onOpenResponses,
  onOpenRecurrence,
  onOpenReceipt,
  approvalGateError,
  onActing,
  onDone,
  onRefused,
  acting = false,
  refusal = null,
}: LedgerRowProps) {
  const approve = useApproveOrder();
  const deliver = useMarkOrderDelivered();
  // Bumped after a refused approval so the die (HoldToApprove) remounts armed.
  const [attempt, setAttempt] = useState(0);
  const [approveError, setApproveError] = useState<string | null>(null);
  // A row draws its working once it has been opened, not before: fifty shut rows are fifty dies nobody asked for.
  const [opened, setOpened] = useState(expanded);
  if (expanded && !opened) setOpened(true);
  const [deliverError, setDeliverError] = useState<string | null>(null);

  const isPendingStage = row.stage === 'pending' && !row.recurring;
  // The row click opens the receipt only when there is a sheet to open it in.
  const clickOpensReceipt = !!onOpenReceipt && rowOpensReceipt(row);
  // A verdict the gate actually gave. `undefined` is "not answered", which must
  // never disable the ceremony — the page is a courtesy, the gateway is the gate.
  const heldForApproval = approval ? !approval.mayApprove : false;
  const disagreement =
    row.listedTotal !== null &&
    row.computedTotal !== null &&
    Math.abs(row.listedTotal - row.computedTotal) > 0.005;

  /**
   * Mint the proof, at the moment the hold BEGINS (founder, 2026-09-04).
   *
   * Not at the moment of approval: a token this request fetched for itself is
   * the assertion `HoldToApprove`'s `onChallenge` exists to replace. A mint that
   * fails leaves `HoldToApprove` in its "the seal could not be issued — nothing
   * sent" state and never calls `onApprove`, so a refused seal cannot become a
   * silent approval on the way through the UI.
   */
  const onChallenge = () => ordersApi.mintOrderSeal(row.id);

  // Awaited, not per-call `mutate` callbacks: those are dropped once this row
  // unmounts, and choosing another stage unmounts it mid-answer.
  const onApprove = async (challenge?: string | null) => {
    setApproveError(null);
    onActing?.(true);
    try {
      await approve.mutateAsync({ orderId: row.id, challenge });
      onDone?.('approved');
    } catch (err) {
      // Since ADR 0116 a refusal's `message` IS the explanation — which rule
      // fired, what the number was, who may sign (`services/api/orders.ts`
      // promotes the 403 body onto it). Wrapping that in "The gateway refused
      // (…)" would bury a sentence written to be read. A 403 is printed
      // verbatim; anything else keeps the old framing, because a network
      // error's message is not an explanation of anything.
      const status = (err as { response?: { status?: number } })?.response?.status;
      const msg = (err as { message?: string })?.message ?? 'request failed';
      const words = status === 403 ? msg : `The gateway refused (${msg}) — still pending, nothing approved.`;
      setApproveError(words);
      onRefused?.(words);
      setAttempt((a) => a + 1);
      throw err;
    } finally {
      onActing?.(false);
    }
  };

  const onDeliver = async () => {
    setDeliverError(null);
    onActing?.(true);
    try {
      await deliver.mutateAsync({ orderId: row.id });
      onDone?.('delivered');
    } catch (err) {
      // An order already delivered is not a refused request, and this desk
      // stops calling it one (founder, 2026-09-05, batch 46): a 409 carries
      // the earlier delivery, so the row shows who booked it in and when
      // rather than "the gateway refused". Nothing retries — repeating a
      // well-formed request cannot change the order's state.
      const already = alreadyDeliveredRefusal(err);
      const words = already
        ? alreadyDeliveredWords(already)
        : `Not recorded — the gateway refused (${(err as { message?: string })?.message ?? 'request failed'}).`;
      setDeliverError(words);
      onRefused?.(words);
    } finally {
      onActing?.(false);
    }
  };

  const money = (v: number | null) => fmtMoney(v, row.currency);
  const under = standing(row, isPendingStage && heldForApproval && approval ? approval : null);
  const worked = row.agreement?.ok ? row.agreement : null;
  const fees = describeFees(row.fees.fees, row.currency);

  const later = (
    <>
      {onOpenReceipt && (
        <button type="button" data-testid="open-receipt" onClick={onOpenReceipt} className="od-btn">
          Open the receipt
        </button>
      )}
      {onOpenRecurrence && (
        <button type="button" data-testid="open-recurrence" onClick={onOpenRecurrence} className="od-btn">
          {row.recurring ? 'The repeating rule' : 'Make this repeat'}
        </button>
      )}
    </>
  );

  return (
    <div className="od-row" data-open={expanded}>
      <div className="od-row__line">
        {isPendingStage && selecting && (
          <label className="od-row__tick">
            <input
              type="checkbox"
              aria-label={`Select ${row.wineName ?? 'order'} for bulk approval`}
              checked={selected}
              onChange={(e) => onSelectChange(e.target.checked)}
            />
          </label>
        )}
        {/*
          The row click, by state (OD-152). One native button either way, so
          Enter, Space and a screen reader get exactly what the pointer gets:
          on a delivered row it opens a dialog (aria-haspopup, and its name
          ends "open the receipt"), and it carries no aria-expanded because it
          expands nothing; on every other row it is the disclosure it was.
        */}
        <button
          type="button"
          onClick={clickOpensReceipt ? onOpenReceipt : onToggle}
          aria-expanded={clickOpensReceipt ? undefined : expanded}
          aria-haspopup={clickOpensReceipt ? 'dialog' : undefined}
          data-testid="row-click"
          data-row-click={clickOpensReceipt ? 'receipt' : 'expand'}
          className="od-row__btn"
        >
          <span className="od-row__who">
            <span className="od-row__name">{row.wineName ?? EM}</span>
            <span className="od-row__meta">
              {row.providerName ?? EM}
              {/* Rendered whenever the reading produced words, which includes a
                  rule this build cannot read: `row.recurring` alone would hide it. */}
              {row.recurrenceLabel ? ` · ${row.recurrenceLabel}` : ''}
              {row.recurrence.parentOrderId && row.recurrence.occurrenceOn
                ? ` · one occurrence of a recurring order`
                : ''}
            </span>
          </span>
          <span className="od-row__sum">
            <b>{money(row.total)}</b>
            <small data-held={under.held || undefined}>{under.text}</small>
          </span>
          {clickOpensReceipt ? (
            <span className="sr-only"> — open the receipt</span>
          ) : (
            <span aria-hidden className="od-row__chev" data-open={expanded} />
          )}
        </button>
        {/*
          A delivered row still has its working, its answers and its repeating
          rule, so the chevron becomes its own disclosure button beside the row
          — the only way into the expansion once the row click opens a sheet.
        */}
        {clickOpensReceipt && (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-label={`${expanded ? 'Hide' : 'Show'} the working for ${row.wineName ?? 'this order'}`}
            data-testid="row-disclose"
            className="od-row__more"
          >
            <span aria-hidden className="od-row__chev" data-open={expanded} />
          </button>
        )}
      </div>

      {/* A shut row is `inert`, so what the click shows is exactly what the
          keyboard reaches (OD-152). React 18 has no `inert` prop, so the
          attribute is spread as a string. */}
      <div data-testid="row-body" className="od-fold" data-open={expanded} {...(expanded ? {} : { inert: '' })}>
        <div>
          {opened && <div className="od-row__body">
            {isPendingStage && (
              <div className="od-act">
                {heldForApproval && (
                  <span>Waiting on {approval?.requiredRole === 'owner' ? 'an owner' : 'a manager'}</span>
                )}
                {heldForApproval && approval?.sentence && <p role="status">{approval.sentence}</p>}
                {/* DISABLED, never hidden: a control that is visibly shut with
                    the rule beside it teaches who to ask. */}
                <HoldToApprove
                  key={`die-${row.id}-${attempt}`}
                  label={`Hold to approve · ${money(row.total)}`}
                  approvedLabel="Approved"
                  disabled={bulkRunning || acting || approve.isPending || heldForApproval}
                  onApprove={onApprove}
                  onChallenge={onChallenge}
                />
                {(approveError ?? refusal) && <p role="alert" className="od-said-line">{approveError ?? refusal}</p>}
                {approvalGateError && (
                  <p role="status" className="od-said-line">
                    This house&rsquo;s approval rules could not be read ({approvalGateError}), so
                    nothing here says whether you may seal this. The gateway still decides, and will say so if it
                    refuses.
                  </p>
                )}
                {approval && approval.untestable.length > 0 && (
                  <Why
                    label={approval.untestable.length === 1 ? 'One rule not checked' : `${approval.untestable.length} rules not checked`}
                  >
                    {approval.untestable.length === 1 ? 'One rule' : `${approval.untestable.length} rules`} could not be
                    tested on this order ({approval.untestable.join(', ')}), so{' '}
                    {approval.untestable.length === 1 ? 'it' : 'they'} did not fire. An unknown is not a finding.
                  </Why>
                )}
              </div>
            )}
            {row.expectedArrival && <p data-testid="expected-arrival">{row.expectedArrival.sentence}</p>}
            {row.stage === 'ordered' && (
              <div className="od-act">
                <span>At the door?</span>
                <ActButton
                  tone="none"
                  state={acting || deliver.isPending ? 'busy' : deliverError ? 'failed' : 'idle'}
                  failedLabel="Not recorded"
                  onClick={() => void onDeliver()}
                  className="od-btn"
                  data-main
                >
                  Mark delivered
                </ActButton>
                {(deliverError ?? refusal) && <p role="alert" className="od-said-line">{deliverError ?? refusal}</p>}
              </div>
            )}
            {row.stage === 'approved' && acting && <p role="status">Waiting for the gateway&rsquo;s answer…</p>}
            {row.stage === 'approved' && !acting && (
              <p>
                Approved {fmtDate(row.approvedAt)}. The house places it with {row.providerName ?? 'the vendor'}.
              </p>
            )}

            <dl className="od-facts">
              <div>
                <dt>Ordered</dt>
                <dd>
                  {row.quantity ?? EM} {row.unitType ? uomCountWord(row.quantity, row.unitType) : ''}
                </dd>
              </div>
              {/* `describeStatedPrice` is what `AgreementSheet` prints at the
                  moment of saving, so the row and the sheet cannot describe one
                  agreement two ways (ADR 0119). */}
              <div data-testid="agreed-price">
                <dt>Agreed price</dt>
                <dd>{describeStatedPrice(row.unitPrice, row.priceUnit.stated, row.currency) ?? EM}</dd>
              </div>
              {/* With a working the fees are already inside it; without one,
                  a deposit would be invisible on a row a manager approves from. */}
              {row.fees.read && !worked && fees && (
                <div data-testid="row-fees">
                  <dt>Outside the price</dt>
                  <dd>{fees}</dd>
                </div>
              )}
            </dl>
            {row.notes && <p>{row.notes}</p>}
            {row.currency === null && row.total !== null && (
              <p className="od-warn">No currency is recorded on this order.</p>
            )}
            {row.stage === 'cancelled' && <p>Cancelled. Kept in the book, off the figures.</p>}

            {row.agreement && !row.agreement.ok && (
              <p data-testid="row-uncountable" className="od-said-line">{row.agreement.message}</p>
            )}
            {disagreement && (
              <p className="od-said-line">
                {money(row.listedTotal)} will be spent; the working gives {money(row.computedTotal)}.
              </p>
            )}
            <div className="od-whys">
            {!row.priceUnit.read ? (
              <Why label="The price’s unit was not read">
                <p data-testid="price-unit-unread">{ROW_PRICE_UNIT_NOT_READ}</p>
              </Why>
            ) : row.priceUnit.stated === null ? (
              <div className="od-flag">
                <Why label="No unit on this price">
                  <p data-testid="price-unit-unstated">{ROW_UNSTATED_PRICE_UNIT}</p>
                </Why>
              </div>
            ) : null}
            <Why label="The rest of this order">
              <dl className="od-facts">
                <div>
                  <dt>Order no.</dt>
                  <dd>{row.orderNumber ?? row.id.slice(0, 8)}</dd>
                </div>
                <div>
                  <dt>Asked</dt>
                  <dd>{fmtDate(row.requestedAt)}</dd>
                </div>
                {row.approvedAt && (
                  <div>
                    <dt>Approved</dt>
                    <dd>{fmtDate(row.approvedAt)}</dd>
                  </div>
                )}
                {row.deliveredAt && (
                  <div>
                    <dt>Delivered</dt>
                    <dd>{fmtDate(row.deliveredAt)}</dd>
                  </div>
                )}
              </dl>
            {!(row.agreement && !row.agreement.ok) && (
              <div className="od-next">
                {worked ? (
                  <p className="od-num">
                    <span data-testid="row-working">{worked.working}</span> = <b>{money(worked.total)}</b>
                  </p>
                ) : (
                  /* An UNSTATED unit yields no working: totalling $420 per case
                     as $420 per bottle prints a figure twelve times the truth
                     beside the right one (ADR 0119). */
                  <p data-testid="row-no-working">
                    {row.quantity !== null ? row.quantity : EM}{' '}
                    {row.unitType ? uomCountWord(row.quantity, row.unitType) : 'ordered'} —{' '}
                    {!row.priceUnit.read
                      ? 'no working can be shown, because this view never read the unit the price is in. The figure above is the ledger’s own.'
                      : row.priceUnit.stated === null
                        ? `no working can be shown, because nothing says what unit ${
                            row.unitPrice === null ? 'the price' : money(row.unitPrice)
                          } is in. The figure above is the ledger’s own.`
                        : 'the working needs the order’s pack size, which this row does not carry, so the figure above is the ledger’s own and not one worked out here.'}
                  </p>
                )}
                {row.priceUnit.stated && row.unitType !== null && row.priceUnit.stated.priceUom !== row.unitType && (
                  <p data-testid="units-differ">
                    Counted in {row.unitType}s, priced {PRICE_UOM_LABEL[row.priceUnit.stated.priceUom]} — that is
                    ordinary.
                  </p>
                )}
              </div>
            )}
            {row.stage === 'pending' && <div className="od-acts od-next">{later}</div>}
            </Why>
            {!row.fees.read && (
              <Why label="Deposits and freight were not read">
                <p data-testid="fees-unread">{ROW_FEES_NOT_READ}</p>
              </Why>
            )}
            </div>

            <div className="od-acts">
              {onOpenResponses && (
                <button type="button" data-testid="open-responses" onClick={onOpenResponses} className="od-btn">
                  Vendor&rsquo;s answers
                </button>
              )}
              {/* A receipt and a repeat are a later day's questions: on an order
                  still to approve they wait in the fold above. */}
              {row.stage !== 'pending' && later}
            </div>
          </div>}
        </div>
      </div>
    </div>
  );
}

export default LedgerRow;
