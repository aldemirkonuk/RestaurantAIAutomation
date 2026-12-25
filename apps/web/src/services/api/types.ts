/**
 * API Type Definitions
 * 
 * Shared types for API requests and responses.
 * These types should match the DTOs in the NestJS backend.
 */

// ==================== Pagination ====================

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
}

export interface PaginationParams {
  page?: number;
  limit?: number;
}

// ==================== Inventory Types ====================

export type SaleType = 'bottle' | 'glass' | 'both';
export type MeasurementUnit = 'ml' | 'oz';

export interface InventoryItem {
  id: string;
  restaurantId: string;
  wineId: string;
  providerId?: string;
  /** null = the gateway did not say. Never read as 0: that is "none on hand". */
  stockLive: number | null;
  physicalStock?: number;
  shadowStock?: number;
  thresholdMin: number;
  thresholdMax: number;
  toastItemGuid?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  /** Set only by a spot count (recordSpotCount / apply_stock_movement source=mobile_count), never by a generic field edit. */
  lastCountedAt?: string | null;
  bottleSizeMl: number;
  bottleSizeOz: number;
  saleType?: SaleType;
  pourSizeMl?: number;
  pourSizeOz?: number;
  menuPriceGlass?: number;
  /** This house's own bottle price — never the wine library's reference price. ADR 0193: stored in `restaurant_inventory.menu_price_current` (one bottle-price column); changed by a manager on /inventory or by a menu update. */
  menuPriceBottle?: number;
  glassesPerBottle?: number;
  glassesPerBottleOverride?: number;
  // Joined fields
  wineName?: string;
  wineProducer?: string;
  wineVintage?: number;
  providerName?: string;
  // Pricing intelligence (Phase-10: retail_price_avg from master_wine_library; markup on the inventory row)
  retailPriceAvg?: number;
  markupRatio?: number;
  // Phase 2: weighted-average cost + provenance + lot spread derived from inventory_lots
  wac?: number;
  costProvenance?: 'invoice' | 'estimated';
  lotLiveQty?: number;
  lotLocationCount?: number;
  openMl?: number;
  // Phase 2 (2d/2e) analytics
  velocityPerDay?: number;
  daysOfCover?: number;
  reorderPoint?: number;
  reorderSuggested?: boolean;
  abcClass?: 'A' | 'B' | 'C';
  deadStock?: boolean;
  daysSinceSale?: number;
  /**
   * Where velocityPerDay comes from (inventory_analytics, migration
   * days_of_stock_from_real_use): 'sales' when the till drew it in 90 days,
   * 'counts' when two counts measured it (a food or supply the till never
   * draws), absent when neither. usageQty was used between usageSince and
   * usageUntil, in the good's own unit.
   */
  usageSource?: 'sales' | 'counts';
  usageSince?: string;
  usageUntil?: string;
  usageQty?: number;
  /**
   * False means the `inventory_analytics` join itself could not be read for
   * this batch — a failed read, told apart from a row with genuinely no
   * analytics yet (`velocityPerDay`/`daysSinceSale` both `undefined` with
   * this `true`). Absent on any response from before this field existed,
   * which callers should treat the same as `true` (the read-before-this-flag
   * behaviour, never worse than it was).
   */
  analyticsReadable?: boolean;
  /** The unit costs of the last two settled deliveries (a cost figure: it travels with `wac`). Absent = fewer than two settled. */
  lastSettledCost?: number;
  previousSettledCost?: number;
  /** Whether both settled costs hold tax the same way (r108). Absent = mixed or not stated: not compared. */
  settledCostTaxBasis?: 'net' | 'gross_cost';
  /** False = the settled-price read failed, so "no price move" is unknown, not none. Absent = from before this field. */
  settledCostsReadable?: boolean;
  /** False: the lot-rollup read failed, so openMl is unknown, not 0 (G15). Absent = true. */
  rollupReadable?: boolean;
  /** False: the location-breakdown read failed, so locations is unknown, not [] (G15). Absent = true. */
  locationsReadable?: boolean;
  /** True = only the newest settled deliveries were read, so a good whose earlier delivery fell outside may be missing from Price signals. */
  settledCostsCapped?: boolean;
  locations?: WineLocationBreakdown[];
}

