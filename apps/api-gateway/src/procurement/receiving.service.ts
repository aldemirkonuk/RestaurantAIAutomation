import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { deliveryHasBookedOrder } from "./canonical/delivery-stock.service";
import { queueResearchIfLibraryLacks } from "../inventory/house-item-research";
import { closeDeliveryItemToNameBookedElsewhere } from "./delivery-item-to-name";
import { normalizeUom, toBottles, Uom } from "./documents/document-types";
import { readBookedOrderBottles } from "./booked-order-quantity";
import { releaseAcceptedShare, type ReservationRelease } from "./order-reservation";
import { packsAndLoose, readOneShelfReceived, readShelfReceived } from "./shelf-received";
import { ORDER_UNIT_TYPES } from "./order-units";
import {
  explainStoredFactTime,
  resolveFactTime,
  type FactTimeBasis,
  type FactTimeReason,
} from "../common/fact-time";
import {
  LINE_HISTORY_PAGE,
  formatLineHistoryCursor,
  lineHistoryCursorFilter,
  parseLineHistoryCursor,
  toLineHistoryEntry,
  type LineHistoryCursor,
  type LineHistoryEntry,
} from "./receiving-line-history";
import type { ShelfReceived } from "./shelf-received";

export interface LineHistoryPage {
  orderId: string;
  orderNumber: string | null;
  /** Newest first, at most LINE_HISTORY_PAGE. */
  entries: LineHistoryEntry[];
  /** Every event this line holds; null when the count could not be read. */
  total: number | null;
  hasMore: boolean;
  /** Pass back as `before` for the next, older page; null on the last page. */
  nextBefore: string | null;
  recordedByUnavailable: boolean;
  matchVerifiedAt: string | null;
  /** The first page only (ADR 0192); null on an older page. */
  received: ShelfReceived | null;
}

/**
 * ReceivingService — the door stage of a two-stage delivery.
 *
 * WHY A DELIVERY IS NOT ONE MOMENT
 *
 * The driver is double-parked with six more stops and often works for a
 * third-party carrier with no authority to adjust anything. The person at the
 * door is a porter or a prep cook, because the manager is not in until ten. It
 * is a sidewalk or a stairwell, hands are cold, there is no signal in the
 * walk-in. Cases are shrink-wrapped and nobody opens fourteen of them. What
 * actually gets counted is CASES, and the signature — the legally interesting
 * act — happens before any counting at all.
 *
 * Modelling that as one terminal transaction forces the receiver to either lie
 * or hold up the truck. So the door records what a person can honestly know in
 * thirty seconds, and the bottle count happens at 2pm by whoever breaks the
 * cases. verifyReceipt is unchanged and becomes that second stage.
 *
 * WHERE THE STOCK GOES, AND WHY THERE IS NO THIRD STOCK STATE
 *
 * The case count moves stock to LIVE immediately. The alternative — holding it
 * until someone counts bottles — means the wine is on the shelf while the system
 * says it is not, and a somm pouring a bottle that shows zero stock is how staff
 * learn to stop trusting the app.
 *
 * That leaves a real gap: for a few hours the number is knowingly approximate,
 * because a short case reads as a full one. It is tempting to model that as a
 * third stock state, but apply_stock_movement accepts only live|shadow and is the
 * write path for all of inventory — widening it to carry a receiving concern
 * would put a delivery-desk problem inside the ledger everything else depends on.
 *
 * Instead, provisional-ness is DERIVED: a delivery with a case count and no
 * bottle count is unverified, and that is a query over procurement_receipt_events,
 * not a column. Nothing about the stock number changes, so no other screen has to
 * learn a new state. The risk that actually matters is not the approximate hour —
 * it is that nobody ever counts, the case was short, and the shortfall silently
 * becomes shrinkage months later. So unverified deliveries AGE, and age is what
 * gets surfaced.
 */

/** The outcomes a receiver may record. Mirrors DoorModel.DoorOutcome. */
export const DOOR_OUTCOMES = ["accepted", "short", "refused"] as const;
export type DoorOutcome = (typeof DOOR_OUTCOMES)[number];

/** Why a delivery was turned away. Mirrors DoorModel.RefusalReason. */
export const DOOR_REFUSAL_REASONS = [
  "wrong_wine",
  "broken_case",
  "temperature",
  "other",
] as const;
export type DoorRefusalReason = (typeof DOOR_REFUSAL_REASONS)[number];

export interface DoorReceiptInput {
  restaurantId: string;
  orderId: string;
  userId: string;
  /** What was counted at the door, in whatever unit could be counted. */
  countedQty: number;
  countedUom?: string | null;
  /** Bottles per case, when the receiver knows it. Falls back to the order line. */
  packSize?: number | null;
  /**
   * Units refused, IN THE SAME UNIT AS `countedQty` — the name says so because
   * nothing else did.
   *
   * This field used to be `rejectedQty`, with its unit stated nowhere: not in
   * the type, not in the DTO, not in the column. The door sends both numbers in
   * BOXES and the service converted only one of them, so
   * `countedBottles - rejectedQty` subtracted boxes from bottles. Three refused
   * boxes at pack 12 booked 33 bottles of live stock for wine that was turned
   * away at the door; one broken box out of fourteen booked 167 instead of 156.
   *
   * The unit lives in the NAME rather than in a sibling `rejectedUom` field
   * because a second unit is a second thing that can disagree, and the physical
   * act has one unit: the receiver counting boxes rejects boxes. A name cannot
   * disagree with itself, and unlike a branded type it survives JSON — which is
   * the boundary this bug actually crossed.
   */
  rejectedQtyInCountedUom?: number;
  /**
   * DEPRECATED, and read only for receipts already sitting in a phone's outbox.
   *
   * A client shipped before this change queued `rejectedQty` in IndexedDB, in
   * the counted unit. Ignoring that field on the way in would make the fix
   * WORSE than the bug: a queued refusal would arrive with nothing rejected and
   * book the whole refused delivery into live stock. So it is read, interpreted
   * in `countedUom` — which is what that client always meant — and converted.
   *
   * Removable once no phone can still hold a receipt written by that client.
   */
  rejectedQty?: number;
  /** Photo of damage, rather than a typed reason. */
  damagePhotoPath?: string | null;
  /** Document photographed at the door — often a packing slip, not an invoice. */
  documentId?: string | null;
  /** Client-generated, stable across offline retries. */
  idempotencyKey?: string | null;
  /**
   * When the tap actually happened, which may be well before it synced. It is
   * the delivery's time when it is no more than 72 hours old, or older on an
   * owner's or a manager's word (ADR 0286); it is kept as evidence either way.
   */
  clientCapturedAt?: string | null;
  /**
   * The receiver's role IN THE HOUSE THE TOKEN NAMES (ADR 0162/0164). It only
   * decides whether a sent time older than 72 hours may stand (ADR 0286).
   * Null is no role, and no role never back-dates.
   */
  role?: string | null;
  notes?: string | null;
  /** The receiver's word on how the delivery stands. */
  outcome?: DoorOutcome | null;
  /** Only ever set alongside `outcome: 'refused'`. */
  refusalReason?: DoorRefusalReason | null;
  /** Who signed. Initials, no ceremony. */
  signedByInitials?: string | null;
  /** The driver present, as the receiver typed it. */
  driverName?: string | null;
  /** What the order expected, IN THE SAME UNIT AS `countedQty`. */
  expectedQtyInCountedUom?: number | null;
  /**
   * ADR 0059 L3: what the paper read at the door suggested, in the counted
   * unit, and whether the receiver sealed it unchanged. NULL on both when no
   * reading was offered: `false` would claim a person overrode a number that
   * was never shown.
   */
  suggestedQtyInCountedUom?: number | null;
  suggestionAccepted?: boolean | null;
}

