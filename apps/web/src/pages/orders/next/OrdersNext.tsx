/**
 * OrdersNext — the Mudavym redesign of `/orders` (ADR 0044), the home of the
 * approval ceremony.
 *
 * What the founder kept (MAKEOVER-VERDICTS, /orders = KEEP+): the five-stage
 * order spine — pending · approved · ordered · delivered · recurring — plus
 * the month figure, and the drafted-order treatment. Both are load-bearing
 * here, on live data through the existing hooks only.
 *
 * Ceremonies (see MOTIONS.md for the full map):
 * - approve = HoldToApprove completing into the Seal landing (stamp);
 * - bulk approve = the dry emboss — same die, no wax, ONE impression;
 * - AI drafts never look sent (DraftRail, prc-02);
 * - writing an agreement down states the unit its price is in (AgreementSheet,
 *   ADR 0119 phase 1) — the order's unit and the price's unit are two fields,
 *   not one assumption;
 * - row expand = settle, with the working shown for every total;
 * - countdowns drain un-eased.
 *
 * Honesty rules: unknowns are em dashes, never zeros; a failed fetch is said
 * in words. The real seal lives only on a pending row — the rehearsal die
 * that stood here when nothing was pending was removed on the founder's
 * word (ORD-W2, 2026-10-01).
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ActButton, Figure, SkeletonRows, useAct } from '@/components/mudavym';
import { PageHead } from '@/components/mudavym/PageHead';
import { AgreementSheet } from './AgreementSheet';
import { BulkApproveBar } from './BulkApproveBar';
import { DraftRail } from './DraftRail';
import { LedgerRow } from './LedgerRow';
import { NewOrderSheet } from './NewOrderSheet';
import { VendorFirstPanel } from './VendorFirstPanel';
import { RecurrenceSheet } from './RecurrenceSheet';
import { ReceiptSheet } from './ReceiptSheet';
import { ResponsesSheet } from './ResponsesSheet';
import { StageSpine, type SpineStation } from './StageSpine';
import { EM, fmtMoneyWhole, fmtReadTime } from './format';
import { emptyStationSentence } from './recurrence';
import { STAGES, useOrdersNextData, type OrderRowVM, type Stage } from './useOrdersNextData';
import { useAuth } from '@/contexts/AuthContext';
import { scrollBehavior } from '@/lib/mudavym/motion';
import { useArrive, useReflow } from '@/lib/mudavym/pageMotion';
import { useProviders } from '@/hooks/queries/useProviderQueries';
import './orders.css';

const monthName = new Intl.DateTimeFormat('en-GB', { month: 'long' });
const VALID_STATIONS = new Set<string>([...STAGES, 'recurring']);
/** The list route's page size: a book this long may go further back. */
const PAGE_ROWS = 50;

const STATION_TITLE: Record<SpineStation, string> = {
  pending: 'To approve',
  approved: 'Approved',
  ordered: 'Ordered',
  delivered: 'Delivered',
  recurring: 'Repeating',
};

const GROUP_TITLE = { pending: 'To approve', moving: 'Not here yet', delivered: 'Delivered' } as const;