export interface WineLocationBreakdown {
  locationId: string | null;
  qty: number;
  wac: number | null;
}

export interface InventorySummary {
  totalItems: number;
  /** Stock of the drinks kept in bottles only; other units are not added in. */
  totalBottles: number;
  /** Goods whose stock is a count of bottles; absent from an older gateway. */
  itemsInBottles?: number;
  /** Goods kept in another unit, counted but not summed; absent from an older gateway. */
  itemsInOtherUnits?: number;
  totalVolumeMl: number;
  totalVolumeOz: number;
  lowStockCount: number;
  criticalCount: number;
  healthyCount: number;
  toastMappedCount?: number;
  toastUnmappedCount?: number;
}

export interface UpdateInventoryItemRequest {
  /**
   * The house's own name for the item (ADR 0124's one alias; an empty string
   * clears it). For an item the wine library does not have, a new name also
   * re-decides its research (founder, 2026-09-21).
   */
  wineName?: string;
  providerId?: string;
  stockLive?: number;
  shadowStock?: number;
  thresholdMin?: number;
  thresholdMax?: number;
  toastItemGuid?: string;
  isActive?: boolean;
  bottleSizeMl?: number;
  saleType?: SaleType;
  pourSizeMl?: number;
  /** null clears it (owner/manager only; ADR 0193). */
  menuPriceGlass?: number | null;
  /** This house's own bottle price — never the wine library's reference price. ADR 0193: stored in `restaurant_inventory.menu_price_current` (one bottle-price column); changed by a manager on /inventory or by a menu update. null clears it (owner/manager only). */
  menuPriceBottle?: number | null;
  glassesPerBottleOverride?: number;
}

export interface CreateInventoryItemRequest {
  wineId: string;
  providerId?: string;
  stockLive: number;
  costPerBottle?: number;
  costProvenance?: CostProvenance;
  storageLocationId?: string;
  notes?: string;
  thresholdMin?: number;
  thresholdMax?: number;
  toastItemGuid?: string;
  bottleSizeMl?: number;
  saleType?: SaleType;
  pourSizeMl?: number;
  menuPriceGlass?: number;
  /** This house's own bottle price — never the wine library's reference price. ADR 0193: stored in `restaurant_inventory.menu_price_current` (one bottle-price column); changed by a manager on /inventory or by a menu update. */
  menuPriceBottle?: number;
  glassesPerBottleOverride?: number;
}

/**
 * How a lot's unit cost was established. `sample` means deliberately zero-cost
 * (free sample / consignment) — counted as stock, excluded from WAC.
 */
export type CostProvenance = 'invoice' | 'manual' | 'estimated' | 'sample';

/** Identity for a wine that may not exist in the Master Library yet. */
export interface WineDraft {
  name: string;
  producer?: string;
  vintage?: number | null;
  country?: string;
  region?: string;
  grapeVariety?: string;
}

/**
 * One row of a bulk receipt. Supply `wineId` for a known Master Library wine,
 * or `wineDraft` to have the server resolve-or-create a provisional library row.
 */
export interface BulkInventoryLine {
  wineId?: string;
  wineDraft?: WineDraft;
  stockLive?: number;
  costPerBottle?: number | null;
  costProvenance?: CostProvenance;
  storageLocationId?: string | null;
  providerId?: string | null;
  thresholdMin?: number;
  thresholdMax?: number;
  bottleSizeMl?: number;
  saleType?: SaleType;
  pourSizeMl?: number;
  menuPriceGlass?: number;
  /** This house's own bottle price — never the wine library's reference price. ADR 0193: stored in `restaurant_inventory.menu_price_current` (one bottle-price column); changed by a manager on /inventory or by a menu update. */
  menuPriceBottle?: number;
  /** ADR 0405, createOnly only: the cost per unit a house's sheet states; the gateway keeps it in the house's money. */
  statedCost?: number;
  /** Names this line of this batch: sent again with the same key, its bottles are booked once. */
  idempotencyKey?: string;
}

