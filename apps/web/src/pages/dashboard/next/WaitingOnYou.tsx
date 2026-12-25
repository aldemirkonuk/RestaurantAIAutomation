/**
 * "Waiting on you" — the pending-approvals queue (Federation's panel, the
 * founder-liked block). Every order the gateway says needs approval, in the
 * gateway's order — flagged first, then the rest, each oldest first
 * (procurement.service.ts listPendingOrders, ADR 0256; this panel does not
 * re-sort) — with `WaitingFlag` saying why a row is flagged. A row expands
 * (Collapse) into the real hold ceremony, which calls the real approve
 * endpoint — no fabricated success: the seal only stays if the server said
 * yes.
 *
 * THE SEAL IS REDEEMED, NOT ASSERTED (founder, 2026-09-04; ADR 0116 addendum).
 * This card used to call `ordersApi.approveOrder(order.id)` with an id alone,
 * so from the day the gateway began demanding a seal it would have been
 * refused, in words, on every order. It now holds through the SAME control
 * and the SAME mint as the legacy `/orders` page — `SealedApproveDie` — which
 * mints when the gesture BEGINS and approves nothing at all if the mint
 * fails. One implementation, because two implementations of "exactly once"
 * is how the two learn to disagree.
 *
 * It also no longer flattens every failure into one sentence. A 403 from this
 * route carries the whole reason — which rule fired, what the number was, who
 * may sign — and the die prints it verbatim; "the approval didn't reach the
 * server" was a claim about the network that a refusal makes false.
 *
 * WHO MAY SEAL IT (DASH-W21). `/orders` asks `GET
 * /procurement/order-approval-gate` and shows the die DISABLED, with the
 * house's own sentence, on an order the caller's role may not seal. This card
 * offered a live die to everyone and let the approve route refuse after the
 * hold. It now reads the same gate, once per queue, only while something is
 * waiting. The gate is a courtesy, not the lock: the approve route still
 * decides, so an unreadable gate leaves the die live and says so.
 */

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Arriving, SkeletonRows } from '@/components/mudavym';
import { Collapse } from '@/components/mudavym/Collapse';
import { useReflow } from '@/lib/mudavym/pageMotion';
import { WaitingFlag } from './WaitingFlag';
import { SealedApproveDie } from '@/components/orders/SealedApproveDie';
import type { Order } from '@/services/api/types';
import { apiClient } from '@/services/api/client';
import type { ApprovalGate, ApprovalGateRow } from '@/pages/orders/next/useOrdersNextData';
import { vendorLine } from '@/lib/mudavym/vendor';
import { DASH, approveLabel, orderMoney, quantityWords, timeAgo } from './format';
import { TryAgain } from './TryAgain';

/** Rows shown before "Show all": what fits a phone with the first one open. */
const FIRST = 4;

export interface WaitingOnYouProps {
  /** undefined = loading · null = unreachable · [] = genuinely nothing */
  pending: Order[] | null | undefined;
  onChanged: () => void;
  /** DASH-W21: the active house, whose approval rules the gate reads. */
  restaurantId?: string | null;
  /** DASH-W22: false for a role that sees counts, not money (staff). */
  seesAmounts?: boolean;
}

type GateState =
  | { state: 'idle' }
  | { state: 'ready'; byId: Map<string, ApprovalGateRow> }
  | { state: 'unknown' };

/** One read of the house's approval rules for the orders now waiting. */
function useApprovalGate(restaurantId: string | null | undefined, waitingKey: string): GateState {
  const [gate, setGate] = useState<GateState>({ state: 'idle' });
  useEffect(() => {
    if (!restaurantId || !waitingKey) {
      setGate({ state: 'idle' });
      return;
    }
    let live = true;
    apiClient
      .get<ApprovalGate>('/procurement/order-approval-gate')
      .then(({ data }) => {
        if (!live) return;
        // Another house's verdicts, or rules that could not be read, are not
        // an answer about these orders.
        if (!data || data.restaurantId !== restaurantId || !data.readable || !Array.isArray(data.orders)) {
          setGate({ state: 'unknown' });
          return;
        }
        setGate({ state: 'ready', byId: new Map(data.orders.map((r) => [r.orderId, r])) });
      })
      .catch(() => {
        if (live) setGate({ state: 'unknown' });
      });
    return () => {
      live = false;
    };
  }, [restaurantId, waitingKey]);
  return gate;
}

