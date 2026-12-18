/**
 * Inventory API Service
 * 
 * Handles all inventory-related API calls to the NestJS backend.
 */

import { apiClient, getActiveRestaurantId } from './client';
import type {
  InventoryItem,
  InventorySummary,
  CreateInventoryItemRequest,
  UpdateInventoryItemRequest,
  ToastMappingRequest,
  BulkMappingResult,
  BulkCreateInventoryRequest,
  BulkCreateInventoryResult,
  GoodsImportTakeBack,
  RecentSheet,
} from './types';

const INVENTORY_PATH = '/inventory';

/**
 * The snake_case keys the gateway hands back unmapped. `GET /inventory/:id`
 * runs rows through the gateway's `mapInventoryItem` (camelCase laid over the
 * raw row), but `GET /inventory/:id/low-stock` returns `v_low_stock_items` rows
 * untouched (`apps/api-gateway/src/database/database.service.ts:55-63`):
 * `wine_name`, `producer`, `vintage`, `stock_live`, `threshold_min`,
 * `master_wine_id`. Every reader that trusted the declared `InventoryItem` type
 * rendered "Unknown wine" with blank counts over seven named wines
 * (`.planning/v3.0-TECH-DEBT.md`, 2026-09-03 intelligence lens, defect 1).
 */
interface RawInventoryRow {
  restaurant_id?: string;
  master_wine_id?: string;
  provider_id?: string | null;
  wine_name?: string | null;
  wine_producer?: string | null;
  producer?: string | null;
  wine_vintage?: number | null;
  vintage?: number | null;
  provider_name?: string | null;
  stock_live?: number | null;
  physical_stock?: number | null;
  shadow_stock?: number | null;
  threshold_min?: number | null;
  threshold_max?: number | null;
  toast_item_guid?: string | null;
  is_active?: boolean | null;
  created_at?: string;
  updated_at?: string;
  last_counted_at?: string | null;
  bottle_size_ml?: number | null;
  retail_price_avg?: number | null;
  markup_ratio?: number | null;
  menu_price_glass?: number | null;
  /** The house bottle price (ADR 0193: one column, menu_price_current). */
  menu_price_current?: number | null;
}

/**
 * Normalize one inventory row to the declared `InventoryItem` shape whichever
 * casing the gateway used. camelCase wins when both are present, so a row the
 * gateway already mapped passes through unchanged and the function is
 * idempotent. Applied at the service boundary by `getLowStockItems` (the one
 * inventory read that serves raw view rows) and by the TanStack inventory hooks.
 *
 * Absent values stay absent: a view row carries no `bottle_size_ml`, and this
 * does not invent one — the renderer that wants a default applies its own.
 */
export function normalizeInventoryItem(
  item: Partial<InventoryItem> & RawInventoryRow
): InventoryItem {
  return {
    ...item,
    restaurantId: item.restaurantId ?? item.restaurant_id,
    wineId: item.wineId ?? item.master_wine_id,
    providerId: item.providerId ?? item.provider_id ?? undefined,
    wineName: item.wineName ?? item.wine_name ?? undefined,
    wineProducer: item.wineProducer ?? item.wine_producer ?? item.producer ?? undefined,
    wineVintage: item.wineVintage ?? item.wine_vintage ?? item.vintage ?? undefined,
    providerName: item.providerName ?? item.provider_name ?? undefined,
    // An unread stock stays null (never 0 = "none on hand"): the screens
    // that show it say a dash, and a sum that claims completeness skips it.
    stockLive: item.stockLive ?? item.stock_live ?? null,
    physicalStock: item.physicalStock ?? item.physical_stock ?? undefined,
    // Likewise the shadow stock: absent is unread (the low-stock view row has
    // none), not "none"; every reader that adds it says `?? 0` itself.
    shadowStock: item.shadowStock ?? item.shadow_stock ?? undefined,
    thresholdMin: item.thresholdMin ?? item.threshold_min ?? 0,
    thresholdMax: item.thresholdMax ?? item.threshold_max ?? 0,
    toastItemGuid: item.toastItemGuid ?? item.toast_item_guid ?? undefined,
    isActive: item.isActive ?? item.is_active ?? true,
    createdAt: item.createdAt ?? item.created_at,
    updatedAt: item.updatedAt ?? item.updated_at,
    bottleSizeMl: item.bottleSizeMl ?? item.bottle_size_ml ?? undefined,
    menuPriceGlass: item.menuPriceGlass ?? item.menu_price_glass ?? undefined,
    menuPriceBottle: item.menuPriceBottle ?? item.menu_price_current ?? undefined,
    retailPriceAvg: item.retailPriceAvg ?? item.retail_price_avg ?? undefined,
    markupRatio: item.markupRatio ?? item.markup_ratio ?? undefined,
    lastCountedAt: item.lastCountedAt ?? item.last_counted_at ?? null,
    wac: item.wac ?? undefined,
    costProvenance: item.costProvenance ?? undefined,
    lotLocationCount: item.lotLocationCount ?? undefined,
    openMl: item.rollupReadable === false ? undefined : (item.openMl ?? 0),
    velocityPerDay: item.velocityPerDay ?? undefined,
    daysOfCover: item.daysOfCover ?? undefined,
    reorderPoint: item.reorderPoint ?? undefined,
    reorderSuggested: item.reorderSuggested ?? false,
    abcClass: item.abcClass ?? undefined,
    deadStock: item.deadStock ?? false,
    daysSinceSale: item.daysSinceSale ?? undefined,
    usageSource: item.usageSource === 'sales' || item.usageSource === 'counts' ? item.usageSource : undefined,
    usageSince: item.usageSince ?? undefined,
    usageUntil: item.usageUntil ?? undefined,
    usageQty: typeof item.usageQty === 'number' ? item.usageQty : undefined,
    analyticsReadable: item.analyticsReadable ?? true,
    lastSettledCost: typeof item.lastSettledCost === 'number' ? item.lastSettledCost : undefined,
    previousSettledCost: typeof item.previousSettledCost === 'number' ? item.previousSettledCost : undefined,
    settledCostsReadable: item.settledCostsReadable,
    settledCostTaxBasis:
      item.settledCostTaxBasis === 'net' || item.settledCostTaxBasis === 'gross_cost' ? item.settledCostTaxBasis : undefined,
    settledCostsCapped: item.settledCostsCapped,
    locations: item.locationsReadable === false ? undefined : (item.locations ?? []),
  } as InventoryItem;
}