export interface BulkCreateInventoryRequest {
  items: BulkInventoryLine[];
  /** Free-text provenance for the audit trail, e.g. 'menu_scan' or 'manual_receipt'. */
  source?: string;
  reason?: string;
  /** onboarding-r111-g2: create new goods only; a kept good is skipped untouched and no stock is booked. */
  createOnly?: boolean;
  /** r115: the sheet's file name, kept with the sheet so it can be taken back by name. */
  fileName?: string;
}

export interface BulkInventoryLineResult {
  index: number;
  /** `stock_added` = the wine was already in inventory, so the quantity was appended to it. */
  /** `skipped_existing` = a createOnly line for a good the house already keeps, left as it is. */
  /** `skipped_removed` = a createOnly line for a good the house removed; it stays removed. */
  status: 'created' | 'stock_added' | 'reactivated' | 'failed' | 'skipped_existing' | 'skipped_removed';
  inventoryId?: string;
  masterWineId?: string;
  wineName: string;
  /** false = no library match, so a provisional (tier 3) row was created. */
  libraryMatched?: boolean;
  libraryTier?: number | null;
  error?: string;
  /** ADR 0405, only on a line that stated a cost: kept on the good it created, or not. */
  costKept?: boolean;
}

export interface BulkCreateInventoryResult {
  created: number;
  stockAdded: number;
  reactivated: number;
  failed: number;
  /** createOnly lines left alone; absent from a gateway before onboarding-r111-g2. */
  skipped?: number;
  /** r115 (DD-r114-21): createOnly only, the sheet's id for taking it back within 7 days. */
  importId?: string;
  results: BulkInventoryLineResult[];
}

/** r115: what taking back a sheet removed, and what it kept and why. */
export interface GoodsImportTakeBack {
  removed: Array<{ id: string; name: string | null }>;
  kept: Array<{ id: string; name: string | null; why: string }>;
}

/** r115: one sheet of the last 7 days, as GET /goods-imports lists it. */
export interface RecentSheet {
  id: string;
  fileName: string | null;
  createdAt: string;
  /** Goods of this sheet still on the house's list. */
  goods: number;
  /** The first three of them. */
  names: Array<string | null>;
  takenBackAt: string | null;
  /** How many goods went when it was taken back. */
  removed: number;
  /** Whether it can be taken back now. */
  open: boolean;
}

export interface ToastMappingRequest {
  inventoryId: string;
  toastItemGuid: string;
}

export interface BulkToastMappingRequest {
  mappings: ToastMappingRequest[];
}

export interface BulkMappingResult {
  success: string[];
  failed: { inventoryId: string; error: string }[];
}

// ==================== Order Types ====================

export type OrderStatus =
  | 'draft'
  | 'negotiating'
  | 'pending'
  | 'pending_approval'
  | 'approved'
  | 'ordered'
  | 'in_transit'
  | 'delivered'
  /** Accepted less than was ordered; the remainder is still owed as a backorder. */
  | 'partially_received'
  | 'verified'
  | 'completed'
  | 'cancelled'
  | 'rejected';

/**
 * Normalize any order status value to the canonical lowercase form.
 * Handles UPPER_CASE values from agents and mixed-case from legacy data.
 */
export function normalizeOrderStatus(raw: string | undefined | null): OrderStatus {
  if (!raw) return 'pending';
  const lower = raw.toLowerCase().replace(/-/g, '_');
  const map: Record<string, OrderStatus> = {
    draft: 'draft',
    negotiating: 'negotiating',
    pending: 'pending',
    pending_approval: 'pending_approval',
    approved: 'approved',
    ordered: 'ordered',
    in_transit: 'in_transit',
    intransit: 'in_transit',
    delivered: 'delivered',
    partially_received: 'partially_received',
    verified: 'verified',
    completed: 'completed',
    cancelled: 'cancelled',
    canceled: 'cancelled',
    rejected: 'rejected',
  };
  return map[lower] ?? 'pending';
}

/**
 * The status vocabulary the gateway actually SENDS — `ProcurementOrderStatus`
 * in `apps/api-gateway/src/procurement/dto/procurement.dto.ts:19`, in
 * SCREAMING_SNAKE. `OrderStatus` above is the lowercase vocabulary this app's
 * own screens use; the two are different alphabets and `Order.status` is the
 * first one. Convert with `normalizeOrderStatus` — never compare a wire status
 * to a lowercase literal.
 */
