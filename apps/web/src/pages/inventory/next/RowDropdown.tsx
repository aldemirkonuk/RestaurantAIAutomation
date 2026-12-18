/**
 * One opened /inventory row — sketch INV-W4 frame 1, "the dropdown".
 *
 * NON-MODAL AND FORMLESS (ADR 0112 F8). Nothing in here is a field: the
 * dropdown shows, and each write it can start opens its own sealed sheet
 * (InventorySheets.tsx). That is the founder's 08-29 verdict on makeover B
 * (MAKEOVER-VERDICTS.md:66-73): the dropdown "shows everything", in place.
 *
 * Its reads happen on the gesture, not on the page: the ledger's last
 * purchases and their paper (`useRowDetail`), and the till lines /cellar
 * already reads for one row (`useRowRecord`), drawn with /cellar's own
 * clipped helpers (rowSeries.ts) so there is one velocity on two pages, not
 * a third copy with a fixed 16:00–23:00 window.
 *
 * Every link out goes where the target page actually opens: /receipts reads
 * `?doc=` and `?tab=credits` (ReceiptsNext.tsx:1319-1344), /orders reads
 * `?order=` (OrdersNext.tsx:132). Receipts has no link to one LINE of an
 * invoice and no filter by title, and the copy says so instead of pretending.
 */
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useRestaurantSettingsStore } from '../../../stores/restaurantSettingsStore';
import { formatVolume } from '../../../utils/volumeUtils';
import { Popover } from '@/components/mudavym';
import { RemoveFromInventoryModal } from '../../../components/inventory/RemoveFromInventoryModal';
import { reconcileItem, updateInventoryItem, type ItemActivityDay } from '../../../services/api/inventory';
import { activityQuery } from './item-queries';
import { shapedRunOut } from './run-out';
import { WhereItWent } from './WhereItWent';
import { queryKeys } from '../../../lib/query-keys';
import type { InventoryItem } from '../useInventoryPage';
import type { ProcurementDocument } from '../../../services/api/documents';
import type { Provider } from '../../../services/api/providers';
import type { StorageLocation } from '../../../hooks/useStorageLocations';
import { fmtWhen } from '../../../lib/mudavym/format';
// Shares in the house's form, as its money is (r23 walk: "13.1%" beside "₺12,00").
import { formatHousePercent } from '../../../lib/house-number';
import { shortDate, volume } from '../../cellar/next/cellar-format';
import { useRowRecord } from '../../cellar/next/useCellarNextData';
import { velocity, whenItSells, type TillLine } from '../../cellar/next/rowSeries';
import { CountSheet, OrderSheet, PourSheet, TransferSheet, WriteOffSheet } from './InventorySheets';
import { OnOrderEvidence, openOrdersOf, toParNote, type OnOrderLoad } from './OnOrder';
import { WastedEvidence, type WastedLoad } from './Wasted';
import { amountUnit, isPoured } from './iv-amount';
import { fmtQty, NOT_DRAWN_BY_SALES, perUnit, usageWords as usageWordsOf } from './ItemCards';
import { writeFailure } from './iv-failure';
import { costColumnsFor, oneLine, rowFilename, runExport, valuationColumns } from './iv-export';
import {
  cellMoney,
  EM,
  fmtCount,
  fmtPace,
  noZoneWord,
  sold30,
  suggestedToPar,
  useRowDetail,
  type HouseCurrency,
  type InvRow,
  type PaperRead,
  type PurchaseLine,
} from './useInventoryNextData';
import { NameThisWine } from './NameThisWine';

type ReconcileFigures = { live: number; shadow: number };
const HOLDS = new WeakMap<QueryClient, Map<string, ReconcileFigures[]>>();
const WHY = new WeakMap<QueryClient, Map<string, 'landed' | 'unknown'>>();
function reconcileHolds(qc: QueryClient): Map<string, ReconcileFigures[]> {
  let m = HOLDS.get(qc);
  if (!m) HOLDS.set(qc, (m = new Map()));
  return m;
}
function reconcileWhy(qc: QueryClient): Map<string, 'landed' | 'unknown'> {
  let m = WHY.get(qc);
  if (!m) WHY.set(qc, (m = new Map()));
  return m;
}

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export interface RowDropdownProps {
  row: InvRow;
  canManage: boolean;
  currency: HouseCurrency;
  zoneName: (id: string | null) => string;
  locations: StorageLocation[];
  locationsUnavailable: boolean;
  providers: Provider[] | null;
  providersError: string | null;
  restaurantId: string | null;
  /** The good's own unit (house item `uom`): its sheets count, write off and order in it. */
  uom?: string | null;
  /** The house item's kind: a food or supply is never offered "Record a pour". */
  kind?: string | null;
  /**
   * Which evidence panels to draw (the drawer opens only the one a card asks
   * for). Absent draws all of them, as the row always has.
   */
  sections?: ReadonlyArray<EvidenceSection>;
  /**
   * False draws no act buttons and no sheets (the drawer keeps its acts in one
   * place). Its "Record a count" link still asks for the count sheet, through
   * onSheet, and the instance that holds the acts draws it.
   */
  actions?: boolean;
  /**
   * The open sheet, when the caller holds it: the drawer passes one state to
   * both its instances, so a link in the evidence opens the sheet the acts own.
   * Absent, the row holds its own.
   */
  sheet?: SheetId | null;
  onSheet?: (sheet: SheetId | null) => void;
  /**
   * What each delivery's price was settled at, first to last (the figures
   * route's cost trend: a verified invoice or a hand-set price). Absent or
   * null, "Last bought" reads the ledger's priced purchases as before.
   * 'reading' and 'failed' are the figures read itself: while it reads or
   * after it failed, whether a price was settled is not known, so "Last
   * bought" says so and never falls back to the ledger, whose door lines carry
   * no cost and would read "none on the ledger" under a Cost card that says
   * the costs could not be read (inventory r36, gap 9).
   */
  settled?: SettledProp;
  /**
   * What is already on order (the figures route's `onOrder`, or the figures
   * read itself while it reads or after it failed). The drawer passes it; the
   * list row does not, and draws no orders panel.
   */
  onOrder?: OnOrderLoad;
  /**
   * What was written off (the figures route's `waste`, or the figures read
   * itself while it reads or after it failed). The drawer passes it for the
   * Waste card; the list row does not, and draws no write-offs panel.
   */
  wasted?: WastedLoad;
}

export type SettledProp = ReadonlyArray<{ receivedAt: string; unitCost: number }> | 'reading' | 'failed' | null;

/** The panels the opened row draws: facts and naming, where, pace, cost, paperwork. */
export type EvidenceSection = 'facts' | 'where' | 'pace' | 'cost' | 'paper' | 'orders' | 'wasted';