/** One list of orders: its name, its count, and the first few of its rows. */
function Group({
  title,
  rows,
  first,
  mustShow,
  alone = false,
  tools,
  said,
  empty,
  children,
}: {
  title: string;
  rows: OrderRowVM[];
  /** Rows shown before "Show all". */
  first: number;
  /** An opened order is never left behind "Show all". */
  mustShow: string | null;
  /** Draw only `mustShow`; the count still says how many there are. */
  alone?: boolean;
  tools?: ReactNode;
  /** What was just done here. */
  said?: string | null;
  empty: string;
  children: (row: OrderRowVM) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const cut = !all && rows.length > first && !rows.slice(first).some((r) => r.id === mustShow);
  const shown = alone ? rows.filter((r) => r.id === mustShow) : cut ? rows.slice(0, first) : rows;
  const list = useReflow<HTMLDivElement>(shown.map((r) => r.id).join());
  return (
    <section aria-label={title} className="od-part">
      <div className="od-part__head">
        <h2>
          {title} <Figure value={rows.length} className="od-num" />
        </h2>
      </div>
      <div role="status">{said ? <p className="od-said">{said}</p> : null}</div>
      {rows.length === 0 ? (
        <p className="od-quiet">{empty}</p>
      ) : (
        <div ref={list} className="od-list">
          {shown.map((r) => (
            // The id a deep link scrolls to: on this wrapper, so the row stays
            // free of a concern that is the page's.
            <div key={r.id} data-key={r.id} id={`order-row-${r.id}`} data-testid={`order-row-${r.id}`}>
              {children(r)}
            </div>
          ))}
        </div>
      )}
      {!alone && (shown.length < rows.length || tools) && (
        <div className="od-acts od-more">
          {shown.length < rows.length && (
            <button type="button" className="od-btn" onClick={() => setAll(true)}>
              Show all {rows.length}
            </button>
          )}
          {tools}
        </div>
      )}
    </section>
  );
}

export default function OrdersNext() {
  const data = useOrdersNextData();
  const again = useAct(() => data.refetch());
  /** After a write: a re-read that fails is said by the page's own notice. */
  const reread = () => void Promise.resolve(data.refetch()).catch(() => undefined);
  const { activeRestaurantId, user } = useAuth();
  /* Read here as well as inside the sheet so the guard can fire BEFORE the
     composer opens — the legacy desk's `openCreateOrderFlow` rule
     (`pages/Orders.tsx:296-302`). React Query hands both callers the same
     cached read, so this is one request, not two. */
  const vendorList = useProviders(activeRestaurantId || user?.restaurantId || '');
  /**
   * A single order asked for from OUTSIDE the ledger — an email/SMS/push deep
   * link (`/orders/:id`, App.tsx) or a hand-off from another page that has not
   * been taught the path form yet (RcManagerQueue's "Open the order" still
   * sends `?order=`, RcManagerQueue.tsx:411). The path param wins when both are
   * somehow present. Read once; changing tabs mid-session is not this page's
   * job to react to.
   */
  const { id: routeOrderId } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const targetOrderId = routeOrderId ?? searchParams.get('order');
  /** Which target id this page has already acted on, so a manual collapse by
   *  the person afterwards is not fought by re-expanding on every render. */
  const handledTargetRef = useRef<string | null>(null);
  const [station, setStation] = useState<SpineStation | null>(() => {
    // A specific order (above) decides its own station once the book loads —
    // an initial `?station=` would only be overwritten a beat later, so it
    // is not read at all when a target id is also present.
    if (targetOrderId) return null;
    // `tab` is an alias for `station`: scheduled-tasks.service.ts's in-app
    // notification for a recurring order sends `?tab=recurring` while
    // recurring-order.template.ts's email for the SAME event sends
    // `?station=recurring` — two spellings for one intent.
    const requested = searchParams.get('station') ?? searchParams.get('tab');
    return requested && VALID_STATIONS.has(requested) ? (requested as SpineStation) : null;
  });
  /**
   * The chosen station lives in the URL (ADR 0160, ORD-W5): a reload, a shared
   * link or Back returns to the same station. `replace`, so stepping through
   * stations does not stack history entries; a deep-link `order` is dropped,
   * since the person has moved on from that one order.
   */
  const selectStation = (next: SpineStation | null) => {
    setAlone(false);
    setStation(next);
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.delete('tab');
        p.delete('order');
        if (next) p.set('station', next);
        else p.delete('station');
        return p;
      },
      { replace: true },
    );
  };
  const [expandedId, setExpandedId] = useState<string | null>(targetOrderId);
  /**
   * Somebody sent here to one order sees that order and its letter, not the
   * whole book under them. Closing it, choosing a stage, settling it or asking
   * for the rest brings the lists back.
   */
  const [alone, setAlone] = useState(Boolean(targetOrderId));
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulkRunning, setBulkRunning] = useState(false);
  const [selecting, setSelecting] = useState(false);
  /**
   * Orders with an act in flight, and the stage they were at when it began. The
   * approve hook moves a row to "approved" before the gateway has answered; the
   * row keeps its place until it has, or a refusal would remount it in another
   * list and lose the reason it was refused.
   */
  const [acting, setActing] = useState<ReadonlyMap<string, Stage>>(new Map());
  /** Why the last act on an order was refused: a remounted row has forgotten. */
  const [refusals, setRefusals] = useState<ReadonlyMap<string, { words: string; at: OrderRowVM['stage'] }>>(new Map());
  const [said, setSaid] = useState<{ where: 'pending' | 'moving'; text: string } | null>(null);
  const [writing, setWriting] = useState(false);
  /* The manual composer (fork F5) and the guard that travels with it. */
  const [ordering, setOrdering] = useState(false);
  const [vendorGuard, setVendorGuard] = useState<'before' | 'refused' | null>(null);
  /**
   * Which order's answers are open. ONE sheet for the page, not one per row:
   * the sheet reads that order's correspondence when it opens, and a mounted
   * instance per row would be one disabled query subscription per row.
   */
  const [responsesFor, setResponsesFor] = useState<string | null>(null);
  /** Which order's recurrence is open. One sheet for the page, as above. */
  const [recurrenceFor, setRecurrenceFor] = useState<string | null>(null);
  /** Which order's receipt is open. One sheet for the page, as above. */
  const [receiptFor, setReceiptFor] = useState<string | null>(null);

  const { groups, listed } = useMemo(() => {
    const byDate = (x: OrderRowVM, y: OrderRowVM) =>
      new Date(y.requestedAt ?? 0).getTime() - new Date(x.requestedAt ?? 0).getTime();
    const sorted = [...data.rows].sort(byDate);
    const oneTime = sorted.filter((r) => !r.recurring && (r.stage !== 'cancelled' || acting.has(r.id)));
    const at = (r: OrderRowVM) => acting.get(r.id) ?? r.stage;
    return {
      groups: {
        pending: oneTime.filter((r) => at(r) === 'pending'),
        moving: oneTime.filter((r) => at(r) === 'approved' || at(r) === 'ordered'),
        delivered: oneTime.filter((r) => at(r) === 'delivered'),
      },
      listed:
        station === null
          ? oneTime
          : station === 'recurring'
            ? sorted.filter((r) => r.recurring)
            : oneTime.filter((r) => at(r) === station),
    };
  }, [data.rows, station, acting]);

  const responsesRow = useMemo(
    () => (responsesFor === null ? null : (data.rows.find((r) => r.id === responsesFor) ?? null)),
    [data.rows, responsesFor],
  );

  const recurrenceRow = useMemo(
    () => (recurrenceFor === null ? null : (data.rows.find((r) => r.id === recurrenceFor) ?? null)),
    [data.rows, recurrenceFor],
  );

  const receiptRow = useMemo(
    () => (receiptFor === null ? null : (data.rows.find((r) => r.id === receiptFor) ?? null)),
    [data.rows, receiptFor],
  );

  const selectedRows = useMemo(
    () => data.rows.filter((r) => selected.has(r.id) && r.stage === 'pending' && !r.recurring),
    [data.rows, selected],
  );

  const targetRow = useMemo(
    () => (targetOrderId ? (data.rows.find((r) => r.id === targetOrderId) ?? null) : null),
    [data.rows, targetOrderId],
  );
  /**
   * A read that CAME BACK with rows, found nothing matching — not "still
   * loading" and not "the fetch failed" (both are said elsewhere).
   *
   * This does NOT mean the order does not exist or is foreign: `data.rows` is
   * only the first page the list endpoint returns (`services/api/orders.ts`
   * sends no `limit`; the gateway defaults to 50, newest first —
   * `procurement.service.ts`), so a real order of this house that is merely
   * older than the 50 most recent looks identical, from here, to one that
   * truly does not exist or belongs to another house. The banner below says
   * only what was actually checked — how many rows were loaded, not a claim
   * about the order's existence or ownership.
   */
  const targetMissing = Boolean(targetOrderId) && data.hasData && !data.isError && !targetRow;

  useEffect(() => {
    if (!targetOrderId || !targetRow) return;
    if (handledTargetRef.current === targetOrderId) return;
    if (handledTargetRef.current !== null) setAlone(true);
    handledTargetRef.current = targetOrderId;
    if (targetRow.recurring) setStation('recurring');
    else if (station !== null && station !== targetRow.stage) setStation(null);
    setExpandedId(targetRow.id);
    // Deferred a tick so the row (now visible via the station change above)
    // has actually mounted before the browser is asked to scroll to it.
    const t = window.setTimeout(() => {
      const el = document.getElementById(`order-row-${targetRow.id}`);
      // `scrollIntoView` is not universal (jsdom's test DOM has none of it) —
      // a page that scrolls nowhere is a much smaller honesty gap than one
      // that throws.
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
      }
    }, 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetOrderId, targetRow]);


  const setRowSelected = (id: string, next: boolean) =>
    setSelected((prev) => {
      const n = new Set(prev);
      if (next) n.add(id);
      else n.delete(id);
      return n;
    });

  const hold = (ids: string[], on: boolean) =>
    setActing((prev) => {
      const n = new Map(prev);
      ids.forEach((id) => {
        const r = data.rows.find((x) => x.id === id);
        if (!on) n.delete(id);
        else if (r && r.stage !== 'cancelled') n.set(id, r.stage);
      });
      return n;
    });

  const now = new Date();
  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const noVendors = !vendorList.isError && !vendorList.isLoading && (vendorList.data ?? []).length === 0;
  const unread = !data.hasData && data.isError;
  const waiting = !data.hasData && !data.isError;
  const bookEmpty = data.hasData && !data.isError && !data.rows.some((r) => r.stage !== 'cancelled');
  const view = useArrive<HTMLDivElement>(data.hasData);
  const moving = groups.moving.length;
  const lone = (Object.keys(groups) as (keyof typeof groups)[]).find((g) => groups[g].some((r) => r.id === targetRow?.id));
  const focus = alone && station === null ? lone : undefined;

  const status = unread
    ? 'The orders could not be read.'
    : !data.hasData
      ? 'Reading the order book…'
      : bookEmpty
        ? null
        : `${groups.pending.length || 'Nothing'} to approve · ${moving ? `${moving} not here yet` : 'nothing to arrive'}`;

  /* An empty vendor list stops the composer; an UNREADABLE one does not.
     A failed read drawn as "you have no vendors" would send a person off to add
     a vendor they already have — the absence-as-health fault, in one click. */
  const openTheComposer = () => {
    if (noVendors) {
      setVendorGuard('before');
      return;
    }
    setOrdering(true);
  };

  const drawRow = (row: OrderRowVM) => (
    <LedgerRow
      row={row}
      expanded={expandedId === row.id}
      onToggle={() => {
        setAlone(false);
        setExpandedId((cur) => (cur === row.id ? null : row.id));
      }}
      selecting={selecting}
      selected={selected.has(row.id)}
      onSelectChange={(next) => setRowSelected(row.id, next)}
      bulkRunning={bulkRunning}
      approval={data.approvalByOrder?.get(row.id)}
      onOpenResponses={() => setResponsesFor(row.id)}
      onOpenRecurrence={() => setRecurrenceFor(row.id)}
      onOpenReceipt={() => setReceiptFor(row.id)}
      approvalGateError={data.approvalGateError}
      onActing={(on) => {
        if (on) {
          setSaid(null);
          setRefusals((prev) => new Map([...prev].filter(([id]) => id !== row.id)));
        }
        hold([row.id], on);
      }}
      acting={acting.has(row.id)}
      refusal={refusals.get(row.id)?.at === row.stage ? refusals.get(row.id)?.words : null}
      onRefused={(words) => setRefusals((prev) => new Map(prev).set(row.id, { words, at: row.stage }))}
      onDone={(what) => {
        setAlone(false);
        setSaid(
          what === 'approved'
            ? { where: 'pending', text: `Approved: ${row.wineName ?? 'the order'}. It is under “Not here yet” now.` }
            : { where: 'moving', text: `Delivered: ${row.wineName ?? 'the order'}. Its receipt is under “Delivered”.` },
        );
      }}
    />
  );

  const chooseSeveral = groups.pending.length > 1 && (
    <button
      type="button"
      className="od-btn"
      data-bare
      aria-pressed={selecting}
      disabled={bulkRunning}
      onClick={() => {
        setSelecting((on) => !on);
        setSelected(new Set());
      }}
    >
      {selecting ? 'Done choosing' : 'Choose several'}
    </button>
  );

  const bulk = (
    <BulkApproveBar
      selectedRows={selectedRows}
      onClear={() => setSelected(new Set())}
      onApproved={(ids) => {
        hold(selectedRows.map((r) => r.id), false);
        setSelected((prev) => {
          const n = new Set(prev);
          ids.forEach((id) => n.delete(id));
          return n;
        });
      }}
      onRunningChange={(running) => {
        setBulkRunning(running);
        if (running) hold(selectedRows.map((r) => r.id), true);
      }}
    />
  );

  const letters = (
    <DraftRail
      focusOrderId={expandedId}
      hideWhenEmpty={bookEmpty}
      away={station !== null && station !== 'pending'}
      alone={focus !== undefined}
      currencyOf={(orderId) => data.rows.find((r) => r.id === orderId)?.currency}
      onOpenResponses={(orderId) =>
        data.rows.some((r) => r.id === orderId) ? () => setResponsesFor(orderId) : undefined
      }
    />
  );

  return (
    <div className="mudavym od">
      <div className="od-wrap">
        <PageHead
          title="Orders"
          status={status}
          more={!(bookEmpty && noVendors) && (
            <button type="button" className="od-btn" data-testid="write-agreement" onClick={() => setWriting(true)}>
              Write down an agreement
            </button>
          )}
          action={
            <button
              type="button"
              className="od-btn"
              data-main={!bookEmpty || undefined}
              data-testid="write-order"
              onClick={openTheComposer}
            >
              New order
            </button>
          }
        >
          <StageSpine
            counts={data.counts}
            recurringCount={data.recurringCount}
            active={station}
            onSelect={selectStation}
          />
        </PageHead>

        {/* The composer. Its own overlay so the ledger under it never moves,
            and so the two units — the order's and the price's — are read
            together in one place (ADR 0119 phase 1). */}
        <AgreementSheet
          open={writing}
          onClose={() => setWriting(false)}
          onSaved={() => {
            reread();
            setSaid({ where: 'pending', text: 'Written down. It waits here to be approved.' });
          }}
        />

        {/* The manual entry (fork F5, 2026-09-05). Several lines placed
            together, and an honest account of which of them landed —
            `AgreementSheet` writes one line, `DraftRail` shows what the engine
            wrote, and neither is a cart. */}
        <NewOrderSheet
          open={ordering}
          onClose={() => setOrdering(false)}
          onNoVendors={() => setVendorGuard('refused')}
          onPlaced={reread}
        />

        {/* The guard travels with it: caught before the composer opens, and
            again when the gateway answers 403 no_vendors on a real write. */}
        <VendorFirstPanel
          open={vendorGuard !== null}
          reason={vendorGuard ?? 'before'}
          onClose={() => setVendorGuard(null)}
        />

        {/* The vendors' answers to ONE order, with the three acts the legacy
            `OrderApprovalModal` had and this page did not: reject with a reason,
            step through several answers, and read the negotiation summary
            (orders.md §13.13; founder, 2026-09-05). Rendered from the row the
            page still holds, so a row that vanishes under a refetch closes the
            sheet rather than leaving it describing an order that is no longer
            in the book. */}
        {responsesRow && (
          <ResponsesSheet
            open
            onClose={() => setResponsesFor(null)}
            row={responsesRow}
            approval={data.approvalByOrder?.get(responsesRow.id)}
            approvalGateError={data.approvalGateError}
          />
        )}

        {/* The recurrence sheet, keyed off the row for the same reason the
            answers sheet is: one instance for the page, and it follows the
            order out of the book rather than describing one that has gone. */}
        {recurrenceRow && (
          <RecurrenceSheet
            open
            onClose={() => setRecurrenceFor(null)}
            row={recurrenceRow}
          />
        )}

        {receiptRow && (
          <ReceiptSheet open onClose={() => setReceiptFor(null)} row={receiptRow} />
        )}

        {data.isError && (
          <div role="alert" className="od-note">
            {/* A re-read that fails keeps the last rows on screen (React Query
                holds data across a refetch error), so "every figure is unknown"
                would be false over them — say how old they are (ORD-W15). */}
            <span data-testid="orders-read-error">
              {data.hasData && data.dataUpdatedAt ? (
                <>
                  The orders could not be re-read ({data.errorMessage}). What you see is the last
                  read, from {fmtReadTime(data.dataUpdatedAt)} — it may be out of date.
                </>
              ) : (
                <>
                  The orders could not be read ({data.errorMessage}). Every figure on this page is
                  unknown — shown as {EM}, never as zero.
                </>
              )}
            </span>
            <ActButton
              tone="none"
              className="od-btn"
              state={again.state}
              doneLabel="Read"
              failedLabel="Still not readable"
              onClick={() => void again.go()}
            >
              Try again
            </ActButton>
          </div>
        )}

        {/* Says only what was checked (§ targetMissing above): "not loaded
            here" is never widened into "does not exist". */}
        {targetMissing && (
          <div role="alert" data-testid="target-order-missing" className="od-note">
            <span>
              Order {targetOrderId} was not among the {data.rows.length} most recently loaded
              orders. It may exist further back, or belong to a different house.
            </span>
          </div>
        )}
        {targetRow && targetRow.stage === 'cancelled' && (
          <div role="status" data-testid="target-order-cancelled" className="od-note">
            <span>
              Order {targetRow.orderNumber || targetRow.id.slice(0, 8)} is cancelled, so it is not
              in the lists. It is kept in the cancelled count below.
            </span>
          </div>
        )}

        <div ref={view} className="od-grid" data-one={(station !== null && station !== 'pending') || undefined}>
          {/* The letters stay mounted through every state of the orders read:
              a retry that swapped the whole grid for a skeleton threw away the
              words a person was typing. Only the list waits. */}
          {waiting ? (
            <div className="od-part od-wait" aria-hidden="true">
              <div className="od-part__head">
                <span className="mdv-skel__line" />
              </div>
              <SkeletonRows rows={5} />
            </div>
          ) : bookEmpty && station === null ? (
            <section className="od-empty">
              <h2>{noVendors ? 'Start with a vendor' : 'Write your first order'}</h2>
              <p>
                {noVendors
                  ? 'There are no active orders, and nobody to send one to yet.'
                  : 'There are no active orders. Pick what you need, and approve it before anything is sent.'}
              </p>
              <button
                type="button"
                className="od-btn"
                data-main
                onClick={() => (noVendors ? navigate('/providers') : openTheComposer())}
              >
                {noVendors ? 'Add a vendor' : 'New order'}
              </button>
            </section>
          ) : unread ? null : station !== null ? (
            <Group
              key={station}
              title={STATION_TITLE[station]}
              rows={listed}
              first={15}
              mustShow={expandedId}
              tools={station === 'pending' ? chooseSeveral : undefined}
              said={
                station === 'pending' && said?.where === 'pending'
                  ? said.text
                  : station === 'ordered' && said?.where === 'moving'
                    ? said.text
                    : null
              }
              /* "None repeats" is said only from a measured read:
                 `emptyStationSentence` is handed both counts and says which
                 of its cases this is. */
              empty={
                station === 'recurring'
                  ? emptyStationSentence(data.hasData, data.rows.length, data.recurrenceReadCount ?? 0)
                  : station === 'pending'
                    ? 'Nothing is waiting for you.'
                    : `Nothing sits at ${station} right now.`
              }
            >
              {drawRow}
            </Group>
          ) : focus ? (
            <div>
              <Group
                title={GROUP_TITLE[focus]}
                rows={groups[focus]}
                first={1}
                mustShow={targetRow?.id ?? null}
                alone
                empty=""
              >
                {drawRow}
              </Group>
              <button type="button" className="od-btn od-more" onClick={() => setAlone(false)}>
                Show every order
              </button>
            </div>
          ) : (
            <Group
              title={GROUP_TITLE.pending}
              rows={groups.pending}
              first={5}
              mustShow={expandedId}
              tools={chooseSeveral}
              said={said?.where === 'pending' ? said.text : null}
              empty="Nothing is waiting for you."
            >
              {drawRow}
            </Group>
          )}
          {letters}
          {station === null && !focus && !waiting && !bookEmpty && !unread && (
            <>
              <Group
                title={GROUP_TITLE.moving}
                rows={groups.moving}
                first={5}
                mustShow={expandedId}
                said={said?.where === 'moving' ? said.text : null}
                empty="Nothing is waiting to arrive."
              >
                {drawRow}
              </Group>
              <Group title={GROUP_TITLE.delivered} rows={groups.delivered} first={3} mustShow={expandedId} empty="Nothing has arrived yet.">
                {drawRow}
              </Group>
            </>
          )}
        </div>
        {bulk}

        {!waiting && (!bookEmpty || (data.cancelledCount ?? 0) > 0) && (
          <section aria-label="This month" className="od-month">
            <dl className="od-facts">
              {!bookEmpty && (
                <>
                  <div>
                    <dt>{monthName.format(now)} so far</dt>
                    <dd>
                      <Figure value={data.month.thisMonth} empty={EM} format={(n) => fmtMoneyWhole(n, data.month.currency)} />
                    </dd>
                  </div>
                  <div>
                    <dt>{monthName.format(lastMonth)}</dt>
                    <dd>{data.month.lastMonth === null ? EM : fmtMoneyWhole(data.month.lastMonth, data.month.currency)}</dd>
                  </div>
                  {data.month.unpricedThisMonth > 0 && (
                    <div>
                      <dt>No price, not counted</dt>
                      <dd>{data.month.unpricedThisMonth}</dd>
                    </div>
                  )}
                  {(data.month.otherCurrency ?? 0) > 0 && (
                    <div>
                      <dt>Other currency in either month, not counted</dt>
                      <dd>{data.month.otherCurrency}</dd>
                    </div>
                  )}
                </>
              )}
              {data.cancelledCount !== null && data.cancelledCount > 0 && (
                <div>
                  <dt>Cancelled, not counted</dt>
                  <dd>{data.cancelledCount}</dd>
                </div>
              )}
            </dl>
            {data.rows.length >= PAGE_ROWS && <p>From the newest {data.rows.length} orders.</p>}
          </section>
        )}
      </div>
    </div>
  );
}
