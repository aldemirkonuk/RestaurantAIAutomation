/**
 * The /inventory rework's reads (INV-W4; inventory.md §15, "Build rulings").
 *
 * One hook for the page and one for an opened row. Both read through the
 * shared hooks and services; nothing here edits them. What this file adds is
 * the mapping, and the mapping exists to close the traps the legacy page's
 * `useInventoryPage.ts` carries (dossier A, confirmed by dossier E):
 *
 *  - stock `|| 0` and par `|| 10` (useInventoryPage.ts:202-204). A par of 0
 *    became 10 and an unread stock became 0. Here an absent figure stays null
 *    and renders the dash; a 0 stays 0.
 *  - the location filter that never reached the filter (useInventoryPage.ts:77).
 *    `zoneFilter` below is applied.
 *  - search by `toLowerCase().includes`, so "Chateau" missed "Château" and the
 *    Turkish dotted and dotless i never matched. `fold` folds both.
 *  - `$` hard-coded (bits.tsx:9-13). Money goes through `fmtMoney` with the
 *    house's own code, read from GET /settings/currency.
 *  - the 'NV' literal and `leadDays = 6` (RowExpansion.tsx:156, :173). Neither
 *    exists here: an absent vintage is the dash, and no lead time is assumed.
 *  - an unknown wine type coerced to red (wine-library.ts:6-14). The library's
 *    raw `category` is read; absent is "not recorded", drawn in ink, never red.
 *  - a failed lot or zone read rendered as empty. `zones` is null when the row
 *    carried no lot list, and `locations.unavailable` says the zone names
 *    could not be read; both render the dash.
 *
 * Unknown is never zero (ADRs 0020, 0067, 0149): every figure here is
 * `number | null`, and a read that is pending or failed is `null`.
 */
import { useCallback, useEffect, useMemo } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatHouseNumber, houseNumberLocale } from '../../../lib/house-number';
import { useAuth } from '../../../contexts/AuthContext';
import { useInventory } from '../../../hooks/queries/useInventoryQueries';
import { useWinesByIds } from '../../../hooks/queries/useWineQueries';
import { useProviders } from '../../../hooks/queries/useProviderQueries';
import { useStorageLocations, type StorageLocation } from '../../../hooks/useStorageLocations';
import { apiClient, getErrorMessage } from '../../../services/api/client';
import { failureReason } from './iv-failure';
import { settingsApi } from '../../../services/api/settings';
import { documentsApi, type ProcurementDocument } from '../../../services/api/documents';
import { fetchDeliveriesToName } from '../../../services/api/orders';
import { fetchAuctionLotRecords, getUseCounts, inventoryUseCountsKey, type AuctionLotRecord, type ItemOnOrder } from '../../../services/api/inventory';
import { getPriceAdvice } from '../../../services/api/pricing';
import type { InventoryItem as ApiItem, Wine as ApiWine } from '../../../services/api/types';
import type { Provider } from '../../../services/api/providers';
import { DELIVERIES_TO_NAME_KEY } from '../../../components/mudavym/DeliveriesToName';
import { fmtMoney } from '../../../lib/mudavym/format';
import { queryKeys } from '../../../lib/query-keys';
import { pendingSpotCountCount, watchSpotCountOutbox } from '../../../lib/spotCountOutbox';
import { num, text } from '../../cellar/next/cellar-format';
import { DRINK_WORDS, type HouseWords } from './iv-house-words';
import type { GoodKind } from './iv-url';
import { rowRecordRead } from '../../cellar/next/useCellarNextData';
import type { MapTone } from '../command/CellarMapView';
import type { InventoryItem as LegacyItem } from '../useInventoryPage';
import { COUNT_DUE_DAYS } from '../command/bits';
import type { AdviceLoad } from '../command/HousePriceCell';

export const EM = '—';

/* ── the row ─────────────────────────────────────────────────────────────── */

/**
 * Where a title stands against its par. `out` is counted apart from `below`
 * (founder, INV-W4 F-2), and `below` is strictly stock < par (ADR 0129).
 * `nopar` is a par of 0: there is nothing to be below. `unknown` is a stock
 * that was not read. `uncounted` is a 0 that nothing ever moved: never
 * counted, received, sold or written off (inventory r36, gap 1). The books
 * start every good at 0, so that 0 is not a count, and the good is not out.
 */
export type Standing = 'out' | 'below' | 'at' | 'above' | 'nopar' | 'unknown' | 'uncounted';

export interface ZoneQty {
  locationId: string | null;
  qty: number;
}

export interface InvRow {
  id: string;
  wineId: string | null;
  /** The house's own name for the title (alias first, ADR 0124). Null = none on the row. */
  name: string | null;
  /** The library's name, only when it differs from the house's. */
  libraryName: string | null;
  producer: string | null;
  /**
   * What the Type column says (INV-W30): a wine's style, folded so "Rosé" and
   * "rose" are one ("red", "rose"); "wine" for a wine with no style; the
   * drink's kind for anything else ("beer", "spirit", "non_alcoholic");
   * "unclassified" when the library's classifier could not tell. null = no
   * library row to read it from, i.e. not recorded.
   */
  type: string | null;
  /**
   * The library's beverage kind (`master_wine_library.beverage_kind`, one of
   * wine / beer / spirit / sake / cider / cocktail / non_alcoholic / unknown,
   * migration 20260817060000_beverage_kind_classification.sql). Inferred as
   * "wine" from a style when the library row did not carry the column; null
   * when there is nothing to read it from.
   */
  kind: string | null;
  vintage: number | null;
  grape: string | null;
  bottleSizeMl: number | null;
  /**
   * The bottle size the house or the library actually recorded; null when
   * neither did. The gateway's `bottleSizeMl` falls back to 750 for an unsized
   * good, so a margin read from it would cost a bottle no one measured (r33
   * walk). Absent on a row not built by toRow: read `bottleSizeMl` then.
   */
  bottleSizeRecordedMl?: number | null;
  /**
   * The house's own bottle size and nothing else. The library's size is
   * `integer DEFAULT 750 NOT NULL`, so a library row that kept its default
   * cannot be told from a recorded 750; the pack line on the nutrition card
   * counts only this, so a 375 ml or 1.5 L wine is never read as 750 ml.
   */
  bottleSizeHouseMl?: number | null;
  /**
   * The good's own unit (house item `uom`): 'g', 'ml', 'each', 'bottle', 'keg'.
   * Null = none recorded (a drink, so bottles). Absent on a row not built by
   * toRow: the list then says the plain count.
   */
  uom?: string | null;
  stock: number | null;
  shadow: number | null;
  par: number | null;
  reorderPoint: number | null;
  /** False when the gateway's analytics join failed for this read. */
  analyticsReadable: boolean;
  /** The unit costs of the last two settled deliveries; null when fewer than two (or unread). Absent on a row not built by toRow. */
  lastSettledCost?: number | null;
  previousSettledCost?: number | null;
  /** Whether both settled costs hold tax the same way; null = mixed or not stated (r108: then not compared). */
  settledCostTaxBasis?: 'net' | 'gross_cost' | null;
  /** False when the settled-price read failed: a price move is then unknown, not none. */
  settledCostsReadable?: boolean;
  /** How many current recipes use this good. Null: the read failed (never 0). Absent: not read yet. */
  usedIn?: number | null;
  /** Set on a listed row the search found only through a recipe: "In Negroni", "In Negroni +2" (r114 g4). */
  recipeNote?: string;
  /** True when the gateway read only the newest settled deliveries; the chip then says its count is partial. */
  settledCostsCapped?: boolean;
  velocity: number | null;
  /** Days of cover. Null at zero velocity: a title nobody buys has no runway. */
  runway: number | null;
  /**
   * True when the card shows stock on hand (stock_live) but no live lot holds
   * any (r114 inventory-6): days of cover is the LOTS' on hand over the pace
   * (inventory_analytics.on_hand = inventory_lot_rollup.live_qty,
   * 20270802100000:64), so it read 0 days beside "5 on hand". Runway is then
   * null and the cover card says the good is not counted yet.
   */
  coverUncounted?: boolean;
  daysSinceSale: number | null;
  deadStock: boolean;
  /**
   * Where `velocity` comes from: 'sales' (the till drew it), 'counts' (two
   * counts and what moved between them), or null (neither, or unread).
   */
  usageSource: 'sales' | 'counts' | null;
  /** The window the pace covers, and what was used in it (the good's own unit). */
  usageSince: string | null;
  usageUntil: string | null;
  usageQty: number | null;
  /** The analytics ABC class (inventory.service.ts:169); absent when not sent. */
  abc?: 'A' | 'B' | 'C' | null;
  bottle: number | null;
  glass: number | null;
  pourMl: number | null;
  wac: number | null;
  costProvenance: 'invoice' | 'estimated' | null;
  /** stock × WAC; null when either is unknown. */
  value: number | null;
  lastCountedAt: string | null;
  /** False: rollup read failed (G15), openMl null, never 0. */
  rollupReadable: boolean;
  openMl: number | null;
  /** False: breakdown read failed (G15), zones null, never []. */
  locationsReadable: boolean;
  /** Null when the row carried no lot list at all, or the breakdown failed. */
  zones: ZoneQty[] | null;
  providerId: string | null;
  providerName: string | null;
  standing: Standing;
  /**
   * The row's is_active as the server sent it; null when it did not say. The
   * normaliser's camel `isActive` defaults to true, so it is not read here.
   */
  active: boolean | null;
}