export interface ItemActivity {
  daily: Array<{ date: string; out: number; in: number }>;
  /** 7 rows (Mon..Sun) x 8 slots (4pm..11pm) of depletion counts, last 28d */
  heat: number[][];
  totalOut28d: number;
  /** Bottles booked ONTO the shelf in 28d — deliveries, adjustments, returns. */
  totalIn28d: number;
  /**
   * The last 30 days in the house's own day (r111 g1), oldest first: what left
   * the shelf by cause, in the good's own unit. `sold` nets voids on their own
   * day and may be negative; `over` is a count that found more than the book.
   */
  days30?: ItemActivityDay[];
  /**
   * Where it went (r113 g1): the same 30 days by what took the stock. Each
   * qty is what LEFT the shelf (found over and a void are negative); `total`
   * is null when the read was cut short.
   */
  split?: {
    total: number | null;
    groups: ItemActivitySplitGroup[];
    truncated: boolean;
    namesReadable?: boolean;
    /** The drinks that drew a poured good's ml, net of voids; no cocktailId = a dish's recipes; null when unread. */
    pouredBy?: Array<{ cocktailId?: string; name?: string | null; ml: number }> | null;
  };
  /** The house's IANA zone the days were cut in. */
  timeZone?: string;
  /** What the door counted, in words, so an empty series is not read as silence. */
  includes: { out: string; in: string; window: string; days30?: string; other?: string[] };
}

export interface ItemActivitySplitGroup {
  kind: 'drink' | 'dish' | 'poured' | 'till' | 'void_before_window' | 'wasted' | 'given' | 'short' | 'over' | 'other';
  cocktailId?: string;
  /** This house's name for the drink; null when it is gone. */
  name?: string | null;
  qty: number;
}

export interface ItemActivityDay {
  date: string;
  sold: number;
  wasted: number;
  given: number;
  short: number;
  over: number;
  other: number;
}

/**
 * Depletion activity for one item — velocity series + busy-hours heatmap.
 */
export async function getItemActivity(
  itemId: string,
  restaurantId?: string
): Promise<ItemActivity> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');
  const response = await apiClient.get<ItemActivity>(
    `${INVENTORY_PATH}/${id}/item/${itemId}/activity`
  );
  return response.data;
}

/**
 * Ledger reconcile — sets the physical count as truth (clears shadow, writes
 * an auditable transaction). Also powers manual +/- adjustments: pass the
 * resulting actual count.
 */
export async function reconcileItem(
  inventoryId: string,
  body: { wineId?: string; actualCount: number; notes?: string }
): Promise<unknown> {
  const response = await apiClient.post(
    `/inventory-ledger/inventory/${inventoryId}/reconcile`,
    body
  );
  return response.data;
}

/**
 * Get all inventory items for the active restaurant
 */
export async function getInventory(restaurantId?: string): Promise<InventoryItem[]> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  const response = await apiClient.get<InventoryItem[]>(`${INVENTORY_PATH}/${id}`);
  return response.data;
}

