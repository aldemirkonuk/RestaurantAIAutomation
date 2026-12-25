/**
 * The responses sheet — the vendors' answers to one order, with the three acts
 * the rebuilt page did not have.
 *
 * =============================================================================
 * WHAT THIS REPLACES, AND WHY IT IS A SHEET RATHER THAN A REVIVED MODAL
 * =============================================================================
 * `components/orders/OrderApprovalModal.tsx` reviewed one vendor answer at a
 * time — vendor, quantity, agreed price, delivery estimate, the AI negotiation
 * summary — behind Confirm / Cancel / Edit order / Ask for more, with
 * Next/Previous across several answers. It had been unreachable since
 * `6778690b` (2026-07-05) and, measured on this tree, could not be reached even
 * in principle: `setAllProviderResponses` and `setOrderApprovalData` are called
 * ONLY from inside the modal's own handlers (`pages/Orders.tsx:3367, :3404,
 * :3449`), so `orderApprovalData` was permanently null and its render guard
 * permanently false.
 *
 * Three of its acts existed nowhere on the rebuilt page (orders.md §13.13):
 * rejecting an order, stepping through several answers, and reading the
 * negotiation summary — the `DraftRail` shows the raw thread, not the rolling
 * sentence. The founder's call of 2026-09-05 was to rebuild all three HERE, as
 * a responses sheet, and then delete the modal. This file is that sheet.
 *
 * Its other two buttons are not recreated and are not missing: Edit order ran
 * `openCreateOrderFlow()` on an empty form, and Ask for more `alert`ed and then
 * `setTimeout`'d a fabricated follow-up into the summary — a sentence no vendor
 * and no engine ever wrote. Recreating that would be inventing evidence.
 *
 * =============================================================================
 * THE SHAPE (ADR 0112)
 * =============================================================================
 * A right `Sheet`, not a `Panel`. ADR 0112 assigns the shape by what the
 * overlay is FOR: a Sheet is one object's detail, a Panel is an ask. This is
 * one order's correspondence — a record you read through — and the two acts at
 * the bottom are what you do having read it. `wide` because a summary and a
 * vendor's own paragraph are prose, and prose judged at 46 characters a line is
 * prose nobody can judge.
 *
 * =============================================================================
 * HONESTY (ADR 0020 / 0051 / 0083)
 * =============================================================================
 *  * The summary is the stored string or `NO_SUMMARY_WRITTEN` — never blank,
 *    and never assembled out of the order's own numbers.
 *  * A failed read says so (`responsesUnreadable`) and is never rendered as
 *    "no answers": supabase-js resolves `{ data, error }` rather than throwing,
 *    so an unread list and an empty one look identical unless one is forced to
 *    prove itself.
 *  * The agreed price is printed through `describeStatedPrice` — the same
 *    function the ledger row and the composer use — so one agreement cannot be
 *    described three ways. Where the pair is unstated or unread, the row's own
 *    refusal sentences are reused verbatim.
 *  * Confirm is the SAME sealed approve as the ledger row: `mintOrderSeal` at
 *    the moment the hold begins, the token carried back on the write. Reject is
 *    now the mirror of it (ADR 0125, 2026-09-05): `mintOrderCancelSeal` at the
 *    moment its hold begins, act `cancel`, the token carried back on the DELETE.
 *    The note that used to sit here saying the rejection recorded a decision
 *    rather than proving one is retired — it was true, and it is not any more.
 */

import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { HoldToApprove, Sheet, SkeletonRows } from '@/components/mudavym';
import { Collapse } from '@/components/mudavym/Collapse';
import { Why } from '@/components/mudavym/Why';
import { useApproveOrder, useCancelOrder } from '@/hooks/queries/useOrderQueries';
import { useDealProposal, useOrderConversations } from '@/hooks/queries/useDraftEmailQueries';
import * as ordersApi from '@/services/api/orders';
import { EM, fmtDate, fmtMoney } from './format';
import {
  ROW_PRICE_UNIT_NOT_READ,
  ROW_UNSTATED_PRICE_UNIT,
  describeStatedPrice,
} from './price-unit';
import {
  NO_ANSWER_YET,
  NO_DELIVERY_ESTIMATE,
  NO_SUMMARY_WRITTEN,
  REJECT_NEEDS_A_REASON,
  VENDOR_DECLINED_NOTE,
  describeOrderedQuantity,
  isDecline,
  readVendorResponses,
  reasonIsGiven,
  responsesUnreadable,
  stepLabel,
  summaryProvenance,
} from './responses';
import type { ApprovalGateRow, OrderRowVM } from './useOrdersNextData';
import './orders.css';