export type SheetId = 'count' | 'order' | 'writeoff' | 'transfer' | 'pour';

/**
 * Why "Remove from inventory" cannot start for this row, or null when it can.
 * The remove modal (shared with the legacy page) reconciles live, shadow and
 * the open bottle to zero before it soft-deletes, and it reads a missing figure
 * as 0. A figure this page did not read would therefore be removed without its
 * ledger row, so the act waits until the book says what is held. A good with no
 * library title (flour, napkins) is zeroed and removed the same way: the count
 * route is keyed on the house item and only logs a wine id.
 */
export function removeBlocked(row: InvRow): string | null {
  if (row.stock === null || row.shadow === null || row.openMl === null)
    return 'the book did not say how many are held, so it cannot be zeroed first';
  return null;
}

/**
 * Why "Mark inactive" cannot start for this row, or null when it can. An
 * inactive row keeps its stock_live; a title brought back later is a new row
 * beside it, so stock left on the inactive one falls out of the book unseen
 * (security review, 2026-10-31). Only an empty row may be marked inactive.
 */
export function inactiveBlocked(row: InvRow): string | null {
  if (row.stock === null || row.shadow === null || row.openMl === null)
    return 'the book did not say how many are held. Count it to zero or remove it first';
  if (row.stock > 0 || row.shadow > 0 || row.openMl > 0) return 'bottles are still held. Count it to zero or remove it first';
  return null;
}

/** The row in the remove modal's shape: only the fields it reads, all read from the book. */
export function removeTarget(row: InvRow): InventoryItem {
  return {
    id: row.wineId ?? '',
    inventoryId: row.id,
    name: row.name ?? 'This title',
    liveStock: row.stock,
    shadowStock: row.shadow ?? undefined,
    openMl: row.openMl ?? undefined,
    wac: row.wac ?? undefined,
  } as unknown as InventoryItem;
}