/**
 * `neverMoved` is the gateway's word that this good was never counted and has
 * no ledger row (`inventory_never_moved`). Only `true` makes a 0 "not counted
 * yet": `false`, `null` (the read failed) and absent (an older gateway) all
 * keep a 0 as out, as before.
 */
export function standingOf(stock: number | null, par: number | null, neverMoved: boolean | null = null): Standing {
  if (stock === null) return 'unknown';
  if (stock <= 0) return neverMoved === true ? 'uncounted' : 'out';
  if (par === null || par <= 0) return 'nopar';
  if (stock < par) return 'below';
  if (stock === par) return 'at';
  return 'above';
}

/**
 * The goods at a 0 nothing ever moved, said as what to do, never as "out"
 * (inventory r36, gap 1).
 */
export function uncountedSaid(uncounted: number, n: number): string {
  if (uncounted === n) {
    return n === 1
      ? 'It has not been counted or received yet, so its stock is not known; count it to start.'
      : `None of the ${fmtCount(n)} has been counted or received yet, so their stock is not known; count them to start.`;
  }
  return uncounted === 1
    ? 'One has not been counted or received yet, so its stock is not known.'
    : `${fmtCount(uncounted)} have not been counted or received yet, so their stock is not known.`;
}

/** The map's legend in this page's words: the chips say Out / Below par / Reconcile (INV-W19). */
export const MAP_WORDS: Record<MapTone, string> = {
  green: 'At or above par',
  amber: 'Below par',
  rose: 'Out',
  violet: 'Reconcile',
  neutral: 'Not read, no par set, or not counted yet',
};

/** A map tile's tint by the same standing the table and chips use. */
export function mapTone(item: LegacyItem): MapTone {
  if ((item.shadowStock ?? 0) > 0) return 'violet';
  const neverMoved = (item as unknown as { neverMoved?: unknown }).neverMoved === true;
  switch (standingOf(item.liveStock ?? null, item.threshold ?? null, neverMoved)) {
    case 'out':
      return 'rose';
    case 'below':
      return 'amber';
    case 'at':
    case 'above':
      return 'green';
    default:
      return 'neutral';
  }
}

type Raw = Record<string, unknown>;

/**
 * INV-W30: the page holds every drink the library holds, not only wine. The
 * kind is read raw, not through `text()`, because `text()` turns the
 * classifier's own "unknown" verdict into null, and "the classifier could not
 * tell" is a different sentence from "nothing was recorded". `category` is the
 * library's `primary_type` (wines.service.ts:188), a wine style.
 */
export function typeOf(category: unknown, beverageKind: unknown): { type: string | null; kind: string | null } {
  const style = text(category);
  const styleKey = style === null ? null : fold(style);
  const k = typeof beverageKind === 'string' && beverageKind.trim() !== '' ? beverageKind.trim().toLowerCase() : null;
  if (k === null || k === 'unknown') {
    if (styleKey !== null) return { type: styleKey, kind: 'wine' };
    return k === null ? { type: null, kind: null } : { type: 'unclassified', kind: 'unknown' };
  }
  if (k === 'wine') return { type: styleKey ?? 'wine', kind: 'wine' };
  return { type: k, kind: k };
}

const TYPE_WORDS: Record<string, string> = {
  rose: 'Rosé',
  non_alcoholic: 'Non-alcoholic',
  unclassified: 'not classified',
};