export function WaitingOnYou({ pending, onChanged, restaurantId, seesAmounts = true }: WaitingOnYouProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [sealedIds, setSealedIds] = useState<Set<string>>(new Set());

  const onApproved = (ids: string[]) => {
    setSealedIds((s) => {
      const next = new Set(s);
      ids.forEach((id) => next.add(id));
      return next;
    });
    // Let the seal land before the queue refetches the row away.
    setTimeout(onChanged, 900);
  };

  const rows = (pending ?? []).filter((o) => !sealedIds.has(o.id));
  const gate = useApprovalGate(
    restaurantId,
    (pending ?? []).map((o) => o.id).join(','),
  );

  const shown = all ? rows : rows.slice(0, FIRST);
  const listRef = useReflow<HTMLUListElement>(shown.map((o) => o.id).join(','));

  return (
    <section aria-label="Waiting on you">
      {pending === undefined && (
        <div className="dn-list">
          <Arriving ready={false} shape={<SkeletonRows rows={FIRST} rowHeight={84} />}>
            {null}
          </Arriving>
        </div>
      )}

      {pending === null && (
        <p className="dn-note pt-4">
          {DASH} The approvals queue couldn’t be reached. Nothing has been approved or lost.
          <TryAgain onRetry={onChanged} />
        </p>
      )}

      {pending !== undefined && pending !== null && rows.length === 0 && (
        <p className="dn-note pt-4">No orders to approve. New ones land here.</p>
      )}

      <ul ref={listRef} className="dn-list">
        {shown.map((o) => {
          const open = openId === o.id;
          const verdict = gate.state === 'ready' ? gate.byId.get(o.id) : undefined;
          const held = verdict ? !verdict.mayApprove : false;
          return (
            <li key={o.id} data-key={o.id}>
              <button
                type="button"
                onClick={() => setOpenId(open ? null : o.id)}
                aria-expanded={open}
                className="dn-line"
              >
                <span className="min-w-0 flex-1">
                  <span className="dn-line__name">{o.wineName ?? 'Unnamed item'}</span>
                  {/* `null` is the join finding no vendor, an absent key a
                      route that does not join; `vendorLine` keeps them apart. */}
                  <span className="dn-line__sub">
                    {vendorLine(o)} · {timeAgo(o.requestedAt)}
                  </span>
                  <WaitingFlag priority={o.priority} />
                </span>
                <span className="dn-line__num">
                  {seesAmounts ? orderMoney(o.totalCost, o.currency) : quantityWords(o.quantity, o.unitType)}
                </span>
                <span className="dn-chev" aria-hidden />
              </button>

              <Collapse open={open}>
                <div className="dn-more">
                  <p className="dn-note" data-num>
                    {quantityWords(o.quantity, o.unitType)}
                    {seesAmounts ? ` × ${orderMoney(o.finalPrice, o.currency)}` : ''}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-2">
                    {/* Disabled, never hidden: a shut control with the rule beside it teaches who to ask. */}
                    <SealedApproveDie
                      orderIds={[o.id]}
                      label={approveLabel(seesAmounts ? o.totalCost : undefined, o.currency)}
                      disabled={held}
                      onApproved={onApproved}
                    />
                    <Link to={`/orders?order=${o.id}`} className="dn-link">
                      Open the order
                    </Link>
                  </div>
                  {held && (
                    <p className="dn-note mt-2 text-inkm-2" role="status">
                      Waiting on {verdict?.requiredRole === 'owner' ? 'an owner' : 'a manager'}.
                      {verdict?.sentence ? ` ${verdict.sentence}` : ''}
                    </p>
                  )}
                  {gate.state === 'unknown' && (
                    <p className="dn-note mt-2" role="status">
                      The house’s approval rules couldn’t be read just now, so this card can’t say
                      whether you may seal it. The house still checks when you hold.
                    </p>
                  )}
                </div>
              </Collapse>
            </li>
          );
        })}
      </ul>

      {rows.length > FIRST && (
        <button type="button" className="dn-link" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </section>
  );
}

export default WaitingOnYou;