function KV({ k, children, testId }: { k: string; children: ReactNode; testId?: string }) {
  return (
    <div className="iv-kv" data-testid={testId}>
      <dt>{k}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function figure(v: number | null): string {
  return v === null ? EM : fmtCount(v);
}

/** The invoice among an order's paper, else whatever was filed first. */
/** INV-W36: `role="menu"` promises the menu keys, so the More menu keeps that
 *  promise. ArrowDown and ArrowUp step through the items and wrap; Home and End
 *  jump to the first and last. Tab leaves the menu: focus goes back to More
 *  first, the menu closes, and the browser's own Tab then moves on from More.
 *  Without that, focus left a menu that stayed open, and because the menu is
 *  drawn at the end of the page, Tab jumped to the top of it. */
function onMenuKeys(e: KeyboardEvent<HTMLElement>, opener: HTMLElement | null, close: () => void): void {
  if (e.key === 'Tab') {
    opener?.focus();
    close();
    return;
  }
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'));
  if (items.length === 0) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const last = items.length - 1;
  let next: HTMLElement;
  if (e.key === 'ArrowDown') next = items[at === last ? 0 : at + 1];
  else if (e.key === 'ArrowUp') next = items[at <= 0 ? last : at - 1];
  else if (e.key === 'Home') next = items[0];
  else if (e.key === 'End') next = items[last];
  else return;
  e.preventDefault();
  next.focus();
}

function invoiceOf(docs: ProcurementDocument[]): ProcurementDocument | null {
  return docs.find((d) => d.doc_type === 'invoice') ?? docs[0] ?? null;
}

export default function RowDropdown(props: RowDropdownProps) {
  const { row, canManage, currency, zoneName } = props;
  const [ownSheet, setOwnSheet] = useState<SheetId | null>(null);
  const sheet = props.onSheet ? (props.sheet ?? null) : ownSheet;
  const setSheet = props.onSheet ?? setOwnSheet;
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const has = (s: EvidenceSection) => props.sections === undefined || props.sections.includes(s);
  // Read only what a drawn panel shows (inventory r36 audit, gap 7). The cost
  // panel is a manager's; it reads the ledger only when no settled price is
  // known (WhatItHasCost's fallback), and the auction lots only for a drink.
  // The Paperwork table reads the purchases and their paper.
  const costShown = has('cost') && canManage;
  const settledNow = props.settled ?? null;
  // 'reading' and 'failed' are not an absent price: no ledger then (gap 9).
  const costFromLedger = Array.isArray(settledNow) ? settledNow.length === 0 : settledNow === null;
  const kitchenGood = props.kind === 'food' || props.kind === 'supply';
  // The Paperwork table prints each purchase's unit cost, so it is a manager's
  // too: a staff reader's drawer draws it nowhere and reads nothing for it
  // (r39 walk-w5 F3).
  const paperShown = has('paper') && canManage;
  const detail = useRowDetail(row.id, {
    purchases: paperShown || (costShown && costFromLedger),
    paper: paperShown,
    lots: costShown && !kitchenGood,
  });
  const acts = props.actions !== false;
  const queryClient = useQueryClient();
  const [removing, setRemoving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const blocked = removeBlocked(row);
  // Only marking INACTIVE is held back; marking a row active again never strands stock.
  const toggleBlocked = row.active === true ? inactiveBlocked(row) : null;
  // What one row is called: a kitchen good is a good, a drink keeps "title".
  const thing = kitchenGood ? 'good' : 'title';
  const title = row.name ?? `This ${thing}`;
  const unit = useRestaurantSettingsStore((st) => st.measurementUnit);

  // Mark inactive / active: the legacy page's toggleActive
  // (InventoryCommandPage.tsx:345), the same PATCH /inventory/:rid/item/:id.
  // The book lists active titles only (database.service getRestaurantInventory
  // filters is_active), so a row marked inactive leaves the list.
  const toggleActive = async () => {
    if (row.active === null || toggling || toggleBlocked !== null) return;
    const next = !row.active;
    setMoreOpen(false);
    setToggling(true);
    try {
      await updateInventoryItem(row.id, { isActive: next }, props.restaurantId ?? undefined);
      toast.success(
        next ? `${title} marked active` : `${title} marked inactive. The book lists active ${thing === 'good' ? 'goods' : 'titles'} only, so it leaves this list.`,
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all });
    } catch (e) {
      const f = writeFailure(e, {
        refused: 'Nothing changed',
        act: `${title} was marked ${next ? 'active' : 'inactive'}`,
        check: 'Re-read the book before trying again.',
      });
      if (f.unknown) void queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all });
      toast.error(f.text);
    } finally {
      setToggling(false);
    }
  };

  // "Reconcile N into live": the legacy expansion's one tap (RowExpansion.tsx:207-214),
  // the same POST /inventory-ledger/inventory/:id/reconcile with the count set to
  // live + shadow. Held back while either figure is unread, since the sum would be a guess.
  //
  // The route sets LIVE to an absolute count and never touches the shadow lots
  // (record_stock_count), so a landed tap leaves live = L+S with shadow still S and
  // the row still offering the tap; each further tap would add S again. Once a tap
  // has landed, or its outcome is unknown, it is held for this title while the row
  // reads the figures from before or after that tap, and comes back only when live
  // or shadow read differently. The hold lives with the page's query client, so it
  // outlasts closing and reopening the row, but not a reload.
  const [reconciling, setReconciling] = useState(false);
  const [, bumpHold] = useState(0);
  const hold = reconcileHolds(queryClient).get(row.id);
  const held =
    hold !== undefined &&
    row.stock !== null &&
    row.shadow !== null &&
    hold.some((f) => f.live === row.stock && f.shadow === row.shadow);
  // Live and shadow are in the good's own unit: bottles say a bare figure, as they always have.
  const goodUnit = amountUnit(props.uom);
  const inBottles = goodUnit.base === 'bottle';
  const say = inBottles ? fmtCount : goodUnit.words;
  const canReconcile =
    row.stock !== null && row.shadow !== null && row.shadow > 0 && !reconciling && !held;
  const reconcileShadow = async () => {
    if (!canReconcile || row.stock === null || row.shadow === null) return;
    const before = { live: row.stock, shadow: row.shadow };
    const total = row.stock + row.shadow;
    const holdIt = (landed: boolean) => {
      reconcileHolds(queryClient).set(row.id, [before, { live: total, shadow: before.shadow }]);
      reconcileWhy(queryClient).set(row.id, landed ? 'landed' : 'unknown');
      bumpHold((n) => n + 1);
    };
    setMoreOpen(false);
    setReconciling(true);
    try {
      await reconcileItem(row.id, {
        ...(row.wineId !== null ? { wineId: row.wineId } : {}),
        actualCount: total,
        notes: 'Shadow reconciled into live',
      });
      holdIt(true);
      toast.success(`${title}: live set to ${say(total)}, the shadow ${inBottles ? 'bottles ' : ''}counted in.`);
      void queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all });
    } catch (e) {
      const f = writeFailure(e, {
        refused: 'Nothing was reconciled',
        act: `live was set to the count with the shadow ${inBottles ? 'bottles ' : ''}in it`,
        check: 'Re-read the book before trying again.',
      });
      if (f.unknown) {
        holdIt(false);
        void queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all });
      }
      toast.error(f.text);
    } finally {
      setReconciling(false);
    }
  };
  const holdWhy = held ? reconcileWhy(queryClient).get(row.id) : undefined;

  const copyName = async () => {
    setMoreOpen(false);
    try {
      await navigator.clipboard.writeText(oneLine(row.name ?? `Unnamed ${thing}`));
      toast.success('Name copied');
    } catch {
      toast.error('Could not copy to the clipboard.');
    }
  };

  const head: { k: string; v: ReactNode }[] = [];
  if (row.name) head.push({ k: 'House name', v: row.name });
  if (row.libraryName) head.push({ k: 'On the library as', v: <em>{row.libraryName}</em> });
  if (row.grape) head.push({ k: 'Grape', v: row.grape });
  // The house's measurement unit, as the legacy row reads it (RowExpansion.tsx:69,172).
  if (row.bottleSizeMl !== null)
    head.push({ k: 'Format', v: unit === 'oz' && row.bottleSizeMl > 0 ? formatVolume(row.bottleSizeMl, 'oz') : volume(row.bottleSizeMl) });
  if (row.vintage !== null) head.push({ k: 'Vintage', v: String(row.vintage) });
  // open_ml is what is LEFT in the open bottle: each pour subtracts from it
  // (inventory_lots.open_bottle_ml), as the legacy row says ("ml left").
  // G15: a failed rollup read says so; it never reads as an empty bottle.
  if (!row.rollupReadable) head.push({ k: 'Open bottle', v: 'could not be read' });
  else if (row.openMl !== null && row.openMl > 0) head.push({ k: 'Open bottle', v: `${fmtCount(row.openMl)} ml left` });

  return (
    <div
      className="iv-drop"
      // The drawer mounts an evidence-only copy beside the acts: it is named apart, never a second "opened" row.
      data-testid={acts ? 'row-dropdown' : 'row-evidence'}
      aria-label={acts ? `${title}, opened` : `${title}: the evidence`}
    >
      {has('facts') && head.length > 0 ? (
        <dl className="iv-head-facts">
          {head.map((h) => (
            <KV key={h.k} k={h.k}>
              {h.v}
            </KV>
          ))}
        </dl>
      ) : null}

      {has('facts') ? <NameThisWine inventoryId={row.id} currentName={row.name} restaurantId={props.restaurantId} /> : null}

      {has('where') || has('pace') || has('cost') || (has('orders') && 'onOrder' in props) || (has('wasted') && 'wasted' in props) ? (
        <div className="iv-drop-cols">
          {has('orders') && 'onOrder' in props ? <OnOrderEvidence load={props.onOrder} /> : null}
          {has('wasted') && 'wasted' in props ? (
            <WastedEvidence load={props.wasted} uom={props.uom ?? null} canManage={canManage} currency={currency} />
          ) : null}
          {has('where') ? <WhereTheCountComesFrom row={row} zoneName={zoneName} onOrder={props.onOrder} onCount={() => setSheet('count')} /> : null}
          {has('pace') ? <HowFastItPours row={row} uom={props.uom ?? null} kind={props.kind ?? null} restaurantId={props.restaurantId} /> : null}
          {has('cost') ? (
          <WhatItHasCost
            row={row}
            currency={currency}
            detail={detail}
            uom={props.uom ?? null}
            kind={props.kind ?? null}
            canManage={canManage}
            settled={props.settled ?? null}
          />
        ) : null}
        </div>
      ) : null}

      {paperShown ? <Paperwork detail={detail} currency={currency} providers={props.providers} thing={thing} /> : null}

      {acts ? (
      <div className="iv-actions" role="group" aria-label={`What to do with this ${thing}`}>
        <button type="button" className="iv-btn iv-focus" onClick={() => setSheet('count')}>
          Record a count
        </button>
        <button type="button" className="iv-btn iv-focus" data-seal="true" onClick={() => setSheet('order')}>
          Order more
        </button>
        {canManage ? (
          <button type="button" className="iv-btn iv-focus" onClick={() => setSheet('writeoff')}>
            Write off
          </button>
        ) : null}
        <button
          ref={moreRef}
          type="button"
          className="iv-btn iv-focus"
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((o) => !o)}
        >
          More
        </button>
        <Popover
          open={moreOpen}
          onClose={() => setMoreOpen(false)}
          anchorRef={moreRef}
          width={220}
          label={
            kitchenGood
              ? `More things to do with this good: move it between zones, reconcile shadow into live, export or copy it, mark it inactive, or remove it from inventory`
              : `More things to do with this ${thing}: move bottles between zones, record a pour by hand, reconcile shadow into live, export or copy it, mark it inactive, or remove it from inventory`
          }
        >
          <div className="iv-menu" role="menu" onKeyDown={(e) => onMenuKeys(e, moreRef.current, () => setMoreOpen(false))}>
            <button
              type="button"
              role="menuitem"
              className="iv-menu-item iv-focus"
              onClick={() => {
                setMoreOpen(false);
                setSheet('transfer');
              }}
            >
              Transfer between zones
            </button>
            {isPoured(props.uom, props.kind) ? (
              <button
                type="button"
                role="menuitem"
                className="iv-menu-item iv-focus"
                onClick={() => {
                  setMoreOpen(false);
                  setSheet('pour');
                }}
              >
                Record a pour
              </button>
            ) : null}
            {row.shadow !== null && row.shadow > 0 && held ? (
              <p className="iv-note" role="note" data-testid="reconcile-held">
                {holdWhy === 'landed'
                  ? `Reconcile is done for now: live was already set with the shadow ${inBottles ? 'bottles ' : ''}counted in, and the shadow lots still read until they are cleared. It comes back when live or shadow reads differently.`
                  : 'Reconcile is held: the last one may have landed. It comes back when live or shadow reads differently.'}
              </p>
            ) : row.shadow !== null && row.shadow > 0 ? (
              <button
                type="button"
                role="menuitem"
                className="iv-menu-item iv-focus"
                disabled={!canReconcile}
                onClick={() => void reconcileShadow()}
              >
                Reconcile {say(row.shadow)} into live
              </button>
            ) : null}
            <button type="button" role="menuitem" className="iv-menu-item iv-focus" onClick={() => void copyName()}>
              Copy the name
            </button>
            <button
              type="button"
              role="menuitem"
              className="iv-menu-item iv-focus"
              onClick={() => {
                setMoreOpen(false);
                // Legacy's right-click "Export this row": the valuation columns, as CSV, named after the title.
                void runExport([row], costColumnsFor(valuationColumns(currency.code ?? null, thing === 'good' ? 'Good' : 'Title'), canManage), rowFilename(row), title);
              }}
            >
              Export this row
            </button>
            {/* Taking a good off the list or out of the books is an owner's or a
                manager's, as a write-off is; the gateway refuses it to staff too
                (inventory r28, gap 2). */}
            {!canManage ? (
              <p className="iv-menu-note" data-testid="remove-is-a-managers">
                Removing a good or marking it inactive is for owners and managers.
              </p>
            ) : null}
            {canManage && row.active !== null ? (
              <button
                type="button"
                role="menuitem"
                className="iv-menu-item iv-focus"
                disabled={toggling || toggleBlocked !== null}
                aria-describedby={toggleBlocked ? `iv-inactive-why-${row.id}` : undefined}
                onClick={() => void toggleActive()}
              >
                {row.active ? 'Mark inactive' : 'Mark active'}
              </button>
            ) : null}
            {canManage && toggleBlocked ? (
              <p className="iv-menu-note" id={`iv-inactive-why-${row.id}`} data-testid="inactive-blocked">
                Mark inactive waits: {toggleBlocked}.
              </p>
            ) : null}
            {canManage ? (
              <button
                type="button"
                role="menuitem"
                className="iv-menu-item iv-focus"
                disabled={blocked !== null}
                aria-describedby={blocked ? `iv-remove-why-${row.id}` : undefined}
                onClick={() => {
                  setMoreOpen(false);
                  setRemoving(true);
                }}
              >
                Remove from inventory
              </button>
            ) : null}
            {canManage && blocked ? (
              <p className="iv-menu-note" id={`iv-remove-why-${row.id}`} data-testid="remove-blocked">
                Remove waits: {blocked}.
              </p>
            ) : null}
          </div>
        </Popover>
      </div>
      ) : null}

      {acts && sheet === 'count' ? <CountSheet row={row} uom={props.uom} onClose={() => setSheet(null)} /> : null}
      {acts && sheet === 'order' ? (
        <OrderSheet
          row={row}
          onClose={() => setSheet(null)}
          providers={props.providers}
          providersError={props.providersError}
          restaurantId={props.restaurantId}
          uom={props.uom}
          openOrders={openOrdersOf(props.onOrder)}
          onOrder={props.onOrder}
        />
      ) : null}
      {acts && sheet === 'writeoff' && canManage ? <WriteOffSheet row={row} uom={props.uom} onClose={() => setSheet(null)} /> : null}
      {acts && sheet === 'transfer' ? (
        <TransferSheet
          row={row}
          onClose={() => setSheet(null)}
          locations={props.locations}
          locationsUnavailable={props.locationsUnavailable}
          uom={props.uom}
        />
      ) : null}
      {acts && sheet === 'pour' && isPoured(props.uom, props.kind) ? <PourSheet row={row} onClose={() => setSheet(null)} /> : null}
      {canManage && removing && blocked === null ? (
        <RemoveFromInventoryModal
          isOpen
          items={[removeTarget(row)]}
          say={amountUnit(props.uom).words}
          onClose={() => setRemoving(false)}
          onRemoved={() => {
            setRemoving(false);
            void queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all });
            void queryClient.invalidateQueries({ queryKey: ['inventory-next'] });
          }}
        />
      ) : null}
    </div>
  );
}