export type OrderWireStatus =
  | 'PENDING'
  | 'APPROVAL_NEEDED'
  | 'NEGOTIATING'
  | 'APPROVED'
  | 'CONFIRMED'
  | 'IN_TRANSIT'
  | 'DELIVERED'
  /** Accepted less than was ordered; the remainder stays open as a backorder. */
  | 'PARTIALLY_RECEIVED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'REJECTED'
  | 'FAILED';

/**
 * One procurement order as `GET /procurement/orders`, `/orders/pending`,
 * `/orders/history` and `/orders/:id` send it.
 *
 * THIS TYPE IS A CLAIM ABOUT THE WIRE, AND IT WAS WRONG FOR MONTHS.
 * It used to declare `unitPrice`, `totalPrice`, `wineId`, `providerName`,
 * `wineProducer`, `notes`, `createdAt`, `updatedAt` and `recurrence` — nine
 * names `OrderResponseDto` has never sent. Nothing failed: `formatMoney(
 * undefined)` is `"$0"`, `a ?? b * c` is `NaN`, `x || y * 0` is `0`, and
 * `typeof x === 'number'` is false so the clause vanishes. Every one of those
 * readings type-checked, and three of them printed a confident wrong number on
 * a screen a human approves money from. Measured 2026-09-05 (ADR 0119 §13.11).
 *
 * The key set below is now exactly `OrderResponseDto`
 * (`apps/api-gateway/src/procurement/dto/procurement.dto.ts:699`), optional
 * where the DTO is optional, and `scripts/check_web_reads_gateway_dto_keys.py`
 * fails CI if the two drift apart again. Add a key here only after the DTO
 * declares it.
 */
/** The gateway's `ShelfReceivedDto` (ADR 0192). Every field is null when `readable` is false. */
export interface ShelfReceived {
  readable: boolean;
  /** Which read failed, when `readable` is false. */
  why: string | null;
  /** The ledger's sum, in `stockUom`. Never rounded. */
  quantityInStockUom: number | null;
  /** The item's stock unit — `bottle` for wine. */
  stockUom: string | null;
  /** The order's multiplying unit (`case`, `pack`, `split_case`) when there is a pack view. */
  packUnit: string | null;
  /** Bottles in one `packUnit`, exact; null = the order states no pack. */
  packSize: number | null;
  /** Whole packs in the count. */
  packs: number | null;
  /** What is left after the whole packs, in `stockUom`. */
  looseInStockUom: number | null;
  /** "5 cases + 5 bottles". */
  words: string | null;
  /** Refused at the door, in bottles. */
  rejectedAtDoorBottles: number | null;
  /** Accepted at the door and not on the shelf yet, in bottles. */
  countedNotBookedBottles: number | null;
  /**
   * The four sibling quantities, from the ledger and the latest verification
   * event, in BOTTLES (ADR 0192 amendment, 2026-09-21). Optional: an older
   * gateway does not send them, and absent is "not read", never zero.
   */
  rejectedAtDeskBottles?: number | null;
  invoicedBottles?: number | null;
  verifiedAt?: string | null;
  orderedBottles?: number | null;
  backorderBottles?: number | null;
}

/**
 * A pending order's flag reasons, as the gateway names them (ADR 0256):
 * the house's `price_jump` rule fired; it needs a signature (parked in
 * APPROVAL_NEEDED, or any approval rule fired); over the house's
 * `manager_ceiling`; the item is below its minimum or out of stock.
 */
export type PendingFlagReason = 'price_jump' | 'needs_signature' | 'manager_ceiling' | 'running_out';

export interface PendingOrderPriority {
  /** At least one reason held. */
  flagged: boolean;
  /** The reasons that held, in the founder's order. */
  reasons: PendingFlagReason[];
  /** Reasons the gateway could not check (a read failed) — never "no". */
  unknown: PendingFlagReason[];
}

/**
 * The gateway's sentence about a confirmed order (`delivery-deadline.ts`).
 * Nobody in the house hears that a van has left, so it never says "on its way".
 */
