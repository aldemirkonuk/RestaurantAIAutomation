/**
 * What needs a decision, worst money first (the server's own order, kept).
 *
 * Rows are grouped per vendor; a vendor's rank is where its worst row first
 * appears, never a re-sorted total. A failed vendor-name lookup is one named
 * group, never "unknown vendor" per row. More than VENDOR_BOX_CAP rows wait
 * behind "Show N more". A row opens in place on its facts and its hand-offs:
 * line items are edited on /receipts, never here. A line's full history opens
 * in `RcLineHistory` (sketch 107, approach 1; ADR 0160 §107).
 */

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { Collapse } from '@/components/mudavym/Collapse';
import { Figure } from '@/components/mudavym/Figure';
import { SlidingPill } from '@/components/mudavym/SlidingPill';
import { Why } from '@/components/mudavym/Why';
import { scrollBehavior } from '@/lib/mudavym/motion';
import { useReflow } from '@/lib/mudavym/pageMotion';
import type { UnverifiedDelivery } from '@/services/api/receiving';
import { RcLineHistory } from './RcLineHistory';
import { PressAct } from './PressAct';
import { EM, GE, fmtDate, fmtIntFloor, fmtMoneyWholeCcy, fmtMoneyWholeFloor } from './rc-format';
import {
  LANE_LABEL,
  SERVER_WINDOWS,
  type ManagerQueueData,
  type OutcomeLane,
  type QueueItemVM,
} from './useReceivingNextData';

const LANES: Array<{ lane: OutcomeLane; label: string }> = [
  { lane: 'accepted', label: 'Paper wrong' },
  { lane: 'short', label: 'Short' },
  { lane: 'refused', label: 'Refused' },
];

/** More than this many rows in one vendor box collapse behind "Show more". */
const VENDOR_BOX_CAP = 5;

interface VendorGroup {
  key: string;
  name: string;
  items: QueueItemVM[];
  /**
   * Summed PER CURRENCY, never across them — a box with a EUR order and a
   * USD order is two subtotals, not one invented number (fixer review,
   * 2026-09-18: "a priced receipt needs its currency",
   * procurement_orders.currency). Keyed by the order's own currency code, or
   * '' for a legacy order that carries none (treated as this page's other
   * figures already do: USD). Empty when nothing in the box is priced yet.
   */
  atRiskByCurrency: Array<{ currency: string | null; amount: number }>;
  /** Rows in this box with no at-risk figure at all — "missing is not zero". */
  unpricedCount: number;
  /** True for the one box standing in for a failed name lookup — never per-row. */
  nameUnavailable: boolean;
}

/**
 * Groups keep the server's own worst-money-first order: a box's rank is the
 * position of the first (worst) row belonging to it, since `Map` preserves
 * insertion order. Nothing here re-sorts by a vendor's summed total — that
 * would be a second ordering the server never stated.
 */
function groupByVendor(items: QueueItemVM[], namesUnavailable: boolean): VendorGroup[] {
  const subtotal = (its: QueueItemVM[]) => {
    const byCcy = new Map<string, number>();
    let unpricedCount = 0;
    for (const i of its) {
      if (i.atRisk === null) {
        unpricedCount += 1;
        continue;
      }
      const ccy = i.currency ?? '';
      byCcy.set(ccy, (byCcy.get(ccy) ?? 0) + i.atRisk);
    }
    return {
      atRiskByCurrency: Array.from(byCcy, ([currency, amount]) => ({
        currency: currency || null,
        amount,
      })),
      unpricedCount,
    };
  };

  if (namesUnavailable) {
    return items.length === 0
      ? []
      : [
          {
            key: '__unavailable',
            name: 'Vendor names could not be loaded',
            items,
            ...subtotal(items),
            nameUnavailable: true,
          },
        ];
  }
  const order: string[] = [];
  const byKey = new Map<string, QueueItemVM[]>();
  for (const item of items) {
    const key = item.providerId ?? '__none';
    if (!byKey.has(key)) {
      byKey.set(key, []);
      order.push(key);
    }
    byKey.get(key)!.push(item);
  }
  return order.map((key) => {
    const its = byKey.get(key)!;
    return {
      key,
      name: key === '__none' ? 'No vendor on the order' : (its[0].providerName ?? 'Unnamed vendor'),
      items: its,
      ...subtotal(its),
      nameUnavailable: false,
    };
  });
}