/**
 * What the door is told back.
 *
 * `stockBooked` is the field that used to be a lie. The service warned on a
 * failed `apply_stock_movement` and then wrote the order's received column, the
 * status and `delivered_at` anyway, returning `stockDelta` as though the bottles were
 * on the shelf. Two facts have to be reported separately because they can
 * genuinely differ: the delivery is recorded (durable, the receiver is done)
 * and the shelf count moved (or did not).
 */
export interface DoorReceiptResult {
  alreadyRecorded: boolean;
  eventId?: string | null;
  countedQtyBottles: number;
  /** Every door receipt for this order so far, in bottles. */
  receivedQtyBottles?: number;
  /** Null — never 0 — when the movement did not happen. ADR 0016. */
  stockDelta: number | null;
  stockBooked: boolean;
  /** A sentence for the receiver when the stock did not move. Never a code. */
  stockIssue?: string;
  /**
   * The research queue's answer for an item the wine library lacks, after
   * this receipt booked it (founder, 2026-09-22: "Yes, same rule"). Absent for
   * a library wine or when nothing was booked here.
   */
  research?: "queued" | "not_findable" | "matched";
  /** Reserved (shadow) units this receipt let go — its accepted share (F-143). */
  reservationReleased?: number;
  /** Why the reservation was not (fully) let go. Absent when it was. */
  reservationIssue?: string;
  /** A sentence when the item could not be queued for research. The stock stands. */
  researchIssue?: string;
  /** Whose clock dated this delivery, and why (ADR 0286). */
  factTime: DoorFactTime;
}

/**
 * Whose clock dated a door receipt (ADR 0286). `at` is the event's
 * `occurred_at`, which the order's `delivered_at` follows.
 */
export interface DoorFactTime {
  at: string;
  /** Null only for a receipt recorded before the rule, read back on a retry. */
  basis: FactTimeBasis | null;
  /** What the phone sent, or null when it sent nothing readable. */
  sentAt: string | null;
  reason: FactTimeReason | null;
}

export interface UnverifiedDelivery {
  orderId: string;
  orderNumber: string | null;
  countedQtyBottles: number;
  countedAt: string;
  ageHours: number;
  /** Escalation tier — drives how loudly this is surfaced, not whether it is. */
  severity: "fresh" | "stale" | "overdue";
  /** The vendor the order was placed with (r110 g2); null when it names none. */
  providerId: string | null;
  /** That vendor's name, read for this house; null when it could not be read. */
  providerName: string | null;
  /**
   * Papers already attached to this order (r111 g2): 0 = none, so the row
   * offers "Attach a paper" and "Ask for the invoice". Null = the links could
   * not be read, and the row claims neither.
   */
  papers: number | null;
}

/** Past this, an uncounted delivery stops being normal and starts being a risk. */
const STALE_AFTER_HOURS = 12;
const OVERDUE_AFTER_HOURS = 48;
/**
 * `arrivedToday`'s page size: PostgREST's `max_rows` (`supabase/config.toml`),
 * written here so a read that lands on it is visible as capped rather than
 * silently truncated by the server.
 */
const ARRIVED_READ_CAP = 1000;

@Injectable()
export class ReceivingService {
  private readonly logger = new Logger(ReceivingService.name);

  constructor(private readonly db: DatabaseService) {}