/**
 * What a rejection's hold proves — measured, and said.
 *
 * RETIRED AND REPLACED (ADR 0125, 2026-09-05). This constant used to read "the
 * cancel route redeems no seal, so this records a decision rather than proving
 * one", and the fork it named — sealing DELETE would refuse the legacy desk's
 * only Reject control — was put to the founder, who chose neither branch:
 * research the whole thing and build the shape that scales. The shape is that
 * an order changes state through a checked, sealed transition, and the legacy
 * desk got the hold in the same pass (`components/orders/SealedRejectDie.tsx`),
 * so nothing is left lying to keep it working.
 *
 * The sentence stays because the property is worth stating rather than implying
 * from the wax — and because it now names the thing that makes a cancellation
 * different from an approval: it is refused outright once the wine has arrived.
 */
export const REJECT_SEAL_NOTE =
  'The hold mints a one-time seal for this order, spent exactly once on the ' +
  'cancellation — the same proof an approval carries, for a different act. The ' +
  'reason is written to the order, and an order whose delivery has already arrived ' +
  'cannot be cancelled at all.';

function Field({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export interface ResponsesSheetProps {
  open: boolean;
  onClose: () => void;
  row: OrderRowVM;
  /** This house's verdict on sealing THIS order. `undefined` = not answered. */
  approval?: ApprovalGateRow;
  approvalGateError?: string | null;
}

export function ResponsesSheet({
  open,
  onClose,
  row,
  approval,
  approvalGateError,
}: ResponsesSheetProps) {
  const orderId = open ? row.id : null;
  const convos = useOrderConversations(orderId);
  // The delivery estimate is not a per-message column; it is on the latest
  // unresolved deal proposal, which names the answer it was drawn from.
  const proposal = useDealProposal(orderId, open);

  const approve = useApproveOrder();
  const cancel = useCancelOrder();

  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [rejectAttempt, setRejectAttempt] = useState(0);
  const [reason, setReason] = useState('');
  const [reasonTouched, setReasonTouched] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [approveError, setApproveError] = useState<string | null>(null);
  const [rejectError, setRejectError] = useState<string | null>(null);
  /**
   * ADR 0207 round 4. Preselected `vendor_cannot_supply` when the answer being
   * rejected is one of `DECLINE_INTENTS` (the vendor itself said no); the
   * person can change it — a rejection here is not always the vendor's fault
   * (a bad price, a misread answer), and the category is what the vendor
   * scorecard reads, so it must be the truth of THIS order, not a guess from
   * the last answer read.
   */
  const [reasonCode, setReasonCode] = useState<
    'never_arrived' | 'vendor_cannot_supply' | 'house_decision'
  >('house_decision');

  const responses = useMemo(() => readVendorResponses(convos.data), [convos.data]);

  // A fresh order means a fresh reading position — and a reason typed about one
  // order must never be carried onto another.
  useEffect(() => {
    if (!open) return;
    setIndex(0);
    setReason('');
    setReasonTouched(false);
    setRejecting(false);
    setApproveError(null);
    setRejectError(null);
    setReasonCode('house_decision');
  }, [open, row.id]);

  // The list can shrink under us (a refetch on the 15s interval). Clamping here
  // rather than at render keeps the step label and the shown answer in step.
  useEffect(() => {
    setIndex((i) => (responses.length === 0 ? 0 : Math.min(i, responses.length - 1)));
  }, [responses.length]);

  const current = responses[index] ?? null;
  const total = responses.length;

  // ADR 0207 round 4: preselect vendor_cannot_supply when the answer being
  // read is one of DECLINE_INTENTS — the vendor itself said no. Re-runs each
  // time the stepped-to answer changes, so stepping to a different answer
  // re-derives the suggestion rather than carrying one from a prior answer.
  useEffect(() => {
    setReasonCode(isDecline(current?.intent) ? 'vendor_cannot_supply' : 'house_decision');
  }, [current?.intent]);

  /**
   * Left and right step. Deliberately NOT bound while the caret is in the
   * reason box: arrow keys are how a person edits a sentence, and stealing them
   * there would move the sheet under someone mid-word.
   */
  const onKeyDown = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    const tag = t?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || t?.isContentEditable) return;
    if (total < 2) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setIndex((i) => Math.min(total - 1, i + 1));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setIndex(total - 1);
    }
  };

  const readError = convos.isError
    ? ((convos.error as { message?: string } | null)?.message ?? 'request failed')
    : null;

  const isPending = row.stage === 'pending' && !row.recurring;
  const heldForApproval = approval ? !approval.mayApprove : false;

  const onChallenge = () => ordersApi.mintOrderSeal(row.id);

  // Awaited, so the hold reads "Confirmed" only once the gateway has said so.
  const onApprove = async (challenge?: string | null) => {
    setApproveError(null);
    try {
      await approve.mutateAsync({ orderId: row.id, challenge });
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      const msg = (err as { message?: string })?.message ?? 'request failed';
      setApproveError(
        status === 403 ? msg : `The gateway refused (${msg}) — still pending, nothing approved.`,
      );
      setAttempt((a) => a + 1);
      throw err;
    }
    onClose();
  };

  /**
   * Mint the cancellation seal, at the moment the reject hold BEGINS.
   *
   * Separate from `onChallenge` above because the ACT is different: a token
   * minted for `approve` is refused here by the gateway with "That seal was
   * issued for a different act on this order", and the mirror holds. Resolving
   * null stops the hold, which is how a refused mint cannot become a silent
   * cancellation on the way through the UI.
   *
   * A missing reason resolves null too. The gateway refuses a blank one with a
   * 400 in words, but making a person discover that from a failed request would
   * be a control lying about its own preconditions.
   */
  const onRejectChallenge = async (): Promise<string | null> => {
    if (!reasonIsGiven(reason)) {
      setReasonTouched(true);
      setRejectError(null);
      return null;
    }
    setRejectError(null);
    try {
      return await ordersApi.mintOrderCancelSeal(row.id);
    } catch (err) {
      // Where "the wine is already on the shelf" (422) and "this order is
      // already cancelled" (422) arrive — at the START of the hold.
      const status = (err as { response?: { status?: number } })?.response?.status;
      const msg = (err as { message?: string })?.message ?? 'request failed';
      setRejectError(
        status === 403 || status === 422
          ? msg
          : `The seal could not be issued (${msg}) — nothing was cancelled.`,
      );
      setRejectAttempt((a) => a + 1);
      return null;
    }
  };

  const onReject = async (challenge?: string | null) => {
    if (!reasonIsGiven(reason)) {
      setReasonTouched(true);
      setRejectError(null);
      setRejectAttempt((a) => a + 1);
      return;
    }
    setRejectError(null);
    try {
      await cancel.mutateAsync({ orderId: row.id, reasonCode, reason: reason.trim(), challenge });
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      const msg = (err as { message?: string })?.message ?? 'request failed';
      // 400 (no reason), 403 (the seal) and 422 (the state) are whole
      // sentences written to be read; wrapping them buries them.
      setRejectError(
        status === 400 || status === 403 || status === 422
          ? msg
          : `The gateway refused (${msg}) — nothing was rejected, and no reason was written.`,
      );
      setRejectAttempt((a) => a + 1);
      throw err;
    }
    onClose();
  };

  const priceLine = describeStatedPrice(row.unitPrice, row.priceUnit.stated, row.currency);
  const orderedLine = describeOrderedQuantity({
    quantity: row.quantity,
    unitType: row.unitType,
    bottlesTotal: row.bottlesTotal,
  });

  /** The estimate belongs to ONE answer — the one the proposal was drawn from. */
  const deliveryFor = (responseId: string): string | null => {
    const p = proposal.data;
    if (!p || p.conversationId !== responseId) return null;
    const v = typeof p.deliveryEstimate === 'string' ? p.deliveryEstimate.trim() : '';
    return v === '' ? null : v;
  };

  const words = current?.body ? (
    <p data-testid="response-body" className="od-answer__words">
      {current.body}
    </p>
  ) : (
    <p data-testid="response-no-body">
      This answer was recorded with no body at all — the row exists, the text does not.
    </p>
  );
  const reasonMissing = reasonTouched && !reasonIsGiven(reason);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      wide
      label={`Vendor answers for ${row.wineName ?? 'this order'}`}
      title={row.wineName ?? 'This order'}
      // "Leave it open" means "leave the decision open" — true only while
      // there is one to make. On an approved or delivered order it read as a
      // control that would not close the sheet (ORD-W13).
      closeLabel={isPending ? 'Leave it open' : 'Close'}
      footer={
        isPending ? (
          <div className="od-decide" data-testid="responses-acts">
            {/* ── confirm: the same sealed approve as the ledger row ───── */}
            {heldForApproval && (
              <p role="status">
                <b>Waiting on {approval?.requiredRole === 'owner' ? 'an owner' : 'a manager'}.</b>{' '}
                {approval?.sentence}
              </p>
            )}
            {!rejecting && (
              <HoldToApprove
                key={`confirm-${row.id}-${attempt}`}
                label={`Hold to confirm · ${fmtMoney(row.total, row.currency)}`}
                approvedLabel="Confirmed"
                disabled={approve.isPending || cancel.isPending || heldForApproval}
                onApprove={onApprove}
                onChallenge={onChallenge}
              />
            )}
            {approvalGateError && (
              <p role="status" className="od-said-line">
                This house&rsquo;s approval rules could not be read ({approvalGateError}), so
                nothing here says whether you may seal this. The gateway still decides.
              </p>
            )}
            {approveError && (
              <p role="alert" data-testid="confirm-error" className="od-said-line">
                {approveError}
              </p>
            )}

            {/* ── reject: a reason in words, then the same gesture ──────── */}
            <button
              type="button"
              className="od-btn"
              data-bare
              data-testid="reject-open"
              aria-expanded={rejecting}
              onClick={() => setRejecting((on) => !on)}
            >
              {rejecting ? 'Back to confirming' : 'Reject this order'}
            </button>
            <Collapse open={rejecting} unmountWhenClosed>
              <div className="od-decide">
                <div
                  role="radiogroup"
                  aria-label="Whose failure this is"
                  data-testid="reject-reason-code"
                  className="od-acts"
                >
                  {/* No "Never arrived" here: this sheet rejects pending-stage
                      orders only, which were never out with the vendor, and the
                      gateway refuses that category for them (cancel-reason.ts).
                      [Last call, 2026-09-22: it was offered, and always refused.] */}
                  {(
                    [
                      { value: 'vendor_cannot_supply', text: 'Vendor could not supply' },
                      { value: 'house_decision', text: "House's decision" },
                    ] as const
                  ).map((opt) => (
                    <label key={opt.value}>
                      <input
                        type="radio"
                        name={`reject-reason-code-${row.id}`}
                        value={opt.value}
                        checked={reasonCode === opt.value}
                        onChange={() => setReasonCode(opt.value)}
                      />
                      {opt.text}
                    </label>
                  ))}
                </div>
                <textarea
                  data-testid="reject-reason"
                  aria-label="Why this order is rejected"
                  aria-invalid={reasonMissing || undefined}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  onBlur={() => setReasonTouched(true)}
                  rows={2}
                  placeholder="What is wrong with this answer"
                  className="od-input"
                />
                {reasonMissing && (
                  <p role="alert" data-testid="reject-needs-reason" className="od-said-line">
                    {REJECT_NEEDS_A_REASON}
                  </p>
                )}
                <HoldToApprove
                  key={`reject-${row.id}-${rejectAttempt}`}
                  label="Hold to reject"
                  approvedLabel="Rejected"
                  disabled={approve.isPending || cancel.isPending}
                  onApprove={onReject}
                  onChallenge={onRejectChallenge}
                />
                {rejectError && (
                  <p role="alert" data-testid="reject-error" className="od-said-line">
                    {rejectError}
                  </p>
                )}
                <Why label="What the hold proves">
                  <p data-testid="reject-seal-note">{REJECT_SEAL_NOTE}</p>
                </Why>
              </div>
            </Collapse>
          </div>
        ) : (
          <p className="od-foot" data-testid="responses-no-acts">
            This order is {row.stage === 'cancelled' ? 'cancelled' : row.stage}, so there is
            nothing to confirm or reject here.
          </p>
        )
      }
    >
      <div onKeyDown={onKeyDown} className="od-sheet">
        {convos.isError ? (
          <p role="alert" data-testid="responses-unreadable" className="od-said-line">
            {responsesUnreadable(readError ?? 'request failed')}
          </p>
        ) : !convos.data ? (
          <div data-testid="responses-loading" aria-busy="true">
            <span className="sr-only" role="status">Reading the correspondence…</span>
            <div className="mdv-sk" aria-hidden="true">
              <SkeletonRows rows={5} rowHeight={64} />
            </div>
          </div>
        ) : total === 0 ? (
          <p className="od-quiet" data-testid="responses-none">
            {NO_ANSWER_YET}
          </p>
        ) : (
          <div className="od-answers">
            {/* one answer is shown, the rest are a keystroke away */}
            <div className="od-step">
              <b data-testid="responses-step">{stepLabel(index, total)}</b>
              {total > 1 && (
                <div className="od-acts">
                  <button
                    type="button"
                    data-testid="responses-prev"
                    onClick={() => setIndex((i) => Math.max(0, i - 1))}
                    disabled={index === 0}
                    aria-label="Previous answer"
                    aria-keyshortcuts="ArrowLeft"
                    className="od-btn"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    data-testid="responses-next"
                    onClick={() => setIndex((i) => Math.min(total - 1, i + 1))}
                    disabled={index >= total - 1}
                    aria-label="Next answer"
                    aria-keyshortcuts="ArrowRight"
                    className="od-btn"
                  >
                    Next
                  </button>
                </div>
              )}
            </div>

            {current && (
              <section
                key={current.id}
                data-testid="response-section"
                aria-label={stepLabel(index, total)}
                className="od-answer"
              >
                {/* The decline, said first (ADR 0125 Q3): the order stays OPEN,
                    and without this a manager reads a refusal on a live order
                    and cannot tell whether anything happened. */}
                {current.declined && (
                  <div data-testid="response-declined" className="od-said-line">
                    <p>{VENDOR_DECLINED_NOTE}</p>
                  </div>
                )}
                {current.senderVerified === false && (
                  <p data-testid="response-sender-unverified" className="od-said-line">
                    The sender was not authenticated (DKIM/DMARC did not pass), so who sent this
                    is not established.
                  </p>
                )}
                {current.summary ? (
                  <div>
                    <p data-testid="response-summary" className="od-answer__sum">
                      {current.summary}
                    </p>
                    <p data-testid="response-summary-provenance" className="od-hint">
                      {summaryProvenance(current, fmtDate)}
                    </p>
                  </div>
                ) : (
                  words
                )}
                {current.specialConditions.length > 0 && (
                  <div>
                    <h3>Watch for</h3>
                    <ul data-testid="response-conditions" className="od-conds">
                      {current.specialConditions.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <dl className="od-facts">
                  {deliveryFor(current.id) && (
                    <Field name="Delivery estimate">
                      <span data-testid="response-delivery">{deliveryFor(current.id)}</span>
                    </Field>
                  )}
                  <Field name="Answered by">{current.vendorName ?? row.providerName ?? EM}</Field>
                  <Field name="Arrived">{fmtDate(current.arrivedAt)}</Field>
                  <Field name="Round">{current.round === null ? EM : current.round}</Field>
                </dl>
                <div className="od-whys">
                  {current.summary ? (
                    <Why label="The vendor’s words">{words}</Why>
                  ) : (
                    <Why label="No summary was written">
                      <p data-testid="response-no-summary">{NO_SUMMARY_WRITTEN}</p>
                    </Why>
                  )}
                  {!deliveryFor(current.id) && (
                    <Why label="No delivery estimate">
                      <p data-testid="response-delivery">{NO_DELIVERY_ESTIMATE}</p>
                    </Why>
                  )}
                </div>
              </section>
            )}
          </div>
        )}

        {/* ── the order these answers are about ─────────────────────────── */}
        <section className="od-about">
          <h3>What you asked for</h3>
          <dl className="od-facts">
            <Field name="Vendor">{row.providerName ?? EM}</Field>
            <Field name="Ordered">{orderedLine ?? EM}</Field>
            <Field name="Agreed price">
              <span data-testid="sheet-agreed-price">{priceLine ?? EM}</span>
            </Field>
            <Field name="Order total">{fmtMoney(row.total, row.currency)}</Field>
          </dl>
          {/* The price's unit (ADR 0119): the same two refusals the ledger row
              prints, in the same words. */}
          {!row.priceUnit.read ? (
            <Why label="The price’s unit was not read">
              <p data-testid="sheet-price-unit-unread">{ROW_PRICE_UNIT_NOT_READ}</p>
            </Why>
          ) : row.priceUnit.stated === null ? (
            <div className="od-flag">
              <Why label="No unit on this price">
                <p data-testid="sheet-price-unit-unstated">{ROW_UNSTATED_PRICE_UNIT}</p>
              </Why>
            </div>
          ) : null}
          {/* r111 mail-gap g6: Mail finds the thread that names this order and,
              with none, opens the vendor's page. */}
          {row.providerId && (
            <Link
              to={`/communications?tab=mail&with=${encodeURIComponent(`vendor:${row.providerId}`)}&order=${encodeURIComponent(row.id)}`}
              data-testid="responses-open-in-mail"
              className="od-btn od-more"
            >
              Open the thread in Mail
            </Link>
          )}
        </section>
      </div>
    </Sheet>
  );
}

export default ResponsesSheet;