export interface ExpectedArrival {
  state: 'expected' | 'date_passed';
  /** YYYY-MM-DD */
  date: string;
  sentence: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  restaurantId: string;
  /** The inventory row this order is for. There is no `wineId` on the wire. */
  inventoryId: string;
  providerId: string;
  /** In `unitType`, NOT necessarily in bottles. `bottlesTotal` is the bottles. */
  quantity: number;
  unitType?: string;
  bottlesTotal?: number;
  quotedPrice?: number;
  negotiatedPrice?: number;
  /** The agreed price per `priceUom`. This is the field the old `unitPrice` meant. */
  finalPrice?: number;
  /** The order's total. This is the field the old `totalPrice` meant. */
  totalCost?: number;
  /**
   * The ISO 4217 code the order was placed in (`OrderResponseDto.currency`).
   * `null` = the row names none (never defaulted to the house's); absent = the
   * route did not read the column. Every money figure on the order is in it.
   */
  currency?: string | null;
  status: OrderWireStatus;
  requestedAt?: string;
  approvedAt?: string;
  deliveredAt?: string;
  completedAt?: string;
  /** Where a confirmed order honestly stands. Null when the gateway has nothing to say; absent when the route did not work it out. */
  expectedArrival?: ExpectedArrival | null;
  isEmergency?: boolean;
  priorityLevel?: number;
  /**
   * Why this order should be looked at first — ADR 0256 (founder,
   * 2026-10-01). Sent only by `GET /procurement/orders/pending`, which also
   * puts flagged orders first, then the rest, each group oldest first. KEY
   * ABSENT = this route does not compute it. Words, never figures, so it holds
   * for a role that does not see money. Unrelated to `priorityLevel`.
   */
  priority?: PendingOrderPriority;
  /** Joined from `inventory.wine_name`. There is no producer on the wire. */
  wineName?: string;
  /**
   * The vendor's NAME, joined from `providers` on `provider_id` (2026-09-05).
   * THREE values, and the third one matters: a name; `null` (the route joined
   * and got nothing — print "the vendor is not named on this order", never a
   * blank); or the KEY ABSENT (this route does not join `providers`, so it
   * knows nothing either way). `/procurement/orders`, `/orders/history`,
   * `/orders/pending` and `/orders/:id` all join it.
   *
   * This key used to be declared here and never sent, which is how the
   * receiving door's credit-note letter came to be addressed "To the vendor"
   * on every order it had ever opened.
   */
  providerName?: string | null;
  /**
   * What this order RECEIVED — ADR 0192 (founder, 2026-09-21): the bottles the
   * stock ledger booked onto the shelf for the order's item, in the item's
   * stock unit, never rounded, shown as `words` ("5 cases + 5 bottles").
   * THREE states: the block with `readable: true`; the block with
   * `readable: false` and `why` (a read failed — never read it as zero); or
   * the KEY ABSENT (this route did not read the ledger).
   *
   * It replaces `quantityReceived` / `quantityReceivedUom`, which carried
   * `procurement_orders.quantity_received` — a column with four writers in two
   * units that the gateway no longer reads or writes.
   */
  received?: ShelfReceived;
  /**
   * The unit `finalPrice` is stated in — ADR 0119, read from the order LINE.
   * THREE values: a unit; `null` (the line was read and states none, which is
   * the price register's refusal); or the KEY ABSENT (this route does not read
   * the line and knows nothing either way). Only `/procurement/orders` and
   * `/orders/history` carry them. Reading absent as "unstated" is the
   * absence-reported-as-health fault — use `undefined` vs `null` deliberately.
   */
  priceUom?: string | null;
  /** Bottles in one `priceUom`. Travels with it: both, neither, or both absent. */
  pricePackSize?: number | null;
  /**
   * The recurrence, six keys that travel together — ADR 0125's addendum,
   * 2026-09-05. Read with the same three-state discipline as `priceUom`:
   *
   *   a value      this order repeats, and this is the rule
   *   null         this route READ the recurrence and this order does not repeat
   *   key absent   this route does not read it, and knows nothing either way
   *
   * This closes `.planning/v3.0-TECH-DEBT.md` "The orders wire" item 2. Until
   * this landed, `Order` declared a `recurrence` key `OrderResponseDto` has
   * never sent, so `useOrdersNextData.toRow` set `recurring = false` for every
   * row and the rebuilt page's Recurring station could never fill. The key is
   * now the DTO's own name, and `scripts/check_web_reads_gateway_dto_keys.py`
   * is what stops it drifting again.
   *
   * Only `/procurement/orders` and `/procurement/orders/:id` carry them — both
   * select `*`. A route that selects a column list sends none of the six.
   */
  recurrenceFrequency?: string | null;
  /** Weekly/biweekly: a weekday, 0 = Monday. Monthly/quarterly: 1..28. */
  recurrenceAnchorDay?: number | null;
  /** The next date this order comes round, YYYY-MM-DD. Derived, never typed. */
  recurrenceNextDueOn?: string | null;
  /** active | paused | ended. */
  recurrenceStatus?: string | null;
  /** Set on a CHILD occurrence; null on the order that carries the rule. */
  recurrenceParentOrderId?: string | null;
  /** The occurrence this child was raised for. Travels with the parent id. */
  recurrenceOccurrenceOn?: string | null;
}