/** The house's word for a `type` key: never the key itself ("non_alcoholic"). */
export function typeLabel(key: string): string {
  return TYPE_WORDS[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
}

/** The Type filter's value for every wine at once, shown only when the house holds other drinks too. */
export const ALL_WINE = 'kind:wine';

/**
 * The gateway row carries the library's type, grape, kind, producer, vintage
 * and display name (`libraryType`, `libraryGrape`, `libraryKind`,
 * `libraryProducer`, `libraryVintage`, `libraryDisplayName`). A value there is
 * the answer, null included
 * ("the library records none"); only an absent field (an older gateway) falls
 * back to the library wine read.
 */
function fromRow(onRow: unknown, onWine: unknown): unknown {
  return onRow === undefined ? onWine : onRow;
}

/** True when a row carries what the library read would add, so that read can be skipped. */
export function carriesLibraryType(item: ApiItem): boolean {
  const r = item as unknown as Raw;
  return (
    r.libraryType !== undefined &&
    r.libraryGrape !== undefined &&
    r.libraryKind !== undefined &&
    r.libraryProducer !== undefined &&
    r.libraryVintage !== undefined &&
    r.libraryDisplayName !== undefined
  );
}

/** One gateway row (already through `normalizeInventoryItem`) and its library wine. */
export function toRow(item: ApiItem, wine?: ApiWine | null): InvRow {
  const r = item as unknown as Raw;
  const w = (wine ?? null) as unknown as Raw | null;
  const stock = num(r.stockLive);
  const par = num(r.thresholdMin);
  const analyticsReadable = r.analyticsReadable !== false;
  const settledCostsReadable = r.settledCostsReadable !== false;
  const velocity = analyticsReadable ? num(r.velocityPerDay) : null;
  // G15: the lot rollup carries the cost too (inventory.service.ts:174-179), so
  // when it failed the cost is unread, never "no cost yet".
  const rollupReadable = r.rollupReadable !== false;
  const lotQty = num(r.lotLiveQty);
  // Only on a rollup the gateway SAYS it read (every mapper call passes it): an
  // absent flag is not evidence that no lot holds the good.
  const coverUncounted = r.rollupReadable === true && stock !== null && stock > 0 && !(lotQty !== null && lotQty > 0);
  const cover = analyticsReadable ? num(r.daysOfCover) : null;
  // A good whose stock no lot holds has no counted cover, but it still runs out
  // at its pace: the urgency signals (status word, dry tomorrow, sort, notes) read
  // the stock_live basis. Only the cover CARD says "Not counted yet" (coverUncounted).
  const runway = coverUncounted
    ? velocity !== null && velocity > 0 && stock !== null
      ? stock / velocity
      : null
    : cover !== null
      ? cover
      : velocity !== null && velocity > 0 && stock !== null
        ? stock / velocity
        : null;
  const wac = rollupReadable ? num(r.wac) : null;
  // `wineName` is the house's alias when it set one; `libraryName` is the
  // library's own name, carried beside it (inventory.service.ts:95-103).
  // A food or supply has no library wine, so its name is the house's own
  // (`display_name` on the inventory row), read before the library's names.
  const name =
    text(r.wineName) ??
    text(r.displayName) ??
    text(r.display_name) ??
    text(fromRow(r.libraryDisplayName, w?.displayName)) ??
    text(w?.name);
  const library = text(r.libraryName) ?? text(w?.name);
  // G15: the normaliser fills 0 and [], so only the flags tell failed from empty.
  const locationsReadable = r.locationsReadable !== false;
  const zones = locationsReadable && Array.isArray(r.locations)
    ? (r.locations as Raw[])
        .map((l) => ({ locationId: text(l.locationId), qty: num(l.qty) }))
        .filter((l): l is ZoneQty => l.qty !== null)
    : null;
  const provenance =
    rollupReadable && (r.costProvenance === 'invoice' || r.costProvenance === 'estimated') ? r.costProvenance : null;
  return {
    id: String(r.id),
    wineId: text(r.wineId),
    name,
    libraryName: library && library !== name ? library : null,
    producer: text(r.wineProducer) ?? text(fromRow(r.libraryProducer, w?.producer)),
    ...typeOf(fromRow(r.libraryType, w?.category), fromRow(r.libraryKind, w?.beverageKind)),
    vintage: num(r.wineVintage) ?? num(fromRow(r.libraryVintage, w?.vintage)),
    grape: text(fromRow(r.libraryGrape, w?.grapeVariety)),
    bottleSizeMl: num(r.bottleSizeMl) ?? num(w?.bottleSizeMl),
    bottleSizeRecordedMl: ('bottle_size_ml' in r ? num(r.bottle_size_ml) : num(r.bottleSizeMl)) ?? num(w?.bottleSizeMl),
    bottleSizeHouseMl: 'bottle_size_ml' in r ? num(r.bottle_size_ml) : num(r.bottleSizeMl),
    uom: text(r.uom),
    stock,
    shadow: num(r.shadowStock),
    par,
    reorderPoint: num(r.reorderPoint),
    analyticsReadable,
    lastSettledCost: settledCostsReadable ? num(r.lastSettledCost) : null,
    previousSettledCost: settledCostsReadable ? num(r.previousSettledCost) : null,
    settledCostsReadable,
    settledCostTaxBasis:
      settledCostsReadable && (r.settledCostTaxBasis === 'net' || r.settledCostTaxBasis === 'gross_cost') ? r.settledCostTaxBasis : null,
    settledCostsCapped: settledCostsReadable && r.settledCostsCapped === true,
    velocity,
    runway,
    ...(coverUncounted ? { coverUncounted } : {}),
    daysSinceSale: num(r.daysSinceSale),
    deadStock: r.deadStock === true,
    usageSource: analyticsReadable && (r.usageSource === 'sales' || r.usageSource === 'counts') ? r.usageSource : null,
    usageSince: analyticsReadable ? text(r.usageSince) : null,
    usageUntil: analyticsReadable ? text(r.usageUntil) : null,
    usageQty: analyticsReadable ? num(r.usageQty) : null,
    abc: r.abcClass === 'A' || r.abcClass === 'B' || r.abcClass === 'C' ? r.abcClass : null,
    bottle: num(r.menuPriceBottle),
    glass: num(r.menuPriceGlass),
    pourMl: num(r.pourSizeMl),
    wac,
    costProvenance: provenance,
    value: stock !== null && wac !== null ? stock * wac : null,
    lastCountedAt: text(r.lastCountedAt),
    rollupReadable,
    openMl: rollupReadable ? num(r.openMl) : null,
    locationsReadable,
    zones,
    providerId: text(r.providerId),
    providerName: text(r.providerName),
    standing: standingOf(stock, par, r.neverMoved === true && text(r.lastCountedAt) === null),
    active: typeof r.is_active === 'boolean' ? r.is_active : null,
  };
}

/**
 * What is taken off for what is on its way: the sent orders in the book's own
 * unit, as the gateway read them. A part delivery arrives already netted: the
 * gateway's open quantity for a PARTIALLY_RECEIVED order is ordered less what
 * the ledger shows received (item-on-order.ts), so nothing more is taken off
 * here, and an order whose bottles are not known exactly gives null, which
 * takes nothing off (r110 inventory fix, with #2371).
 */
export function countedArriving(onOrder?: ItemOnOrder | 'reading' | 'failed'): number {
  if (onOrder === undefined || typeof onOrder !== 'object' || !onOrder.readable) return 0;
  return onOrder.arrivingInBookUnit ?? 0;
}

/**
 * What to order to bring a title back to par, when both figures are read and it
 * is short. Given what is on order and read, what the supplier already has on
 * its way (sent orders, in the book's own unit) is taken off first (r110 g5).
 * Orders not yet sent are never taken off: a hold to the same vendor replaces
 * such an order's quantity (procurement.service createOrder's merge), so the
 * figure must stand alone. An unread or other-unit order takes nothing off.
 */
export function suggestedToPar(row: InvRow, onOrder?: ItemOnOrder | 'reading' | 'failed'): number | null {
  if (row.stock === null || row.par === null || row.par <= 0) return null;
  const arriving = countedArriving(onOrder);
  const short = row.par - row.stock - arriving;
  return short > 0 ? short : null;
}

/* ── the order: "Needs you first" ────────────────────────────────────────── */

/** 0 out, 1 below par, 2 everything else. */
export function severity(row: InvRow): 0 | 1 | 2 {
  if (row.standing === 'out') return 0;
  if (row.standing === 'below') return 1;
  return 2;
}

/** The status word, never a colour alone. */
export function statusWord(row: InvRow): string {
  const dry = row.runway !== null && row.runway < 1.5;
  switch (row.standing) {
    case 'out':
      return 'Out';
    case 'below':
      return dry ? 'Below par · dry tomorrow' : 'Below par';
    case 'unknown':
      return 'Stock not read';
    case 'uncounted':
      return 'Not counted yet';
    case 'nopar':
      return dry ? 'Dry tomorrow' : 'No par set';
    default:
      return dry ? 'Dry tomorrow' : row.standing === 'at' ? 'At par' : 'Above par';
  }
}

export const SEVERITY_GROUP = ['Out', 'Below par', 'Everything else, by runway'] as const;

/**
 * Severity first, then runway ascending, then the name. The legacy sort
 * (InventoryCommandPage.tsx:491-495) was runway alone with a null runway last,
 * so a bottle at 0 with no recent sale — whose runway is null — sank to the
 * bottom of the page (dossier E §1).
 */
export function needsYouFirst(a: InvRow, b: InvRow): number {
  const s = severity(a) - severity(b);
  if (s !== 0) return s;
  const ra = a.runway ?? Number.POSITIVE_INFINITY;
  const rb = b.runway ?? Number.POSITIVE_INFINITY;
  if (ra !== rb) return ra < rb ? -1 : 1;
  return (a.name ?? '').localeCompare(b.name ?? '');
}

export type SortId = 'needs' | 'name' | 'value' | 'pace' | 'used';

export const SORT_LABEL: Record<SortId, string> = {
  needs: 'Needs you first',
  name: 'Name',
  value: 'Value at cost',
  pace: 'Fastest moving',
  used: 'Fewest recipes first',
};

/**
 * How the list is ordered, said truthfully (INV-W23). With no cost on any
 * listed title the value sort has nothing to sort by and falls back to Needs
 * you first (sortRows below); the line says so instead of going quiet.
 */
export function sortWords(sort: SortId, rows: InvRow[], words: HouseWords = DRINK_WORDS): string {
  if (sort === 'value' && rows.length > 0 && rows.every((r) => r.value === null)) {
    return `sorted Value at cost, though no ${words.one} listed has a cost yet, so they stay in Needs you first order`;
  }
  if (sort === 'pace' && rows.length > 0 && rows.every((r) => r.velocity === null)) {
    return `sorted Fastest moving, though no pace was read for any ${words.one} listed, so they stay in Needs you first order`;
  }
  if (sort === 'used' && rows.length > 0 && rows.every((r) => typeof r.usedIn !== 'number')) {
    return `sorted Fewest recipes first, though no recipe count was read for any ${words.one} listed, so they stay in name order`;
  }
  return `sorted ${SORT_LABEL[sort]}`;
}

export function sortRows(rows: InvRow[], sort: SortId): InvRow[] {
  const out = [...rows];
  if (sort === 'needs') return out.sort(needsYouFirst);
  if (sort === 'name') return out.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  // Fewest recipes first, so dead stock leads. A count that was not read (failed or still
  // loading) sorts after every read one, never as 0; ties by name, then id, so the order is total.
  if (sort === 'used')
    return out.sort((a, b) => {
      const ua = typeof a.usedIn === 'number' ? a.usedIn : Number.POSITIVE_INFINITY;
      const ub = typeof b.usedIn === 'number' ? b.usedIn : Number.POSITIVE_INFINITY;
      if (ua !== ub) return ua < ub ? -1 : 1;
      return (a.name ?? '').localeCompare(b.name ?? '') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
  // The legacy velocity sort (InventoryCommandPage.tsx:96), fastest first; an
  // unread pace sorts after every read one, never as 0.
  if (sort === 'pace')
    return out.sort((a, b) => {
      const va = a.velocity ?? Number.NEGATIVE_INFINITY;
      const vb = b.velocity ?? Number.NEGATIVE_INFINITY;
      return va === vb ? needsYouFirst(a, b) : vb > va ? 1 : -1;
    });
  // Value at cost, largest first; an unknown value sorts after every known one.
  return out.sort((a, b) => {
    const va = a.value ?? Number.NEGATIVE_INFINITY;
    const vb = b.value ?? Number.NEGATIVE_INFINITY;
    return va === vb ? needsYouFirst(a, b) : vb > va ? 1 : -1;
  });
}

/* ── search that ignores accents ─────────────────────────────────────────── */

/**
 * Lower-case, strip combining marks, fold the Turkish dotless ı. `İ` lower-cases
 * to `i` + U+0307, which the mark strip removes, so İstanbul, Istanbul and
 * ıstanbul all fold to "istanbul".
 */
export function fold(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .replace(/ß/g, 'ss')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae');
}

/** The recipes that use a good, by name (r114 g4). */
export type RecipeNames = (inventoryId: string) => readonly string[];

/**
 * Whether the search finds a row, and through which recipes when only a recipe
 * that uses it matches (r114 g4). `via` is empty for a row its own fields match.
 * Every word must be found, in the row's own fields or a recipe's name, with
 * the same fold, so "raki" finds "Rakı". Without `recipeNames` (unread or not
 * read yet) only the row's own fields are searched.
 */
export function searchHit(
  row: InvRow,
  query: string,
  zoneName: (id: string | null) => string | null,
  recipeNames?: RecipeNames | null,
): { via: string[] } | null {
  const q = fold(query.trim());
  if (q === '') return { via: [] };
  const words = q.split(/\s+/);
  const own = ownHay(row, zoneName);
  if (words.every((word) => own.includes(word))) return { via: [] };
  const names = recipeNames ? recipeNames(row.id) : [];
  if (names.length === 0) return null;
  const folded = names.map(fold);
  const all = `${own} ${folded.join(' ')}`;
  if (!words.every((word) => all.includes(word))) return null;
  const missing = words.filter((word) => !own.includes(word));
  return { via: names.filter((_, i) => missing.some((word) => folded[i].includes(word))) };
}

/** "In Negroni", or "In Negroni +2" when more of its recipes match. */
export function recipeNoteOf(via: readonly string[]): string | undefined {
  if (via.length === 0) return undefined;
  return `In ${via[0]}${via.length > 1 ? ` +${via.length - 1}` : ''}`;
}

export function matchesSearch(
  row: InvRow,
  query: string,
  zoneName: (id: string | null) => string | null,
  recipeNames?: RecipeNames | null,
): boolean {
  return searchHit(row, query, zoneName, recipeNames) !== null;
}

function ownHay(row: InvRow, zoneName: (id: string | null) => string | null): string {
  return [
    row.name,
    row.libraryName,
    row.producer,
    row.grape,
    row.type === null ? null : typeLabel(row.type),
    row.kind === 'wine' ? 'wine' : null,
    row.vintage === null ? null : String(row.vintage),
    ...(row.zones ?? []).map((z) => zoneName(z.locationId)),
  ]
    .filter((s): s is string => typeof s === 'string')
    .map(fold)
    .join(' ');
}

/* ── chips ───────────────────────────────────────────────────────────────── */

export type ChipId = 'all' | 'out' | 'below' | 'reconcile' | 'count' | 'dead' | 'price' | 'unused' | 'nutrition';

export const CHIPS: { id: ChipId; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'out', label: 'Out' },
  { id: 'below', label: 'Below par' },
  { id: 'reconcile', label: 'Reconcile' },
  { id: 'count', label: 'Count due' },
  { id: 'dead', label: 'Dead stock' },
  { id: 'price', label: 'Price signals' },
  { id: 'unused', label: 'Unused' },
  { id: 'nutrition', label: 'Nutrition not recorded' },
];

export function countDue(row: InvRow, now = Date.now()): boolean {
  if (row.lastCountedAt === null) return true;
  const t = Date.parse(row.lastCountedAt);
  if (!Number.isFinite(t)) return true;
  return (now - t) / 86_400_000 > COUNT_DUE_DAYS;
}

/**
 * A good is a price signal when its latest settled delivery cost per unit
 * differs from the one before by more than this many percent. The house will
 * set its own; until then it is said in words on the chip (r104 g3).
 */
export const PRICE_SIGNAL_PCT = 10;

/** What the Unused chip says it holds. */
export const UNUSED_WORDS = 'A good no current drink or dish recipe uses. Not the same as unsold: a bottle sold as it is has no recipe.';

/** What the chip says it holds, in words (the default is stated, not hidden). */
export const PRICE_SIGNAL_WORDS = `A good whose last settled delivery cost per unit moved by more than ${PRICE_SIGNAL_PCT} percent from the delivery before. Two costs are compared only when both are known to hold tax the same way: both before tax, or both with it; a cost whose tax basis is not stated is not compared`;

/** The basis a compared move is on, in words. */
export const TAX_BASIS_WORDS: Record<'net' | 'gross_cost', string> = { net: 'both before tax', gross_cost: 'both with tax' };

/** Two settled costs are there, but they do not state the same tax basis: "basis not stated". */
export function priceBasisUnstated(row: InvRow): boolean {
  return row.lastSettledCost != null && row.previousSettledCost != null && (row.settledCostTaxBasis ?? null) === null;
}

/** How far the last settled unit cost moved from the one before, in percent; null when there are not two settled costs to compare (a first delivery, an unread or free one), or when the two do not state the same tax basis (r108). */
export function priceMovePct(row: InvRow): number | null {
  const last = row.lastSettledCost ?? null;
  const before = row.previousSettledCost ?? null;
  if (last === null || before === null || !(before > 0)) return null;
  if ((row.settledCostTaxBasis ?? null) === null) return null;
  return ((last - before) / before) * 100;
}

/** Whether the house has anything to compare: the read answered and some good has two settled costs. */
export function priceSignalsReadable(rows: InvRow[]): boolean {
  return rows.length > 0 && rows.every((r) => r.settledCostsReadable !== false);
}
/** The chip's count is partial when the gateway read only the newest settled deliveries. */
export const PRICE_SIGNAL_CAPPED_WORDS = 'Only the newest settled deliveries were read, so a good whose earlier delivery is older may be missing here';
export function priceSignalsCapped(rows: InvRow[]): boolean {
  return rows.some((r) => r.settledCostsCapped === true);
}
export function priceSignalsHaveBasis(rows: InvRow[]): boolean {
  return rows.some((r) => priceMovePct(r) !== null);
}

/**
 * Whether a good has contents to state (nutrition, allergens). A supply
 * (napkins, foil, bleach) is not eaten or drunk, so it has none; every other
 * kind, and a kind not yet read, does. One rule for the drawer, the list chip,
 * the nutrition lane and the gateway lookup.
 */
export function holdsContents(kind: string | null | undefined): boolean {
  return kind !== 'supply';
}

/**
 * Whether a row belongs under a chip. `price` matches a good whose last
 * settled delivery cost moved by more than PRICE_SIGNAL_PCT from the one
 * before; a good with one delivery, or none settled, never matches (and is
 * never read as a 0 % move). `nutrition` matches a good the coverage read
 * says has no nutrition recorded and that holds contents (never a supply); with no coverage read (`recorded` null) it
 * matches nothing, so an unread answer never lists every good as missing.
 */
export function chipMatch(
  row: InvRow,
  chip: ChipId,
  now = Date.now(),
  recorded: ReadonlySet<string> | null = null,
  goodKind: string | null = null,
): boolean {
  switch (chip) {
    case 'all':
      return true;
    case 'out':
      return row.standing === 'out';
    case 'below':
      return row.standing === 'below';
    case 'reconcile':
      return row.shadow !== null && row.shadow > 0;
    case 'count':
      return countDue(row, now);
    case 'dead':
      return row.deadStock;
    case 'unused':
      // Only a read zero: an unread or not-yet-read count is never "no recipe uses it".
      return row.usedIn === 0;
    case 'price': {
      const pct = priceMovePct(row);
      return pct !== null && Math.abs(pct) > PRICE_SIGNAL_PCT;
    }
    case 'nutrition':
      return recorded !== null && holdsContents(goodKind) && !recorded.has(row.id);
  }
}

/* ── zone and type filters ───────────────────────────────────────────────── */

/** INV-W34: what a title that no zone holds a bottle of reads. A stock of 0
 *  is nothing on hand, not a zone; stock above 0 is bottles outside every
 *  zone; an unread stock cannot say which, so the caller shows —. */
export function noZoneWord(stock: number | null): string | null {
  if (stock === null) return null;
  return stock > 0 ? 'Unassigned' : 'none on hand';
}

/** `''` = every zone; `'none'` = rows with bottles outside every named zone
 *  (INV-W34): lots with no location, or read stock that no lot holds. A title
 *  with nothing on hand is in no filter but "every zone". */
export function inZone(row: InvRow, zone: string): boolean {
  if (zone === '') return true;
  if (row.zones === null) return false;
  if (zone === 'none') {
    if (row.zones.some((z) => z.locationId === null && z.qty > 0)) return true;
    return !row.zones.some((z) => z.qty > 0) && noZoneWord(row.stock) === 'Unassigned';
  }
  return row.zones.some((z) => z.locationId === zone && z.qty > 0);
}

/** `''` = every type; `'none'` = type not recorded. */
export function ofType(row: InvRow, type: string): boolean {
  if (type === '') return true;
  if (type === 'none') return row.type === null;
  if (type === ALL_WINE) return row.kind === 'wine';
  return row.type === type;
}

/* ── money ───────────────────────────────────────────────────────────────── */

/**
 * The money code whose number form this page writes quantities in ("1.250,5"
 * in a lira house, "1,250.5" in a pound house). A quantity is written deep in
 * helpers with no house in reach (fmtCount, fmtQty), so the page, and the
 * drawer's cards, say which house they are once they have read it
 * (`sayHouseNumbers`). Until then, or when the money could not be read, no
 * house's form is guessed: the reader's own is used (r103 need 3; it was a
 * fixed en-GB, so a lira house read a pound house's numbers).
 */
let houseNumberCode: string | null = null;

export function sayHouseNumbers(currency: { state: string; code: string | null }): void {
  houseNumberCode = currency.state === 'recorded' ? currency.code : null;
}

/** A plain number in the house's form, up to `max` places (trailing zeros drop). */
export function houseNumber(n: number, max: number): string {
  return formatHouseNumber(n, houseNumberCode, { max });
}

export type HouseCurrency = (
  | { state: 'reading'; code: null }
  | { state: 'recorded'; code: string }
  | { state: 'not_recorded'; code: null }
  | { state: 'unreadable'; code: null }
) & {
  /** restaurants.country as the same read (GET /settings/currency) answers it; absent when unread. */
  country?: string | null;
};

/**
 * A money figure for a cell. The house's code when it is recorded; the dash
 * while the currency is still being read; a bare number when the house has no
 * currency or it could not be read — the header says which, once, rather than
 * every cell repeating "(currency not recorded)". Never `$`.
 */
/**
 * A selling pace a manager can tell apart. The view stores sold_30d / 30,
 * rounded to three places (inventory_analytics), so one bottle in a month is
 * 0.033 a day. One decimal drew that as "0.0", the same as a title that never
 * sold. Below 0.1 a day, show two places; a true zero is "0".
 */
export function fmtPace(v: number): string {
  if (v === 0) return '0';
  return v < 0.1 ? v.toFixed(2) : v.toFixed(1);
}

/**
 * Bottles sold in the last 30 days, recovered from the stored pace (sold_30d / 30).
 * Only a fallback for a row with no usageQty: the pace of a good carried less
 * than 30 days is over the days it was carried, not 30.
 */
export function sold30(v: number): number {
  return Math.round(v * 30);
}

export function cellMoney(v: number | null, currency: HouseCurrency): string {
  if (v === null || !Number.isFinite(v)) return EM;
  if (currency.state === 'reading') return EM;
  if (currency.state === 'recorded') return fmtMoney(v, currency.code, houseNumberLocale(currency.code));
  return houseNumber(v, 2);
}

/* ── the read sentence ───────────────────────────────────────────────────── */

/**
 * A count of bottles or titles, grouped the way money on this page is
 * (1,240), so the two read alike (INV-W33). Exports and input boxes keep
 * the bare number.
 */
export function fmtCount(n: number): string {
  return houseNumber(n, 1);
}

function plural(n: number, one: string, many: string): string {
  return `${fmtCount(n)} ${n === 1 ? one : many}`;
}

/** A row's good kind from the row alone: food and supply say so, every other row is a drink. */
export function ownGoodKind(r: InvRow): GoodKind {
  return r.kind === 'food' || r.kind === 'supply' ? r.kind : 'drink';
}

/**
 * True when a row's stock is a count of bottles: a drink whose unit is a
 * bottle, or none recorded (a drink with no unit is in bottles, see `uom`).
 * Grams, millilitres, each, packs, cases and kegs are not bottles.
 */
export function countsInBottles(r: InvRow, goodOf: (r: InvRow) => GoodKind = ownGoodKind): boolean {
  return goodOf(r) === 'drink' && (r.uom === undefined || r.uom === null || r.uom === 'bottle');
}

/** Bottles at 1.5 days of cover or less that are not already out. */
export function dryTomorrow(row: InvRow): boolean {
  return row.standing !== 'out' && row.runway !== null && row.runway < 1.5;
}

/**
 * The one read sentence at the top (no KPI tiles). Every number in it is a
 * count of what was read; what was not read is named, never folded into a 0.
 */
export function readSentence(
  rows: InvRow[],
  currency: HouseCurrency,
  zonesReadable: boolean,
  words: HouseWords = DRINK_WORDS,
  goodOf: (r: InvRow) => GoodKind = ownGoodKind,
  /**
   * False for a reader the gateway withholds cost from (staff; the inventory
   * route's cost interceptor, inventory-cost-for-role.ts). Their rows carry
   * no cost because it was held back, not because the house has none, so the
   * sentence says who sees it instead of "no cost on the books yet".
   */
  seesCost = true,
): string {
  const n = rows.length;
  const read = rows.filter((r) => r.stock !== null);
  // Only a drink kept in bottles adds to the bottle sum. A mixed house's
  // 2,000 g of sugar or 4 l of syrup is not 2,004 bottles (B2 walk: 3,706
  // "bottles" where 149 were bottles); those rows are named, never summed.
  const bottled = read.filter((r) => countsInBottles(r, goodOf));
  const otherUnits = read.length - bottled.length;
  const bottles = bottled.reduce((sum, r) => sum + Math.max(0, r.stock ?? 0), 0);
  const zoneIds = new Set<string>();
  for (const r of rows) for (const z of r.zones ?? []) if (z.locationId !== null && z.qty > 0) zoneIds.add(z.locationId);
  const parts: string[] = [];

  const count = plural(n, words.one, words.many);
  let first: string;
  if (!words.bottles) {
    // Kilograms, litres and each do not add up to one number, so a house of
    // goods says how many it carries and how many were read, and no sum.
    first =
      read.length === 0
        ? `${count}; no ${words.one}'s stock could be read, so what is on hand is unknown`
        : read.length < n
          ? `${count}, ${fmtCount(read.length)} with stock read (${fmtCount(n - read.length)} could not be read)`
          : count;
  } else if (otherUnits === 0) {
    first =
      read.length === 0
        ? `${count}; no ${words.one}'s stock could be read, so the bottle count is unknown`
        : read.length < n
          ? `${count}, ${plural(bottles, 'bottle', 'bottles')} on the ${fmtCount(read.length)} whose stock was read (${fmtCount(n - read.length)} could not be read)`
          : `${count}, ${plural(bottles, 'bottle', 'bottles')}`;
  } else {
    const others = `${fmtCount(otherUnits)} kept in other units ${otherUnits === 1 ? 'is' : 'are'} not added in`;
    const unread = read.length < n ? `${fmtCount(n - read.length)} could not be read; ` : '';
    first =
      bottled.length === 0
        ? `${count}, none kept in bottles (${unread}${others})`
        : `${count}, ${plural(bottles, 'bottle', 'bottles')} on the ${fmtCount(bottled.length)} kept in bottles (${unread}${others})`;
  }
  if (zonesReadable && zoneIds.size > 0) first += ` across ${plural(zoneIds.size, 'zone', 'zones')}`;
  parts.push(`${first}.`);

  const out = rows.filter((r) => r.standing === 'out').length;
  const below = rows.filter((r) => r.standing === 'below').length;
  const dry = rows.filter(dryTomorrow).length;
  const lead = read.length < n ? `Of the ${words.many} read, nothing` : 'Nothing';
  const uncounted = rows.filter((r) => r.standing === 'uncounted').length;
  if (read.length === 0) {
    // No stock was read, so nothing can be said to be out or fine.
  } else if (uncounted === read.length) {
    // Every 0 read is a 0 nothing ever moved: "nothing is out" would be a
    // reading of goods nobody has looked at.
  } else if (out === 0 && below === 0) {
    parts.push(dry === 0 ? `${lead} is out or below par.` : `${lead} is out or below par, but ${dry === 1 ? 'one runs' : `${fmtCount(dry)} run`} dry tomorrow.`);
  } else {
    let s =
      out === 0
        ? `None is out; ${fmtCount(below)} ${below === 1 ? 'is' : 'are'} below par`
        : `${fmtCount(out)} ${out === 1 ? 'is' : 'are'} out${below > 0 ? `, and ${fmtCount(below)} more ${below === 1 ? 'is' : 'are'} below par` : ''}`;
    if (dry > 0) s += `; ${dry === 1 ? 'one runs' : `${fmtCount(dry)} run`} dry tomorrow`;
    parts.push(`${s}.`);
  }
  if (uncounted > 0) parts.push(uncountedSaid(uncounted, n));

  const priced = rows.filter((r) => r.value !== null);
  // A failed lot read is not a house without costs: say so, never "no cost yet".
  const costUnread = rows.filter((r) => !r.rollupReadable).length;
  if (!seesCost) {
    // B4 walk (2026-12-04): a staff session read "No title has a cost on the
    // books yet" over costs that were only withheld from it.
    parts.push(`What the ${words.place} paid for its stock is shown to owners and managers.`);
  } else if (priced.length === 0 && costUnread > 0) {
    parts.push(
      costUnread === n
        ? `The lot costs could not be read, so the value at cost is not known.`
        : `The lot costs of ${fmtCount(costUnread)} ${costUnread === 1 ? words.one : words.many} could not be read, so the value at cost is not known.`,
    );
  } else if (priced.length === 0) {
    parts.push(`No ${words.one} has a cost on the books yet, so the value at cost reads —, not 0.`);
  } else {
    const total = priced.reduce((sum, r) => sum + (r.value ?? 0), 0);
    const missing = n - priced.length;
    parts.push(
      `At cost the ${words.place} holds ${cellMoney(total, currency)}, with ${fmtCount(priced.length)} of ${fmtCount(n)} ${words.many} priced${
        missing === 1
          ? '; the one without a cost shows —, never 0'
          : missing > 1
            ? `; the ${fmtCount(missing)} without a cost show —, never 0`
            : ''
      }${costUnread > 0 ? `, ${fmtCount(costUnread)} of them because their lot costs could not be read` : ''}.`,
    );
  }
  // No market figure is read at all (`retail_price_avg` is not selected), so
  // this is said as the page's limit, never as the house having none (INV-W28).
  parts.push('This page does not read a market price yet, so the market reads unknown, not zero.');
  if (currency.state === 'not_recorded') parts.push('The house has no currency recorded, so money shows as bare numbers.');
  if (currency.state === 'unreadable') parts.push('The house’s currency could not be read, so money shows as bare numbers.');
  return parts.join(' ');
}

/**
 * The page head's few words on how the stock stands. "Nothing" is said only
 * over a list that was wholly read and counted; anything else says how many
 * are known and how many are not.
 */
export function headWords(rows: InvRow[]): string[] {
  const n = rows.length;
  const count = (s: Standing) => rows.filter((r) => r.standing === s).length;
  const unread = rows.filter((r) => r.stock === null).length;
  const never = count('uncounted');
  const out = count('out');
  const below = count('below');
  const known = n - unread - never;
  if (unread === n) return ['No stock could be read'];
  if (never === n) return ['Nothing counted yet'];
  const parts: string[] = [];
  if (out > 0) parts.push(`${fmtCount(out)} out`);
  if (below > 0) parts.push(`${fmtCount(below)} below par`);
  if (out + below === 0 && known > 0) parts.push(known === n ? 'Nothing out or below par' : `None low of the ${fmtCount(known)} known`);
  if (never > 0) parts.push(`${fmtCount(never)} uncounted`);
  if (unread > 0) parts.push(`${fmtCount(unread)} unread`);
  return parts;
}

/** The latest spot count across the book, for the crumb; null = nothing counted yet. */
export function latestCount(rows: InvRow[]): string | null {
  let best: string | null = null;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const r of rows) {
    const ms = r.lastCountedAt ? Date.parse(r.lastCountedAt) : NaN;
    if (Number.isFinite(ms) && ms > bestMs) {
      bestMs = ms;
      best = r.lastCountedAt;
    }
  }
  return best;
}

/* ── the page's read ─────────────────────────────────────────────────────── */

export interface Waiting {
  /** Null while pending or after a failed read. */
  n: number | null;
  failed: boolean;
  /** True when the read hit its window, so `n` is a floor. */
  capped?: boolean;
}

export function useInventoryNextData() {
  const { activeRestaurantId, activeRole, user, availableRestaurants, loading, houseResolved } = useAuth();
  // No house yet only counts once the houses are read; a later re-read keeps the page up.
  const authLoading = loading || (!activeRestaurantId && houseResolved === false);
  const queryClient = useQueryClient();
  const rid = activeRestaurantId ?? null;
  const role = (activeRole ?? (user as { role?: string } | null)?.role ?? null) as string | null;
  /** Owners and managers, as `canEditPrice` reads it (InventoryCommandPage.tsx:196-198). */
  const canManage = role === 'owner' || role === 'manager';

  const list = useInventory();
  const items = list.data ?? null;

  // Only a row that does not carry its library type, grape and kind (an older
  // gateway) sends the page to /wines for them.
  const wineIds = useMemo(
    () => [
      ...new Set(
        (items ?? [])
          .filter((i) => !carriesLibraryType(i))
          .map((i) => i.wineId)
          .filter((id): id is string => !!id),
      ),
    ],
    [items],
  );
  const wines = useWinesByIds(wineIds);
  const winesById = useMemo(() => {
    const m = new Map<string, ApiWine>();
    for (const w of (wines.data ?? []) as ApiWine[]) m.set(w.id, w);
    return m;
  }, [wines.data]);

  const baseRows = useMemo<InvRow[] | null>(
    () => (items === null ? null : items.map((i) => toRow(i, i.wineId ? winesById.get(i.wineId) : null))),
    [items, winesById],
  );
  // How many recipes use each good (r105 g5). A failed read is `null` on every row: unread, never 0.
  const useCountsQ = useQuery({
    queryKey: inventoryUseCountsKey(rid ?? ''),
    queryFn: () => getUseCounts(rid ?? undefined),
    enabled: rid !== null,
    staleTime: 60_000,
    retry: false,
  });
  const rows = useMemo<InvRow[] | null>(
    () =>
      baseRows === null
        ? null
        : baseRows.map((r) => ({
            ...r,
            usedIn: useCountsQ.isError ? null : useCountsQ.data ? (useCountsQ.data.counts[r.id] ?? 0) : undefined,
          })),
    [baseRows, useCountsQ.isError, useCountsQ.data],
  );
  // The recipes that use each good, by name, for the search (r114 g4). Null until the read answers
  // with names: a failed read, or a gateway older than this web, searches goods by their own fields.
  const recipeNamesOf = useMemo<RecipeNames | null>(() => {
    const d = useCountsQ.data;
    if (!d || !d.recipes || !d.usedBy) return null;
    const { recipes, usedBy } = d;
    return (id: string) => (usedBy[id] ?? []).map((k) => recipes[k]).filter((n): n is string => typeof n === 'string');
  }, [useCountsQ.data]);

  const currencyQ = useQuery({
    queryKey: ['settings', 'currency'],
    queryFn: () => settingsApi.houseCurrency(),
    staleTime: 5 * 60_000,
  });
  const currency: HouseCurrency = currencyQ.isPending
    ? { state: 'reading', code: null }
    : currencyQ.isError || !currencyQ.data?.readable
      ? { state: 'unreadable', code: null }
      : currencyQ.data.code
        ? { state: 'recorded', code: currencyQ.data.code, country: currencyQ.data.country ?? null }
        : { state: 'not_recorded', code: null, country: currencyQ.data.country ?? null };
  sayHouseNumbers(currency);

  const storage = useStorageLocations();
  const providersQ = useProviders(rid ?? '');

  // Per-wine advice toward the house's target margin (ADR 0193), the shape
  // `HousePriceCell` reads — the same read and the same failure words as
  // InventoryCommandPage.tsx:202-235.
  const adviceQ = useQuery({
    queryKey: ['pricing-advice', rid],
    queryFn: getPriceAdvice,
    staleTime: 30_000,
    retry: 1,
    enabled: rid !== null && canManage,
  });
  const advice: AdviceLoad = useMemo(() => {
    if (adviceQ.isError)
      // The table shows this as the hover on "advice unavailable" (INV-W31).
      return { status: 'error', message: `the price advice could not be read — ${failureReason(adviceQ.error)}` };
    if (!adviceQ.data) return { status: 'loading' };
    if (!Array.isArray(adviceQ.data.wines) || !adviceQ.data.target)
      return { status: 'error', message: 'the price advice came back in a shape this page cannot read' };
    return {
      status: 'ready',
      byId: new Map(adviceQ.data.wines.map((w) => [w.inventoryId, w])),
      targetSet: adviceQ.data.target.set,
      locksReadable: adviceQ.data.locks?.readable !== false,
      locksReason: adviceQ.data.locks?.reason ?? null,
    };
  }, [adviceQ.isError, adviceQ.error, adviceQ.data]);

  // The quiet line's three counts. The deliveries count shares its key and
  // fetcher with the DeliveriesToName card, so the two never disagree.
  // [2026-11-14, r41 inventory audit gap 2: the invoices count no longer
  // shares /receipts' queue read, which brought up to 100 whole invoices
  // (raw mail text and line prices, to every role) for one number. It asks
  // the gateway's head-only count, under the `receipts-next` prefix so the
  // Receipts page's acts (ReceiptsNext.tsx invalidates ['receipts-next'])
  // refresh it too, and it has no cap.]
  const invoicesQ = useQuery<number>({
    queryKey: ['receipts-next', 'queue-count', rid],
    queryFn: () => documentsApi.count({ status: 'needs_review' }),
    enabled: rid !== null,
    staleTime: 30_000,
  });
  const deliveriesQ = useQuery({
    queryKey: DELIVERIES_TO_NAME_KEY,
    queryFn: fetchDeliveriesToName,
    staleTime: 60_000,
    enabled: rid !== null,
  });
  const outboxQ = useQuery({
    queryKey: ['inventory-next', 'spot-count-outbox', rid],
    queryFn: pendingSpotCountCount,
    staleTime: 15_000,
  });

  // Counts queued offline go out when the connection returns or the tab comes
  // back, as the legacy page has it (InventoryCommandPage.tsx imports the same
  // watcher). A count that lands re-reads the stock and the outbox.
  useEffect(
    () =>
      watchSpotCountOutbox(() => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.inventory.all });
        void queryClient.invalidateQueries({ queryKey: ['inventory-next', 'spot-count-outbox'] });
      }),
    [queryClient],
  );

  const waiting = {
    invoices: {
      n: typeof invoicesQ.data === 'number' ? invoicesQ.data : null,
      failed: invoicesQ.isError,
    } as Waiting,
    deliveries: {
      n: deliveriesQ.data ? deliveriesQ.data.deliveries.length : null,
      failed: deliveriesQ.isError,
    } as Waiting,
    outbox: { n: typeof outboxQ.data === 'number' ? outboxQ.data : null, failed: outboxQ.isError } as Waiting,
  };

  // INV-W28: every side read that did not answer, in the page's words, so the
  // footer never says "every figure was read" over one that failed, and one
  // control reads them all again. The zones key is useStorageLocations.ts:75,131.
  const unread: string[] = [];
  // INV-W29: the selling-pace join rides on the stock read; when it fails the
  // gateway sends analyticsReadable: false and deadStock: false on every row
  // (inventory.service.ts:163,265), so "Dead stock 0" would read a failure as health.
  const paceUnread = (rows ?? []).some((r) => !r.analyticsReadable);
  if (paceUnread) unread.push('the selling pace, so pace, runway and dead stock show —');
  const openUnread = (rows ?? []).some((r) => !r.rollupReadable);
  const whereUnread = (rows ?? []).some((r) => !r.locationsReadable);
  if (openUnread) unread.push('the open bottles, so open ml says it could not be read');
  if (openUnread) unread.push('the lot costs, so cost, value and margin say they could not be read');
  if (whereUnread) unread.push('where each title sits, so its zones say they could not be read');
  if (wines.isError) unread.push('the wine library, so type shows —, the type filter is off, and grapes are left out of details and search');
  if (storage.locationsUnavailable) unread.push('the storage locations, so zones show — and the zone filter is off');
  if (currency.state === 'unreadable') unread.push('the house’s currency');
  if (advice.status === 'error') unread.push('the price advice');
  if (invoicesQ.isError) unread.push('the invoices waiting for a match');
  if (deliveriesQ.isError) unread.push('the delivered lines waiting for their item');
  // A read still in flight is not an answer either: until the library answers,
  // a blank type is unknown, not "not recorded", and the footer may not say
  // every figure was read. A query with nothing to ask (no wine ids) never runs.
  const libraryAnswered = wineIds.length === 0 || wines.isSuccess;
  const pending: string[] = [];
  if (wineIds.length > 0 && wines.isPending) pending.push('the wine library');
  if (storage.locationsLoading) pending.push('the storage locations');
  if (currency.state === 'reading') pending.push('the house’s currency');
  // The advice is only asked for owners and managers (enabled above); for anyone
  // else it never runs, so it is not "still reading".
  if (canManage && advice.status === 'loading') pending.push('the price advice');
  if (invoicesQ.isPending) pending.push('the invoices waiting for a match');
  if (deliveriesQ.isPending) pending.push('the delivered lines waiting for their item');
  const rereadUnread = () => {
    if (paceUnread || openUnread || whereUnread) void list.refetch();
    if (wines.isError) void wines.refetch();
    if (storage.locationsUnavailable) void queryClient.invalidateQueries({ queryKey: ['storageLocations', rid] });
    if (currency.state === 'unreadable') void currencyQ.refetch();
    if (advice.status === 'error') void adviceQ.refetch();
    if (invoicesQ.isError) void invoicesQ.refetch();
    if (deliveriesQ.isError) void deliveriesQ.refetch();
  };

  // No house is not an empty house: with no active restaurant the stock is
  // never asked for, so the page says which building is missing instead of
  // waiting on a read that will not start.
  const state: 'reading' | 'nohouse' | 'failed' | 'ready' =
    authLoading ? 'reading' : rid === null ? 'nohouse' : rows !== null ? 'ready' : list.isError ? 'failed' : 'reading';

  return {
    state,
    error: list.isError ? getErrorMessage(list.error) : null,
    /** A re-read failed after an earlier one answered: the rows shown are the earlier read's. */
    stale: list.isError && rows !== null,
    refetch: () => void list.refetch(),
    rid,
    canManage,
    branches: availableRestaurants,
    rows,
    rawItems: items ?? [],
    /** The library read failed: type, grape and the library name are unread, not absent. */
    libraryUnread: wines.isError,
    /** The library has answered (or there was nothing to ask it): only then is a blank type "not recorded". */
    libraryAnswered,
    /** The selling-pace join failed for this read: pace, runway and dead stock are unread, not zero (INV-W29). */
    paceUnread,
    /** Whether the recipe use counts answered: the Unused chip and the Used in column read it. */
    useCountsRead: (useCountsQ.isError ? 'unread' : useCountsQ.data ? 'ready' : 'reading') as 'reading' | 'unread' | 'ready',
    /** The names of the recipes that use a good, for the search; null while unread (r114 g4). */
    recipeNamesOf,
    /** Whether the search can read recipes: unread when the use-counts read failed or carried no names. */
    recipesRead: (useCountsQ.isError || (useCountsQ.data && !recipeNamesOf) ? 'unread' : recipeNamesOf ? 'ready' : 'reading') as
      | 'reading'
      | 'unread'
      | 'ready',
    currency,
    locations: {
      list: storage.locations as StorageLocation[],
      loading: storage.locationsLoading,
      unavailable: storage.locationsUnavailable,
      setLocations: storage.setLocations,
      /** Bottle-to-location assignments, keyed by wine id (Auto-Locate reads them). */
      mappings: storage.mappings,
      mappingsUnavailable: storage.mappingsUnavailable,
      mappingsLoading: storage.mappingsLoading,
      assignMany: storage.assignMany,
    },
    providers: {
      list: (providersQ.data ?? null) as Provider[] | null,
      // Shown inside a sentence, so in the house's words (INV-W31).
      error: providersQ.isError ? failureReason(providersQ.error) : null,
    },
    advice,
    refetchAdvice: () => void adviceQ.refetch(),
    waiting,
    /** Side reads that did not answer, each with what it leaves unread (INV-W28). */
    unread,
    rereadUnread,
    /** Side reads that have not answered yet, neither data nor failure (INV-W28). */
    pending,
  };
}