  /**
   * Record what happened at the door and book the stock.
   *
   * Idempotent on the client's key: the door flow retries over bad signal, and
   * the same tap must not book twice. Everything else about the delivery — the
   * invoice, the price, the four-way match — is deliberately absent. Asking a
   * porter in a stairwell to answer "does this match the PO?" is asking a
   * question they cannot answer, and the price of a wrong answer is a wrong
   * vendor claim.
   */
  async recordDoorReceipt(input: DoorReceiptInput): Promise<DoorReceiptResult> {
    // WHOSE CLOCK DATES THIS DELIVERY — ADR 0286, decided ONCE, here.
    //
    // The phone sends the moment of the tap. This used to be kept only on the
    // event row while the order's `delivered_at` took the moment the request
    // arrived, so a receipt that synced late was dated on the day it was
    // entered (the owner-quarter sim: the 100 newest of 549 door deliveries
    // read 2 October, 31-44 days after their tap times, and the vendor
    // scorecard read 0 of 548 on time). The
    // 72 hours are measured from now, the server's receipt of this request.
    const fact = resolveFactTime({
      sentAt: input.clientCapturedAt,
      receivedAt: new Date(),
      role: input.role ?? null,
    });

    const { data: order, error: orderErr } = await this.db
      .getClient()
      .from("procurement_orders")
      .select(
        "id, order_number, inventory_id, quantity, bottles_total, unit_type, status",
      )
      .eq("restaurant_id", input.restaurantId)
      .eq("id", input.orderId)
      .maybeSingle();
    if (orderErr) throw new Error(orderErr.message);
    if (!order) throw new NotFoundException("Order not found");

    // FAIL CLOSED ON THE UNIT — ADR 0011's rule, applied to the door.
    //
    // This was `normalizeUom(input.countedUom) ?? "case"`, and `"case"` is the
    // unit that MULTIPLIES. An absent or misspelt unit therefore took the one
    // fallback that inflates: 24 counted against a 12-pack booked 288 bottles,
    // silently, into live stock. ADR 0011 decided this exact class of error for
    // POS depletion — "a wrong number that nobody can see is worse than a
    // missing number that everybody can" — and the fallback here is the same
    // silent 12x guess that ADR removed from `sale_unit`.
    //
    // It differs from the ADR in ONE respect, deliberately. The ADR queues,
    // because a POS webhook arrives with no human present and a refusal would go
    // nowhere. At the door a human is standing there: a 400 IS the queue, it is
    // synchronous, and it names the question they can answer in two seconds
    // ("cases or bottles?"). The web door client already treats 4xx as a
    // permanent refusal and surfaces it rather than retrying (`doorOutbox.ts`).
    // A weight reads (`kg`, R8) but `counted_uom` keeps the seven container
    // units: refused here by name, never a CHECK failure on insert.
    const read: Uom | null = normalizeUom(input.countedUom);
    const uom: Uom | null =
      read && (ORDER_UNIT_TYPES as readonly string[]).includes(read) ? read : null;
    if (!uom) {
      this.logger.warn(
        `door receipt refused for order ${input.orderId}: unit ` +
          `${JSON.stringify(input.countedUom ?? null)} cannot be converted to bottles`,
      );
      throw new BadRequestException({
        reason: "unknown_counted_uom",
        message:
          `"${input.countedUom ?? "(no unit)"}" is not a unit this delivery can be counted in. ` +
          `Say one of: ${ORDER_UNIT_TYPES.join(", ")}. ` +
          `Nothing was booked — a guessed unit would have multiplied the delivery into live stock ` +
          `and surfaced later as a phantom overage against the invoice rather than as a bug.`,
      });
    }
    // Pack size is back-derived from the order's own bottles_total / quantity.
    // That derivation was worthless until `createOrder` started multiplying by
    // the pack size: it wrote bottles_total = quantity, so the ratio was always
    // 1 and every case count silently became a bottle count. The two fixes are
    // one fix — see `order-units.ts`.
    const packSize = this.resolvePackSize(input.packSize, order);
    const countedBottles = toBottles(
      Math.max(0, input.countedQty ?? 0),
      uom,
      packSize,
    );

    // BOTH quantities go through the SAME conversion. This is the whole of the
    // corruption that was here: `rejectedQty` was taken raw, in boxes, and
    // subtracted from a bottle count. See the field's doc comment.
    const rejectedInCountedUom = Math.max(
      0,
      input.rejectedQtyInCountedUom ?? input.rejectedQty ?? 0,
    );
    const rejectedBottles = toBottles(rejectedInCountedUom, uom, packSize);
    const expectedInCountedUom =
      input.expectedQtyInCountedUom == null
        ? null
        : Math.max(0, input.expectedQtyInCountedUom);
    const expectedBottles =
      expectedInCountedUom === null
        ? null
        : toBottles(expectedInCountedUom, uom, packSize);

    // The fallback key still exists for a caller that sends none, but it now
    // carries the rejected figure and a timestamp as well. `door:{orderId}:{n}`
    // alone silently swallowed a genuine SECOND TRUCK whose count happened to
    // match the first — which is exactly the case D3 exists to make work.
    const idempotencyKey =
      input.idempotencyKey ??
      `door:${input.orderId}:${countedBottles}:${rejectedBottles}:${
        input.clientCapturedAt ?? new Date().toISOString()
      }`;

    const eventRow = {
      restaurant_id: input.restaurantId,
      order_id: input.orderId,
      document_id: input.documentId ?? null,
      stage: "case_count",
      counted_qty: input.countedQty,
      counted_uom: uom,
      counted_qty_bottles: countedBottles,
      // The pair now says the same thing on both sides: `*_qty` in counted_uom,
      // `*_qty_bottles` in bottles. The row no longer mixes units.
      rejected_qty: rejectedInCountedUom,
      rejected_qty_bottles: rejectedBottles,
      damage_photo_path: input.damagePhotoPath ?? null,
      received_by: input.userId,
      // Kept as sent, whether or not it became the delivery's time: the
      // evidence of what the phone said.
      client_captured_at: input.clientCapturedAt ?? null,
      // The fact's time and the mark of which clock gave it (ADR 0286). A
      // server-dated receipt sends no `occurred_at`, so the database's own
      // DEFAULT now() stamps it and it equals `created_at`, the entry time,
      // exactly. `undefined` is dropped from the JSON body by supabase-js.
      occurred_at: fact.basis === "server" ? undefined : fact.at.toISOString(),
      occurred_at_basis: fact.basis,
      idempotency_key: idempotencyKey,
      notes: input.notes ?? null,
      // The door's structured facts, in columns rather than in prose nothing
      // reads back. The CHECK constraints carry the same closed vocabularies.
      outcome: input.outcome ?? null,
      refusal_reason:
        input.outcome === "refused" ? (input.refusalReason ?? null) : null,
      signed_by_initials: input.signedByInitials ?? null,
      driver_name: input.driverName ?? null,
      expected_qty_bottles: expectedBottles,
      // ADR 0059 L3 (proposal-receipt row 1.9): the door's label, kept.
      suggested_qty: input.suggestedQtyInCountedUom ?? null,
      suggestion_accepted: input.suggestionAccepted ?? null,
    };

    const { data: event, error: evErr } = await this.db
      .getClient()
      .from("procurement_receipt_events")
      .insert(eventRow)
      .select("id, occurred_at")
      .maybeSingle();

    let eventId = event?.id ?? null;
    let alreadyRecorded = false;
    // What the database dated the event, which the order follows. The
    // fallback is the same server clock the database would have used; a
    // successful insert always returns the column (it is NOT NULL).
    let factTime: DoorFactTime = {
      at: event?.occurred_at ?? fact.at.toISOString(),
      basis: fact.basis,
      sentAt: fact.sentAt ? fact.sentAt.toISOString() : null,
      reason: fact.reason,
    };

    if (evErr) {
      if (evErr.code !== "23505") throw new Error(evErr.message);

      // 23505 on the idempotency index = this tap already landed.
      //
      // This used to return immediately, and that early return was the reason a
      // throw could not be the answer to a failed stock movement: attempt one
      // writes the event and fails the RPC, attempt two short-circuits here and
      // reports "already recorded" — so the retry that was supposed to fix the
      // stock instead certified the absence of it. Now the retry re-derives the
      // same totals and re-attempts the movement, which is free when it already
      // applied (apply_stock_movement is idempotent on p_idempotency_key,
      // `20260805130000:71-74`) and is the actual repair when it did not.
      alreadyRecorded = true;
      // The error is bound on purpose (ADR 0067). `maybeSingle()` returns
      // `data: null` for BOTH "no row" and "the query failed", and the branch
      // below reads a null `eventId` as a contradiction worth throwing over. So
      // without this, a transient read failure is reported to the operator as
      // "the unique index fired but the row is not visible" — a data-integrity
      // accusation standing in for a query that simply did not run.
      //
      // The existing event's TIME is read back too, and reused. A retry never
      // decides the date again: one that arrives after the 72-hour line would
      // otherwise re-date a delivery the first attempt already dated (ADR 0286).
      const { data: existing, error: existingError } = await this.db
        .getClient()
        .from("procurement_receipt_events")
        .select("id, occurred_at, occurred_at_basis, client_captured_at")
        .eq("restaurant_id", input.restaurantId)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();
      if (existingError) {
        throw new Error(
          `door receipt for order ${input.orderId} collided on its idempotency ` +
            `key, and the lookup for the existing event failed: ` +
            `${existingError.message}. The receipt was NOT recorded; retry is safe ` +
            `(apply_stock_movement is idempotent on p_idempotency_key).`,
        );
      }
      eventId = existing?.id ?? null;
      if (!eventId || !existing?.occurred_at) {
        // The unique index fired but the row is not visible to this query. That
        // is a contradiction, not a retry, and reporting a receipt off the back
        // of it would be a guess.
        throw new Error(
          `door receipt for order ${input.orderId} collided on its idempotency key ` +
            `but the existing event could not be read back — nothing was booked.`,
        );
      }
      const basis = (existing.occurred_at_basis ??
        null) as FactTimeBasis | null;
      factTime = {
        at: String(existing.occurred_at),
        basis,
        sentAt: existing.client_captured_at ?? null,
        reason: explainStoredFactTime({
          basis,
          sentAt: existing.client_captured_at,
          at: existing.occurred_at,
        }),
      };
    }

    // THE RUNNING TOTAL COMES FROM THE EVENTS, NOT FROM A MUTABLE COLUMN.
    //
    // Split deliveries are normal in wine. The old received column was set
    // ABSOLUTELY to this truck's accepted bottles, so truck two with six boxes after truck one's
    // eight recorded six received, not fourteen, and the match line called truck
    // two short against the whole PO while the driver waited.
    //
    // Summing the events instead makes the total reconstructible from durable
    // rows, and makes a retry converge rather than accumulate: the sum is over a
    // SET of events, so re-running it after a duplicate key produces the same
    // number it produced the first time.
    const totals = await this.doorTotals(
      input.restaurantId,
      input.orderId,
      eventId,
    );

    // The ledger delta is THIS EVENT's accepted bottles, booked once under this
    // event's own idempotency key — except on the first door receipt for an
    // order, which must also reconcile against whatever the one-shot
    // markDelivered path already put on the shelf. That is the behaviour the
    // old "accepted minus the order's received column" line existed for, kept,
    // read from the ledger, and scoped to the only receipt where it is correct.
    const acceptedBottles = Math.max(0, countedBottles - rejectedBottles);
    const alreadyBookedElsewhere = totals.priorEventCount
      ? 0
      : order.inventory_id
        ? await readBookedOrderBottles(
            this.db.getClient(),
            input.restaurantId,
            input.orderId,
            order.inventory_id,
            true,
          )
        : 0;
    const delta = acceptedBottles - alreadyBookedElsewhere;

    let stockBooked = true;
    let stockIssue: string | undefined;

    // ADR 0103 A5 — ONE BOOKING PATH. If the delivery model has already booked
    // this order's stock (a door count posted through
    // `POST /procurement/documents/door-count` against a delivery), then these
    // bottles are ALREADY on the shelf under the delivery's own keys and this
    // path must not put them there a second time. The event row is still
    // written — the door's evidence is the point of this endpoint — and the
    // response says who owns the stock.
    //
    // A read that FAILS is not a "no" (ADR 0067): the movement is refused and
    // the outbox retries, because booking on an unknown answer is the double
    // count this check exists to prevent.
    const owned = await deliveryHasBookedOrder(
      this.db.getClient(),
      input.orderId,
    );
    if (!owned.ok)
      throw new ServiceUnavailableException({
        reason: "delivery_ownership_unknown",
        message: owned.error,
      });

    if (owned.value.booked) {
      stockBooked = false;
      stockIssue =
        `The count is recorded. The shelf was NOT moved here because delivery ` +
        `${owned.value.deliveryIds.join(", ")} already booked this order's stock ` +
        `at the door (ADR 0103 A1/A5) — booking it again would double the count. ` +
        `Correct the count on the delivery and the difference is moved there.`;
      this.logger.log(
        `door receipt for order ${input.orderId} did not book: delivery ` +
          `${owned.value.deliveryIds.join(", ")} owns this order's stock`,
      );
    } else if (!order.inventory_id) {
      // A null inventory_id books nothing. The old code's `if (delta !== 0 &&
      // order.inventory_id)` skipped the RPC and returned `stockDelta: delta`
      // regardless, so an order with no shelf reported a non-zero movement that
      // never happened.
      //
      // NOT a throw, unlike the RPC failure below. No number of retries links an
      // order to a shelf, so queueing this would put a permanently stuck item in
      // an outbox the receiver is meant to watch — and a queue that never drains
      // stops being read, which is how the next real failure hides. It is a 200
      // whose body says, in words the screen renders, that the delivery is
      // recorded and the shelf count is not.
      stockBooked = false;
      stockIssue =
        "The delivery is recorded, but this order is not linked to a shelf, " +
        "so the stock count did not move. A manager has to link it.";
      this.logger.warn(
        `door receipt for order ${input.orderId} has no inventory_id — ` +
          `${delta} bottles were NOT booked`,
      );
    } else if (delta === 0) {
      // Genuinely nothing to move: a full refusal, or a retry that already
      // booked. `apply_stock_movement` returns early on a zero delta anyway
      // (`20260805130000:58`), so this is the same outcome, stated rather than
      // inferred.
      stockBooked = true;
    } else {
      const { error: rpcErr } = await this.db
        .getClient()
        .rpc("apply_stock_movement", {
          p_inventory_id: order.inventory_id,
          p_stock_state: "live",
          p_delta: delta,
          // "receipt"/"receiving" are not valid inventory_transaction_type /
          // inventory_transaction_source enum values (see baseline migration
          // lines 126-153) — the RPC threw on the enum cast and every door
          // receipt silently booked zero stock while reporting success. The
          // closest real values are 'purchase' (goods arriving) and 'order'
          // (sourced from a procurement order).
          p_transaction_type: "purchase",
          p_source: "order",
          p_performed_by: input.userId,
          p_reason: `door case count for order ${order.order_number ?? input.orderId}`,
          // No p_unit_cost. Nobody has seen an invoice yet, so the lot lands as
          // cost_provenance='estimated' and verifyReceipt corrects it to landed
          // cost once the paperwork is in hand. Guessing a cost here would put an
          // unverified price into the books wearing the authority of a real one.
          p_order_id: input.orderId,
          // One movement per EVENT, so two trucks book twice and eight retries
          // of one truck book once.
          p_idempotency_key: `door-receipt:${eventId}`,
          // ADR 0141 — the house this receipt is for. `order.inventory_id` was
          // read off an order selected with `.eq("restaurant_id", ...)`, so the
          // ORDER belongs here; the column it carries has no tenant constraint,
          // so the ITEM does not follow from that. The primitive is told which
          // house the movement is for and refuses if the item is not its.
          p_restaurant_id: input.restaurantId,
          // ADR 0286: the ledger row is dated by the event's stored time, as
          // the order is (ADR 0281's shared argument; never later than now).
          p_occurred_at: factTime.at,
        });
      if (rpcErr) {
        // THE FAILURE IS MADE REAL, AND IT IS MADE RETRYABLE.
        //
        // This used to warn and fall through, then write the received column,
        // the status and `delivered_at`, and return `stockDelta` as though the
        // bottles were on the shelf. Nothing downstream could tell that receipt
        // from one that worked.
        //
        // 503 rather than a distinct 200 body, because a stock-movement failure
        // is the kind that a retry fixes and this one now converges: the event
        // row is already durable, the insert dedupes on the idempotency key, and
        // `apply_stock_movement` dedupes on `door-receipt:{eventId}`. So the
        // outbox re-sends and the second attempt books the stock that the first
        // could not.
        //
        // And the receiver never sees a bare 500. `doorOutbox.submitDoorReceipt`
        // treats a non-4xx as retryable, queues the receipt and returns
        // `synced: false`, so the screen says "Saved on this phone — it will send
        // itself when you are back inside." The tap still succeeds in one second
        // with a driver double-parked; only the ledger waits.
        //
        // Nothing is written to `procurement_orders` on this path. The order
        // stays as it was and the event row surfaces through `listUnverified`,
        // so the delivery is visible as outstanding rather than as complete.
        this.logger.error(
          `door receipt stock movement failed for ${input.orderId}: ${rpcErr.message}`,
        );
        throw new ServiceUnavailableException({
          reason: "stock_movement_failed",
          message:
            `The delivery was recorded but the shelf count could not be updated ` +
            `(${rpcErr.message}). Nothing was lost — this will be retried, and the ` +
            `delivery is already listed as counted-but-unverified.`,
        });
      }
    }

    // Only claim the shelf when the shelf actually moved. Writing a received
    // count on a failed movement is what made the screen agree with a ledger
    // that had never been touched — and since ADR 0192 no received count is
    // written here at all: what the order received IS the ledger.
    //
    // TWO WRITES, AND NEITHER IS SWALLOWED ANY MORE.
    //
    // (1) The status. The order is NOT completed here. A case count is not a
    // verified receipt, and closing on it would strand the bottle count that
    // catches the short case. This write's error used to be ignored. A refusal
    // from the order's own transition rules (SQLSTATE class 23 — the 23514 the
    // status trigger raises on, say, a CANCELLED order) is permanent: a 503
    // would only make the outbox re-send it forever, and the stock is already
    // booked. So it is logged loudly and the order is left as it was, which is
    // exactly what happened before, minus the silence. Anything else is a
    // failed write a retry can fix, and says so.
    const { error: statusErr } = await this.db
      .getClient()
      .from("procurement_orders")
      .update({ status: "PARTIALLY_RECEIVED", received_by: input.userId })
      .eq("restaurant_id", input.restaurantId)
      .eq("id", input.orderId);
    let statusWritten = true;
    if (statusErr) {
      if (String(statusErr.code ?? "").startsWith("23")) {
        statusWritten = false;
        this.logger.error(
          `door receipt for order ${input.orderId} booked, but the order refused ` +
            `PARTIALLY_RECEIVED from ${order.status} (${statusErr.code}: ` +
            `${statusErr.message}); the order and its delivered_at are unchanged.`,
        );
      } else {
        throw new ServiceUnavailableException({
          reason: "order_write_failed",
          message:
            `The delivery and the stock are recorded, but the order could not be ` +
            `marked as received (${statusErr.message}). This will be retried.`,
        });
      }
    }

    // (2) `delivered_at` is the EVENT's time (ADR 0286), never this request's.
    // It was `new Date()`, which dated a receipt that synced late on the day it
    // was entered. It only moves FORWARD: a late-syncing earlier truck must not
    // pull back the time a later one already set, which is what writing "now"
    // on every receipt always did. A retry writes the same stored time, so it
    // converges. Rows dated wrongly before this change are left as they are
    // (forward-only: the founder declined a backfill, ADR 0286 follow-up 3).
    if (statusWritten) {
      const at = `"${factTime.at}"`;
      const { error: deliveredErr } = await this.db
        .getClient()
        .from("procurement_orders")
        .update({ delivered_at: factTime.at })
        .eq("restaurant_id", input.restaurantId)
        .eq("id", input.orderId)
        .or(`delivered_at.is.null,delivered_at.lt.${at}`);
      if (deliveredErr) {
        throw new ServiceUnavailableException({
          reason: "order_delivered_at_failed",
          message:
            `The delivery and the stock are recorded, but the order's delivery ` +
            `time could not be written (${deliveredErr.message}). This will be retried.`,
        });
      }
    }

    // THE RESERVATION IS LET GO AT THE DOOR (F-143; founder, 2026-10-02,
    // verbatim pick "At the door (Recommended)"): the accepted share of what
    // approval reserved stops counting as on hand; a short stays reserved as a
    // backorder. After the status write and only if it landed — an order the
    // write left as it was can still be cancelled, and the cancel lets go of
    // the whole reservation again. A status write that failed retryably threw
    // above, so the retry reaches here. Never a throw: the live booking above
    // stands either way, and a failure here is said in the response, not hidden.
    let reservation: ReservationRelease | undefined;
    if (order.inventory_id) {
      if (!statusWritten) {
        reservation = {
          released: 0,
          target: null,
          issue: `the order refused the received status, so its reservation was not let go`,
        };
        this.logger.warn(`door receipt for order ${input.orderId}: ${reservation.issue}`);
      } else {
        reservation = await releaseAcceptedShare(this.db.getClient(), {
          restaurantId: input.restaurantId,
          orderId: input.orderId,
          via: "door receipt",
        });
      }
    }

    // THE SAME RULE AT THE DOOR (founder, 2026-09-22, verbatim pick: "Yes, same
    // rule (Recommended)"): stock this receipt booked for a wine the library
    // lacks queues research, by the item's id, once per item. After the
    // booking and never undoing it; a failure is said, not swallowed.
    let research: DoorReceiptResult["research"];
    let researchIssue: string | undefined;
    if (stockBooked && delta > 0 && order.inventory_id) {
      const queued = await queueResearchIfLibraryLacks(this.db.getClient(), {
        restaurantId: input.restaurantId,
        inventoryId: order.inventory_id,
        queuedFrom: "receiving",
        sourceOrderId: input.orderId,
        queuedBy: input.userId ?? null,
      });
      if (queued && queued.ok) research = queued.status;
      if (queued && !queued.ok) {
        researchIssue = `The stock is booked, but whether this wine needs research could not be recorded: ${queued.error}.`;
        this.logger.error(
          `door receipt for order ${input.orderId} booked, but its item was not queued for research: ${queued.error}`,
        );
      }
    }

    // A STALE NAME ASK CLOSES BY ITSELF (founder, 2026-09-22, round 6z,
    // verbatim pick 2: "Close by itself (Recommended)"): the door just
    // booked this order's stock, so any open delivery_item_to_name ask for
    // it no longer needs naming. Never blocks the receipt; a failure is
    // logged.
    if (stockBooked && delta > 0) {
      const closed = await closeDeliveryItemToNameBookedElsewhere(this.db.getClient(), {
        restaurantId: input.restaurantId,
        orderId: input.orderId,
        via: "receiving_door",
      });
      if (!closed.ok) {
        this.logger.error(
          `door receipt for order ${input.orderId} booked, but its stale name-item ask was not closed: ${closed.error}`,
        );
      }
    }

    return {
      alreadyRecorded,
      eventId,
      countedQtyBottles: countedBottles,
      receivedQtyBottles: totals.receivedBottles,
      // Null, not 0. A number here is a claim about the ledger, and there is no
      // number to make when the movement did not happen (ADR 0016).
      stockDelta: stockBooked ? delta : null,
      stockBooked,
      factTime,
      ...(stockIssue ? { stockIssue } : {}),
      ...(research ? { research } : {}),
      ...(researchIssue ? { researchIssue } : {}),
      ...(reservation ? { reservationReleased: reservation.released } : {}),
      ...(reservation?.issue ? { reservationIssue: reservation.issue } : {}),
    };
  }