/** "Nothing uncounted" and "not known" are opposite instructions, so they never look alike. */
function UnverifiedUnknownStrip({ queueFailed, onRetry }: { queueFailed: boolean; onRetry: () => unknown }) {
  return (
    <div role="status" className="rcv-note">
      <div className="rcv-failed">
        <p>
          <strong>Not known: the uncounted list did not load</strong>
          <span>{queueFailed ? 'The queue could not be loaded. ' : ''}This is not a report of zero.</span>
        </p>
        <PressAct className="rcv-btn" aria-label="Read the uncounted list again" onAct={onRetry} doneLabel="Read">
          Try again
        </PressAct>
      </div>
    </div>
  );
}

function UnverifiedStrip({ items, atFloor }: { items: UnverifiedDelivery[]; atFloor: boolean }) {
  const overdue = items.filter((i) => i.severity === 'overdue').length;
  return (
    <div className={`rcv-note${overdue > 0 ? ' rcv-note--warn' : ''}`}>
      <p>
        <strong>{fmtIntFloor(items.length, atFloor)}</strong> {items.length === 1 && !atFloor ? 'delivery' : 'deliveries'} not counted by bottle, oldest{' '}
        {items[0]?.ageHours ?? EM}h
      </p>
      {overdue > 0 && (
        <p>
          <strong>
            {GE}
            {overdue} past two days
          </strong>
          : too late to claim.
        </p>
      )}
    </div>
  );
}

/**
 * Deliveries nobody counted by bottle. They age into a claim the house can no
 * longer make, so Arriving shows this too, not only the decision list.
 */
export function RcUncounted({ data, alone = false }: { data: ManagerQueueData; alone?: boolean }) {
  if (data.isLoading) return null;
  if (data.unverified === null) return <UnverifiedUnknownStrip queueFailed={alone && data.isError} onRetry={data.refetch} />;
  if (data.unverified.length === 0) return null;
  return <UnverifiedStrip items={data.unverified} atFloor={data.unverifiedAtFloor} />;
}