/**
 * Create a new inventory item
 */
export async function createInventoryItem(
  data: CreateInventoryItemRequest,
  restaurantId?: string
): Promise<InventoryItem> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  const response = await apiClient.post<InventoryItem>(
    `${INVENTORY_PATH}/${id}/items`,
    data
  );
  return response.data;
}

/**
 * Create many inventory items in one call.
 *
 * Unlike `createInventoryItem`, a line whose wine is already in inventory is not
 * a 409 — the quantity is appended to the existing item, which is what receiving
 * a case of something you already carry actually means. Lines carrying a
 * `wineDraft` instead of a `wineId` are resolved against the Master Library
 * server-side (exact signature, then name+producer) and get a provisional row
 * when nothing matches. Per-line failures never abort the batch.
 */
export async function bulkCreateInventoryItems(
  data: BulkCreateInventoryRequest,
  restaurantId?: string
): Promise<BulkCreateInventoryResult> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  const response = await apiClient.post<BulkCreateInventoryResult>(
    `${INVENTORY_PATH}/${id}/items/bulk`,
    data
  );
  return response.data;
}

/**
 * r115 (DD-r114-21): take back a sheet of goods within 7 days. Owner or
 * manager; the house is the session's. Removes only the goods nothing has
 * touched and names the ones it kept.
 */
export async function takeBackGoodsImport(importId: string): Promise<GoodsImportTakeBack> {
  const response = await apiClient.post<GoodsImportTakeBack>(
    `/goods-imports/${encodeURIComponent(importId)}/take-back`
  );
  return response.data;
}

/**
 * r115: the sheets this house brought in over the last 7 days, newest first.
 * An answer that is not a list throws: it is a failed read, not "no sheets".
 */
export async function fetchRecentSheets(): Promise<RecentSheet[]> {
  const response = await apiClient.get<{ sheets?: RecentSheet[] }>('/goods-imports');
  if (!Array.isArray(response.data?.sheets)) throw new Error('The sheets could not be read');
  return response.data.sheets;
}

/**
 * Get low stock items.
 *
 * The endpoint serves `v_low_stock_items` rows as the database names them, so
 * the read is normalized here — the declared return type is the delivered one.
 */
export async function getLowStockItems(restaurantId?: string): Promise<InventoryItem[]> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  const response = await apiClient.get<Array<Partial<InventoryItem> & RawInventoryRow>>(
    `${INVENTORY_PATH}/${id}/low-stock`
  );
  return response.data.map(normalizeInventoryItem);
}

/**
 * Get inventory summary statistics
 */
export async function getInventorySummary(restaurantId?: string): Promise<InventorySummary> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  const response = await apiClient.get<InventorySummary>(`${INVENTORY_PATH}/${id}/summary`);
  return response.data;
}

/**
 * Get a single inventory item
 */
export async function getInventoryItem(
  itemId: string,
  restaurantId?: string
): Promise<InventoryItem> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  const response = await apiClient.get<InventoryItem>(
    `${INVENTORY_PATH}/${id}/item/${itemId}`
  );
  return response.data;
}

/**
 * Update an inventory item
 */
export async function updateInventoryItem(
  itemId: string,
  data: UpdateInventoryItemRequest,
  restaurantId?: string
): Promise<InventoryItem> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  const response = await apiClient.patch<InventoryItem>(
    `${INVENTORY_PATH}/${id}/item/${itemId}`,
    data
  );
  return response.data;
}

/**
 * Move bottles of a wine between storage locations (null = unassigned). Multi-location.
 */
export async function transferStock(
  itemId: string,
  body: {
    fromLocationId?: string | null;
    toLocationId?: string | null;
    qty: number;
    reason?: string;
  },
  restaurantId?: string
): Promise<InventoryItem> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  const response = await apiClient.post<InventoryItem>(
    `${INVENTORY_PATH}/${id}/item/${itemId}/transfer`,
    body
  );
  return response.data;
}

/**
 * Record by-the-glass pours (POS-primary, manual override). Depletes open-bottle ml.
 */
export async function recordPour(
  itemId: string,
  body: {
    pours?: number;
    pourMl?: number | null;
    locationId?: string | null;
    source?: string;
    reason?: string;
    idempotencyKey?: string | null;
  },
  restaurantId?: string
): Promise<{ pour: any; item: InventoryItem | null }> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  // Client-generated so a retry over flaky signal can't double-pour once
  // pour_events.idempotency_key is mandatory (spine repair, decision A12).
  const idempotencyKey =
    body.idempotencyKey ??
    (typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? `pour:${itemId}:${crypto.randomUUID()}`
      : `pour:${itemId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`);

  const response = await apiClient.post<{ pour: any; item: InventoryItem | null }>(
    `${INVENTORY_PATH}/${id}/item/${itemId}/pour`,
    { ...body, idempotencyKey }
  );
  return response.data;
}