/* ── column 1 ──────────────────────────────────────────────────────────── */

function WhereTheCountComesFrom({
  row,
  zoneName,
  onOrder,
  onCount,
}: {
  row: InvRow;
  zoneName: (id: string | null) => string;
  /** The same load the Order more sheet reads, so the two figures never disagree (r110 g5). */
  onOrder?: OnOrderLoad;
  onCount: () => void;
}) {
  const toPar = suggestedToPar(row, onOrder);
  const plain = suggestedToPar(row);
  const note = toParNote(onOrder);
  const zones = row.zones?.filter((z) => z.qty > 0) ?? null;
  return (
    <section className="iv-col">
      <h4 className="iv-sec">Where the count comes from</h4>
      <dl>
        <KV k="Live, till-verified" testId="drop-live">
          <span className="iv-num">{figure(row.stock)}</span>
        </KV>
        <KV k="Shadow, awaiting reconcile">
          <span className="iv-num">{figure(row.shadow)}</span>
        </KV>
        <KV k="Par · reorder point">
          <span className="iv-num">
            {row.par === null ? EM : row.par === 0 ? 'none set' : fmtCount(row.par)} · {figure(row.reorderPoint)}
          </span>
        </KV>
        <KV k="Suggested to par">
          {/* — is kept for a figure that could not be read (the footer's
              promise). A title at or above par, or with no par, is read and
              says so. */}
          {onOrder === 'reading' && plain !== null ? (
            'reading what is on order'
          ) : toPar !== null ? (
            <>
              <span className="iv-num">{fmtCount(toPar)}</span>
              {note ? ` (${note})` : null}
            </>
          ) : plain !== null ? (
            'none, with what is on its way'
          ) : row.stock === null ? (
            <span className="iv-num">{EM}</span>
          ) : row.par === null || row.par <= 0 ? (
            'no par set'
          ) : (
            'none, at or above par'
          )}
        </KV>
        <KV k="Where">
          {!row.locationsReadable || zones === null
            ? 'could not be read'
            : zones.length === 0
              ? (noZoneWord(row.stock) ?? EM)
              : zones.map((z) => `${zoneName(z.locationId)} ${fmtCount(z.qty)}`).join(' · ')}
        </KV>
        <KV k="Last counted">{row.lastCountedAt ? fmtWhen(row.lastCountedAt) : 'never counted'}</KV>
      </dl>
      <button type="button" className="iv-linkish iv-focus" onClick={onCount}>
        Record a count
      </button>
    </section>
  );
}