  /**
   * Accepted bottles across every door receipt for one order.
   *
   * Reads `counted_qty_bottles` and `rejected_qty_bottles` — both in bottles,
   * both NOT NULL for the rejected side since
   * `20260901220000_door_facts_are_columns.sql` — so the sum cannot repeat the
   * mixed-unit subtraction it exists to replace.
   *
   * `priorEventCount` counts the door events that are NOT the one just written,
   * which is what tells a first receipt (reconcile against markDelivered) from a
   * second truck (add to the running total).
   */
  private async doorTotals(
    restaurantId: string,
    orderId: string,
    currentEventId: string | null,
  ): Promise<{ receivedBottles: number; priorEventCount: number }> {
    const { data, error } = await this.db
      .getClient()
      .from("procurement_receipt_events")
      .select("id, counted_qty_bottles, rejected_qty_bottles")
      .eq("restaurant_id", restaurantId)
      .eq("order_id", orderId)
      .eq("stage", "case_count");
    if (error) throw new Error(error.message);

    const rows = data ?? [];
    let receivedBottles = 0;
    let priorEventCount = 0;
    for (const r of rows) {
      const accepted = Math.max(
        0,
        Number(r.counted_qty_bottles ?? 0) -
          Number(r.rejected_qty_bottles ?? 0),
      );
      receivedBottles += accepted;
      if (r.id !== currentEventId) priorEventCount += 1;
    }
    return { receivedBottles, priorEventCount };
  }