function QueueRow({
  item,
  expanded,
  onToggle,
  onOpenHistory,
}: {
  item: QueueItemVM;
  expanded: boolean;
  onToggle: () => void;
  onOpenHistory: () => void;
}) {
  const navigate = useNavigate();
  const order = item.orderNumber || item.orderId.slice(0, 8);
  return (
    <>
      <button
        type="button"
        className="rcv-row"
        onClick={onToggle}
        aria-expanded={expanded}
        data-ux-key="receiving-next:queue-row"
      >
        <span>
          <span className="rcv-strong">{item.itemName ?? order}</span>
          {/* Clamped, never nowrap: a nowrap line would widen every parent up to
              the page (12px of sideways scroll at 390). */}
          <span className="rcv-cut">
            <span>{item.summary || `verdict: ${item.verdict}`}</span>
          </span>
          <span className="rcv__cap">
            {/* The summary already says what the verdict names; the name itself is inside the row. */}
            {[item.summary ? null : item.chip, item.itemName ? order : null].filter(Boolean).join(' · ')}
            {item.selfEvidenced && (
              <span className="rcv-tag" title="Their packing slip and their invoice disagree: provable from their own paperwork">
                {item.summary && !item.itemName ? '' : ' · '}Provable
              </span>
            )}
          </span>
        </span>
        {/* A measured 0 prints as 0; the dash is only for a figure never sent (ADR 0051). */}
        <span
          className="rcv-strong rcv__num"
          title={
            item.atRisk === null
              ? 'The server sent no figure for this row: unknown, not zero.'
              : item.atRisk === 0
                ? 'Measured: this row has nothing at risk.'
                : undefined
          }
          style={item.atRisk !== null && item.atRisk > 0 ? undefined : { color: 'var(--ink-4)' }}
        >
          {fmtMoneyWholeCcy(item.atRisk, item.currency)}
        </span>
        <span className="rcv-row__turn" aria-hidden="true" />
      </button>

      <Collapse open={expanded}>
        <div className="rcv-open">
          {!item.summary && <p>The match engine returned &quot;{item.verdict}&quot; with no sentence.</p>}
          <div className="rcv-facts">
            <div>
              <p>Found</p>
              <p>{item.chip}</p>
            </div>
            <div>
              <p>Claims</p>
              <p title={`The gateway links at most ${SERVER_WINDOWS.LINKED_CREDITS} credit rows per restaurant, so a claim can sit outside the count.`}>
                {fmtIntFloor(item.openClaimsFloor, true)} open claim{item.openClaimsFloor === 1 ? '' : 's'}
              </p>
            </div>
            <div>
              <p>At risk here</p>
              <p>
                {fmtMoneyWholeCcy(item.atRisk, item.currency)}
                {item.atRisk === 0 ? ', measured' : ''}
              </p>
            </div>
            <div>
              <p>Matched</p>
              <p>{fmtDate(item.verifiedAt)}</p>
            </div>
          </div>
          {item.backorderBottles !== null && item.backorderBottles > 0 && (
            <p>
              {item.backorderBottles} {item.backorderBottles === 1 ? 'bottle' : 'bottles'} still on backorder
            </p>
          )}
          {item.backorderBottles === null && item.backorderWhy && (
            <p>What is still owed is not known: {item.backorderWhy}</p>
          )}
          <div className="rcv-acts">
            {/* The order travels with the hand-off, so the desk opens on it. */}
            <button
              type="button"
              className="rcv-btn rcv-btn--seal"
              data-ux-key="receiving-next:queue-open-receipts"
              onClick={() => navigate(`/receipts?order=${encodeURIComponent(item.orderId)}`)}
            >
              Edit line items
            </button>
            <button
              type="button"
              className="rcv-btn"
              data-ux-key="receiving-next:queue-open-order"
              onClick={() => navigate(`/orders?order=${item.orderId}`)}
            >
              Open the order
            </button>
            <button
              type="button"
              className="rcv-btn"
              data-ux-key="receiving-next:queue-open-history"
              onClick={onOpenHistory}
            >
              History
            </button>
          </div>
        </div>
      </Collapse>
    </>
  );
}