export type InventoryNextData = ReturnType<typeof useInventoryNextData>;

/* ── one opened row ──────────────────────────────────────────────────────── */

/** One purchase line of the ledger (inventory-ledger.service.ts:712-740). */
export interface PurchaseLine {
  id: string;
  at: string | null;
  qty: number | null;
  /** The gateway maps a 0 unit cost to undefined (`unit_cost || undefined`), so 0 never arrives. */
  unitCost: number | null;
  orderId: string | null;
}

export interface PaperRead {
  /** Null while the order's documents are read; [] once read with none. */
  docs: ProcurementDocument[] | null;
  failed: string | null;
}

const PAPERWORK_LINES = 3;

/**
 * Which of the opened row's reads a caller draws. Absent reads them all, as
 * the row always has. The drawer mounts its acts with no evidence panel, and a
 * staff reader is never shown a cost, so each open read the purchase ledger,
 * up to three order-document reads after it and the auction lots for nothing
 * (inventory r36 audit, gap 7).
 */
export interface RowDetailNeed {
  /** The ledger's purchases: the Paperwork table, or the cost panel's ledger fallback. */
  purchases: boolean;
  /** Each purchase's order documents (Paperwork only). Needs the purchases. */
  paper: boolean;
  /** The auction lots (a drink's cost panel). */
  lots: boolean;
}