  /**
   * What earlier trucks on this order already brought.
   *
   * The door asks this before the count so the match line can say "14 of 16 with
   * the earlier 8" instead of calling a second truck ten short against the whole
   * purchase order while the driver waits.
   *
   * THE RUNNING TOTAL IS THE DOOR'S OWN EVENTS — ADR 0062 D3, founder-decided:
   * "The running total is summed from `procurement_receipt_events`". That is the
   * model the door BOOKS by, too: its first count reconciles against whatever a
   * one-tap "delivered" already booked (the same truck, not an earlier one), and
   * it books nothing when a delivery owns the order's stock. A total read from
   * the ledger would count those bookings as an earlier truck and the match line
   * would over-count the very delivery being counted. A truck whose movement
   * failed and is still queued is in the events, so it is not called missing.
   *
   * What the stock LEDGER holds (ADR 0192) travels beside it — `onShelfBottles`,
   * `countedNotBookedBottles` and the whole `received` block — and supplies the
   * order's exact pack. A ledger that cannot be read leaves those null and the
   * block `readable:false`; it does not stop the door counting, because the
   * running total never came from it.
   *
   * NEVER ROUNDED. This used to return `Math.round(bottles / packSize)`, so
   * five cases and seven loose bottles read as "6 earlier" on the match line
   * and in the credit letter. It now returns whole boxes and the loose bottles
   * beside them; both are null — never 0 — when no exact pack is known. A
   * failed read of the events is an error, never an "earlier 0".
   */
  async doorReceivedSoFar(restaurantId: string, orderId: string) {
    const { data: order, error: orderErr } = await this.db
      .getClient()
      .from("procurement_orders")
      .select("id, inventory_id, quantity, bottles_total, unit_type")
      .eq("restaurant_id", restaurantId)
      .eq("id", orderId)
      .maybeSingle();
    if (orderErr) throw new Error(orderErr.message);
    if (!order) throw new NotFoundException("Order not found");

    const totals = await this.doorTotals(restaurantId, orderId, null);
    const received = await readOneShelfReceived(
      this.db.getClient(),
      restaurantId,
      order,
    );
    const bottles = totals.receivedBottles;
    const packSize = received.readable ? received.packSize : null;
    const split = packSize !== null ? packsAndLoose(bottles, packSize) : null;

    return {
      /** What the door's own events accepted, every truck, in bottles (ADR 0062 D3). */
      receivedQtyBottles: bottles,
      /** The stock ledger's count (ADR 0192), or null when it could not be read. */
      onShelfBottles: received.readable ? received.quantityInStockUom : null,
      countedNotBookedBottles: received.readable
        ? received.countedNotBookedBottles
        : null,
      doorEventCount: totals.priorEventCount,
      /** Bottles per box, exact, or null when no exact pack is known. */
      packSize,
      receivedBoxes: split ? split.packs : null,
      receivedLooseBottles: split ? split.loose : null,
      received,
    };
  }

