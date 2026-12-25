/**
 * Incomplete orders — the register under Documents & Reports (ADR 0207, round
 * 3; the founder's delegation of 2026-09-21).
 *
 * An order 30 days past its expected date and still not arrived leaves the
 * "Did it arrive?" question and the vendor scorecard's figures, and is listed
 * here until it is received (then it counts as late, with its true dates),
 * cancelled, or closed with a credit. `GET /procurement/incomplete-orders`.
 *
 * Honesty: a failed read says so; an empty register says what empty means;
 * the gateway's rule about who reads it (`forYou: false`) is printed as its
 * sentence, not as an empty list.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiClient } from '@/services/api/client';
import { SkeletonRows } from '@/components/mudavym';
import { SealedRejectDie } from '@/components/orders/SealedRejectDie';
import { useAuth } from '../../../contexts/AuthContext';
import { Collapse } from '@/components/mudavym/Collapse';
import { Why } from '@/components/mudavym/Why';

interface IncompleteOrder {
  orderId: string;
  orderNumber: string | null;
  providerId: string | null;
  providerName: string | null;
  expectedDate: string;
  daysPast: number;
  confirmed: boolean;
  choices: { key: string; route?: string }[];
  /** ADR 0207 round 5 (question 20) — what the "We paid for this" box would claim. */
  totalCost: number | null;
  currency: string | null;
}

interface IncompleteOrdersReadout {
  forYou: boolean;
  sentence: string | null;
  orders: IncompleteOrder[];
  afterDays: number;
}

function message(e: unknown, fallback: string): string {
  const m = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
  return typeof m === 'string' && m.trim() ? m : fallback;
}

/**
 * ADR 0207 round 4 — "It never arrived — cancel", in place, replacing the
 * link to Orders (the rebuilt page has no cancel act for a CONFIRMED/
 * IN_TRANSIT order at all). reasonCode is locked to never_arrived: an order
 * only reaches Incomplete orders once it is 30 days past a deadline it never
 * met, so that category is always the true one here.
 */
function IncompleteOrderRow({ o }: { o: IncompleteOrder }) {
  const receive = o.choices.find((c) => c.key === 'receive');
  const [cancelling, setCancelling] = useState(false);
  const [cancelledNote, setCancelledNote] = useState<string | null>(null);
  return (
    <li data-testid="incomplete-order" className="so-owed">
      <div className="so-owed-line">
        <span className="bk-main">
          <span className="bk-name">{o.providerName ?? 'Vendor not named'}</span>
          <span className="bk-sub">
            {o.orderNumber ?? 'Order'} · expected {o.expectedDate} · {o.daysPast} days ·{' '}
            {o.confirmed ? 'someone said not yet' : 'never answered'}
          </span>
        </span>
        <span style={{ display: 'inline-flex', gap: 24 }}>
          {receive?.route && (
            <Link to={receive.route} className="bk-link">
              Receive it
            </Link>
          )}
          {!cancelling && (
            <button type="button" className="bk-link bk-link--quiet" onClick={() => setCancelling(true)}>
              Cancel: it never arrived
            </button>
          )}
        </span>
      </div>
      <Collapse open={cancelling} unmountWhenClosed>
        <div style={{ paddingTop: 8 }}>
          <SealedRejectDie
            orderId={o.orderId}
            reasonCode="never_arrived"
            label="Hold to cancel"
            totalCost={o.totalCost}
            currency={o.currency}
            onRejected={() => setCancelling(false)}
            onCreditClaimOpened={(r) =>
              setCancelledNote(
                r.ok
                  ? r.result.alreadyOpen
                    ? 'A claim for this order was already open — nothing was opened twice.'
                    : `A credit claim for this order was opened, chasing the vendor for ${r.result.claim.claimedAmount}${r.result.claim.currency ? ` ${r.result.claim.currency}` : ''}.`
                  : r.message,
              )
            }
          />
        </div>
      </Collapse>
      {cancelledNote && (
        <p role="status" style={{ margin: '8px 0 0' }}>
          {cancelledNote}
        </p>
      )}
    </li>
  );
}

function useIncompleteOrders() {
  const { activeRestaurantId } = useAuth();
  return useQuery({
    queryKey: ['incomplete-orders', activeRestaurantId ?? ''],
    enabled: Boolean(activeRestaurantId),
    queryFn: async () => {
      const { data } = await apiClient.get<IncompleteOrdersReadout>('/procurement/incomplete-orders');
      return data;
    },
  });
}

/** True once the register has answered or failed. The page asks, so its parts land together. */
export const useIncompleteOrdersSettled = () => !useIncompleteOrders().isPending;

export function IncompleteOrders() {
  const q = useIncompleteOrders();

  // An empty register is one quiet line, not a section. A later read that failed is not an empty one.
  if (!q.isError && q.data?.forYou && q.data.orders.length === 0)
    return (
      <section aria-label="Incomplete orders" data-testid="incomplete-orders">
        <p data-testid="incomplete-empty" className="so-quiet">
          No order is more than {q.data.afterDays} days past its date without arriving.
        </p>
      </section>
    );
  return (
    <section aria-label="Incomplete orders" data-testid="incomplete-orders">
      <h2 className="bk-head">
        Never arrived {!q.isError && q.data?.forYou && <span className="bk-count">{q.data.orders.length}</span>}
      </h2>
      {q.isError ? (
        <p role="alert" className="so-quiet" style={{ color: 'var(--alarm-deep, #8C3322)' }}>
          {message(q.error, 'The incomplete orders could not be read.')} This register is unknown, not empty.
        </p>
      ) : !q.data ? (
        <div aria-busy="true" className="mdv-sk">
          <span className="sr-only">Reading the orders that never arrived…</span>
          <SkeletonRows rows={2} rowHeight={72} />
        </div>
      ) : !q.data.forYou ? (
        <p className="so-quiet">{q.data.sentence}</p>
      ) : (
        <>
          <ul className="bk-list">
            {q.data.orders.map((o) => (
              <IncompleteOrderRow key={o.orderId} o={o} />
            ))}
          </ul>
          <div className="so-more">
            <Why label="What counts?">
              {q.data.afterDays} days or more past the expected date and not arrived. Out of the vendor scorecard until
              received — then counted late, with its true dates — cancelled, or closed with a credit.
            </Why>
          </div>
        </>
      )}
    </section>
  );
}

export default IncompleteOrders;