const READ_ALL: RowDetailNeed = { purchases: true, paper: true, lots: true };

/**
 * The two reads an opened row makes of its own, as options, so the page can
 * make the same read on intent (`useWarmRow`) under the very key the open uses.
 * `refetchOnMount: true` because App.tsx's 'always' would otherwise read a
 * warmed key again the moment the row opens.
 */
function purchasesRead(restaurantId: string | null | undefined, inventoryId: string) {
  return {
    queryKey: ['inventory-next', 'purchases', restaurantId, inventoryId] as const,
    queryFn: async () => {
      // The page shows three, so it asks for three (newest first); the total
      // still counts every purchase.
      const r = await apiClient.get('/inventory-ledger/transactions', {
        params: { inventoryId, transactionType: 'purchase', limit: PAPERWORK_LINES },
      });
      const body = r.data as { transactions?: Raw[]; total?: unknown };
      if (!Array.isArray(body?.transactions)) throw new Error('the ledger answered in a shape this page cannot read');
      return {
        lines: body.transactions.slice(0, PAPERWORK_LINES).map(
          (t): PurchaseLine => ({
            id: String(t.id),
            at: text(t.transactionDate) ?? text(t.createdAt),
            qty: num(t.quantityChange),
            unitCost: num(t.unitCost),
            orderId: text(t.orderId),
          }),
        ),
        total: num(body.total),
      };
    },
    enabled: Boolean(restaurantId) && inventoryId !== '',
    staleTime: 30_000,
    refetchOnMount: true,
  };
}

