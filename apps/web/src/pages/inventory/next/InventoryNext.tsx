/**
 * /inventory, reworked — sketch INV-W4 (approved 2026-10-01), on the
 * makeover-B "Editorial" base the founder picked (inventory.md §14 INV-W4,
 * §15 "Build rulings").
 *
 * /inventory vs /cellar, in one sentence: /inventory is every title on the
 * books and the truth of its stock; /cellar is what the house pours. They
 * share the velocity helpers, the order ceremony and the bring-in sheet
 * rather than keeping two copies.
 *
 * THE TOP IS ONE SENTENCE AND ONE ROW OF CHIPS. No KPI tiles: at 7pm the first
 * thing a manager needs — what is out — has to be above the fold, so the
 * chrome is capped and the table sorts by severity (dossier E §1).
 *
 * FOUR STATES, NEVER BLURRED (ADRs 0020, 0067, 0149):
 *  - reading  — nothing for 400ms, then "Reading the stock…" over the shape of the list, then after 12s
 *               "Still reading…" (the HousePageLoader ladder);
 *  - failed   — "The stock could not be read." and nothing else is claimed;
 *  - empty    — the read answered with no titles: the first-steps card;
 *  - ready    — the book.
 * A figure that is pending or failed is "—", never 0.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { scrollBehavior } from '../../../lib/mudavym/motion';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTypedInventorySubscription } from '../../../contexts/RealtimeContext';
import { getUnresolvedLines } from '../../../services/api/posHub';
import { toast } from 'sonner';
import { Select, Sheet } from '@/components/mudavym';
import { Collapse } from '@/components/mudavym/Collapse';
import { PageHead } from '@/components/mudavym/PageHead';
import { Why } from '@/components/mudavym/Why';
import { DeliveriesToName } from '@/components/mudavym/DeliveriesToName';
import { ContextualInsights } from '@/components/insights/ContextualInsights';
import { NamingUnread } from './NameThisWine';
import { houseWordsFor } from './iv-house-words';
import { IV_DEFAULT, KIND_CHIPS, readView, writeView, type GoodKind, type IvView } from './iv-url';
import { computeAutoLocatePlan, type AutoLocateResult, type WineInput, type WineLocationScore } from '../../../lib/autoLocateEngine';
import { createInventoryItem, getNutritionCoverage, houseFieldsOf, inventoryItemKeys } from '../../../services/api/inventory';
import { isUnconfirmedWrite } from '../../../services/api/client';
import { wineRowSaved } from '../command/wineRowSaved';
import { summarizeMenuScanPersist } from '../../../lib/menuScannerPersistence';
import { fmtWhen } from '../../../lib/mudavym/format';
import { queryKeys } from '../../../lib/query-keys';
import type { InventoryItem as LegacyItem } from '../useInventoryPage';
import {
  AuctionLotStart,
  AutoLocatePreviewModal,
  CellarMapView,
  ManualReceiptWorkspace,
  MapSuspense,
  MenuScannerFlow,
  NutritionLane,
  PANEL_LOAD_FAILED,
  PanelSuspense,
  PosMappingPanel,
  StorageLocationManager,
} from './LazyPanels';
import InventoryTable from './InventoryTable';
import ItemDrawer from './ItemDrawer';
import { useDataTermsSignInBusy } from '../../../hooks/queries/useDataTerms';
import { CountBar, PhoneFilter, activeFilterCount, nextToCount } from './PhoneBook';
import { useIsPhone } from '../../../hooks/useIsPhone';
import CarryThis from './CarryThis';
import { LooseFoodsChip, LooseFoodsSheet, useLooseFoods } from './LooseFoods';
import MadeHere, { MADE_LIST_UNREAD, useMadeList } from './MadeHere';
import CountMany from './CountMany';
import CountWhere, { type CountChoice } from './CountWhere';
import CarryMany from './CarryMany';
import { removeBlocked, removeTarget } from './RowDropdown';
import { RemoveFromInventoryModal } from '../../../components/inventory/RemoveFromInventoryModal';
import { blank, forHouse, costColumnsFor, daysSinceCountedCell, oneLine, runExport, today, valuationColumns, valueCell, wacCell } from './iv-export';
import { COUNT_DUE_DAYS } from '../command/bits';
import {
  CHIPS,
  PRICE_SIGNAL_CAPPED_WORDS,
  PRICE_SIGNAL_WORDS,
  UNUSED_WORDS,
  TAX_BASIS_WORDS,
  priceSignalsCapped,
  priceSignalsHaveBasis,
  priceBasisUnstated,
  priceSignalsReadable,
  chipMatch,
  EM,
  inZone,
  latestCount,
  noZoneWord,
  headWords,
  severity,
  countDue,
  searchHit,
  recipeNoteOf,
  ofType,
  ALL_WINE,
  typeLabel,
  readSentence,
  MAP_WORDS,
  mapTone,
  SORT_LABEL,
  sortRows,
  sortWords,
  fmtCount,
  useInventoryNextData,
  useWarmRow,
  type ChipId,
  type InvRow,
  type SortId,
  type Waiting,
} from './useInventoryNextData';
import { SlidingPill } from '../../../components/mudavym/SlidingPill';
import './inventory-next.css';

const SANS = "'DM Sans', system-ui, sans-serif";
const MARK_AFTER_MS = 400;
const SLOW_AFTER_MS = 12_000;

/** The HousePageLoader ladder (HousePageLoader.tsx:21-37), for a read rather than a chunk. */
function useLadder(active: boolean): 'silent' | 'reading' | 'slow' {
  const [stage, setStage] = useState<'silent' | 'reading' | 'slow'>('silent');
  useEffect(() => {
    if (!active) {
      setStage('silent');
      return;
    }
    const a = setTimeout(() => setStage('reading'), MARK_AFTER_MS);
    const b = setTimeout(() => setStage('slow'), SLOW_AFTER_MS);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [active]);
  return stage;
}

/* ── the quiet line ─────────────────────────────────────────────────────── */

function QuietLine({
  invoices,
  deliveries,
  outbox,
  onName,
  naming,
}: {
  invoices: Waiting;
  deliveries: Waiting;
  outbox: Waiting;
  onName: () => void;
  naming: boolean;
}) {
  const bits: JSX.Element[] = [];
  if (invoices.n !== null && invoices.n > 0) {
    bits.push(
      <span key="inv">
        {invoices.capped ? `${fmtCount(invoices.n)} or more` : fmtCount(invoices.n)} invoice{invoices.n === 1 ? '' : 's'}{' '}
        {invoices.n === 1 ? 'waits' : 'wait'} for a match ·{' '}
        <Link to="/receipts" className="iv-linkish iv-focus">
          Open in Receipts
        </Link>
      </span>,
    );
  } else if (invoices.failed) {
    bits.push(<span key="inv">Whether invoices wait for a match could not be read.</span>);
  }
  if (deliveries.n !== null && deliveries.n > 0) {
    bits.push(
      <span key="del">
        {deliveries.n} delivered line{deliveries.n === 1 ? '' : 's'} {deliveries.n === 1 ? 'waits' : 'wait'} for
        {deliveries.n === 1 ? ' its' : ' their'} item ·{' '}
        <button type="button" className="iv-linkish iv-focus" aria-expanded={naming} onClick={onName}>
          {naming ? 'Hide' : 'Name them'}
        </button>
      </span>,
    );
  } else if (deliveries.failed) {
    bits.push(<span key="del">Whether delivered lines wait for their item could not be read.</span>);
  }
  if (outbox.n !== null && outbox.n > 0) {
    bits.push(
      <span key="out">
        {outbox.n} spot count{outbox.n === 1 ? '' : 's'} {outbox.n === 1 ? 'waits' : 'wait'} on this device; queued is
        never confirmed
      </span>,
    );
  } else if (outbox.failed) {
    bits.push(<span key="out">The counts held on this device could not be read.</span>);
  }
  if (bits.length === 0) return null;
  return (
    <p className="iv-quiet" role="status" data-testid="inventory-quiet-line">
      {bits.map((b, i) => (
        <span key={i} className="iv-quiet-bit">
          {b}
        </span>
      ))}
    </p>
  );
}

/**
 * What waits on a person, folded to one line that says how many things. A
 * check that could not be read is said on that line, never folded away.
 *
 * The line is there from the first frame at its full height, with the unread
 * reads beside it: both land seconds after the list, and a line that arrived
 * then pushed the search box and every row down (0.05 to 0.08 on a phone).
 */
function Waits({
  what,
  unread,
  pending,
  open,
  onToggle,
  beside,
  children,
}: {
  what: string[];
  unread: boolean;
  /** A check is still out, so "nothing waits" is not known yet. */
  pending: boolean;
  open: boolean;
  onToggle: () => void;
  beside: ReactNode;
  children: ReactNode;
}) {
  const some = what.length > 0 || unread;
  return (
    <section className="iv-waits" data-testid="inventory-waits">
      <div className="iv-waits__line">
        {some ? (
          <button type="button" className="iv-waits__head iv-focus" aria-expanded={open} onClick={onToggle}>
            <span>
              {what.length > 0 ? `To settle: ${what.join(', ')}` : null}
              {unread ? (what.length > 0 ? '. Another check could not be read' : 'What waits to be settled could not be read') : null}
            </span>
            <span className="iv-turn" data-open={open} aria-hidden="true" />
          </button>
        ) : (
          <p className="iv-waits__none">{pending ? null : 'Nothing waits to be settled.'}</p>
        )}
        {beside}
      </div>
      <Collapse open={open && some}>
        <div className="iv-waits__body">{children}</div>
      </Collapse>
    </section>
  );
}

/** What did not answer, in one line; a phone gives the count and the footer names them. */
function UnreadLine({ unread, short, onRead }: { unread: string[]; short: boolean; onRead: () => void }) {
  if (unread.length === 0) return null;
  return (
    <div className="iv-unread" role="status" data-testid="inv-unread">
      {short ? (
        <button type="button" className="iv-unread__btn iv-focus" onClick={onRead}>
          <span>{unread.length} unread.</span> <span className="iv-unread__do">Read again</span>
        </button>
      ) : (
        <>
          <span>
            {`Unread: ${unread.slice(0, unread.length > 2 ? 1 : 2).map((u) => u.split(', so ')[0]).join(', ')}${unread.length > 2 ? ` and ${unread.length - 1} more` : ''}.`}
          </span>{' '}
          <button type="button" className="iv-linkish iv-focus" onClick={onRead}>
            Read again
          </button>
        </>
      )}
    </div>
  );
}

/* ── the page ───────────────────────────────────────────────────────────── */

export default function InventoryNext() {
  const data = useInventoryNextData();
  const warmRow = useWarmRow(data.canManage);
  const queryClient = useQueryClient();
  // INV-W38: the view is the URL (iv-url.ts), so a reload, Back or a sent
  // link keeps it, and the links other pages send here land where they say.
  const [params, setParams] = useSearchParams();
  const { chip, q: query, zone, type, sort, view, kind, open: openParam, cols } = useMemo(() => readView(params), [params]);
  const setV = useCallback(
    (patch: Partial<IvView>) => setParams((cur) => writeView(cur, { ...readView(cur), ...patch }), { replace: true }),
    [setParams],
  );
  // The list says what is running low; every other column is one tap away.
  const fullList = cols === 'all';
  // A row opened here is a history step, so Back closes the drawer; one
  // opened by a link closes in place, so Close never leaves the page.
  const navigate = useNavigate();
  const openedHere = useRef(false);
  const openItem = (id: string) => {
    openedHere.current = true;
    setParams((cur) => writeView(cur, { ...readView(cur), open: id }));
  };
  const closeItem = () => {
    if (openedHere.current) navigate(-1);
    else setV({ open: null });
    openedHere.current = false;
    setCountFirst(false);
    setUsedFirst(false);
  };
  // Stepping to the next or previous good replaces ?open=, so Back still closes the drawer in one step.
  const stepGood = (id: string) => {
    setParams((cur) => writeView(cur, { ...readView(cur), open: id }), { replace: true });
    setCountFirst(false);
    setUsedFirst(false);
    document.getElementById(`iv-row-${id}`)?.scrollIntoView?.({ block: 'nearest', behavior: 'auto' });
  };
  // The phone is a count mode for staff (critic c3 round 3, item 13); the Count bar opens the count itself.
  const phone = useIsPhone();
  const [countFirst, setCountFirst] = useState(false);
  // The "Used in" count opens the drawer scrolled to where the good is used.
  const [usedFirst, setUsedFirst] = useState(false);
  useEffect(() => {
    if (openParam !== null) return;
    openedHere.current = false;
    // Browser Back closes the drawer without closeItem: the next good must not inherit
    // the Used in scroll or the count sheet the last one was opened for.
    setCountFirst(false);
    setUsedFirst(false);
  }, [openParam]);
  const [panel, setPanel] = useState<null | 'scanner' | 'locations' | 'pos' | 'receipt' | 'auction' | 'carry' | 'loosefoods'>(null);
  // r108 g14: the goods the nutrition lane walks, fixed when it opens so a save does not reshuffle it.
  const [lane, setLane] = useState<Array<{ id: string; name: string; kind: string }> | null>(null);
  const [autoLocate, setAutoLocate] = useState<AutoLocateResult | null>(null);
  // A panel's file that could not load: say so, close it (ADR 0020).
  const failPanel = useCallback(() => {
    toast.error(PANEL_LOAD_FAILED);
    setPanel(null);
    setAutoLocate(null);
  }, []);
  const [includeAssigned, setIncludeAssigned] = useState(false);
  // The delivered-order bell links to ?name-delivery=<order>; the card opens for it.
  const [naming, setNaming] = useState(() => params.has('name-delivery'));
  const termsBusy = useDataTermsSignInBusy();
  const searchRef = useRef<HTMLInputElement>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [waitsOpen, setWaitsOpen] = useState(() => params.has('name-delivery'));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [askCount, setAskCount] = useState(false);
  const ladder = useLadder(data.state === 'reading');

  const rows = data.rows;
  const locs = data.locations;
  // ?highlight= may carry a wine id; the open row is always a row id.
  const openId = useMemo(() => {
    if (openParam === null || !rows) return openParam;
    return (rows.find((r) => r.id === openParam) ?? rows.find((r) => r.wineId === openParam))?.id ?? openParam;
  }, [openParam, rows]);
  // A title opened by a link is brought into view once, when its row is drawn.
  const linkedOpen = useRef(openParam);
  // Before the paint and at once: a page painted at the top and then carried
  // to a good 60,000 px down moves every row on the screen (r106 F6).
  useLayoutEffect(() => {
    if (linkedOpen.current === null || openId === null || !rows?.some((r) => r.id === openId)) return;
    linkedOpen.current = null;
    document.getElementById(`iv-row-${openId}`)?.scrollIntoView?.({ block: 'center', behavior: 'instant' });
  }, [openId, rows]);
  const zoneName = (id: string | null): string => {
    if (id === null) return 'Unassigned';
    // Failed or still reading: either way the names are unread, so "not on the list" would be a guess.
    if (locs.unavailable || locs.loading) return 'a zone (names unread)';
    return locs.list.find((l) => l.id === id)?.name ?? 'a zone not on the list';
  };

  // "/" jumps to search, as the legacy page and the sketch's key line have it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // A chip whose count could not be read cannot hold the list (INV-W29).
  // Price signals: only a house's own reader sees them (they are cost), only when the read answered and
  // some good has two settled deliveries to compare (r104 g3).
  const priceRead: 'staff' | 'unread' | 'nothing' | 'ready' = !data.canManage
    ? 'staff'
    : !priceSignalsReadable(rows ?? [])
      ? (rows ?? []).length === 0
        ? 'nothing'
        : 'unread'
      : priceSignalsHaveBasis(rows ?? [])
        ? 'ready'
        : 'nothing';
  // r108 inventory-1: the chip names the tax basis its moves are on.
  const priceTitle = useMemo(() => {
    const now = Date.now();
    const on = [...new Set((rows ?? []).filter((r) => chipMatch(r, 'price', now)).map((r) => r.settledCostTaxBasis))]
      .filter((b): b is 'net' | 'gross_cost' => b === 'net' || b === 'gross_cost')
      .map((b) => TAX_BASIS_WORDS[b]);
    return on.length ? `${PRICE_SIGNAL_WORDS}. Compared here: ${on.join('; ')}.` : PRICE_SIGNAL_WORDS;
  }, [rows]);
  // DD-r108-36: which goods have their nutrition recorded, read whole by the
  // gateway. Ids only, so every reader of the list sees it. Pending or failed
  // is never "every good is missing": the chip is held, and says why.
  const nutCov = useQuery({
    queryKey: inventoryItemKeys.nutritionCoverage(data.rid ?? ''),
    queryFn: () => getNutritionCoverage(data.rid as string),
    enabled: Boolean(data.rid),
    staleTime: 60_000,
    retry: false,
  });
  // A failed re-read holds the chip even when an earlier answer is still cached:
  // the count would otherwise stand as if it had just been read.
  const recorded = useMemo(() => (nutCov.data && !nutCov.isError ? new Set(nutCov.data.recordedItemIds) : null), [nutCov.data, nutCov.isError]);
  // A food or supply is a house item with its own kind (house-items, #862);
  // every other row is a drink. The kind chips show once the house carries one.
  const goodOf = useMemo(() => {
    const k = new Map(data.rawItems.map((i) => [i.id, houseFieldsOf(i).kind]));
    return (r: InvRow): GoodKind => {
      const own = k.get(r.id) ?? r.kind;
      return own === 'food' || own === 'supply' ? own : 'drink';
    };
  }, [data.rawItems]);
  const activeChip: ChipId =
    (chip === 'dead' && data.paceUnread) ||
    (chip === 'price' && priceRead !== 'ready') ||
    (chip === 'unused' && data.useCountsRead !== 'ready') ||
    (chip === 'nutrition' && recorded === null)
      ? 'all'
      : chip;
  const chipCounts = useMemo(() => {
    const now = Date.now();
    const m = new Map<ChipId, number>();
    for (const c of CHIPS) m.set(c.id, (rows ?? []).filter((r) => chipMatch(r, c.id, now, recorded, goodOf(r))).length);
    return m;
  }, [rows, recorded, goodOf]);
  const chipCount = (id: ChipId) => {
    const k = chipCounts.get(id);
    return k === undefined ? EM : fmtCount(k);
  };

  // INV-W30: wines first by style, then every other drink by its kind. The
  // shared Select has no option groups, so when the house holds more than
  // wine the group is said in the label ("Wine · Red") and one "All wine"
  // choice leads it; a house of wine alone keeps the plain style words.
  const typeOptions = useMemo(() => {
    const all = rows ?? [];
    const keys = (wine: boolean) =>
      [...new Set(all.filter((r) => (r.kind === 'wine') === wine).map((r) => r.type))]
        .filter((t): t is string => t !== null && t !== 'unclassified')
        .sort(); // keys are folded and lower-case, so key order is label order
    const wines = keys(true);
    const others = keys(false);
    const mixed = wines.length > 0 && others.length > 0;
    const wineWord = (t: string) =>
      t === 'wine' ? (mixed ? 'Wine · style not recorded' : 'Wine, style not recorded') : mixed ? `Wine · ${typeLabel(t)}` : typeLabel(t);
    const opts = [
      ...(mixed ? [{ value: ALL_WINE, label: 'All wine' }] : []),
      ...wines.map((t) => ({ value: t, label: wineWord(t) })),
      ...others.map((t) => ({ value: t, label: typeLabel(t) })),
    ];
    if (all.some((r) => r.type === 'unclassified')) opts.push({ value: 'unclassified', label: 'Not classified' });
    // With the library unread a missing type is unknown, not "not recorded" (INV-W28).
    if (data.libraryAnswered && all.some((r) => r.type === null)) opts.push({ value: 'none', label: 'Type not recorded' });
    return opts;
  }, [rows, data.libraryAnswered]);

  const words = useMemo(() => houseWordsFor((rows ?? []).map(goodOf)), [rows, goodOf]);
  const recipeNamesOf = data.recipeNamesOf ?? null;
  const recipesUnread = data.recipesRead === 'unread';
  // The exported files head the name column the way the page does.
  const nameHead = words.one === 'good' ? 'Good' : 'Title';
  // r113 g4: the house's made components, apart from the goods: their own chip and table, never rows.
  const made = useMadeList(data.rid);
  const [madeOpen, setMadeOpen] = useState<string | null>(null);
  const carriesMade = made.isError || (made.data?.length ?? 0) > 0;
  const carriesGoods = kind !== '' || (rows ?? []).some((r) => goodOf(r) !== 'drink');
  const visible = useMemo(() => {
    if (!rows) return [];
    const now = Date.now();
    const zn = (id: string | null) => (id === null ? 'Unassigned' : (locs.list.find((l) => l.id === id)?.name ?? null));
    const listed: InvRow[] = [];
    for (const r of rows) {
      if (!(chipMatch(r, activeChip, now, recorded, goodOf(r)) && (kind === '' || goodOf(r) === kind) && inZone(r, zone) && ofType(r, type)))
        continue;
      // A row found only through a recipe that uses it says which (r114 g4): "In Negroni".
      const hit = searchHit(r, query, zn, recipeNamesOf);
      if (!hit) continue;
      const note = recipeNoteOf(hit.via);
      listed.push(note ? { ...r, recipeNote: note } : r);
    }
    return sortRows(listed, sort);
  }, [rows, activeChip, kind, goodOf, zone, type, query, sort, locs.list, recorded, recipeNamesOf]);

  // ── Row selection, ported from the legacy page (NEW-064, InventoryCommandPage.tsx:507-531).
  // Keyed by restaurant_inventory id. A house switch or a filter change empties
  // it, so an action never reaches a row the person can no longer see.
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [removeSel, setRemoveSel] = useState<InvRow[] | null>(null);
  // Count many (inventory r36 gap 6): the listed or the selected titles, one box each.
  const [counting, setCounting] = useState<{ rows: InvRow[]; what: string } | null>(null);
  // Carry many (inventory r40): a pasted list of goods, one a line.
  const [carryingMany, setCarryingMany] = useState(false);
  const uomOf = useMemo(() => {
    const u = new Map(data.rawItems.map((i) => [i.id, houseFieldsOf(i).uom]));
    return (r: InvRow) => u.get(r.id) ?? null;
  }, [data.rawItems]);
  useEffect(() => {
    setSelected(new Set());
  }, [data.rid, activeChip, zone, type, query, view]);
  const visibleIds = useMemo(() => visible.map((r) => r.id), [visible]);
  // The drawer steps through the order it was opened in (r114 g1). A count from the drawer refetches
  // the list and re-sorts it, and on a chip the counted good leaves it; stepping the live list skipped
  // the rest of Out or lost the buttons. The snapshot is taken when the drawer opens (or while the open
  // good is not in it, as a link opened before the rows came) and dropped when the drawer closes. Filters,
  // sort and search cannot change under an open drawer, so they re-take it by closing.
  const stepSnap = useRef<string[] | null>(null);
  if (openId === null) stepSnap.current = null;
  else if (stepSnap.current === null || !stepSnap.current.includes(openId)) stepSnap.current = visibleIds;
  const liveIds = new Set((rows ?? []).map((r) => r.id));
  const stepIds = (stepSnap.current ?? visibleIds).filter((id) => liveIds.has(id));
  // Said under the steps when the open good no longer matches what the list was narrowed to.
  const leftList = useMemo(() => {
    const open = rows?.find((r) => r.id === openId);
    if (!open || visibleIds.includes(open.id) || !stepSnap.current?.includes(open.id)) return null;
    if (!chipMatch(open, activeChip, Date.now(), recorded, goodOf(open))) {
      return `No longer in ${CHIPS.find((c) => c.id === activeChip)?.label ?? 'this list'} after the last change`;
    }
    return 'No longer in this list after the last change';
  }, [rows, openId, visibleIds, activeChip, recorded, goodOf]);
  const selectedRows = useMemo(() => visible.filter((r) => selected.has(r.id)), [visible, selected]);
  const toggleSelect = useCallback((id: string) => {
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }, []);
  const selectAllVisible = useCallback(() => {
    setSelected((prev) =>
      visible.length > 0 && visible.every((r) => prev.has(r.id)) ? new Set() : new Set(visible.map((r) => r.id)),
    );
  }, [visible]);
  const clearSelect = useCallback(() => setSelected(new Set()), []);

  // The legacy table's keys (InventoryCommandPage.tsx:772-830), on this table:
  // Cmd/Ctrl+A selects every listed title, Escape clears the selection, the
  // arrows step between titles, and Space on a focused title ticks it. Enter on
  // a focused title opens it, as any button does. Nothing fires while typing
  // or while a panel or the remove modal is open.
  const keyBlocked = view !== 'table' || panel !== null || removeSel !== null;
  useEffect(() => {
    if (keyBlocked) return;
    const titles = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.iv-titlebtn[data-row-id]'));
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (typing) return;
      // A sheet, a menu or a list box owns its own keys.
      if (t?.closest?.('[role="dialog"],[role="menu"],[role="listbox"]')) return;
      if ((e.metaKey || e.ctrlKey) && (e.key === 'a' || e.key === 'A')) {
        e.preventDefault();
        setSelected(new Set(visible.map((r) => r.id)));
        return;
      }
      if (e.metaKey || e.ctrlKey) return;
      if (e.key === 'Escape' && selected.size > 0) {
        clearSelect();
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const list = titles();
        if (list.length === 0) return;
        e.preventDefault();
        const at = list.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          e.key === 'ArrowDown' ? list[at < 0 ? 0 : Math.min(list.length - 1, at + 1)] : list[at <= 0 ? 0 : at - 1];
        next.focus();
        next.scrollIntoView?.({ block: 'nearest' });
        return;
      }
      if (e.key === ' ' && t instanceof HTMLElement && t.matches('.iv-titlebtn[data-row-id]')) {
        e.preventDefault();
        toggleSelect(t.dataset.rowId as string);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keyBlocked, visible, selected.size, clearSelect, toggleSelect]);

  // Cross-page stock events (a delivery booked, another tab's change): the
  // legacy page refetches on each (InventoryCommandPage.tsx:256), and so does this one.
  useTypedInventorySubscription(
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all });
    }, [queryClient]),
  );

  // POS lines that rang up and moved no stock (InventoryCommandPage.tsx:397-408,
  // 1115-1142). A failed read is said, never drawn as an empty queue.
  const posQueue = useQuery({
    queryKey: ['pos-hub', 'unresolved', data.rid],
    queryFn: () => getUnresolvedLines(data.rid ?? undefined),
    enabled: Boolean(data.rid),
    staleTime: 60_000,
    retry: false,
  });
  const posOpen = posQueue.data?.summary?.open_lines ?? 0;
  // Dish lines naming no good (r109 g4): read only for an owner or a manager.
  const looseFoods = useLooseFoods(data.rid, data.canManage);
  // The gateway reads the newest 2,000 open lines at most; past that the
  // count is a floor (ADR 0067's `truncated`) and is said as one.
  const posFloor = posQueue.data?.summary?.truncated === true;

  const selBlocked = selectedRows.filter((r) => removeBlocked(r) !== null).length;
  const copySelectedNames = async () => {
    // One line per name: a newline inside a name would split it into two on paste.
    const names = selectedRows.map((r) => oneLine(r.name ?? `Unnamed ${words.one}`)).join('\n');
    try {
      if (!navigator.clipboard) throw new Error('no clipboard');
      await navigator.clipboard.writeText(names);
      toast.success(`Copied ${fmtCount(selectedRows.length)} ${selectedRows.length === 1 ? 'name' : 'names'}`);
    } catch {
      toast.error('The names could not be copied on this device.');
    }
  };

  const zoneUnread = zone !== '' ? (rows ?? []).filter((r) => r.zones === null).length : 0;
  const filtered = activeChip !== 'all' || zone !== '' || type !== '' || query.trim() !== '';
  /** The filters in force, named in the footer beside a way out (INV-W25). */
  const filterWords = [
    activeChip !== 'all' ? (CHIPS.find((c) => c.id === activeChip)?.label ?? null) : null,
    zone !== '' ? (zone === 'none' ? 'Unassigned' : (locs.list.find((l) => l.id === zone)?.name ?? 'a zone')) : null,
    type !== '' ? (typeOptions.find((o) => o.value === type)?.label ?? type) : null,
    query.trim() !== '' ? `“${query.trim()}”` : null,
  ]
    .filter((w): w is string => w !== null)
    .join(' · ');

  const clearFilters = () => {
    setV({ chip: 'all', zone: '', type: '', q: '' });
  };

  const refreshStock = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all });
  };

  // Auto-Locate, ported from the legacy page (InventoryCommandPage.tsx:306-340).
  // The engine takes legacy rows keyed by WINE id, the key the mappings use.
  // Legacy planned against whatever it held, so a failed mappings read planned
  // every title as unassigned and a missing count as 0. Here the plan waits for
  // both reads, and a title whose count was not read is left out and named.
  const autoLocateInputs = (): { wines: WineInput[]; left: number } => {
    const sale = new Map(data.rawItems.map((i) => [i.id, (i as { saleType?: unknown }).saleType]));
    const wines: WineInput[] = [];
    let left = 0;
    for (const r of rows ?? []) {
      if (r.wineId === null || r.stock === null || r.shadow === null) {
        left += 1;
        continue;
      }
      const saleType = sale.get(r.id);
      wines.push({
        id: r.wineId,
        name: r.name ?? `Unnamed ${words.one}`,
        type: r.type ?? '',
        liveStock: r.stock,
        shadowStock: r.shadow,
        saleType: typeof saleType === 'string' ? saleType : undefined,
      } as unknown as WineInput);
    }
    return { wines, left };
  };
  const planAutoLocate = (withAssigned: boolean): AutoLocateResult | null => {
    if (locs.loading || locs.mappingsLoading) {
      toast.error('Auto-Locate waits: the storage locations and what is already in them are still being read.');
      return null;
    }
    if (locs.unavailable || locs.mappingsUnavailable) {
      toast.error(
        'Auto-Locate waits: the storage locations, or what is already in them, could not be read. Planning without them would place bottles that are already placed.',
      );
      return null;
    }
    const { wines, left } = autoLocateInputs();
    if (left > 0) {
      toast.message(
        `${fmtCount(left)} ${left === 1 ? 'title is' : 'titles are'} left out of the plan: ${left === 1 ? 'its count was' : 'their counts were'} not read, or ${left === 1 ? 'it is' : 'they are'} not tied to a library title.`,
      );
    }
    return computeAutoLocatePlan(wines, locs.list, locs.mappings, { skipAssigned: !withAssigned });
  };
  const handleAutoLocate = () => {
    const plan = planAutoLocate(includeAssigned);
    if (plan) setAutoLocate(plan);
  };
  // The count is what the server accepted, not what was asked for (legacy :318).
  const confirmAutoLocate = async (selected: WineLocationScore[]) => {
    setAutoLocate(null);
    const { assigned, failed } = await locs.assignMany(
      selected.map((a) => ({ wineId: a.wineId, locationId: a.locationId, quantity: a.quantity })),
    );
    const plural = (n: number) => `${fmtCount(n)} wine${n === 1 ? '' : 's'}`;
    if (failed === 0) toast.success(`${plural(assigned)} assigned to locations`);
    else if (assigned === 0) toast.error(`No wines were assigned: ${plural(failed)} could not be saved`);
    else toast.warning(`${plural(assigned)} assigned; ${plural(failed)} could not be saved`);
  };

  // The auction start's carry: legacy's onCarry (InventoryCommandPage.tsx:1683),
  // the same POST /inventory/:rid/items. The lot links to the
  // restaurant_inventory row this write returns.
  const carryAuctionLot = async ({
    wine,
    quantity,
    costPerBottle,
  }: {
    wine: { id: string };
    quantity: number;
    costPerBottle: number;
  }): Promise<{ inventoryId: string }> => {
    let created: unknown;
    try {
      created = await createInventoryItem(
        {
          wineId: wine.id,
          stockLive: quantity,
          thresholdMin: 0,
          // A person typed the hammer price, so the figure is `manual`.
          costPerBottle,
          costProvenance: 'manual',
        } as unknown as Parameters<typeof createInventoryItem>[0],
        data.rid ?? undefined,
      );
    } catch (e) {
      // A lost answer may have written the row, and a refusal that names the
      // row did: re-read so the book shows it.
      if (isUnconfirmedWrite(e) || wineRowSaved(e)) refreshStock();
      throw e;
    }
    refreshStock();
    return { inventoryId: (created as { id: string }).id };
  };

  // The legacy count sheet's Observation column (InventoryCommandPage.tsx:534-567),
  // from what this page read. A figure that was not read adds no note: an
  // unread runway is not "no risk", and the row's own "never counted" (RowDropdown) reads a
  // missing count date the same way. The market notes are left out because no market price is read.
  const countObservation = (r: InvRow): string => {
    const notes: string[] = [];
    if (r.analyticsReadable && r.deadStock)
      notes.push(`Dead stock${r.daysSinceSale !== null ? `, no sale in ${r.daysSinceSale}d` : ''}; consider clearing it`);
    if (r.runway !== null && r.runway <= 3) notes.push(`Stock-out risk, ${Math.round(r.runway)}d runway`);
    else if (r.runway !== null && r.runway <= 5) notes.push(`Reorder soon, ${Math.round(r.runway)}d runway`);
    if (r.shadow !== null && r.shadow > 0) notes.push(`Shadow ${r.shadow}; reconcile after this count`);
    if (r.lastCountedAt === null) notes.push('Never counted');
    else if (r.lastCountedAt !== null) {
      const days = Math.floor((Date.now() - Date.parse(r.lastCountedAt)) / 86_400_000);
      if (Number.isFinite(days) && days > COUNT_DUE_DAYS) notes.push(`Count overdue, ${days}d`);
    }
    if (r.velocity !== null && r.velocity > 0 && r.par !== null && r.par > 0 && r.stock !== null && r.shadow !== null && r.stock + r.shadow > r.par * 3)
      notes.push('Overstocked against par');
    return notes.join('; ');
  };

  const exportCountSheet = () =>
    runExport<InvRow>(
      visible,
      forHouse(!words.bottles, [
        {
          header: 'Location',
          value: (r) => {
            if (r.zones === null) return '';
            const first = r.zones.find((z) => z.locationId !== null && z.qty > 0);
            if (first) return zoneName(first.locationId);
            if (r.zones.some((z) => z.qty > 0)) return 'Unassigned';
            return noZoneWord(r.stock) ?? '';
          },
        },
        { header: nameHead, value: (r) => r.name ?? '' },
        { header: 'Producer', value: (r) => r.producer ?? '' },
        { header: 'Vintage', value: (r) => blank(r.vintage) },
        { header: 'Type', value: (r) => (r.type === null ? '' : typeLabel(r.type)) },
        { header: 'Bottle size (ml)', value: (r) => blank(r.bottleSizeMl) },
        { header: 'System qty (live)', value: (r) => blank(r.stock) },
        { header: 'System qty (shadow)', value: (r) => blank(r.shadow) },
        { header: 'Par', value: (r) => blank(r.par) },
        { header: 'Counted qty', value: () => '' },
        { header: 'Variance', value: () => '' },
        // Legacy's columns (InventoryCommandPage.tsx:605-660), with Last counted kept
        // beside Days since counted. An unread figure stays blank, never a 0.
        { header: 'Days since counted', value: (r) => daysSinceCountedCell(r.lastCountedAt) },
        { header: 'Last counted', value: (r) => r.lastCountedAt ?? '' },
        { header: 'Velocity/day', value: (r) => (r.velocity === null ? '' : r.velocity.toFixed(2)) },
        { header: 'Runway d', value: (r) => (r.runway === null ? '' : Math.round(r.runway)) },
        { header: 'WAC', value: wacCell },
        { header: 'Value', value: valueCell },
        { header: 'Observation', value: (r) => countObservation(r) },
      ]),
      `inventory-count-${today()}`,
      'Inventory count sheet',
    );

  const valuation = valuationColumns(data.currency.code ?? null, nameHead, !words.bottles);

  const exportValuation = () =>
    runExport(visible, valuation, `inventory-valuation-${today()}`, 'Inventory valuation');

  // A tool opens its own sheet, so the tools close first: one overlay at a time.
  const tool = (act: () => void) => () => {
    setToolsOpen(false);
    act();
  };

  const listedWhat = visible.length === 1 ? `the listed ${words.one}` : `the ${fmtCount(visible.length)} listed ${words.many}`;
  const countChoices = (): CountChoice[] => {
    const now = Date.now();
    const all = sortRows(rows ?? [], 'needs');
    const low = all.filter((r) => severity(r) < 2);
    const due = all.filter((r) => countDue(r, now));
    return [
      { key: 'low', label: 'Running low', rows: low, what: 'what is running low' },
      { key: 'due', label: 'Count due', rows: due, what: 'what is due' },
      ...(locs.unavailable || locs.loading ? [] : locs.list)
        .map((l) => ({ key: l.id, label: l.name, rows: all.filter((r) => inZone(r, l.id)), what: l.name }))
        .filter((c) => c.rows.length > 0),
      { key: 'listed', label: visible.length === all.length ? 'Everything' : 'What is listed now', rows: visible, what: listedWhat },
    ];
  };

  // The prices sit in the list under this sheet: they are shown, and brought into view.
  const showPrices = () => {
    setV({ cols: 'all' });
    document.querySelector('.iv-page .iv-toolbar')?.scrollIntoView?.({ behavior: scrollBehavior(), block: 'start' });
  };

  const nameable = useMemo(() => data.rawItems.map((i) => ({ inventoryId: i.id, name: i.wineName ?? null })), [data.rawItems]);

  const crumb = rows === null ? null : latestCount(rows);

  // The bell's older ?verify=<order> link: a delivery is checked at the door
  // now, on Receiving, which opens that order (ReceivingNext reads ?order=).
  const verifyOrder = params.get('verify');
  if (verifyOrder) return <Navigate to={`/receiving?order=${encodeURIComponent(verifyOrder)}`} replace />;

  const countMode = phone && !data.canManage;
  const headStatus = [...headWords(rows ?? []), ...(crumb ? [`last count ${fmtWhen(crumb)}`] : [])].join(', ');
  const many = (n: number | null, one: string, more: string, floor = false) =>
    n === null || n === 0 ? null : `${fmtCount(n)}${floor ? '+' : ''} ${n === 1 ? one : more}`;
  const waitsFor = [
    many(data.waiting.invoices.n, 'invoice', 'invoices', data.waiting.invoices.capped),
    many(data.waiting.deliveries.n, 'delivery', 'deliveries'),
    many(posQueue.isError ? 0 : posOpen, 'till line', 'till lines', posFloor),
    many(data.waiting.outbox.n, 'count on this device', 'counts on this device'),
  ].filter((w): w is string => w !== null);
  const waitsUnread = data.waiting.invoices.failed || data.waiting.deliveries.failed || data.waiting.outbox.failed || posQueue.isError;
  const waitsPending =
    posQueue.isLoading || [data.waiting.invoices, data.waiting.deliveries, data.waiting.outbox].some((w) => w.n === null && !w.failed);
  const clearAll = () => setV({ chip: IV_DEFAULT.chip, kind: IV_DEFAULT.kind, zone: '', type: '', sort: IV_DEFAULT.sort, view: IV_DEFAULT.view });
  const isMain = (id: ChipId) => id === 'all' || id === 'out' || id === 'below' || id === 'count';
  // What the closed Filters fold is holding, said on its button.
  const foldedFilters = activeFilterCount({ chip: isMain(activeChip) ? 'all' : activeChip, kind, zone, type, sort, view });
  const chipSet = (which: (id: ChipId) => boolean, label: string) => (
    <div className="iv-chips" role="group" aria-label={label}>
      {CHIPS.filter((c) => which(c.id)).map((c) =>
        c.id === 'dead' && data.paceUnread ? (
          <button
            key={c.id}
            type="button"
            className="iv-chip"
            disabled
            title="Whether a title is dead stock could not be read: the selling pace did not answer"
          >
            {c.label} <span className="iv-num">{EM}</span>
          </button>
        ) : c.id === 'unused' && data.useCountsRead !== 'ready' ? (
          <button
            key={c.id}
            type="button"
            className="iv-chip"
            disabled
            title={
              data.useCountsRead === 'unread'
                ? 'Which recipes use each good could not be read, so no good can be called unused'
                : 'Reading which recipes use each good'
            }
          >
            {c.label} <span className="iv-num">{EM}</span>
          </button>
        ) : c.id === 'nutrition' && recorded === null ? (
          <button
            key={c.id}
            type="button"
            className="iv-chip"
            disabled
            data-testid="iv-chip-nutrition-unread"
            title={
              nutCov.isError
                ? 'Which goods have their nutrition recorded could not be read, so none is named as missing'
                : 'Reading which goods have their nutrition recorded'
            }
          >
            {c.label} <span className="iv-num">{EM}</span>
          </button>
        ) : c.id === 'price' && priceRead === 'staff' ? null : c.id === 'price' && priceRead !== 'ready' ? (
          <button
            key={c.id}
            type="button"
            className="iv-chip"
            disabled
            title={
              priceRead === 'unread'
                ? 'What each delivery finally cost could not be read, so no price move can be named'
                : (rows ?? []).some(priceBasisUnstated)
                  ? 'Basis not stated: goods with two settled deliveries are there, but their costs are not known to hold tax the same way, so no move is named'
                  : 'No good has two settled deliveries yet, so no price has moved to compare'
            }
          >
            {c.label} <span className="iv-num">{EM}</span>
          </button>
        ) : (
          <button
            key={c.id}
            type="button"
            className="iv-chip iv-focus"
            aria-pressed={activeChip === c.id}
            data-on={activeChip === c.id}
            title={
              c.id === 'price'
                ? priceSignalsCapped(rows ?? [])
                  ? `${priceTitle}${priceTitle.endsWith('.') ? '' : '.'} ${PRICE_SIGNAL_CAPPED_WORDS}`
                  : priceTitle
                : c.id === 'unused'
                  ? UNUSED_WORDS
                  : undefined
            }
            onClick={() => setV({ chip: c.id })}
          >
            {c.label} <span className="iv-num">{chipCount(c.id)}</span>
          </button>
        ),
      )}
      {which('nutrition') && data.canManage ? <LooseFoodsChip load={looseFoods} onOpen={() => setPanel('loosefoods')} /> : null}
    </div>
  );
  const mainChips = chipSet(isMain, 'Show only');
  const moreChips = chipSet((id) => !isMain(id), 'Show only, more');
  // r108 g14: "Fill what's in it" starts from the Nutrition not recorded chip; owners and managers only.
  const laneEl =
    activeChip === 'nutrition' && data.canManage && visible.length > 0 ? (
      <p className="ivn-acts" data-testid="ivn-lane-open">
        <button
          type="button"
          className="iv-btn iv-focus"
          onClick={() => setLane(visible.map((r) => ({ id: r.id, name: r.name ?? `Unnamed ${words.one}`, kind: goodOf(r) })))}
        >
          Fill what’s in it ({fmtCount(visible.length)})
        </button>
      </p>
    ) : null;
  const kindsEl = carriesGoods || carriesMade ? (
    <div className="iv-chips" role="group" aria-label="Kind" data-testid="inventory-kinds">
        {[{ id: '' as const, label: 'Every kind' }, ...KIND_CHIPS.filter((k) => k.id !== 'made' || carriesMade || kind === 'made')].map((k) => (
          <button
            key={k.id || 'all'}
            type="button"
            className="iv-chip iv-focus"
            aria-pressed={kind === k.id}
            data-on={kind === k.id}
            onClick={() => setV({ kind: k.id })}
          >
            {k.label}
          </button>
        ))}
      </div>
  ) : null;
  const unreadWhy =
    data.unread.length > 0 ? (
      <p className={countMode ? 'iv-note' : undefined} data-testid="inv-unread-why">
        {data.unread.length === 1 ? 'One read did not answer: ' : 'Some reads did not answer: '}
        {data.unread.join('; ')}.
      </p>
    ) : null;
  const searchEl = (
    <label className="iv-search">
      <span className="iv-sr">{words.search}</span>
      <input
        ref={searchRef}
        type="search"
        className="iv-field iv-focus"
        placeholder={words.search}
        value={query}
        onChange={(e) => setV({ q: e.target.value })}
      />
      {recipesUnread && query.trim() !== '' ? (
        <span className="iv-note" role="status" data-testid="inv-search-recipes-unread">
          Recipes could not be read, so search finds goods by their own names.
        </span>
      ) : null}
    </label>
  );
  const controlsEl = (
    <>
      <Select
        label="Zone"
        value={zone}
        onChange={(v) => setV({ zone: v })}
        placeholder="All"
        disabled={locs.unavailable || locs.loading}
        options={[
          ...locs.list.map((l) => ({ value: l.id, label: l.name })),
          { value: 'none', label: 'Unassigned' },
        ]}
      />
      <Select
        label="Type"
        value={type}
        onChange={(v) => setV({ type: v })}
        placeholder="All"
        disabled={!data.libraryAnswered}
        options={typeOptions}
      />
      <Select
        label="Sort"
        value={sort}
        onChange={(v) => setV({ sort: (v || 'needs') as SortId })}
        options={[
          { value: 'needs', label: 'Needs you first' },
          { value: 'name', label: 'Name' },
          { value: 'value', label: 'Value at cost' },
          { value: 'pace', label: 'Fastest moving' },
          { value: 'used', label: SORT_LABEL.used },
        ]}
      />
      <SlidingPill<'table' | 'map'>
        ariaLabel="View"
        className="iv-view-pill"
        value={view === 'map' ? 'map' : 'table'}
        onChange={(next) => setV({ view: next })}
        options={[
          { value: 'table', label: 'Table' },
          { value: 'map', label: words.map },
        ]}
      />
      <button type="button" className="iv-btn iv-focus" aria-pressed={fullList} data-on={fullList} onClick={() => setV({ cols: fullList ? '' : 'all' })}>
        Prices and every column
      </button>
    </>
  );

  return (
    <div className="mudavym iv-page min-h-full" style={{ background: 'var(--paper-0)', color: 'var(--ink-1)', fontFamily: SANS }}>
      <div className="iv-wrap">
        <PageHead
          title={<span data-testid="inventory-headline">Inventory</span>}
          status={data.state === 'ready' && rows !== null && rows.length > 0 ? headStatus || undefined : undefined}
          action={
            data.state === 'ready' && rows !== null && rows.length > 0 ? (
              <button type="button" className="iv-btn iv-btn--main iv-press iv-focus" data-seal="true" onClick={() => setAskCount(true)}>
                Count a shelf
              </button>
            ) : undefined
          }
          more={
            data.state === 'ready' && rows !== null && rows.length > 0 && !countMode ? (
              <button type="button" className="iv-btn iv-btn--main iv-press iv-focus" aria-haspopup="dialog" onClick={() => setToolsOpen(true)}>
                Tools
              </button>
            ) : undefined
          }
        />

        {data.state === 'reading' ? (
          <div role="status" aria-live="polite" data-testid="inventory-reading">
            {ladder === 'silent' ? null : (
              <>
                <p className="iv-said" style={{ marginTop: 8 }}>
                  {ladder === 'slow' ? 'Still reading — this is taking longer than usual.' : 'Reading the stock…'}
                </p>
                {/* The settle line, the search row and the list, held at their own heights, so the page does not jump when they arrive. */}
                {countMode ? null : <div className="iv-skel-line" aria-hidden="true" />}
                <div className="iv-skel-line" aria-hidden="true" />
                <div className="iv-skel" aria-hidden="true" data-testid="inventory-reading-shape">
                  {Array.from({ length: 8 }, (_, i) => (
                    <div key={i} className="iv-skel-row">
                      <span className="iv-skel-bar iv-skel-name" />
                      <span className="iv-skel-bar iv-skel-mid" />
                      <span className="iv-skel-bar iv-skel-short" />
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        ) : data.state === 'nohouse' ? (
          <p className="iv-said" role="status" style={{ marginTop: 8 }} data-testid="inventory-no-house">
            No restaurant is active on this account, so there is no building whose stock to read. The book is unread —
            not empty. Choose a branch, or ask an owner for access.
          </p>
        ) : data.state === 'failed' ? (
          <div role="alert" data-testid="inventory-failed">
            <p className="iv-lead">The stock could not be read.</p>
            <p className="iv-said">
              The stock list did not answer, so this page claims nothing: not a count of zero, and not an empty list.
            </p>
            <button type="button" className="iv-btn iv-focus" style={{ marginTop: 10 }} onClick={data.refetch}>
              Read again
            </button>
          </div>
        ) : rows !== null && rows.length === 0 ? (
          /* ── the empty house (sketch frame 2) ───────────────────────── */
          <div data-testid="inventory-empty" className="iv-empty">
            <h2 className="iv-h2">No bottles on the books yet.</h2>
            <p className="iv-said">Receive your first delivery and what came in starts the list.</p>
            <Link to="/receiving" className="iv-btn iv-btn--main iv-press iv-focus" data-seal="true">
              Receive a delivery
            </Link>
            <QuietLine {...data.waiting} naming={naming} onName={() => setNaming((v) => !v)} />
            {naming ? <DeliveriesToName items={nameable} /> : null}
            <Why label="Other ways to start">
              <ul className="iv-picks">
                <li>
                  <Link to="/receiving" className="iv-pick iv-focus">
                    Upload an invoice
                  </Link>
                </li>
                <li>
                  <button type="button" className="iv-pick iv-focus" onClick={() => setPanel('receipt')}>
                    A delivery without an order
                  </button>
                </li>
                <li>
                  <Link to="/wines" className="iv-pick iv-focus" aria-describedby="iv-first-bottle">
                    Add a bottle
                  </Link>
                  <p id="iv-first-bottle" className="iv-note iv-pick-note">
                    Carry one wine into the book with its first count. Other drinks come in from a scanned menu.
                  </p>
                </li>
                <li>
                  <button type="button" className="iv-pick iv-focus" onClick={() => setPanel('scanner')}>
                    Scan your menu
                  </button>
                </li>
                <li>
                  <button type="button" className="iv-pick iv-focus" onClick={() => setPanel('auction')}>
                    Start an auction lot
                  </button>
                </li>
                <li>
                  <button type="button" className="iv-pick iv-focus" onClick={() => setPanel('locations')}>
                    Set up storage locations
                  </button>
                </li>
              </ul>
              <p>
                What a delivery or an invoice brings waits until someone counts it onto the shelf. A scanned menu is kept as a draft on Menu
                and adds no stock.
              </p>
            </Why>
          </div>
        ) : rows !== null ? (
          /* ── the book ───────────────────────────────────────────────── */
          <>
            {data.stale ? (
              <p className="iv-note" role="status">
                The last re-read of the stock failed, so these figures are from the read before it.{' '}
                <button type="button" className="iv-linkish iv-focus" onClick={data.refetch}>
                  Read again
                </button>
              </p>
            ) : null}

            {countMode ? null : (
              <Waits
                what={waitsFor}
                unread={waitsUnread}
                pending={waitsPending}
                open={waitsOpen}
                onToggle={() => setWaitsOpen((v) => !v)}
                beside={<UnreadLine unread={data.unread} short={phone} onRead={data.rereadUnread} />}
              >
                <QuietLine {...data.waiting} naming={naming} onName={() => setNaming((v) => !v)} />
                {naming ? <DeliveriesToName items={nameable} /> : null}
                {posQueue.isError ? (
                  <p className="iv-said" data-testid="inv-pos-queue">
                    Whether POS lines are moving no stock could not be read. That is not a claim that none are.{' '}
                    <button type="button" className="iv-linkish iv-focus" onClick={() => void posQueue.refetch()}>
                      Read again
                    </button>
                  </p>
                ) : posOpen > 0 ? (
                  <p className="iv-said" data-testid="inv-pos-queue">
                    {posFloor ? 'At least ' : ''}
                    {fmtCount(posOpen)} POS {posOpen === 1 ? 'line rang up and moved' : 'lines rang up and moved'} no stock.{' '}
                    {data.canManage ? (
                      <button type="button" className="iv-linkish iv-focus" onClick={() => setPanel('pos')}>
                        Map them
                      </button>
                    ) : (
                      'An owner or a manager maps them.'
                    )}
                  </p>
                ) : null}
              </Waits>
            )}

            {countMode ? (
              /* Beside the search, never above it: an answer that fails late moves no row. */
              <div className="iv-toolbar iv-toolbar--count" data-testid="inventory-toolbar">
                {searchEl}
                <UnreadLine unread={data.unread} short onRead={data.rereadUnread} />
              </div>
            ) : phone ? (
              <>
                <div className="iv-toolbar iv-toolbar--phone" data-testid="inventory-toolbar">
                  {searchEl}
                  <PhoneFilter active={activeFilterCount({ chip: activeChip, kind, zone, type, sort, view })} onClear={clearAll}>
                    {(close) => (
                      <>
                        <div data-testid="inventory-chips">
                          <h3 className="iv-sec">Show only</h3>
                          {moreChips}
                        </div>
                        {kindsEl}
                        {controlsEl}
                        <button
                          type="button"
                          className="iv-btn iv-focus"
                          onClick={() => {
                            setPicking((v) => !v);
                            close();
                          }}
                        >
                          {picking ? `Stop picking ${words.many}` : `Pick ${words.many}`}
                        </button>
                      </>
                    )}
                  </PhoneFilter>
                </div>
                {mainChips}
              </>
            ) : (
              <>
                <div className="iv-toolbar" data-testid="inventory-toolbar">
                  {searchEl}
                  {mainChips}
                  <button
                    type="button"
                    className="iv-btn iv-press iv-focus"
                    aria-expanded={filtersOpen}
                    data-testid="inventory-filters-toggle"
                    onClick={() => setFiltersOpen((v) => !v)}
                  >
                    Filters
                    {foldedFilters > 0 ? (
                      <span className="iv-filterbtn__n iv-num" aria-label={`${foldedFilters} set`}>
                        {foldedFilters}
                      </span>
                    ) : null}
                    <span className="iv-turn" data-open={filtersOpen} aria-hidden="true" />
                  </button>
                </div>
                <Collapse open={filtersOpen}>
                  <div className="iv-filters" data-testid="inventory-chips">
                    {moreChips}
                    {kindsEl}
                    <div className="iv-filters__row iv-toolbar">{controlsEl}</div>
                  </div>
                </Collapse>
              </>
            )}
            {laneEl}

            {kind === 'made' ? (
              made.isError ? (
                <p className="iv-note" data-testid="made-unread">
                  {MADE_LIST_UNREAD}{' '}
                  <button type="button" className="iv-linkish iv-focus" onClick={() => void made.refetch()}>
                    Read again
                  </button>
                </p>
              ) : made.isPending ? (
                <p className="iv-said">Reading what is made here…</p>
              ) : made.data.length === 0 ? (
                <p className="iv-said" data-testid="made-none">
                  Nothing is made here yet: no dish has a yield.
                </p>
              ) : (
                <MadeHere
                  rid={data.rid}
                  dishes={made.data}
                  canManage={data.canManage}
                  currency={data.currency}
                  openId={madeOpen}
                  onOpen={setMadeOpen}
                  onClose={() => setMadeOpen(null)}
                />
              )
            ) : view === 'map' ? (
              <div className="iv-map">
                <MapSuspense>
                  <CellarMapView
                    items={visible.map(
                      (r) =>
                        ({
                          inventoryId: r.id,
                          name: r.name ?? `Unnamed ${words.one}`,
                          liveStock: r.stock,
                          shadowStock: r.shadow,
                          threshold: r.par,
                          locations: r.zones ?? [],
                        }) as unknown as LegacyItem,
                    )}
                    locations={locs.list}
                    locationsLoading={locs.loading}
                    locationsUnavailable={locs.unavailable}
                    onOpenInTable={(locationId) => setV({ zone: locationId, view: 'table' })}
                    onManageLocations={() => setPanel('locations')}
                    toneOf={mapTone}
                    toneWords={MAP_WORDS}
                  />
                </MapSuspense>
              </div>
            ) : visible.length === 0 ? (
              <div className="iv-none" data-testid="inventory-none-match">
                <p className="iv-said">
                  No {words.one} matches {filtered ? `this search${recipesUnread && query.trim() !== '' ? ' by its own names' : ''} and these filters` : 'here'}; {fmtCount(rows.length)}{' '}
                  {rows.length === 1 ? `${words.one} is` : `${words.many} are`} on the books.
                </p>
                {filtered ? (
                  <button type="button" className="iv-btn iv-focus" onClick={clearFilters}>
                    Clear the filters
                  </button>
                ) : null}
              </div>
            ) : (
              <>
              {selected.size > 0 ? (
                <div className="iv-selbar" role="group" aria-label={`What to do with the selected ${words.many}`} data-testid="inventory-selbar">
                  <span className="iv-selbar-n">{fmtCount(selectedRows.length)} selected</span>
                  <button
                    type="button"
                    className="iv-btn iv-focus"
                    onClick={() =>
                      void runExport(selectedRows, costColumnsFor(valuation, data.canManage), `inventory-selected-${today()}`, 'Inventory selection')
                    }
                  >
                    Export selected
                  </button>
                  <button type="button" className="iv-btn iv-focus" onClick={() => void copySelectedNames()}>
                    Copy names
                  </button>
                  <button
                    type="button"
                    className="iv-btn iv-focus"
                    onClick={() =>
                      setCounting({
                        rows: selectedRows,
                        what: selectedRows.length === 1 ? 'the selected title' : `the ${fmtCount(selectedRows.length)} selected titles`,
                      })
                    }
                  >
                    Count selected
                  </button>
                  {data.canManage ? (
                    <button
                      type="button"
                      className="iv-btn iv-focus"
                      disabled={selBlocked > 0}
                      aria-describedby={selBlocked > 0 ? 'iv-selbar-why' : undefined}
                      onClick={() => setRemoveSel(selectedRows)}
                    >
                      Remove selected
                    </button>
                  ) : null}
                  <button type="button" className="iv-linkish iv-focus" onClick={clearSelect}>
                    Clear selection
                  </button>
                  {data.canManage && selBlocked > 0 ? (
                    <p className="iv-note" id="iv-selbar-why" data-testid="selbar-remove-blocked">
                      Remove waits: {fmtCount(selBlocked)} selected {selBlocked === 1 ? words.one : words.many} cannot be
                      zeroed first. Open {selBlocked === 1 ? 'it' : 'each'} and look under More to see why.
                    </p>
                  ) : null}
                </div>
              ) : null}
              <InventoryTable
                thing={words.one}
                full={fullList}
                keep={sort === 'value' ? 'Value' : sort === 'pace' ? 'Vel/day' : sort === 'used' || activeChip === 'unused' ? 'Used in' : activeChip === 'price' ? 'Your price' : undefined}
                selected={countMode || (phone && !picking) ? undefined : selected}
                onSelect={countMode || (phone && !picking) ? undefined : toggleSelect}
                onSelectAll={countMode || (phone && !picking) ? undefined : selectAllVisible}
                rows={visible}
                libraryUnread={!data.libraryAnswered}
                grouped={sort === 'needs'}
                sort={sort}
                onSort={(next) => setV({ sort: next })}
                openId={openId}
                onToggle={openItem}
                onUsedIn={(id) => {
                  setUsedFirst(true);
                  openItem(id);
                }}
                canManage={data.canManage}
                warm={warmRow}
                currency={data.currency}
                zoneName={zoneName}
                locations={locs.list}
                locationsUnavailable={locs.unavailable}
                providers={data.providers.list}
                providersError={data.providers.error}
                restaurantId={data.rid}
                advice={data.advice}
                onPriceChanged={() => {
                  refreshStock();
                  data.refetchAdvice();
                }}
              />
              </>
            )}
            {countMode && kind !== 'made' && view !== 'map' && visible.length > 0 ? (
              <CountBar
                next={nextToCount(visible)}
                onCount={(r) => {
                  setCountFirst(true);
                  openItem(r.id);
                }}
              />
            ) : null}
            {!countMode ? <ContextualInsights host="inventory" defaultOpen={false} className="iv-insights" /> : null}
            {zoneUnread > 0 ? (
              <p className="iv-note">
                {zoneUnread} {zoneUnread === 1 ? `${words.one} whose zones` : `${words.many} whose zones`} could not be read{' '}
                {zoneUnread === 1 ? 'is' : 'are'} not shown under this zone.
              </p>
            ) : null}

            {countMode ? (
              unreadWhy
            ) : (
              <>
            <Why label="About these numbers">
            <p data-testid="inventory-read-sentence">
              {readSentence(rows, data.currency, !locs.unavailable, words, goodOf, data.canManage)}
            </p>
            {unreadWhy}
            <p className="iv-footer" data-testid="inventory-footer">
              {visible.length === rows.length ? `All ${fmtCount(rows.length)}` : fmtCount(visible.length)} of {fmtCount(rows.length)} {words.many} are
              listed{filterWords ? ` (${filterWords})` : ''}, {sortWords(sort, visible, words)}.
              {filtered && visible.length > 0 ? (
                <>
                  {' '}
                  <button type="button" className="iv-linkish iv-focus" onClick={clearFilters}>
                    Clear the filters
                  </button>
                  <br />
                </>
              ) : null}
              {data.currency.state === 'recorded' ? ` Money is shown in the house’s currency, ${data.currency.code}.` : ''}{' '}
              Market reads — in every {words.one}'s details because this page does not read a market price yet.
              {data.unread.length > 0 || data.stale
                ? ' Not every read answered; each one that did not is named above the table.'
                : data.pending.length > 0
                  ? ` Still reading: ${data.pending.join(', ')}.`
                  : ' Every figure on this page was read.'}{' '}
              A figure the house could not read is —, never 0, and nothing on this page is a default.
            </p>
            <p>
              Search ignores accents<span className="iv-key">; press / to reach it</span>.
            </p>
            {/* The legacy footer's tip (InventoryCommandPage.tsx:1602-1606), only when dead stock was read. */}
            {!data.paceUnread && (chipCounts.get('dead') ?? 0) > 0 ? (
              <p className="iv-note" data-testid="inv-dead-tip">
                Dead stock tip: feature slow movers by the glass this weekend.
              </p>
            ) : null}
            </Why>
              </>
            )}
            <NamingUnread />
          </>
        ) : null}
      </div>

      {askCount ? (
        <CountWhere
          choices={countChoices()}
          zonesUnread={locs.unavailable}
          onClose={() => setAskCount(false)}
          onPick={(c) => {
            setAskCount(false);
            setCounting({ rows: c.rows, what: c.what });
          }}
        />
      ) : null}
      {toolsOpen ? (
        <Sheet open onClose={() => setToolsOpen(false)} label="Tools for the stock" title="Tools" bodyClassName="iv-sheet-body">
          <div id="iv-tools" className="iv-tools">
            <h3 className="iv-sec">Add to the book</h3>
            <ul className="iv-picks">
              <li>
                <Link
                  to="/wines"
                  className="iv-pick iv-focus"
                  title="Opens the wine register, where a wine is brought into the cellar. Other drinks come in from a scanned menu."
                >
                  Add a bottle
                </Link>
              </li>
              <li>
                <button type="button" className="iv-pick iv-focus" onClick={tool(() => setPanel('scanner'))}>
                  Scan a menu
                </button>
              </li>
              {data.canManage ? (
              <li>
                <button type="button" className="iv-pick iv-focus" onClick={tool(() => setPanel('carry'))}>
                  Carry a food or supply
                </button>
              </li>
              ) : null}
              {data.canManage ? (
              <li>
                <button type="button" className="iv-pick iv-focus" onClick={tool(() => setCarryingMany(true))}>
                  Carry many at once
                </button>
              </li>
              ) : null}
              <li>
                <button type="button" className="iv-pick iv-focus" onClick={tool(() => setPanel('receipt'))}>
                  A delivery without an order
                </button>
              </li>
              <li>
                <button type="button" className="iv-pick iv-focus" onClick={tool(() => setPanel('auction'))}>
                  Start an auction lot
                </button>
              </li>
            </ul>
            <h3 className="iv-sec">Set up</h3>
            <ul className="iv-picks">
              <li>
                <button type="button" className="iv-pick iv-focus" onClick={tool(() => setPanel('locations'))}>
                  Storage locations
                </button>
              </li>
              {/* A mapping decides what a sale takes off the shelf: a manager's,
                  as the gateway now says too (inventory r28, gap 6). */}
              {data.canManage ? (
              <li>
                <button type="button" className="iv-pick iv-focus" onClick={tool(() => setPanel('pos'))}>
                  Map POS buttons
                </button>
              </li>
              ) : null}
              {data.canManage ? (
              <li>
                <button type="button" className="iv-pick iv-focus" onClick={tool(showPrices)}>
                  Change your prices
                </button>
              </li>
              ) : null}
            </ul>
            <h3 className="iv-sec">The list below, {fmtCount(visible.length)} {visible.length === 1 ? words.one : words.many}</h3>
            <ul className="iv-picks">
              <li>
                <button type="button" className="iv-pick iv-focus" disabled={visible.length === 0} onClick={tool(() => setCounting({ rows: visible, what: listedWhat }))}>
                  Count the listed {words.many}
                </button>
              </li>
              <li>
                <button type="button" className="iv-pick iv-focus" onClick={tool(() => void exportCountSheet())}>
                  Export count sheet
                </button>
              </li>
              <li>
                <button type="button" className="iv-pick iv-focus" onClick={tool(() => void exportValuation())}>
                  Export valuation
                </button>
              </li>
            </ul>
            <p className="iv-note">
              Exports are CSV of the {words.many} listed above. A figure that could not be read is left blank in the file, never written as 0; a cost
              that could not be read says so in its cell.
            </p>
          </div>
        </Sheet>
      ) : null}
      {lane ? (
        <PanelSuspense
          onFail={() => {
            setLane(null);
            failPanel();
          }}
        >
          <NutritionLane
            goods={lane}
            restaurantId={data.rid}
            canManage={data.canManage}
            onClose={() => {
              setLane(null);
              void nutCov.refetch();
            }}
          />
        </PanelSuspense>
      ) : null}

      {/* ── panels reused from the legacy page ──────────────────────────── */}
      {panel === 'scanner' ? (
        <PanelSuspense onFail={failPanel}>
          <MenuScannerFlow
            isOpen
            onClose={() => setPanel(null)}
            restaurantId={data.rid ?? undefined}
            onWinesAdded={(_wines, result) => {
              if (result) toast.success(`Menu scan: ${summarizeMenuScanPersist(result)}`);
              refreshStock();
            }}
          />
        </PanelSuspense>
      ) : null}
      {panel === 'locations' ? (
        <PanelSuspense onFail={failPanel}>
          <StorageLocationManager
            isOpen
            onClose={() => setPanel(null)}
            inventoryItems={(rows ?? []).map((r) => ({
              id: r.id,
              name: r.name ?? `Unnamed ${words.one}`,
              producer: r.producer ?? '',
              liveStock: r.stock ?? undefined,
              shadowStock: r.shadow ?? undefined,
            }))}
            onSelectLocation={(location) => {
              setV({ zone: location.id, view: 'table' });
              setPanel(null);
            }}
            onLocationsChange={(updated) => locs.setLocations(updated)}
            onAutoLocate={handleAutoLocate}
          />
        </PanelSuspense>
      ) : null}
      {autoLocate ? (
        <PanelSuspense onFail={failPanel}>
          <AutoLocatePreviewModal
            isOpen
            onClose={() => setAutoLocate(null)}
            result={autoLocate}
            allLocations={locs.list}
            includeAssigned={includeAssigned}
            onToggleIncludeAssigned={(val) => {
              setIncludeAssigned(val);
              const plan = planAutoLocate(val);
              if (plan) setAutoLocate(plan);
            }}
            onConfirm={(selected) => void confirmAutoLocate(selected)}
          />
        </PanelSuspense>
      ) : null}
      {removeSel && data.canManage ? (
        <RemoveFromInventoryModal
          isOpen
          items={removeSel.map(removeTarget)}
          onClose={() => setRemoveSel(null)}
          onRemoved={() => {
            setRemoveSel(null);
            clearSelect();
            refreshStock();
            void queryClient.invalidateQueries({ queryKey: ['inventory-next'] });
          }}
        />
      ) : null}
      {panel === 'receipt' ? (
        <PanelSuspense onFail={failPanel}>
          <ManualReceiptWorkspace isOpen onClose={() => setPanel(null)} onSaved={refreshStock} />
        </PanelSuspense>
      ) : null}
      {counting ? <CountMany rows={counting.rows} uomOf={uomOf} what={counting.what} onClose={() => setCounting(null)} /> : null}
      {carryingMany ? (
        <CarryMany restaurantId={data.rid} listedNames={(rows ?? []).map((r) => r.name)} onClose={() => setCarryingMany(false)} />
      ) : null}
      {panel === 'carry' ? (
        <CarryThis
          restaurantId={data.rid}
          onClose={() => setPanel(null)}
          onMany={() => {
            setPanel(null);
            setCarryingMany(true);
          }}
          onCarried={(item) => {
            setPanel(null);
            refreshStock();
            void queryClient.invalidateQueries({ queryKey: ['inventory-next'] });
            toast.success(`${item.displayName} is carried. Nothing is on hand until a delivery or a count.`);
          }}
        />
      ) : null}
      {panel === 'auction' ? (
        <PanelSuspense onFail={failPanel}>
          <AuctionLotStart open onClose={() => setPanel(null)} onCarry={carryAuctionLot} />
        </PanelSuspense>
      ) : null}
      {panel === 'loosefoods' && data.canManage && data.rid && looseFoods.data ? (
        <LooseFoodsSheet rid={data.rid} answer={looseFoods.data} onClose={() => setPanel(null)} />
      ) : null}
      {panel === 'pos' && data.canManage ? (
        <PanelSuspense onFail={failPanel}>
          <PosMappingPanel
            isOpen
            onClose={() => setPanel(null)}
            restaurantId={data.rid ?? undefined}
            inventory={data.rawItems}
            onChanged={refreshStock}
          />
        </PanelSuspense>
      ) : null}
      {/* The terms sheet cannot be dismissed (ADR 0207 §19), so a link's drawer waits for it: one overlay at a time. */}
      {openId !== null && data.state === 'ready' && rows !== null && !termsBusy ? (
        <ItemDrawer
          row={rows.find((r) => r.id === openId) ?? null}
          house={houseFieldsOf(data.rawItems.find((i) => i.id === openId))}
          canManage={data.canManage}
          currency={data.currency}
          zoneName={zoneName}
          locations={locs.list}
          locationsUnavailable={locs.unavailable}
          providers={data.providers.list}
          providersError={data.providers.error}
          restaurantId={data.rid}
          onClose={closeItem}
          steps={{ ids: stepIds, onStep: stepGood, leftList }}
          startWith={countFirst ? 'count' : undefined}
          scrollToUsed={usedFirst}
          // One overlay at a time: the drawer closes, then the house's mapping panel opens.
          onMapTill={
            data.canManage
              ? () => {
                  closeItem();
                  setPanel('pos');
                }
              : undefined
          }
        />
      ) : null}
    </div>
  );
}