/**
 * Spot count (decisions E40-E43) — immediate reconciliation via
 * apply_stock_movement(reconciliation/mobile_count). Idempotency key is
 * client-generated as count:{inventoryId}:{clientCountId} so a retry over a
 * flaky connection cannot double-apply the same count.
 */
export async function recordSpotCount(
  itemId: string,
  body: {
    countedQty: number;
    stockState?: 'live' | 'shadow';
    clientCountId?: string;
    reason?: string;
    performedBy?: string | null;
  },
  restaurantId?: string
): Promise<{ item: InventoryItem | null }> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  const clientCountId =
    body.clientCountId ??
    (typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}:${Math.random().toString(36).slice(2, 8)}`);

  const response = await apiClient.post<{ item: InventoryItem | null }>(
    `${INVENTORY_PATH}/${id}/item/${itemId}/count`,
    { ...body, clientCountId }
  );
  return response.data;
}

/**
 * Photo counting (decision E46) — a vision suggestion only, never a stock
 * write. The caller drops the response into the same quantity field the
 * voice path fills; the human still has to call recordSpotCount to commit.
 */
export async function estimateCountFromPhoto(
  itemId: string,
  imageBase64: string,
  restaurantId?: string
): Promise<{ suggestedQty: number | null; confidence: 'low' | 'medium' | 'high'; note: string }> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  const response = await apiClient.post<{
    suggestedQty: number | null;
    confidence: 'low' | 'medium' | 'high';
    note: string;
  }>(`${INVENTORY_PATH}/${id}/item/${itemId}/count-photo-estimate`, { imageBase64 });
  return response.data;
}

// ==================== Toast Mapping Endpoints ====================

/**
 * Get inventory items without Toast GUID mapping
 */
export async function getUnmappedToastItems(restaurantId?: string): Promise<InventoryItem[]> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  const response = await apiClient.get<InventoryItem[]>(
    `${INVENTORY_PATH}/${id}/toast/unmapped`
  );
  return response.data;
}

/**
 * Find inventory item by Toast item GUID
 */
export async function findByToastGuid(
  toastItemGuid: string,
  restaurantId?: string
): Promise<InventoryItem | null> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  try {
    const response = await apiClient.get<InventoryItem>(
      `${INVENTORY_PATH}/${id}/toast/lookup/${encodeURIComponent(toastItemGuid)}`
    );
    return response.data;
  } catch (error: any) {
    if (error.response?.status === 404) {
      return null;
    }
    throw error;
  }
}

/**
 * Map a Toast item GUID to an inventory item
 */
export async function mapToastItem(
  mapping: ToastMappingRequest,
  restaurantId?: string
): Promise<InventoryItem> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  const response = await apiClient.post<InventoryItem>(
    `${INVENTORY_PATH}/${id}/toast/map`,
    mapping
  );
  return response.data;
}

/**
 * Bulk map Toast items to inventory
 */
export async function bulkMapToastItems(
  mappings: ToastMappingRequest[],
  restaurantId?: string
): Promise<BulkMappingResult> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  const response = await apiClient.post<BulkMappingResult>(
    `${INVENTORY_PATH}/${id}/toast/map/bulk`,
    { mappings }
  );
  return response.data;
}

/**
 * Soft-delete an inventory item (sets is_active = false, keeps history)
 */
export async function deleteInventoryItem(
  itemId: string,
  restaurantId?: string
): Promise<{ success: boolean }> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  const response = await apiClient.delete<{ success: boolean }>(
    `${INVENTORY_PATH}/${id}/item/${itemId}`
  );
  return response.data;
}

/**
 * Remove Toast item mapping from an inventory item
 */
export async function unmapToastItem(
  inventoryId: string,
  restaurantId?: string
): Promise<InventoryItem> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');

  const response = await apiClient.delete<InventoryItem>(
    `${INVENTORY_PATH}/${id}/toast/map/${inventoryId}`
  );
  return response.data;
}

// ── Auction lot records — an auction lot's own details, kept. Built
// 2026-09-21 (founder answer 2), closing the gap AuctionLotStart.tsx and
// inventory.md §9 named 2026-09-06 (ADR 0083). ──────────────────────────────

export interface AuctionLotRecord {
  id: string;
  inventoryId: string;
  auctionHouse: string;
  /** Optional since 2026-09-21 (founder answer 11): null is "not stated". */
  lotNumber: string | null;
  saleDate: string;
  hammerPrice: number;
  buyersPremium: number;
  currency: string;
  bottles: number;
  /** The house's currency when recorded; null on a record from before 2026-09-21. */
  houseCurrency?: string | null;
  exchangeRate?: number | null;
  houseUnitCost?: number | null;
  /** What the book was given per bottle, in houseCurrency; null on an older record. */
  bookedUnitCost?: number | null;
  recordedByName: string;
  createdAt: string;
}

export interface CreateAuctionLotRecordInput {
  inventoryId: string;
  auctionHouse: string;
  /** null or absent = not stated (optional since 2026-09-21, founder answer 11). */
  lotNumber?: string | null;
  saleDate: string;
  hammerPrice: number;
  buyersPremium: number;
  /** ISO-4217, never inferred — exactly what the sheet's currency picker held. */
  currency: string;
  bottles: number;
  /** What the person said one unit of the lot's currency was worth in the house's (founder answer 10). */
  exchangeRate?: number | null;
  /** What the person typed as each bottle's cost in the house's currency; wins when present. */
  houseUnitCost?: number | null;
  /** The per-bottle cost the bottles were carried in at, in the house's currency. */
  bookedUnitCost: number;
}

export async function createAuctionLotRecord(
  data: CreateAuctionLotRecordInput
): Promise<AuctionLotRecord> {
  const response = await apiClient.post<AuctionLotRecord>(
    `${INVENTORY_PATH}/auction-lots`,
    data
  );
  return response.data;
}

export async function fetchAuctionLotRecords(inventoryId: string): Promise<AuctionLotRecord[]> {
  const params = new URLSearchParams({ inventoryId });
  const response = await apiClient.get<AuctionLotRecord[]>(
    `${INVENTORY_PATH}/auction-lots?${params.toString()}`
  );
  return response.data;
}

/**
 * A house item the wine library does not have, and where it stands on the
 * research queue (founder, 2026-09-21, ADR 0192's amendment). `flag` is set
 * only for an item whose name cannot identify a wine.
 */
export interface HouseItemResearch {
  inventoryId: string;
  status: 'queued' | 'matched' | 'not_findable';
  reason: string;
  flag: string | null;
  updatedAt: string;
  /** True once the enrich chain has been handed this item (founder, 2026-09-22). */
  researchStarted?: boolean;
}

/** This house's research rows; the house comes from the sign-in. A failed read throws. */
export async function fetchHouseItemResearch(): Promise<HouseItemResearch[]> {
  const response = await apiClient.get<{ items: HouseItemResearch[] }>(`${INVENTORY_PATH}/research`);
  return response.data.items;
}

// ==================== Export all functions ====================

// ── The item drawer's reads (gateway item-detail.controller.ts) ─────────────

/**
 * The house's own fields on a list row: its kind, its unit and the name it
 * gave a good the library does not hold (migration
 * 20260903171000_the_house_item_is_the_ledgers_key). Snake or camel, as sent.
 */
export interface HouseFields {
  kind: string | null;
  uom: string | null;
  displayName: string | null;
}

export function houseFieldsOf(item: unknown): HouseFields {
  const r = (item ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : null);
  return { kind: str(r.kind), uom: str(r.uom), displayName: str(r.displayName) ?? str(r.display_name) };
}

/** One write-off ('waste') or give-away ('comp') on the figures route, in the good's own unit. */
export interface WasteEntry {
  at: string | null;
  type: 'waste' | 'comp';
  qty: number;
  reason: string | null;
  by: string | null;
  value?: number | null;
}

/** GET /inventory/:rid/item/:id/figures. Money fields are null for anyone but an owner or manager. */
/**
 * When to order (r113 g2), from the terms the house STATED for the good's usual
 * vendor, cut in the house's zone. Never a default lead time. No money field.
 */
export type ItemOrderBy =
  | {
      readable: true;
      vendorName: string | null;
      runOutDate: string | null;
      orderBy: string | null;
      deliveryDate: string | null;
      basis: 'weekdays' | 'lead' | 'none';
      said: string | null;
    }
  | { readable: false; said: string };

/**
 * What recipe sales drew below one whole unit, still waiting to come off On
 * hand (r114 inventory-8, recipe_draw_carry). A quantity, no money field.
 */
export type ItemCarry =
  | { readable: true; waiting: { amount: number; unit: string } | null; said: string | null }
  | { readable: false; said: string };

export interface ItemFigures {
  /** Absent from an older gateway. */
  orderBy?: ItemOrderBy;
  /** Absent from an older gateway. */
  carry?: ItemCarry;
  waste: {
    readable: boolean;
    qty30d: number | null;
    given30d: number | null;
    value30d: number | null;
    source: string;
    /** The 20 newest write-offs and give-aways (r110 g3). `value` is an owner's or manager's only. Absent from an older gateway; null when unread. */
    entries?: WasteEntry[] | null;
    /** Totals by reason over every row of the 30 days, each type apart: they sum to qty30d and given30d. */
    byReason?: Array<{ reason: string | null; type: 'waste' | 'comp'; qty: number }> | null;
    /** How many rows the 30 days hold (the list shows the newest 20 of them). */
    total?: number | null;
    /** Who wrote them off could not be read. */
    byUnread?: boolean;
  };
  countGap: {
    readable: boolean;
    last: Array<{
      countedAt: string;
      expected: number | null;
      counted: number | null;
      variance: number | null;
      by: string | null;
      money: number | null;
    }> | null;
    source: string;
  };
  costTrend: { readable: boolean; points: Array<{ receivedAt: string; unitCost: number }> | null; changePct: number | null; source: string };
  /** What is on order and not yet received: quantities only, never a price. Absent from an older gateway. */
  onOrder?: ItemOnOrder;
}

/** One open order of a good, in its own unit; `inBookUnit` is null when that unit is not the book's. */
export interface ItemOpenOrder {
  id: string;
  orderNumber: string | null;
  status: string;
  openQty: number;
  unit: string | null;
  expected: string | null;
  /** The vendor the order is with (null when the order names none). */
  providerId?: string | null;
  inBookUnit: number | null;
  /** An APPROVED order whose letter to the vendor has gone out: it counts as sent. */
  letterSent?: boolean;
}

/** Sent = confirmed, on its way or part received; `arrivingInBookUnit` sums only those, or is null. */
export type ItemOnOrder =
  | { readable: true; source: string; sent: ItemOpenOrder[]; unsent: ItemOpenOrder[]; arrivingInBookUnit: number | null }
  | { readable: false; source: string; sent: null; unsent: null; arrivingInBookUnit: null };

/** One group of "Used in": a failed read is `lines: null`, never [] (ADR 0067). */
export interface ItemUsedInGroup<T> {
  readable: boolean;
  lines: T[] | null;
  source: string;
}

export interface ItemMenuLine {
  menuItemId: string;
  menuId: string;
  name: string;
  byGlassPrice: number | null;
  bottlePrice: number | null;
  linkedBy?: 'inventory_item_id' | 'wine_library_id';
  /** The current menu the line is on (r109 g2); absent from an older gateway. */
  menuName?: string | null;
}

/** GET /inventory/:rid/item/:id/used-in */
export interface ItemUsedIn {
  item: { id: string; kind: string | null; displayName: string | null };
  soldAs: ItemUsedInGroup<ItemMenuLine>;
  /** `withoutCurrentRecipe`: sent only when the gateway read each drink's current recipe. */
  inCocktails: ItemUsedInGroup<{ cocktailId: string; name: string; quantity: number | null; unit: string | null; namedNotLinked?: true }> & {
    withoutCurrentRecipe?: true;
  };
  /** Optional: an older gateway does not send it. */
  inDrinkRecipes?: ItemUsedInGroup<{ cocktailId: string; name: string; label: string; qtyEntered: number; unitCode: string }>;
  namedNotLinked: ItemUsedInGroup<ItemMenuLine>;
  /** Till buttons mapped to this good (r109 g3). Optional: an older gateway does not send it. */
  atTill?: ItemUsedInGroup<ItemTillButton>;
}

/** One till button that draws this good on a sale. No money. */
export interface ItemTillButton {
  id: string;
  source: string;
  itemName: string;
  category: string | null;
  saleUnit: string | null;
}

/** Under `inventory`, so every inventory write rereads them too. */
export const inventoryItemKeys = {
  figures: (restaurantId: string, itemId: string) => ['inventory', 'item', restaurantId, itemId, 'figures'] as const,
  usedIn: (restaurantId: string, itemId: string) => ['inventory', 'item', restaurantId, itemId, 'used-in'] as const,
  nutrition: (restaurantId: string, itemId: string) => ['inventory', 'item', restaurantId, itemId, 'nutrition'] as const,
  activity: (restaurantId: string, itemId: string) => ['inventory', 'item', restaurantId, itemId, 'activity'] as const,
  nutritionCoverage: (restaurantId: string) => ['inventory', restaurantId, 'nutrition', 'coverage'] as const,
  allergenReach: (restaurantId: string, itemId: string) => ['inventory', 'item', restaurantId, itemId, 'allergen-reach'] as const,
  menuReach: (restaurantId: string, itemId: string) => ['inventory', 'item', restaurantId, itemId, 'menu-reach'] as const,
};

export async function getItemUsedIn(itemId: string, restaurantId?: string): Promise<ItemUsedIn> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');
  const response = await apiClient.get<ItemUsedIn>(`${INVENTORY_PATH}/${id}/item/${encodeURIComponent(itemId)}/used-in`);
  return response.data;
}

/**
 * POST /inventory/:rid/item/:id/used-in/link (r109 g2): link one same-named
 * current-menu line to this good. Owner/manager only; answers the fresh Used
 * in, or 409 (not current, another name, already linked by another good).
 */
export async function linkUsedInLine(itemId: string, menuItemId: string, restaurantId?: string): Promise<ItemUsedIn> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');
  const response = await apiClient.post<ItemUsedIn>(
    `${INVENTORY_PATH}/${id}/item/${encodeURIComponent(itemId)}/used-in/link`,
    { menuItemId },
  );
  return response.data;
}

/**
 * GET /inventory/:rid/use-counts: how many current recipes use each good. A good no recipe uses is absent.
 * The same read names the recipes (r114 inventory-g4): `recipes` maps an owner key to its name and
 * `usedBy` maps a good to the owner keys counted for it. Optional: a gateway older than the web omits them.
 */
export interface UseCounts {
  counts: Record<string, number>;
  recipes?: Record<string, string>;
  usedBy?: Record<string, string[]>;
}
export const inventoryUseCountsKey = (restaurantId: string) => ['inventory', 'use-counts', restaurantId] as const;
export async function getUseCounts(restaurantId?: string): Promise<UseCounts> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');
  const response = await apiClient.get<UseCounts>(`${INVENTORY_PATH}/${id}/use-counts`);
  return response.data;
}

export async function getItemFigures(itemId: string, restaurantId?: string): Promise<ItemFigures> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');
  const response = await apiClient.get<ItemFigures>(`${INVENTORY_PATH}/${id}/item/${encodeURIComponent(itemId)}/figures`);
  return response.data;
}

/** POST /inventory/:rid/house-items: "Carry this", a good the wine library does not hold. */
export interface CarryHouseItemBody {
  kind: string;
  uom: string;
  displayName: string;
  thresholdMin?: number;
}

export interface CarriedHouseItem {
  id: string;
  kind: string;
  uom: string;
  displayName: string;
  thresholdMin: number;
}

export async function carryHouseItem(body: CarryHouseItemBody, restaurantId?: string): Promise<CarriedHouseItem> {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');
  const response = await apiClient.post<CarriedHouseItem>(`${INVENTORY_PATH}/${id}/house-items`, body);
  return response.data;
}

/**
 * What a good is made of: GET/PUT /inventory/:rid/item/:id/nutrition and the
 * label lookup. Every figure is per 100 g or 100 ml (basis), and null when not
 * known, never 0. All 14 allergens always come back; one nobody stated is
 * 'not_stated'.
 */
export type NutritionBasis = '100g' | '100ml';
export type NutritionSource = 'house' | 'pack_label' | 'open_food_facts' | 'usda_fdc';
export type AllergenStatus = 'contains' | 'may_contain' | 'free' | 'not_stated';
export const ALLERGENS = [
  'gluten', 'crustaceans', 'eggs', 'fish', 'peanuts', 'soy', 'milk',
  'tree_nuts', 'celery', 'mustard', 'sesame', 'sulphites', 'lupin', 'molluscs',
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export interface NutritionFigures {
  energyKcal: number | null;
  fatG: number | null;
  saturatesG: number | null;
  carbohydrateG: number | null;
  sugarsG: number | null;
  proteinG: number | null;
  saltG: number | null;
  abvPct: number | null;
}

export interface StoredNutrition extends NutritionFigures {
  basis: NutritionBasis;
  /** Energy was worked out from the ABV alone: the alcohol, not any sugar. */
  energyFromAbv: boolean;
  source: NutritionSource;
  sourceRef: string | null;
  statedByName: string;
  statedAt: string;
}

export interface ItemNutrition {
  item: { id: string; name: string; kind: string | null; uom: string | null };
  suggestedBasis: NutritionBasis | null;
  figures: StoredNutrition | null;
  allergens: Array<{ allergen: Allergen; status: AllergenStatus; statedByName: string | null; statedAt: string | null }>;
}

export interface SaveItemNutritionBody {
  figures: (Partial<NutritionFigures> & { basis: NutritionBasis; source: NutritionSource; sourceRef?: string | null }) | null;
  allergens: Array<{ allergen: Allergen; status: AllergenStatus }>;
  /** The token of the preview the person saw for exactly these allergens (r112). */
  reachSeen?: string;
}

export interface NutritionDraft {
  source: 'open_food_facts' | 'usda_fdc';
  sourceRef: string;
  productName: string | null;
  basis: NutritionBasis;
  figures: NutritionFigures;
  allergens: Array<{ allergen: Allergen; status: 'contains' | 'may_contain' }>;
  notes: string[];
  attribution: string;
}

export type NutritionLookup =
  | { kind: 'draft'; draft: NutritionDraft }
  | { kind: 'choices'; choices: Array<{ source: 'open_food_facts' | 'usda_fdc'; ref: string; name: string; brand: string | null }>; said: string[] }
  | { kind: 'none'; why: string; said: string[] };

const nutritionPath = (restaurantId: string | undefined, itemId: string) => {
  const id = restaurantId || getActiveRestaurantId();
  if (!id) throw new Error('No restaurant ID available');
  return `${INVENTORY_PATH}/${id}/item/${encodeURIComponent(itemId)}/nutrition`;
};

/** DD-r108-36: which of the house's items have their nutrition recorded (ids only, read whole). */
export interface NutritionCoverage {
  recordedItemIds: string[];
  houseItems: number;
}

export async function getNutritionCoverage(restaurantId: string): Promise<NutritionCoverage> {
  return (await apiClient.get<NutritionCoverage>(`${INVENTORY_PATH}/${restaurantId}/nutrition/coverage`)).data;
}

export async function getItemNutrition(itemId: string, restaurantId?: string): Promise<ItemNutrition> {
  return (await apiClient.get<ItemNutrition>(nutritionPath(restaurantId, itemId))).data;
}

export async function saveItemNutrition(itemId: string, body: SaveItemNutritionBody, restaurantId?: string): Promise<ItemNutrition> {
  return (await apiClient.put<ItemNutrition>(nutritionPath(restaurantId, itemId), body)).data;
}

export async function lookupItemNutrition(
  itemId: string,
  by: { barcode?: string; name?: string; fdcId?: string },
  restaurantId?: string,
): Promise<NutritionLookup> {
  return (await apiClient.post<NutritionLookup>(`${nutritionPath(restaurantId, itemId)}/lookup`, by)).data;
}

/** r111 g3: the current recipes a good's allergens reach (direct, or through a component). */
export interface ReachedRecipe {
  kind: 'dish' | 'cocktail';
  id: string;
  name: string;
  level: number;
  through: string | null;
  allergens: Record<Allergen, AllergenStatus> | null;
}
export interface AllergenReach {
  recipes: ReachedRecipe[];
  reach: Array<{ allergen: Allergen; status: AllergenStatus; unread: number; recipes: Array<{ kind: 'dish' | 'cocktail'; id: string; name: string; through: string | null }> }>;
}
export interface ReachChange {
  kind: 'dish' | 'cocktail';
  recipeId: string;
  name: string;
  allergen: Allergen;
  before: AllergenStatus;
  after: AllergenStatus;
}
export interface ReachPreview {
  changes: ReachChange[];
  unread: number;
  recipes: number;
  /** What this preview showed; a save that sends it back is refused (409) if the answer moved meanwhile (r112). */
  token?: string;
}

export async function getAllergenReach(itemId: string, restaurantId?: string): Promise<AllergenReach> {
  return (await apiClient.get<AllergenReach>(nutritionPath(restaurantId, itemId).replace(/\/nutrition$/, '/allergen-reach'))).data;
}

/** What saving these allergens would change; saves nothing. */
export async function previewAllergenReach(
  itemId: string,
  allergens: Array<{ allergen: Allergen; status: AllergenStatus }>,
  restaurantId?: string,
): Promise<ReachPreview> {
  const path = nutritionPath(restaurantId, itemId).replace(/\/nutrition$/, '/allergen-reach/preview');
  return (await apiClient.post<ReachPreview>(path, { allergens })).data;
}

export const inventoryApi = {
  getInventory,
  createInventoryItem,
  getLowStockItems,
  getInventorySummary,
  getInventoryItem,
  updateInventoryItem,
  transferStock,
  recordPour,
  recordSpotCount,
  estimateCountFromPhoto,
  deleteInventoryItem,
  getUnmappedToastItems,
  findByToastGuid,
  mapToastItem,
  bulkMapToastItems,
  unmapToastItem,
  createAuctionLotRecord,
  fetchAuctionLotRecords,
};

export default inventoryApi;

/** r113 inventory g3: a current menu line that needs this good, and its live sold-out mark. No money. */
export interface MenuReachLine {
  menuItemId: string;
  name: string;
  via: 'itself' | 'drink' | 'dish' | 'component';
  throughName: string | null;
  soldOutUntil: string | null;
}
export interface MenuReach {
  currentMenus: number;
  lines: MenuReachLine[];
  readable: Record<'itself' | 'drink' | 'dish' | 'component' | 'soldOut', boolean>;
  /** One sentence per group that could not be read. */
  unread: string[];
}

/** GET /inventory/:rid/item/:id/menu-reach: the current menu lines that need this good. Any member. */
export async function getItemMenuReach(itemId: string, restaurantId: string): Promise<MenuReach> {
  return (await apiClient.get<MenuReach>(`${INVENTORY_PATH}/${restaurantId}/item/${encodeURIComponent(itemId)}/menu-reach`)).data;
}
