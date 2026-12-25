/** Mirrors apps/api-gateway/src/mobile/dto/mobile.dto.ts. */

export type DecisionKind =
  | "order_approval"
  | "draft_approval"
  | "receipt_verification"
  | "alert";

export type FeedPriority = "low" | "medium" | "high" | "critical";

export interface FeedItem {
  id: string;
  kind: DecisionKind;
  title: string;
  subtitle: string;
  wineName: string | null;
  providerName: string | null;
  amount: number | null;
  quantity: number | null;
  priority: FeedPriority;
  score: number;
  createdAt: string;
  entityId: string;
  orderId: string | null;
  conversationId: string | null;
  notificationId: string | null;
  draftContent: string | null;
  meta: Record<string, any>;
}

export interface FeedResponse {
  items: FeedItem[];
  counts: {
    total: number;
    orderApprovals: number;
    draftApprovals: number;
    receiptVerifications: number;
    alerts: number;
  };
  generatedAt: string;
}

export interface TodayPulse {
  revenueToday: number | null;
  checksToday: number | null;
  revenueLastWeek: number | null;
  deltaPct: number | null;
  pendingDecisions: number;
  criticalCount: number;
  windowStart: string;
  windowEnd: string;
  generatedAt: string;
}

/**
 * One row of `GET /inventory/:house` (`mapInventoryItem` in
 * `apps/api-gateway/src/inventory/inventory.service.ts`): the house's stock
 * columns in snake case, the wine library's facts under `library*`. A subset;
 * no index signature, so a key the gateway never sends does not compile.
 *
 * `GET /inventory/:house/item/:id` sends the stock and the name only. Read it
 * through `wholeItem` in `lib/stockItem.ts`.
 */
export interface InventoryItem {
  id: string;
  wineName?: string | null;
  wine_name?: string | null;
  stock_live?: number | string | null;
  threshold_min?: number | string | null;
  /** The library's own name, for search only; `wineName` is the one shown. */
  libraryName?: string | null;
  libraryProducer?: string | null;
  libraryVintage?: string | number | null;
  libraryGrape?: string | null;
  /** From the stock lots. Cost is withheld from staff. */
  wac?: number | null;
  costProvenance?: "invoice" | "estimated";
  lotLiveQty?: number | null;
  openMl?: number;
  // How it sells
  velocityPerDay?: number | null;
  daysOfCover?: number | null;
  reorderPoint?: number | null;
  reorderSuggested?: boolean;
  abcClass?: "A" | "B" | "C";
  deadStock?: boolean;
  daysSinceSale?: number | null;
  /** False when the sales figures above could not be read. */
  analyticsReadable?: boolean;
  /** `locationId` is null for bottles nobody has given a place. */
  locations?: Array<{
    locationId: string | null;
    qty: number;
    wac?: number | null;
  }>;
}

/**
 * One procurement order as `/procurement/orders/pending` and
 * `/procurement/orders/:id` send it — a subset of the gateway's
 * `OrderResponseDto` (`apps/api-gateway/src/procurement/dto/procurement.dto.ts`).
 *
 * NO INDEX SIGNATURE. It carried `[key: string]: any` until 2026-09-05, which
 * made every possible key legal: `order.totalPrice` — a name the route has
 * never sent — would have compiled here exactly as it did on the web, where it
 * printed "$0" over real money. `scripts/check_web_reads_gateway_dto_keys.py`
 * checks this type against the DTO and refuses an index signature, because a
 * type that declares everything cannot be checked against anything.
 *
 * It declares FEWER keys than the DTO on purpose; that direction is fine, and
 * the guard only fails a key the gateway does not send.
 */
/** The gateway's `ShelfReceivedDto` (ADR 0192). Every field is null when `readable` is false. */
export interface ShelfReceived {
  readable: boolean;
  why: string | null;
  /** The ledger's sum, in `stockUom`. Never rounded. */
  quantityInStockUom: number | null;
  /** The item's stock unit — `bottle` for wine. */
  stockUom: string | null;
  packUnit: string | null;
  packSize: number | null;
  packs: number | null;
  looseInStockUom: number | null;
  /** "5 cases + 5 bottles". */
  words: string | null;
  /** Refused at the door, in bottles. */
  rejectedAtDoorBottles: number | null;
  /** Accepted at the door and not on the shelf yet, in bottles. */
  countedNotBookedBottles: number | null;
  /** Refused by the last full count at the desk, in bottles. */
  rejectedAtDeskBottles?: number | null;
}

/**
 * The house's reporting currency, as `GET /settings/currency` states it.
 * `code: null` = nobody has stated one; `readable: false` = the row could not
 * be read (a different state, and it says so in words).
 */
export interface HouseCurrency {
  code: string | null;
  readable: boolean;
}

export interface ProcurementOrder {
  id: string;
  orderNumber?: string;
  wineName?: string;
  providerId?: string;
  /**
   * The vendor's name, joined from `providers` (2026-09-05). A name; `null`
   * (the route joined and found none); or the key ABSENT (this route does not
   * join). `/procurement/orders/:id` and `/orders/pending` — the two this app
   * calls — both join it.
   */
  providerName?: string | null;
  quantity?: number;
  bottlesTotal?: number;
  unitType?: string;
  priceUom?: string | null;
  pricePackSize?: number | null;
  /**
   * What this order RECEIVED — ADR 0192: the stock ledger's count for the
   * order's item, in the item's stock unit (bottles for wine), never rounded,
   * with `words` ("5 cases + 5 bottles"). The block with `readable: false` is
   * a failed read, never a zero; the key absent means the route did not read
   * the ledger. Read it through `lib/shelfReceived.ts`.
   *
   * It replaces `quantityReceived` / `quantityReceivedUom`, which carried a
   * column with four writers in two units that the gateway no longer reads. A
   * phone on an older build reads neither key now and falls back to the
   * ordered bottle count with its own sentence — never to a guessed unit.
   */
  received?: ShelfReceived;
  quotedPrice?: number;
  negotiatedPrice?: number;
  finalPrice?: number;
  totalCost?: number;
  /**
   * The order's own ISO code (`procurement_orders.currency`): a code, `null`
   * (the row names none), or the key absent (the route did not read it).
   * Its prices are in it; nothing converts.
   */
  currency?: string | null;
  status: string;
  requestedAt?: string;
  approvedAt?: string;
  deliveredAt?: string;
  isEmergency?: boolean;
}

/**
 * Mirrors the gateway's `mapNotificationRow`
 * (apps/api-gateway/src/notifications/notifications.service.ts:731) — the
 * server already camel-cases the row, so this is the wire shape, not a guess.
 */
export type NotificationStatus = "unread" | "read" | "archived";

export interface AppNotification {
  id: string;
  userId?: string;
  restaurantId?: string;
  type: string;
  title: string;
  message: string;
  priority?: FeedPriority;
  status: NotificationStatus;
  actionUrl?: string | null;
  actionLabel?: string | null;
  metadata?: Record<string, any> | null;
  readAt?: string | null;
  timestamp?: string;
  createdAt?: string;
}

/** `GET /notifications` paginates; `getNotifications` returns this envelope. */
export interface NotificationPage {
  data: AppNotification[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
}