function lotsRead(restaurantId: string | null | undefined, inventoryId: string) {
  return {
    queryKey: ['inventory-next', 'auction-lots', restaurantId, inventoryId] as const,
    queryFn: (): Promise<AuctionLotRecord[]> => fetchAuctionLotRecords(inventoryId),
    enabled: Boolean(restaurantId) && inventoryId !== '',
    staleTime: 60_000,
    refetchOnMount: true,
  };
}

/**
 * Reads an opened row's three reads ahead of the click: the purchases, the
 * auction lots and the till record. Same keys as the open, so the open renders
 * from cache; a read still fresh is not made again. Keyed by the active house
 * like the reads themselves.
 */
export function useWarmRow(canManage: boolean) {
  const { activeRestaurantId } = useAuth();
  const qc = useQueryClient();
  return useCallback(
    (row: { id: string; name: string | null; kind?: string | null }) => {
      if (!activeRestaurantId || row.id === '') return;
      // Only what an open draws for this viewer (the rule RowDropdown's
      // useRowDetail need follows): the purchase ledger is a manager's cost and
      // paperwork, and the auction lots are a manager's drink cost panel. A
      // staff reader is shown neither, so warming them would read a unit-cost
      // ledger nobody draws.
      if (canManage) {
        void qc.prefetchQuery(purchasesRead(activeRestaurantId, row.id));
        if (row.kind !== 'food' && row.kind !== 'supply') void qc.prefetchQuery(lotsRead(activeRestaurantId, row.id));
      }
      if (row.name !== null) void qc.prefetchQuery(rowRecordRead(activeRestaurantId, row.name));
    },
    [activeRestaurantId, qc, canManage],
  );
}