export interface CreateOrderRequest {
  wineId: string;
  providerId: string;
  quantity: number;
  unitPrice: number;
  notes?: string;
}

export interface UpdateOrderRequest {
  status?: OrderStatus;
  notes?: string;
  quantity?: number;
  unitPrice?: number;
  locationId?: string;
}

// ==================== Wine Types ====================

export interface Wine {
  id: string;
  name: string;
  /**
   * Full descriptive name ("2016 Gravner Ribolla Friuli-Venezia Giulia"),
   * derived server-side. Prefer this over `name` for anything user-facing —
   * it disambiguates vintage variants that otherwise render identically
   * (three Château Pétrus rows all read "Château Pétrus" via `name` alone).
   * Undefined only if the endpoint didn't select it; falls back to `name`.
   */
  displayName?: string;
  producer: string;
  vintage?: number;
  price: number;
  /**
   * Average retail/market price from the master library — the same field the
   * inventory read model surfaces as `marketPrice`, so a library row and an
   * inventory row agree on what "market" means. Undefined until the price
   * enrichment pipeline populates `master_wine_library.retail_price_avg`.
   */
  retailPriceAvg?: number;
  bottleSizeMl: number;
  bottleSizeOz: number;
  /**
   * Alcohol by volume, as a percentage, TYPED BY A PERSON onto the shared
   * library row. Undefined means nobody has stated one — it is never defaulted
   * and never inferred from a category, because it is the multiplicand in a
   * duty figure. `0` is a real answer (a de-alcoholised product), so a reader
   * must not treat a falsy value as absent.
   */
  abvPercent?: number;
  category?: string;
  region?: string;
  country?: string;
  appellation?: string;
  grapeVariety?: string;
  description?: string;
  tastingNotes?: string;
  pairingNotes?: string;
  imageUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WineSearchParams {
  search?: string;
  type?: string;
  region?: string;
  country?: string;
  minPrice?: number;
  maxPrice?: number;
  sortBy?: 'name' | 'price' | 'vintage' | 'type';
  sortOrder?: 'asc' | 'desc';
}

// ==================== Calendar Types ====================

export interface CalendarEvent {
  id: string;
  restaurantId: string;
  title: string;
  description?: string;
  eventType: string;
  eventDate: string;
  eventDateEnd?: string;
  allDay: boolean;
  eventTime?: string;
  status: 'pending' | 'approved' | 'dismissed' | 'completed' | 'cancelled';
  isRecurring: boolean;
  recurrenceRuleId?: string;
  parentEventId?: string;
  occurrenceDate?: string;
  createdAt: string;
  updatedAt: string;
  // Related fields
  providerId?: string;
  orderId?: string;
  providerName?: string;
}

export interface CreateCalendarEventRequest {
  title: string;
  description?: string;
  eventType: string;
  eventDate: string;
  eventDateEnd?: string;
  allDay?: boolean;
  eventTime?: string;
  providerId?: string;
  orderId?: string;
}

export interface RecurrenceRule {
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;
  daysOfWeek?: number[];
  dayOfMonth?: number;
  endType: 'never' | 'after_count' | 'on_date';
  endAfterCount?: number;
  endOnDate?: string;
}

// ==================== Toast Types ====================

export interface ToastMenu {
  guid: string;
  name: string;
  description?: string;
  isActive: boolean;
  groups: ToastMenuGroup[];
}

export interface ToastMenuGroup {
  guid: string;
  name: string;
  description?: string;
  items: ToastMenuItem[];
}

export interface ToastMenuItem {
  guid: string;
  name: string;
  description?: string;
  price: number;
  category?: string;
  isAvailable: boolean;
}

export interface ToastSalesData {
  id: string;
  orderGuid: string;
  itemName: string;
  wineType?: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  timestamp: string;
  serverName?: string;
  tableName?: string;
  source: string;
}

export interface ToastSalesResponse {
  sales: ToastSalesData[];
  total: number;
  totalRevenue: number;
  startTime: string;
  endTime: string;
}

// ==================== Dashboard Types ====================

export interface DashboardStats {
  totalWines: number;
  /** Stock of the drinks kept in bottles only (B4: other units are not added in). */
  totalBottles: number;
  /** Goods whose stock is a count of bottles; absent from a gateway older than B4. */
  itemsInBottles?: number;
  /** Goods kept in another unit (g, ml, each, keg...), counted but not summed. */
  itemsInOtherUnits?: number;
  totalVolumeMl: number;
  totalVolumeOz: number;
  lowStockItems: number;
  pendingOrders: number;
  /**
   * Money paid to VENDORS for delivered procurement orders — cost, not income.
   * These were `todaySales` / `weekSales` / `monthSales`, and `monthSales` was
   * displayed as "Total Revenue" on the dashboard. Sales revenue would come
   * from POS checks and is not part of this payload.
   */
  todayProcurementSpend?: number;
  weekProcurementSpend?: number;
  monthProcurementSpend?: number;
}

/** Vendor spend summary returned by `GET /dashboard/summary/:id`. */
export interface ProcurementSpendSummary {
  totalProcurementSpend: number;
  monthlyProcurementSpend: number;
  totalBottlesDelivered: number;
  spendByMonth: Array<{ month: string; spend: number; bottles: number }>;
}

export interface DashboardWidget {
  id: string;
  type: string;
  title: string;
  data: any;
}

// ==================== Event Types ====================

export type EventType = 
  | 'inventory_update'
  | 'stock_adjustment'
  | 'order_created'
  | 'order_updated'
  | 'order_delivered'
  | 'low_stock_alert'
  | 'calendar_reminder'
  | 'pos_sale'
  | 'pos_order_created'
  | 'pos_order_closed';

export type SourcePage = 
  | 'dashboard'
  | 'inventory'
  | 'orders'
  | 'calendar'
  | 'wines'
  | 'reports'
  | 'toast_webhook'
  | 'system';

export interface AppEvent {
  id: string;
  restaurantId: string;
  userId?: string;
  eventType: EventType;
  sourcePage: SourcePage;
  payload: Record<string, any>;
  schemaVersion: number;
  idempotencyKey?: string;
  traceId?: string;
  correlationId?: string;
  createdAt: string;
}

export interface CreateEventRequest {
  eventType: EventType;
  sourcePage: SourcePage;
  payload: Record<string, any>;
  idempotencyKey?: string;
  traceId?: string;
  correlationId?: string;
}

// ==================== Notification Types ====================

export interface Notification {
  id: string;
  restaurantId: string;
  userId?: string;
  type: string;
  title: string;
  message: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'unread' | 'read' | 'dismissed';
  actionUrl?: string;
  actionLabel?: string;
  metadata?: Record<string, any>;
  createdAt: string;
  readAt?: string;
}

// ==================== Provider Types ====================

export interface Provider {
  id: string;
  name: string;
  companyName?: string;
  email: string;
  phone?: string;
  whatsapp?: string;
  preferredMethod: 'email' | 'phone' | 'whatsapp' | 'sms';
  address?: string;
  city?: string;
  state?: string;
  specialties?: string[];
  minimumOrder?: number;
  leadTimeDays?: number;
  reliabilityScore?: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}