  /**
   * One line's history, newest first, ten at a time — built from the door
   * receipts already recorded (founder, 2026-09-25, answer 2), never from a
   * table of its own. See `receiving-line-history.ts` for what each entry is.
   *
   * The line must be this house's: an order id from another house answers 404,
   * exactly like an id that does not exist, so the route cannot be used to
   * learn that a foreign order exists.
   *
   * Every read binds its error (ADR 0051). A failed event read is an error,
   * never an empty history — "nothing happened to this line" and "the history
   * could not be read" are opposite facts. A failed NAME read is not fatal: the
   * entries still stand, `recordedByUnavailable` says the names are missing,
   * and each `recordedBy` is null rather than a guess.
   *
   * `total` is an exact count of the line's events, read beside the page. It is
   * null when that count could not be read, never 0.
   *
   * The received block (ADR 0192: the stock ledger's count, the door's
   * refusals, the desk's latest verification) rides on the FIRST page only; an
   * older page is only more entries.
   */
  async lineHistory(
    restaurantId: string,
    orderId: string,
    before: string | null,
  ): Promise<LineHistoryPage> {
    let cursor: LineHistoryCursor | null = null;
    if (before !== null) {
      cursor = parseLineHistoryCursor(before);
      if (!cursor) throw new BadRequestException("That page marker is not one this history gave out.");
    }

    const { data: order, error: orderErr } = await this.db
      .getClient()
      .from("procurement_orders")
      .select("id, order_number, inventory_id, provider_id, quantity, bottles_total, unit_type, match_verified_at")
      .eq("restaurant_id", restaurantId)
      .eq("id", orderId)
      .maybeSingle();
    if (orderErr) throw new Error(`This line could not be read (${orderErr.message}).`);
    if (!order) throw new NotFoundException("Order not found");

    let q = this.db
      .getClient()
      .from("procurement_receipt_events")
      // A literal, so check_read_columns_exist.py can hold every column to
      // the schema. Every one is written by the door or the desk.
      .select(
        "id, stage, occurred_at, outcome, refusal_reason, counted_qty, counted_uom, counted_qty_bottles, rejected_qty, rejected_qty_bottles, expected_qty_bottles, invoice_qty_bottles, notes, driver_name, signed_by_initials, received_by",
      )
      .eq("restaurant_id", restaurantId)
      .eq("order_id", orderId);
    if (cursor) q = q.or(lineHistoryCursorFilter(cursor));
    // One more than a page: its presence is the evidence that an older page
    // exists, without a second round trip.
    const { data: rows, error: rowsErr } = await q
      .order("occurred_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(LINE_HISTORY_PAGE + 1);
    if (rowsErr) throw new Error(`This line's history could not be read (${rowsErr.message}).`);

    const { count, error: countErr } = await this.db
      .getClient()
      .from("procurement_receipt_events")
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", restaurantId)
      .eq("order_id", orderId);

    const all = (rows ?? []) as unknown as Array<Record<string, unknown>>;
    const page = all.slice(0, LINE_HISTORY_PAGE);
    const hasMore = all.length > LINE_HISTORY_PAGE;

    const userIds = Array.from(
      new Set(page.map((r) => r.received_by).filter((v): v is string => typeof v === "string" && v !== "")),
    );
    let names = new Map<string, string>();
    let recordedByUnavailable = false;
    if (userIds.length > 0) {
      const { data: people, error: peopleErr } = await this.db
        .getClient()
        .from("users")
        .select("user_id, name")
        .in("user_id", userIds);
      if (peopleErr) {
        recordedByUnavailable = true;
      } else {
        names = new Map(
          (people ?? [])
            .filter((p: any) => typeof p.name === "string" && p.name.trim() !== "")
            .map((p: any) => [p.user_id as string, p.name as string]),
        );
      }
    }

    const last = page[page.length - 1];
    return {
      orderId: order.id,
      orderNumber: order.order_number ?? null,
      entries: page.map((r) => toLineHistoryEntry(r, names)),
      total: countErr ? null : (count ?? null),
      hasMore,
      nextBefore: hasMore && last ? formatLineHistoryCursor(last as { occurred_at: string; id: string }) : null,
      recordedByUnavailable,
      // Verified before #436 made a verification write its own event: the
      // order carries the date, the history has no entry for it. Sent so the
      // desk can say so instead of implying no one ever checked.
      matchVerifiedAt: order.match_verified_at ?? null,
      received:
        cursor === null
          ? await readOneShelfReceived(this.db.getClient(), restaurantId, order)
          : null,
    };
  }

  /**
   * Deliveries counted by case and never counted by bottle.
   *
   * This is the whole safety net for booking stock at the door. The approximate
   * hour is fine; the delivery nobody ever went back to is how a short case
   * turns into unexplained shrinkage two months later, at which point it is
   * indistinguishable from theft and cannot be claimed from the vendor.
   */
  async listUnverified(restaurantId: string): Promise<UnverifiedDelivery[]> {
    return (await this.listUnverifiedCapped(restaurantId)).rows;
  }

  private async paperCounts(restaurantId: string, ids: string[]): Promise<Map<string, number> | null> {
    const counts = new Map<string, number>(ids.map((id) => [id, 0]));
    try {
      for (let from = 0; ; from += 1000) {
        const { data, error } = await this.db
          .getClient()
          .from("procurement_document_links")
          .select("order_id, document_id")
          .eq("restaurant_id", restaurantId)
          .in("order_id", ids)
          .order("document_id", { ascending: true })
          .range(from, from + 999);
        if (error) throw new Error(error.message);
        for (const l of (data ?? []) as { order_id: string }[])
          counts.set(l.order_id, (counts.get(l.order_id) ?? 0) + 1);
        if ((data ?? []).length < 1000) return counts;
      }
    } catch (e) {
      this.logger.warn(
        `Unverified deliveries: attached papers could not be read (${(e as Error).message}); rows claim no paper count.`,
      );
      return null;
    }
  }

  /**
   * Same read as `listUnverified`, plus whether the underlying
   * `procurement_receipt_events` read hit its 500-row cap.
   *
   * `capped: true` means `rows` is a floor, not a total — the exact sense
   * `complete` carries for every other register (`house-counter.types.ts`).
   * An order whose only qualifying event fell outside the newest-500 window
   * is silently absent from `rows`, not truncated, so a caller that needs to
   * claim completeness (the house counter) must read this, not the plain
   * array `listUnverified` and the `/unverified` page route keep using.
   */
  async listUnverifiedCapped(
    restaurantId: string,
  ): Promise<{ rows: UnverifiedDelivery[]; capped: boolean }> {
    // Newest-first: the cap below is a lifetime-event-count safety valve, not a
    // recency window, and a restaurant well past 500 lifetime events must still
    // see today's delivery. Ascending order here previously meant the cap kept
    // the OLDEST 500 events, so every new door count stopped surfacing once a
    // restaurant crossed that lifetime total.
    const { data, error } = await this.db
      .getClient()
      .from("procurement_receipt_events")
      .select("order_id, counted_qty_bottles, occurred_at, stage")
      .eq("restaurant_id", restaurantId)
      .order("occurred_at", { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);
    // A read that returned exactly the page size may have dropped an older
    // event that a still-open order needed — the register reading this must
    // say so rather than claim `complete: true` over a read that stopped,
    // not a read that finished.
    const capped = (data ?? []).length === 500;

    const byOrder = new Map<
      string,
      {
        counted: number;
        at: string;
        verified: boolean;
        caseCountAt: number | null;
      }
    >();
    for (const e of data ?? []) {
      if (!e.order_id) continue;
      const cur = byOrder.get(e.order_id) ?? {
        counted: 0,
        at: e.occurred_at,
        verified: false,
        caseCountAt: null,
      };
      // Rows are no longer guaranteed ascending, so pick the latest case_count
      // by comparing timestamps explicitly rather than trusting fetch order.
      if (e.stage === "case_count") {
        const t = new Date(e.occurred_at).getTime();
        if (cur.caseCountAt === null || t >= cur.caseCountAt) {
          cur.counted = Number(e.counted_qty_bottles ?? 0);
          cur.at = e.occurred_at;
          cur.caseCountAt = t;
        }
      }
      // Either a bottle count or an explicit reconcile closes the loop.
      if (e.stage === "bottle_count" || e.stage === "reconciled")
        cur.verified = true;
      byOrder.set(e.order_id, cur);
    }

    const open = [...byOrder.entries()].filter(([, v]) => !v.verified);
    if (!open.length) return { rows: [], capped };

    const { data: orders, error: ordersError } = await this.db
      .getClient()
      .from("procurement_orders")
      .select("id, order_number, status, provider_id")
      // every hop names the house: an event row pointing at another house's
      // order is not this house's delivery
      .eq("restaurant_id", restaurantId)
      .in(
        "id",
        open.map(([id]) => id),
      );
    // A failed read of the orders is not "none of them closed". Ignoring the
    // error left `numbers` empty, so the COMPLETED/CANCELLED filter below let
    // every closed order through and printed each without its number — an
    // inflated queue built from a read that did not happen. The house counter
    // (sketch 119 D) reads this register, so the failure must reach it.
    if (ordersError) throw new Error(ordersError.message);
    const numbers = new Map(
      (orders ?? []).map((o: any) => [
        o.id,
        { number: o.order_number, status: o.status, providerId: (o.provider_id as string | null) ?? null },
      ]),
    );
    // The vendor's name (r110 g2), from this house's vendors or the shared
    // ones (restaurant_id null). A failed read names no vendor; it never
    // hides the delivery.
    const providerIds = [
      ...new Set([...numbers.values()].map((o) => o.providerId).filter((v): v is string => !!v)),
    ];
    const vendorNames = new Map<string, string | null>();
    if (providerIds.length) {
      const { data: providers, error: providersError } = await this.db
        .getClient()
        .from("providers")
        .select("id, name, company_name")
        .or(`restaurant_id.eq.${restaurantId},restaurant_id.is.null`)
        .in("id", providerIds);
      if (providersError)
        this.logger.warn(
          `Unverified deliveries: vendors could not be read (${providersError.message}); rows name no vendor.`,
        );
      for (const p of (providers ?? []) as { id: string; name: string | null; company_name: string | null }[])
        vendorNames.set(p.id, p.company_name || p.name || null);
    }

    // Papers attached to each open order, this house only, paged by 1000 so a
    // full page is never read as the whole answer. A failed read leaves every
    // count null (unknown), never 0, which would offer to ask for a paper the
    // house may already hold.
    const paperCounts = await this.paperCounts(restaurantId, open.map(([id]) => id));

    const now = Date.now();
    const rows = open
      .filter(([id]) => {
        // A delivery closed through the ordinary one-shot path is verified even
        // without a bottle_count event; only genuinely open ones belong here.
        const status = numbers.get(id)?.status;
        return status !== "COMPLETED" && status !== "CANCELLED";
      })
      .map(([orderId, v]) => {
        const ageHours = Math.max(
          0,
          (now - new Date(v.at).getTime()) / 3_600_000,
        );
        return {
          orderId,
          orderNumber: numbers.get(orderId)?.number ?? null,
          providerId: numbers.get(orderId)?.providerId ?? null,
          providerName: (() => {
            const id = numbers.get(orderId)?.providerId;
            return id ? (vendorNames.get(id) ?? null) : null;
          })(),
          countedQtyBottles: v.counted,
          countedAt: v.at,
          papers: paperCounts ? (paperCounts.get(orderId) ?? 0) : null,
          ageHours: Math.round(ageHours),
          severity:
            ageHours >= OVERDUE_AFTER_HOURS
              ? ("overdue" as const)
              : ageHours >= STALE_AFTER_HOURS
                ? ("stale" as const)
                : ("fresh" as const),
        };
      })
      .sort((a, b) => b.ageHours - a.ageHours);
    return { rows, capped };
  }

  /**
   * Deliveries counted at the door in `[start, end)` — house-local "today" as
   * the caller defines it.
   *
   * Unlike `listUnverified`, this counts every `case_count` event in the
   * window regardless of what happened to the order afterward: "arrived" is
   * a fact about the door, not about whether anyone has finished checking it
   * since. `house-day.service.ts`'s "Deliveries that arrived" line reads
   * this, not `listUnverified` — `listUnverified` drops an order the moment
   * it is bottle-counted or reconciled, so a delivery counted AND checked on
   * the same day used to vanish from "arrived today" entirely, the better
   * the door did its job.
   *
   * Scoped by a day-wide date range rather than `listUnverified`'s 500-event
   * lifetime window — but a range read is still a capped read: PostgREST
   * never returns more than `max_rows` (1000, `supabase/config.toml`) and
   * says nothing when it stops there. So the cap is written here, and a read
   * that lands on it reports `capped: true`, the same floor-not-total signal
   * `listUnverifiedCapped` gives the counter. No real house counts a thousand
   * deliveries in a day; the point is that the day line cannot claim
   * `complete: true` over a read it did not finish, however unlikely.
   */
  async arrivedToday(
    restaurantId: string,
    start: Date,
    end: Date,
  ): Promise<{
    rows: Array<{ orderId: string; orderNumber: string | null; countedAt: string }>;
    capped: boolean;
  }> {
    const { data, error } = await this.db
      .getClient()
      .from("procurement_receipt_events")
      .select("order_id, occurred_at")
      .eq("restaurant_id", restaurantId)
      .eq("stage", "case_count")
      .gte("occurred_at", start.toISOString())
      .lt("occurred_at", end.toISOString())
      .order("occurred_at", { ascending: false })
      .limit(ARRIVED_READ_CAP);
    if (error) throw new Error(error.message);
    const capped = (data ?? []).length === ARRIVED_READ_CAP;

    // One tick per order: an order counted by more than one truck today still
    // arrived once as far as this line is concerned; keep its latest event.
    const byOrder = new Map<string, string>();
    for (const e of data ?? []) {
      if (!e.order_id) continue;
      if (!byOrder.has(e.order_id)) byOrder.set(e.order_id, e.occurred_at);
    }
    const orderIds = [...byOrder.keys()];
    if (!orderIds.length) return { rows: [], capped };

    const { data: orders, error: ordersError } = await this.db
      .getClient()
      .from("procurement_orders")
      .select("id, order_number")
      .in("id", orderIds);
    // Same rule as `listUnverifiedCapped`: a failed read of the order numbers
    // is not "no orders arrived" — it must reach the day line as unreadable,
    // not print an empty or numberless queue built from a read that failed.
    if (ordersError) throw new Error(ordersError.message);
    const numbers = new Map((orders ?? []).map((o) => [o.id, o.order_number ?? null]));

    const rows = orderIds
      .map((orderId) => ({
        orderId,
        orderNumber: numbers.get(orderId) ?? null,
        countedAt: byOrder.get(orderId) as string,
      }))
      .sort(
        (a, b) => new Date(b.countedAt).getTime() - new Date(a.countedAt).getTime(),
      );
    return { rows, capped };
  }

  /**
   * The manager's queue: deliveries that need a decision, worst money first.
   *
   * Only discrepancies. A delivery that matched is not a task, and listing it
   * would bury the four that cost something under forty that did not — which is
   * how a queue stops being read.
   *
   * Sorted by dollars at risk rather than by date, because the reason to look at
   * this list is to recover money and the largest claim is the one worth the
   * phone call. Self-evidenced claims are marked: those are provable from the
   * vendor's own paperwork and are the ones worth starting with.
   */
  async managerQueue(restaurantId: string) {
    const [
      { data: orders, error: ordersError },
      { data: credits, error: creditsError },
      unverified,
    ] = await Promise.all([
      this.db
        .getClient()
        .from("procurement_orders")
        .select(
          "id, order_number, match_status, discrepancy_notes, quantity, unit_type, bottles_total, inventory_id, match_verified_at, provider_id, currency",
        )
        .eq("restaurant_id", restaurantId)
        .not("match_status", "is", null)
        .neq("match_status", "matched")
        .order("match_verified_at", { ascending: false })
        .limit(100),
      this.db
        .getClient()
        .from("procurement_credits")
        .select(
          "id, order_id, reason, summary, claimed_amount, state, self_evidenced, opened_at",
        )
        .eq("restaurant_id", restaurantId)
        .in("state", ["open", "requested", "promised"])
        .limit(200),
      this.listUnverified(restaurantId),
    ]);
    // A failed read is an error, never an empty queue: "nothing to decide"
    // and "the queue could not be read" are opposite facts to a manager.
    if (ordersError) throw new Error(`The deliveries to decide could not be read (${ordersError.message}).`);
    if (creditsError) throw new Error(`The open vendor claims could not be read (${creditsError.message}).`);

    // What is still owed, from the ledger (ADR 0192 amendment, 2026-09-21):
    // the order's bottles less what the shelf holds, in bottles. It used to be
    // `procurement_orders.backorder_quantity`, written once per verification
    // and never moved by a later truck. A failed ledger read reads as
    // unknown on each row it covered, never as zero owed.
    const shelf = await readShelfReceived(this.db.getClient(), restaurantId, (orders ?? []) as any[]);

    // The vendor box (sketch 107, direction A) needs a name to group by — F2 in
    // 06-pages/receiving.md §15: the old hook read `providerName`, which
    // `mapOrderRow` never emitted. A failed lookup here is named, not silently
    // dropped: `providerNamesUnavailable` lets the grid say so instead of
    // grouping every row under "unknown vendor" as if that were measured.
    const providerIds = Array.from(
      new Set((orders ?? []).map((o) => o.provider_id).filter(Boolean)),
    ) as string[];
    let providerNameById = new Map<string, string>();
    let providerNamesUnavailable = false;
    if (providerIds.length > 0) {
      const { data: providers, error: providersErr } = await this.db
        .getClient()
        .from("providers")
        .select("id, name")
        .in("id", providerIds);
      if (providersErr) {
        providerNamesUnavailable = true;
      } else {
        providerNameById = new Map(
          (providers ?? []).map((p: any) => [p.id as string, p.name as string]),
        );
      }
    }

    // One row per LINE (sketch 107 Approach 1, 2026-09-22): a line is named
    // by what was ordered, not only by its order number. Same failure rule
    // as the vendor names: a failed lookup is said once
    // (`itemNamesUnavailable`), and each row's name is null, never a guess.
    const inventoryIds = Array.from(
      new Set((orders ?? []).map((o) => o.inventory_id).filter(Boolean)),
    ) as string[];
    let itemNameById = new Map<string, string>();
    let itemNamesUnavailable = false;
    if (inventoryIds.length > 0) {
      const { data: invRows, error: invErr } = await this.db
        .getClient()
        .from("restaurant_inventory")
        .select("id, wine_name, display_name")
        .eq("restaurant_id", restaurantId)
        .in("id", inventoryIds);
      if (invErr) {
        itemNamesUnavailable = true;
      } else {
        const named = (v: unknown) =>
          typeof v === "string" && v.trim() !== "" ? v.trim() : null;
        itemNameById = new Map(
          (invRows ?? [])
            .map((r: any) => [r.id as string, named(r.wine_name) ?? named(r.display_name)] as const)
            .filter((e): e is readonly [string, string] => e[1] !== null),
        );
      }
    }

    const creditsByOrder = new Map<string, any[]>();
    for (const c of credits ?? []) {
      if (!c.order_id) continue;
      creditsByOrder.set(c.order_id, [
        ...(creditsByOrder.get(c.order_id) ?? []),
        c,
      ]);
    }

    const items = (orders ?? []).map((o) => {
      const linked = creditsByOrder.get(o.id) ?? [];
      const atRisk = linked.reduce(
        (n, c) => n + Number(c.claimed_amount ?? 0),
        0,
      );
      return {
        orderId: o.id,
        orderNumber: o.order_number,
        verdict: o.match_status,
        summary: o.discrepancy_notes,
        backorderBottles: (() => {
          const r = shelf.get(o.id);
          return r && r.readable ? r.backorderBottles : null;
        })(),
        backorderWhy: (() => {
          const r = shelf.get(o.id);
          if (!r) return "What is still owed on this order was not read.";
          if (!r.readable) return r.why;
          return r.backorderBottles === null
            ? "This order's bottles are not known exactly, so what is still owed is not stated."
            : null;
        })(),
        verifiedAt: o.match_verified_at,
        dollarsAtRisk: Math.round(atRisk * 100) / 100,
        selfEvidenced: linked.some((c) => c.self_evidenced),
        openClaims: linked.length,
        providerId: o.provider_id ?? null,
        providerName: o.provider_id
          ? (providerNameById.get(o.provider_id) ?? null)
          : null,
        itemName: o.inventory_id
          ? (itemNameById.get(o.inventory_id) ?? null)
          : null,
        // Fixer review, 2026-09-18: a vendor box's subtotal must never sum
        // across currencies — `procurement_orders.currency` (20260906170000)
        // lets the client group by it instead of assuming every row is USD.
        currency: o.currency ?? null,
      };
    });

    items.sort(
      (a, b) =>
        b.dollarsAtRisk - a.dollarsAtRisk ||
        // Provable claims outrank equally-valued unprovable ones — same money,
        // far better odds.
        Number(b.selfEvidenced) - Number(a.selfEvidenced),
    );

    // Confirmer review, 2026-09-18: this used to be one number summed across
    // every item's currency (a €40 order added straight into a USD total, so
    // "AT RISK $711" was not any real amount of any real currency). Grouped
    // per currency instead — the same rule the vendor boxes already apply to
    // their own subtotals (RcManagerQueue.tsx groupByVendor) — so the header
    // never fabricates a cross-currency sum.
    const byCurrency = new Map<string, number>();
    for (const i of items) {
      const ccy = i.currency ?? "";
      byCurrency.set(
        ccy,
        Math.round(((byCurrency.get(ccy) ?? 0) + i.dollarsAtRisk) * 100) / 100,
      );
    }
    const totalAtRiskByCurrency = Array.from(byCurrency, ([currency, amount]) => ({
      currency: currency || null,
      amount,
    }));

    return {
      items,
      unverified,
      // Kept for the legacy /receiving desk (ReceivingHome.tsx), which reads
      // this as a single USD-formatted number and is retired, not rebuilt
      // (ADR 0149) — still summed across currencies, exactly as it always
      // was. The next-gen desk below reads totalAtRiskByCurrency instead.
      totalAtRisk:
        Math.round(items.reduce((n, i) => n + i.dollarsAtRisk, 0) * 100) / 100,
      totalAtRiskByCurrency,
      providerNamesUnavailable,
      itemNamesUnavailable,
    };
  }

  /**
   * Bottles per case.
   *
   * Falls back through what the order knows and finally to 1 — never to 12.
   * A guessed pack size multiplies a delivery twelvefold in the ledger, which is
   * a far worse error than under-counting a case, and it would be discovered as
   * a phantom overage against the invoice rather than as a bug.
   */
  private resolvePackSize(
    provided: number | null | undefined,
    order: { quantity?: number | null; bottles_total?: number | null },
  ): number {
    if (provided && provided >= 1) return Math.round(provided);
    const qty = Number(order.quantity ?? 0);
    const bottles = Number(order.bottles_total ?? 0);
    if (qty > 0 && bottles > 0) {
      const derived = Math.round(bottles / qty);
      if (derived >= 1) return derived;
    }
    return 1;
  }
}