/**
 * The opened row's own reads, made on the gesture rather than on the page:
 * the last purchases from the ledger (GET /inventory-ledger/transactions with
 * transactionType=purchase), each one's paper (GET /procurement/documents
 * ?orderId=), and the auction lots that carried the title in. Each is read
 * only when `need` asks for it; what is not asked for stays null, never "none".
 */
export function useRowDetail(inventoryId: string, need: RowDetailNeed = READ_ALL) {
  const { activeRestaurantId } = useAuth();
  const readPaper = need.paper && need.purchases;
  const purchases = purchasesRead(activeRestaurantId, inventoryId);
  const purchasesQ = useQuery({ ...purchases, enabled: need.purchases && purchases.enabled });

  const orderIds = useMemo(
    () => [...new Set((purchasesQ.data?.lines ?? []).map((l) => l.orderId).filter((id): id is string => !!id))],
    [purchasesQ.data],
  );
  const docQs = useQueries({
    queries: (readPaper ? orderIds : []).map((orderId) => ({
      queryKey: ['inventory-next', 'order-docs', activeRestaurantId, orderId],
      queryFn: () => documentsApi.forOrder(orderId),
      staleTime: 60_000,
    })),
  });
  const paper = new Map<string, PaperRead>();
  (readPaper ? orderIds : []).forEach((orderId, i) => {
    const q = docQs[i];
    paper.set(orderId, {
      docs: q?.data ?? null,
      failed: q?.isError ? getErrorMessage(q.error) : null,
    });
  });

  const lots = lotsRead(activeRestaurantId, inventoryId);
  const lotsQ = useQuery({ ...lots, enabled: need.lots && lots.enabled });

  return {
    purchases: purchasesQ.data?.lines ?? null,
    purchasesTotal: purchasesQ.data?.total ?? null,
    purchasesError: purchasesQ.isError ? getErrorMessage(purchasesQ.error) : null,
    rereadPurchases: () => void purchasesQ.refetch(),
    paper,
    lots: lotsQ.data ?? null,
    lotsError: lotsQ.isError ? getErrorMessage(lotsQ.error) : null,
    rereadLots: () => void lotsQ.refetch(),
  };
}