export function RcManagerQueue({
  data,
  highlightOrderId = null,
}: {
  data: ManagerQueueData;
  /** From `/deliveries/:id` → `/receiving?order=…` (DeliveryRedirect.tsx). */
  highlightOrderId?: string | null;
}) {
  const [lane, setLane] = useState<OutcomeLane | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [expandedVendors, setExpandedVendors] = useState<Set<string>>(new Set());
  const handledHighlightRef = useRef<string | null>(null);
  const [historyFor, setHistoryFor] = useState<{
    orderId: string;
    label: string;
    vendor: string | null;
  } | null>(null);
  const openHistory = (item: QueueItemVM) =>
    setHistoryFor({
      orderId: item.orderId,
      label: item.itemName
        ? `${item.itemName} · ${item.orderNumber || item.orderId.slice(0, 8)}`
        : item.orderNumber || item.orderId.slice(0, 8),
      vendor: data.providerNamesUnavailable ? null : item.providerName,
    });

  const visible = useMemo(
    () => (lane === null ? data.items : data.items.filter((i) => i.lane === lane)),
    [data.items, lane],
  );

  const vendorGroups = useMemo(
    () => groupByVendor(visible, data.providerNamesUnavailable),
    [visible, data.providerNamesUnavailable],
  );

  const highlightItem = useMemo(
    () =>
      highlightOrderId
        ? (data.items.find((i) => i.orderId === highlightOrderId) ?? null)
        : null,
    [data.items, highlightOrderId],
  );
  /** A read that came back and does not have it — not "still loading". */
  const highlightMissing = Boolean(highlightOrderId) && data.hasData && !data.isError && !highlightItem;

  useEffect(() => {
    if (!highlightOrderId || !highlightItem) return;
    if (handledHighlightRef.current === highlightOrderId) return;
    handledHighlightRef.current = highlightOrderId;
    // The lane it lives in may not be the one selected (or none was) — clear
    // the filter so the highlighted row is actually visible rather than
    // opened off-screen behind a tab it did not match.
    if (lane !== null && lane !== highlightItem.lane) setLane(null);
    setExpandedId(highlightItem.orderId);
    // A box shows VENDOR_BOX_CAP rows; a highlighted row past the cap would
    // be opened behind "Show more", invisible. Open its box.
    const boxKey = data.providerNamesUnavailable
      ? '__unavailable'
      : (highlightItem.providerId ?? '__none');
    setExpandedVendors((cur) => (cur.has(boxKey) ? cur : new Set(cur).add(boxKey)));
    const t = window.setTimeout(() => {
      const el = document.getElementById(`receiving-queue-row-${highlightItem.orderId}`);
      // `scrollIntoView` is not universal (jsdom's test DOM has none of it) —
      // a page that scrolls nowhere is a much smaller honesty gap than one
      // that throws.
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
      }
    }, 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightOrderId, highlightItem]);

  const reflow = useReflow<HTMLDivElement>(vendorGroups.map((g) => g.key).join('|'));
  /** With one NAMED vendor a heading would only repeat the page's own total. */
  const headed = vendorGroups.length > 1 || Boolean(vendorGroups[0]?.nameUnavailable);

  return (
    <section aria-label="Deliveries needing a decision">
      <div className="rcv__top">
        <h2>Needing a decision</h2>
        <p>
          <span className="rcv__cap">At risk</span>{' '}
          {/* One figure per currency, never a sum across them. */}
          {data.totalAtRiskByCurrency === null || data.totalAtRiskByCurrency.length === 0 ? (
            <Figure value={null} className="rcv-strong" />
          ) : (
            data.totalAtRiskByCurrency.map((c, i) => (
              <span key={c.currency ?? ''}>
                {i > 0 && ' + '}
                <Figure
                  value={c.amount}
                  format={(n) => fmtMoneyWholeFloor(n, data.itemsAtFloor, c.currency)}
                  className="rcv-strong"
                />
              </span>
            ))
          )}
        </p>
      </div>

      <div className="rcv__stack" style={{ gap: 16 }}>
        <RcUncounted data={data} />

        {data.itemNamesUnavailable && data.items.length > 0 && (
          <p role="status" data-testid="receiving-item-names-unavailable">
            What each line ordered could not be loaded, so the rows show their order numbers.
          </p>
        )}

        {/* One sentence for every cause: resolved, not this house's, or no such order. */}
        {highlightMissing && (
          <p role="status" data-testid="highlight-order-missing" className="rcv-note">
            Order {highlightOrderId} is not in this list. It may be resolved already, or it is not this
            house&apos;s.
          </p>
        )}

        {data.isError && (
          <div role="alert" className="rcv-note rcv-note--warn">
            <strong>
              {data.failure?.forbidden
                ? 'This account is not permitted to see what needs a decision.'
                : 'The queue could not be loaded.'}
            </strong>
            <p>
              {data.failure?.forbidden
                ? `What needs a decision is unknown, ${EM}, not zero. Ask an owner to open manager access.`
                : `What needs a decision is unknown, ${EM}, not zero.`}
            </p>
            <p className="rcv__cap">
              {data.failure?.status === null ? 'no status' : `HTTP ${data.failure?.status}`} · {data.errorMessage}
            </p>
            {!data.failure?.forbidden && (
              <div className="rcv-acts">
                <PressAct className="rcv-btn" onAct={data.refetch} doneLabel="Read">
                  Try again
                </PressAct>
              </div>
            )}
          </div>
        )}

        {!data.hasData && !data.isError && (
          <div className="rcv-trucks" role="status" aria-busy="true" aria-label="Reading what needs a decision">
            <div className="rcv-ghost" />
            <div className="rcv-ghost" />
          </div>
        )}

        {data.hasData && data.items.length > 0 && (
          <SlidingPill
            role="tablist"
            ariaLabel="Delivery outcomes"
            className="rcv-lanes"
            value={lane ?? 'all'}
            onChange={(v) => setLane(v === 'all' ? null : v)}
            options={[
              { value: 'all' as const, label: 'All' },
              ...LANES.map(({ lane: l, label }) => ({
                value: l,
                label,
                count: data.itemsAtFloor ? fmtIntFloor(data.laneCounts[l], true) : (data.laneCounts[l] ?? EM),
                title: data.itemsAtFloor
                  ? `${LANE_LABEL[l]}. At least this many: the queue is served ${SERVER_WINDOWS.QUEUE_ITEMS} rows at a time and came back full.`
                  : LANE_LABEL[l],
              })),
            ]}
          />
        )}

        {data.hasData && visible.length === 0 && (
          <div className="rcv-empty">
            <h3>{lane === null ? 'Nothing to chase' : `Nothing here: ${LANE_LABEL[lane].toLowerCase()}`}</h3>
            {lane === null && <p>Every checked delivery matched its paperwork.</p>}
          </div>
        )}

        {visible.length > 0 && (
          <div ref={reflow}>
            {vendorGroups.map((group) => {
              const isOpen = expandedVendors.has(group.key);
              const capped = headed && group.items.length > VENDOR_BOX_CAP;
              const shown = capped && !isOpen ? group.items.slice(0, VENDOR_BOX_CAP) : group.items;
              const nameId = `receiving-vendor-box-name-${group.key}`;
              return (
                <div
                  key={group.key}
                  data-key={group.key}
                  className="rcv-vendor"
                  {...(headed
                    ? { 'data-ux-key': 'receiving-next:vendor-box', role: 'group', 'aria-labelledby': nameId }
                    : {})}
                >
                  {headed && (
                    <div className="rcv-vendor__head">
                      <h3 id={nameId}>{group.name}</h3>
                      <span className="rcv__cap rcv__num" style={{ color: 'var(--ink-4)' }}>
                        <span style={{ color: 'var(--ink-4)' }}>
                          {group.items.length} deliver{group.items.length === 1 ? 'y' : 'ies'}
                        </span>{' '}
                        ·{' '}
                        <span>
                          {group.atRiskByCurrency.length === 0
                            ? EM
                            : group.atRiskByCurrency
                                .map((c) => `${data.itemsAtFloor ? GE : ''}${fmtMoneyWholeCcy(c.amount, c.currency)}`)
                                .join(' + ')}
                        </span>
                        {group.unpricedCount > 0 && (
                          <span style={{ color: 'var(--ink-4)' }}> · {group.unpricedCount} unpriced</span>
                        )}
                      </span>
                    </div>
                  )}
                  <div className="rcv-list">
                    {shown.map((item, i) => (
                      <div
                        key={item.orderId}
                        className={`rcv-item${capped && i >= VENDOR_BOX_CAP ? ' mdv-arrive' : ''}`}
                        style={capped && i >= VENDOR_BOX_CAP ? ({ '--i': i - VENDOR_BOX_CAP } as CSSProperties) : undefined}
                        id={`receiving-queue-row-${item.orderId}`}
                        data-testid={`receiving-queue-row-${item.orderId}`}
                      >
                        <QueueRow
                          item={item}
                          expanded={expandedId === item.orderId}
                          onToggle={() => setExpandedId((cur) => (cur === item.orderId ? null : item.orderId))}
                          onOpenHistory={() => openHistory(item)}
                        />
                      </div>
                    ))}
                  </div>
                  {capped && (
                    <button
                      type="button"
                      className="rcv-btn rcv-btn--quiet"
                      style={{ marginTop: 4 }}
                      aria-expanded={isOpen}
                      aria-label={
                        isOpen
                          ? `Show fewer from ${group.name}`
                          : `Show ${group.items.length - VENDOR_BOX_CAP} more from ${group.name}`
                      }
                      onClick={() =>
                        setExpandedVendors((prev) => {
                          const next = new Set(prev);
                          if (next.has(group.key)) next.delete(group.key);
                          else next.add(group.key);
                          return next;
                        })
                      }
                    >
                      {isOpen ? 'Show fewer' : `Show ${group.items.length - VENDOR_BOX_CAP} more`}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {data.items.length > 0 && (
        <Why label="How these are counted">
          Worst money first. A ≥ means at least: claims are linked {SERVER_WINDOWS.LINKED_CREDITS} at a time. A zero is measured; a dash
          is a figure nobody sent.
        </Why>
      )}

      <RcLineHistory
        orderId={historyFor?.orderId ?? null}
        lineLabel={historyFor?.label ?? ''}
        vendorName={historyFor?.vendor ?? null}
        onClose={() => setHistoryFor(null)}
      />
    </section>
  );
}

export default RcManagerQueue;