/** The causes a day's bar is split into, in the house's words, bottom to top. */
const LEDGER_CAUSES = [
  ['sold', 'Sold'],
  ['wasted', 'Written off'],
  ['given', 'Given away'],
  ['short', 'Found short'],
  ['other', 'Other'],
] as const;

/**
 * The last 30 house days of what left the shelf, from the stock book (r111 g1):
 * sold, written off, given away and found short stacked; found over drawn apart
 * in its own strip under the bars. The 56 px box holds its height from the
 * first frame, so the bars arriving shift nothing. A failed read says unread.
 */
export function LedgerDays({ restaurantId, id, uom, thing }: { restaurantId: string; id: string; uom: string | null; thing: string }) {
  const q = useQuery(activityQuery(restaurantId, id));
  const days = q.data?.days30 ?? null;
  const out = (d: ItemActivityDay) => LEDGER_CAUSES.reduce((n, [k]) => n + Math.max(0, d[k]), 0);
  const maxOut = days ? Math.max(0, ...days.map(out)) : 0;
  const maxOver = days ? Math.max(0, ...days.map((d) => d.over)) : 0;
  const totals = days
    ? ([...LEDGER_CAUSES, ['over', 'Found over']] as const)
        .map(([k, word]) => ({ k, word, n: days.reduce((sum, d) => sum + d[k], 0) }))
        .filter((t) => t.n !== 0)
    : [];
  // Only the refusal's own words: a failed zone READ also says "time zone" and is not "unset".
  const refusal = q.isError ? String((q.error as { response?: { data?: { message?: unknown } } })?.response?.data?.message ?? '') : '';
  const zoneUnset = /this house has no time zone set/i.test(refusal);
  const zoneUnknown = /is not a time zone this server knows/i.test(refusal);
  const note = q.isPending
    ? 'Reading the stock book…'
    : q.isError
      ? zoneUnset
        ? "The house's time zone is not set, so its days cannot be drawn. This is unread, not a shelf where nothing moved."
        : zoneUnknown
          ? "The house's time zone is not one this server knows, so its days cannot be drawn. This is unread, not a shelf where nothing moved."
        : "The stock book's days could not be read. This is unread, not a shelf where nothing moved."
      : !days
        ? `The stock book did not say this ${thing}'s days. This is unread, not a shelf where nothing moved.`
        : totals.length === 0
          ? 'Nothing left the shelf in the last 30 days of the stock book.'
          : `The last 30 days in the stock book, by the house's day.`;
  return (
    <div className="iv-ldays-wrap" data-testid="ledger-days">
      <div className="iv-ldays-box">
        {days && totals.length > 0 ? (
          <div
            className="iv-ldays"
            role="img"
            aria-label={`What left the shelf each day from ${shortDate(days[0].date)} to ${shortDate(days[days.length - 1].date)}: ${totals
              .map((t) => `${t.word.toLowerCase()} ${fmtQty(t.n, uom)}`)
              .join(', ')}`}
          >
            <div className="iv-ldays-bars">
              {days.map((d) => (
                <i
                  key={d.date}
                  title={`${shortDate(d.date)}: ${[...LEDGER_CAUSES, ['over', 'Found over'] as const]
                    .filter(([k]) => d[k] !== 0)
                    .map(([k, word]) => `${word.toLowerCase()} ${fmtQty(d[k], uom)}`)
                    .join(', ') || 'nothing'}`}
                >
                  {LEDGER_CAUSES.map(([k]) =>
                    d[k] > 0 && maxOut > 0 ? <b key={k} data-cause={k} style={{ height: `${(d[k] / maxOut) * 100}%` }} /> : null,
                  )}
                </i>
              ))}
            </div>
            <div className="iv-ldays-over" aria-hidden="true">
              {days.map((d) => (
                <i key={d.date}>{d.over > 0 && maxOver > 0 ? <b style={{ height: `${(d.over / maxOver) * 100}%` }} /> : null}</i>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      {days && totals.length > 0 ? (
        <>
          <div className="iv-barscale">
            <span>{shortDate(days[0].date)}</span>
            <span>{shortDate(days[days.length - 1].date)}</span>
          </div>
          <ul className="iv-ldays-key">
            {totals.map((t) => (
              <li key={t.k} data-cause={t.k}>
                {t.word} {fmtQty(t.n, uom)}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="iv-note" data-testid="ledger-days-note">
        {note}
      </p>
    </div>
  );
}

/**
 * The day the good runs out by its weekday pattern (r114 inventory-g2),
 * beside the flat runway the card shows. It reads the same activity the
 * Usage evidence draws (one cached key), says nothing while that read is
 * pending or failed (LedgerDays speaks for an unread book), and says nothing
 * when the shape lands on the flat date. No money, so every member sees it.
 */
function RunOutByWeekday({ restaurantId, row }: { restaurantId: string; row: InvRow }) {
  const q = useQuery(activityQuery(restaurantId, row.id));
  const [now] = useState(() => new Date());
  const r = useMemo(
    () =>
      q.data
        ? shapedRunOut({ days30: q.data.days30, velocity: row.velocity, runway: row.runway, timeZone: q.data.timeZone, now })
        : null,
    [q.data, row.velocity, row.runway, now],
  );
  if (!r || (r.kind !== 'shaped' && r.kind !== 'thin')) return null;
  return (
    <p className="iv-note" data-testid="run-out-weekday">
      {r.line}.
    </p>
  );
}

/* ── column 2 ──────────────────────────────────────────────────────────── */

function HowFastItPours({
  row,
  uom,
  kind,
  restaurantId,
}: {
  row: InvRow;
  uom: string | null;
  kind: string | null;
  restaurantId: string | null;
}) {
  const thing = kind === 'food' || kind === 'supply' ? 'good' : 'title';
  const record = useRowRecord(row.name);
  const pos = record.data?.books?.find((b) => b.book === 'pos') ?? null;
  const tillLines: TillLine[] = useMemo(
    () => (pos?.readable ? pos.ledger : []).map((l) => ({ at: l.at, qty: l.qty, unitPrice: l.unitPrice })),
    [pos],
  );
  const vel = useMemo(() => velocity(tillLines), [tillLines]);
  const hours = useMemo(() => whenItSells(tillLines), [tillLines]);
  const maxDay = Math.max(1, ...vel.days.map((d) => d.qty));
  const maxHour = Math.max(1, ...hours.buckets.map((b) => b.qty));

  // A counted good's runway is read from what is left after the use since
  // its last count (inventory_analytics), so the sentence says so. A cover the
  // card says is not counted yet gives no days here either (DD-r115-39).
  const lasts =
    row.runway === null || row.coverUncounted
      ? '.'
      : `; at that pace${row.usageSource === 'counts' ? ', counting the use since the last count,' : ''} it lasts ${fmtCount(Math.round(row.runway))} day${Math.round(row.runway) === 1 ? '' : 's'}.`;
  const between =
    row.usageSince && row.usageUntil
      ? `between the counts of ${shortDate(row.usageSince)} and ${shortDate(row.usageUntil)}`
      : 'between its last counts';
  const sentence = !row.analyticsReadable
    ? `Selling pace could not be read — the sales figures did not answer for this read. This is a read error, not a ${thing} with nothing sold.`
    : row.usageSource === 'counts'
      ? row.velocity !== null && row.velocity > 0
        ? `About ${usageWordsOf(row.velocity, uom)} a day: ${row.usageQty === null ? 'what was used' : `${fmtQty(row.usageQty, uom)} used`} ${between}${lasts}`
        : `Nothing used ${between}, so there is no runway to give.`
      : row.usageSource === null && (kind === 'food' || kind === 'supply')
        ? NOT_DRAWN_BY_SALES
    : row.velocity === null
      ? `Selling pace: unmeasured — the analytics have nothing for this ${thing} yet.`
      : row.velocity === 0
        ? 'Nothing sold lately, so there is no runway to give.'
        : row.usageSource === 'sales' && row.usageQty !== null && row.usageSince && row.usageUntil
          ? `About ${fmtPace(row.velocity)} a day (${fmtQty(row.usageQty, uom)} sold in the last ${fmtCount(Math.max(1, Math.round((Date.parse(row.usageUntil) - Date.parse(row.usageSince)) / 86_400_000)))} days, less voids)${lasts}`
          : `About ${fmtPace(row.velocity)} a day (${fmtCount(sold30(row.velocity))} sold in the last 30 days)${lasts}`;

  return (
    <section className="iv-col">
      <h4 className="iv-sec">How fast it pours</h4>
      <p className="iv-said">{sentence}</p>
      {/* No date from a cover the card says is not counted yet (DD-r115-39). */}
      {row.analyticsReadable && row.runway !== null && !row.coverUncounted && restaurantId ? (
        <RunOutByWeekday restaurantId={restaurantId} row={row} />
      ) : null}
      {record.loading ? (
        <p className="iv-note">Reading the till…</p>
      ) : record.error ? (
        <p className="iv-note">The till could not be read. This is unread, not a quiet night.</p>
      ) : vel.days.length === 0 ? (
        <>
          {/* The till book holds only wine lines the till could not match, so
              when it has no day bars the stock book's own days are drawn: every
              good, foods and recipe-drawn goods included (r111 g1). */}
          {record.error || pos?.readable === false ? (
            <p className="iv-note" data-testid="velocity-none">
              The till could not be read. This is unread, not a quiet night.
            </p>
          ) : null}
          <LedgerDays restaurantId={restaurantId ?? ''} id={row.id} uom={uom} thing={thing} />
          {/* Where it went (r113 g1): the same read, split by what took it. */}
          <WhereItWent restaurantId={restaurantId ?? ''} id={row.id} uom={uom} food={kind === 'food'} />
        </>
      ) : (
        <>
          <div className="iv-bars" role="img" aria-label={`Sold per day from ${shortDate(vel.from)} to ${shortDate(vel.to)}`}>
            {vel.days.map((d) => (
              <i
                key={d.date}
                title={`${shortDate(d.date)}: ${fmtCount(d.qty)}`}
                data-peak={d.qty >= maxDay * 0.75 ? 'true' : undefined}
                style={{ height: `${Math.max((d.qty / maxDay) * 100, 4)}%` }}
              />
            ))}
          </div>
          <div className="iv-barscale">
            <span>{shortDate(vel.from)}</span>
            <span>{shortDate(vel.to)}</span>
          </div>
          <p className="iv-note">
            {vel.days.length} day{vel.days.length === 1 ? '' : 's'} of evidence{vel.clipped ? ', capped at the last 14' : ''}.
            Days before the first till line are not drawn as zeroes.
          </p>
          {hours.buckets.length > 0 ? (
            <>
              <div className="iv-heat" style={{ gridTemplateColumns: `28px repeat(${hours.hours.length}, 1fr)` }}>
                <span />
                {hours.hours.map((h) => (
                  <span key={`h${h}`} className="iv-heat-h">
                    {h}
                  </span>
                ))}
                {DOW.map((label, dow) => [
                  <span key={`l${dow}`} className="iv-heat-d">
                    {label}
                  </span>,
                  ...hours.hours.map((h) => {
                    const b = hours.buckets.find((x) => x.dow === dow && x.hour === h);
                    return (
                      <span
                        key={`${dow}-${h}`}
                        className="iv-heat-c"
                        title={`${label} ${h}:00 — ${fmtCount(b?.qty ?? 0)}`}
                        style={{ opacity: b ? 0.18 + (b.qty / maxHour) * 0.82 : 0 }}
                      />
                    );
                  }),
                ])}
              </div>
              <p className="iv-note">
                {hours.peak ? `Busiest: ${DOW[hours.peak.dow]} at ${hours.peak.hour}:00. ` : ''}Only the hours this house
                has sold in are drawn.
              </p>
            </>
          ) : null}
        </>
      )}
    </section>
  );
}

/* ── column 3 ──────────────────────────────────────────────────────────── */

/** Said where cost is not shown to this reader, as the drawer's Cost card says it. */
export const COST_IS_A_MANAGERS = 'Cost is shown to owners and managers.';

/** The margin's own caveat, as the dish and drink cards carry FOOD_COST_TAX_NOTE. */
export const MARGIN_TAX_NOTE = 'of the bottle price as your list has it; whether that price includes tax is not recorded';

/**
 * What one bottle has cost, from a cost kept a base unit (ADR 0070): a wine
 * kept in bottles costs its WAC a bottle; a spirit kept in ml or litres costs
 * its WAC times the bottle's size. `null` where the size is not recorded or
 * the good is kept some other way, rather than comparing a bottle's price
 * with a millilitre's cost (inventory r28 audit, gap 10).
 */
export function bottleCost(wac: number, uom: string | null, bottleSizeMl: number | null): number | null {
  if (uom === null || uom === 'bottle') return wac;
  if (bottleSizeMl === null || !(bottleSizeMl > 0)) return null;
  if (uom === 'ml') return wac * bottleSizeMl;
  if (uom === 'l') return (wac * bottleSizeMl) / 1000;
  return null;
}

function WhatItHasCost({
  row,
  currency,
  detail,
  uom,
  kind,
  canManage,
  settled,
}: {
  row: InvRow;
  currency: HouseCurrency;
  detail: ReturnType<typeof useRowDetail>;
  uom: string | null;
  kind: string | null;
  canManage: boolean;
  settled: SettledProp;
}) {
  // A food or supply is costed, not priced (ADR 0051/0053): no btl · glass price,
  // margin, market or auction lots, and its costs, stored a g, ml or piece
  // (ADR 0070), read a kg, litre or piece as the drawer's cost card does
  // (ItemCards perUnit). With no unit recorded a cost cannot say what it is a,
  // so it reads as a dash, never as a guessed bottle. A drink is drawn as before.
  const good = kind === 'food' || kind === 'supply' ? kind : null;
  // A drink kept in bottles (or with no unit, a wine) reads its cost a bottle;
  // one kept by measure reads a litre, as a food does, never a bare
  // millilitre's cost that looks like a bottle's (inventory r28 audit, gap 10).
  const byBottle = uom === null || uom === 'bottle';
  const money = (n: number | null): ReactNode => {
    if (good === null && byBottle) return cellMoney(n, currency);
    if (n === null || uom === null) return EM;
    const u = perUnit(n, uom);
    return (
      <>
        {cellMoney(u.amount, currency)} <span className="iv-dim">{u.per}</span>
      </>
    );
  };
  // A delivery received at the door is booked with no cost, and its ledger
  // row is never restated when the invoice settles the price, so the ledger
  // alone said "none on the ledger" for every good bought that way. A settled
  // price (the figures route's trend) comes first; the ledger's priced
  // purchases are read only when no price was ever settled. The two are not
  // merged: a ledger line may carry the estimate that a settled price later
  // replaced, and the same delivery would then count twice.
  const figuresState = settled === 'reading' || settled === 'failed' ? settled : null;
  const points = settled === 'reading' || settled === 'failed' ? null : settled;
  const fromSettled = points !== null && points.length > 0;
  const fromLedger = !fromSettled && figuresState === null;
  const priced: Array<{ unitCost: number | null; at: string | null }> = fromSettled
    ? [...points].reverse().map((p) => ({ unitCost: p.unitCost, at: p.receivedAt }))
    : fromLedger
      ? (detail.purchases ?? []).filter((l: PurchaseLine) => l.unitCost !== null)
      : [];
  const last = priced[0] ?? null;
  const before = priced[1] ?? null;
  const unread = figuresState === 'failed' || (fromLedger && detail.purchasesError !== null);
  const reading = figuresState === 'reading' || (fromLedger && detail.purchases === null && !unread);
  const bought = (l: { unitCost: number | null; at: string | null } | null) =>
    reading ? EM : unread ? 'could not be read' : l === null ? (fromSettled ? 'none settled before it' : 'none on the ledger') : (
      <>
        {money(l.unitCost)} · {fromSettled ? 'settled ' : ''}
        {shortDate(l.at)}
      </>
    );
  const change =
    last && before && last.unitCost !== null && before.unitCost !== null && before.unitCost > 0
      ? ((last.unitCost - before.unitCost) / before.unitCost) * 100
      : null;
  // The recorded size, not the gateway's 750 for an unsized good (r33 walk).
  const sizeForCost = row.bottleSizeRecordedMl !== undefined ? row.bottleSizeRecordedMl : row.bottleSizeMl;
  const oneBottle = row.wac === null ? null : bottleCost(row.wac, uom, sizeForCost);
  const margin = row.bottle !== null && row.bottle > 0 && oneBottle !== null ? ((row.bottle - oneBottle) / row.bottle) * 100 : null;
  const noMarginWhy =
    row.bottle === null || !(row.bottle > 0)
      ? null
      : !row.rollupReadable
        ? 'the lot costs could not be read'
        : row.wac === null
        ? 'no cost yet'
        : oneBottle === null
          ? uom === 'ml' || uom === 'l'
            ? 'the bottle size is not recorded, so a bottle’s cost is not known'
            : 'its cost is not kept a bottle'
          : null;

  // Staff read stock, not what the house paid (inventory r28 audit, gap 9).
  // Before, a staff reader saw the cost here, or, with the gateway withholding
  // it (#1355), "none on the ledger", which says the good was never bought.
  if (!canManage) {
    return (
      <section className="iv-col">
        <h4 className="iv-sec">What it has cost</h4>
        <p className="iv-note" data-testid="cost-is-a-managers">
          {COST_IS_A_MANAGERS}
        </p>
        {good === null ? (
          <dl>
            <KV k="Your price">
              <span className="iv-num">
                {cellMoney(row.bottle, currency)} · {cellMoney(row.glass, currency)}
              </span>
            </KV>
          </dl>
        ) : null}
      </section>
    );
  }

  return (
    <section className="iv-col">
      <h4 className="iv-sec">What it has cost</h4>
      <dl>
        <KV k="Weighted average cost">
          {row.rollupReadable ? <span className="iv-num">{money(row.wac)}</span> : <span className="iv-dim">could not be read</span>}
          {row.wac !== null && row.costProvenance ? <span className="iv-dim"> · {row.costProvenance === 'invoice' ? 'from invoices' : 'estimated'}</span> : null}
        </KV>
        <KV k="Last bought">{bought(last)}</KV>
        <KV k="Before that">{bought(before)}</KV>
        <KV k="Was → now">
          {change === null || !last || !before ? (
            EM
          ) : (
            <span className="iv-num">
              {money(before.unitCost)} → {money(last.unitCost)} (
              {formatHousePercent(change, currency.code, { digits: 0, signed: true })})
            </span>
          )}
        </KV>
        {good !== null ? (
          <KV k="Price">
            <span className="iv-dim" data-testid="good-not-priced">
              {good === 'food' ? 'A food is costed, not priced: the dishes that use it carry the price.' : 'A supply is costed, not priced.'}
            </span>
          </KV>
        ) : (
          <>
            <KV k="Your price">
              <span className="iv-num">
                {cellMoney(row.bottle, currency)} · {cellMoney(row.glass, currency)}
              </span>
            </KV>
            <KV k="Margin on your bottle price">
              {margin === null ? (
                <>
                  {row.rollupReadable ? EM : null}
                  {noMarginWhy ? <span className="iv-dim">{row.rollupReadable ? ' ' : ''}{noMarginWhy}</span> : null}
                </>
              ) : (
                <>
                  <span className="iv-num">{formatHousePercent(margin, currency.code, { digits: 0 })}</span>{' '}
                  <span className="iv-dim" data-testid="margin-tax-note">
                    {MARGIN_TAX_NOTE}
                  </span>
                </>
              )}
            </KV>
            <KV k="Market">
              {EM} <span className="iv-dim">no market price is read</span>
            </KV>
          </>
        )}
        {good !== null ? null : (
          <KV k="Auction lots">
            {detail.lotsError ? (
              <>
                could not be read{' '}
                <button type="button" className="iv-linkish iv-focus" onClick={detail.rereadLots}>
                  Read again
                </button>
              </>
            ) : detail.lots === null
                ? EM
                : detail.lots.length === 0
                  ? 'none'
                  : `${fmtCount(detail.lots.length)} lot${detail.lots.length === 1 ? '' : 's'}, the latest sold ${shortDate(
                      detail.lots.map((l) => l.saleDate).sort().at(-1) ?? null,
                    )}`}
          </KV>
        )}
      </dl>
    </section>
  );
}

/* ── paperwork ─────────────────────────────────────────────────────────── */

function PaperActions({ line, paper }: { line: PurchaseLine; paper: PaperRead | undefined }) {
  if (!line.orderId) return <span className="iv-dim">Not tied to an order, so there is no paper to find.</span>;
  if (!paper || (paper.docs === null && paper.failed === null)) return <span className="iv-dim">Reading the paper…</span>;
  if (paper.failed) return <span className="iv-dim">The paper could not be read.</span>;
  const doc = invoiceOf(paper.docs ?? []);
  if (!doc) return <span className="iv-dim">No invoice filed for this delivery.</span>;
  return (
    <span className="iv-paper-acts">
      {doc.status === 'needs_review' ? (
        <Link className="iv-linkish iv-focus" to={`/receipts?doc=${encodeURIComponent(doc.id)}`}>
          Match this line
        </Link>
      ) : (
        <Link className="iv-linkish iv-focus" to={`/receipts?doc=${encodeURIComponent(doc.id)}`}>
          Open the invoice line
        </Link>
      )}
      {doc.ties_out === false ? (
        <Link className="iv-linkish iv-focus" to="/receipts?tab=credits">
          Claim a credit
        </Link>
      ) : null}
    </span>
  );
}

function Paperwork({
  detail,
  currency,
  providers,
  thing,
}: {
  detail: ReturnType<typeof useRowDetail>;
  currency: HouseCurrency;
  providers: Provider[] | null;
  thing: string;
}) {
  const vendorOf = (paper: PaperRead | undefined) => {
    const id = paper?.docs ? invoiceOf(paper.docs)?.provider_id : null;
    if (!id) return EM;
    return providers?.find((p) => p.id === id)?.name ?? EM;
  };
  return (
    <section className="iv-paperwork">
      <h4 className="iv-sec">Paperwork</h4>
      {detail.purchasesError ? (
        <p className="iv-note">
          The receipts could not be read. This is unread, not a {thing} never bought.{' '}
          <button type="button" className="iv-linkish iv-focus" onClick={detail.rereadPurchases}>
            Read again
          </button>
        </p>
      ) : detail.purchases === null ? (
        <p className="iv-note">Reading the receipts…</p>
      ) : detail.purchases.length === 0 ? (
        <p className="iv-note">No delivery of this {thing} is on the ledger.</p>
      ) : (
        <>
          <table className="iv-papertable">
            <thead>
              <tr>
                <th>Received</th>
                <th>Vendor</th>
                <th>Order</th>
                <th>At the door</th>
                <th>Unit</th>
                <th>Invoice</th>
                <th>
                  <span className="iv-sr">What to do</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {detail.purchases.map((line) => {
                const paper = line.orderId ? detail.paper.get(line.orderId) : undefined;
                const doc = paper?.docs ? invoiceOf(paper.docs) : null;
                return (
                  <tr key={line.id}>
                    <td data-label="Received">{shortDate(line.at)}</td>
                    <td data-label="Vendor">{vendorOf(paper)}</td>
                    <td data-label="Order">
                      {line.orderId ? (
                        <Link className="iv-linkish iv-focus" to={`/orders?order=${encodeURIComponent(line.orderId)}`}>
                          Open the order
                        </Link>
                      ) : (
                        EM
                      )}
                    </td>
                    <td data-label="At the door" className="iv-num">
                      {line.qty === null ? EM : fmtCount(line.qty)}
                    </td>
                    <td data-label="Unit" className="iv-num">
                      {cellMoney(line.unitCost, currency)}
                    </td>
                    <td data-label="Invoice">{doc ? (doc.doc_number ?? 'filed, no number') : EM}</td>
                    <td>
                      <PaperActions line={line} paper={paper} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="iv-note">
            Receipts opens at the invoice, not the line: it has no link to one line yet.{' '}
            <Link className="iv-linkish iv-focus" to="/receipts">
              All {detail.purchasesTotal ?? detail.purchases.length} receipts of this {thing}
            </Link>{' '}
            — Receipts cannot filter by {thing} yet, so this opens the whole list.
          </p>
        </>
      )}
      {/* The legacy expansion's "View ledger" (RowExpansion.tsx), same destination. */}
      <p className="iv-note">
        <Link className="iv-linkish iv-focus" to="/documents-reports" data-testid="row-view-ledger">
          View the ledger
        </Link>{' '}
        — it opens the house’s documents and reports, not this {thing} alone.
      </p>
    </section>
  );
}
