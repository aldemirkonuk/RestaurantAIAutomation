import { Injectable, Logger } from "@nestjs/common";
import { DatabaseService } from "../../database/database.service";
import { queueResearchIfLibraryLacks } from "../../inventory/house-item-research";
import { closeDeliveryItemToNameBookedElsewhere } from "../delivery-item-to-name";
import { inItemUnit, isImperial, isMass, isVolumeItemUnit, isVolumeLineUnit, massFactor, volumeFactor, withStatedUnit } from "../documents/document-types";
import { LotUnitCost, perBottleLotCost, proposalPerBottle, toCentsAsBooked } from "./lot-unit-cost";
import {
  HouseTaxRow,
  houseTaxForLotCost,
  LandedBlock,
  landDelivery,
  paidBottles,
  PaperHeaderRow,
  PaperLine,
  PaperNote,
  HeldCause,
  notHouseMoney,
  currencyOf,
} from "./paper-landed-cost";
import { CostTaxBasis, HouseTax, houseReclaims, PrintedTaxBasis } from "../landed-cost";
import { creditedTaxBasis, CreditMemoLineRow, CreditMemoRow } from "./credit-memo-basis";
import { splitPath } from "./correctable-paths";
import { CorrectionRowLite, movesCost, overlayCorrections } from "./correction-overlay";
import { partRows, StoredPart } from "../documents/line-parts";

/**
 * DeliveryStockService — ADR 0103 A1 + A5: stock at the door, cost at VERIFIED.
 *
 * THE ONE BOOKING PATH.
 *
 * Before this file the repository had three receiving write paths and one
 * column that lied about all of them:
 *
 *   `recordDoorReceipt`  booked live stock per receipt EVENT, unit-safe,
 *                        idempotent on the event id.
 *   `markDelivered`      booked the whole order in one shot, keyed
 *                        `order-delivered:${orderId}` — so the second truck of
 *                        a split shipment found the key used and booked NOTHING
 *                        (v3.0-TECH-DEBT.md, 2026-09-06; ADR 0103 A2).
 *   the delivery model   booked nothing at all: the vendor lens measured 0
 *                        `inventory_transactions` and 0 lots touched for a
 *                        delivery that went all the way to VERIFIED.
 *   `inventory_lots.cost_state`  `DEFAULT 'final' NOT NULL` with NO writer —
 *                        165 of 165 production lots read `final`, so every lot
 *                        certified its own cost by absence.
 *
 * `bookAtTheDoor` is now the single function that turns a counted line into
 * stock, and every write it makes carries the delivery's name. Its idempotency
 * key is `(delivery_id, document_id, line_no)` — A2's rule, because the ORDER
 * is not the unit of delivery: one order can arrive on two trucks and one truck
 * can carry two vendors' invoices.
 *
 * WHAT IS PROVISIONAL, AND WHY THAT IS THE POINT.
 * A lot booked here has NO price. Not zero — absent (A6). Nobody has read an
 * invoice at the door, and a price of 0.00 is a claim that the goods were free.
 * The lot is `cost_state = 'provisional'`, so it is pourable and it is absent
 * from any figure that means "what this cost us", exactly as A1 says. It
 * becomes `final` in `finaliseAtVerified`, with the price the two sides agreed,
 * and the QUANTITY IS NEVER TOUCHED THERE — money moves, bottles do not.
 *
 * WHAT IS NOT BOOKED IS SAID, NEVER ASSUMED (A6).
 * A line that names no shelf, or counts nothing, does not silently disappear
 * and does not get matched to an item by its description — a wrong guess books
 * ten bottles onto the wrong wine. It comes back in `notBooked` with a reason,
 * and the caller renders it.
 */

/** One line the door counted, resolved (or not) to a shelf. */
export interface BookedLine {
  documentId: string;
  lineNo: number;
  inventoryId: string;
  /** The delta actually applied, in bottles. 0 = already booked. */
  delta: number;
  transactionId: string | null;
}

export interface UnbookedLine {
  documentId: string;
  lineNo: number;
  label: string;
  reason: string;
}

export interface BookingReceipt {
  deliveryId: string;
  documentId: string;
  booked: BookedLine[];
  notBooked: UnbookedLine[];
  /**
   * Containers moved by this call. 0 with a non-empty `booked` = a retry. A
   * line into an item kept by weight (`kg`, `g`, `mg`) is not added in: its
   * delta is grams or kilos, never bottles (browser walk 2026-11-12 read
   * 3 kg of cheese and 6 bottles as "2506"). Each line's own `delta` says it.
   */
  bottlesMoved: number;
  /**
   * Per item this call booked stock INTO that the wine library lacks: its
   * place on the research queue, or why it could not be queued (founder,
   * 2026-09-22: "Yes, same rule"). A library wine is not listed. The stock
   * stands either way.
   */
  research?: Array<
    | { inventoryId: string; status: "queued" | "not_findable" | "matched" }
    | { inventoryId: string; error: string }
  >;
}

export interface FinalisedItem {
  inventoryId: string;
  unitCost: number;
  provenance: "invoice" | "manual";
  lotsMatched: number;
  lotsFinalised: number;
  bottlesFinalised: number;
  /** Units still on the shelf in this delivery's lots of the item (`bottles_matched`). */
  bottlesMatched: number;
  source: "accepted_proposal" | "invoice_line";
  /** Earlier sales of this good that sold with no cost, now costed from this paper (r110 g3). */
  salesCosted: number;
  /** Why none were costed when none could be, or why the costing failed; null otherwise. */
  salesNote: string | null;
  basis?: string;
  /** How an invoice price became this cost (lane 1.4); absent for a proposal. */
  landed?: LandedBlock;
  /**
   * ADR 0359 C3: what the posted cost holds for tax, as stamped on its lots.
   * Null when it is not stated: the house has not answered, the paper does
   * not say enough, the price is a settled proposal's, or the stamp could not
   * be written (then `taxStampError` says so).
   */
  costTaxBasis: CostTaxBasis;
  /** The cost posted but its stamp did not: the lots read "not stated". */
  taxStampError?: string;
}

/** A lot a re-verify left at its cost, and why (QA 9a / 10a). */
export interface CostFlag {
  inventoryId: string;
  /** `refused`: its line now refuses a cost. `line_changed`: its cost no longer matches its line. */
  kind: "refused" | "line_changed";
  reason: string;
}

/** What `repairPrintedCost` did. */
export interface CostRepair {
  repaired: FinalisedItem[];
  flagged: CostFlag[];
}

export interface CostReceipt {
  deliveryId: string;
  finalised: FinalisedItem[];
  /** Sum of `salesCosted` over the items. */
  salesCosted: number;
  /** Items whose cost could not be settled, each with the reason. */
  stillProvisional: { inventoryId: string; reason: string }[];
  /** Per invoice: what it carries that is not cost, and what its tax did. */
  papers?: PaperNote[];
}

export type StockResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; error: string };

interface LineRow {
  document_id: string;
  line_no: number | null;
  inventory_id: string | null;
  /** The count as printed, in `uom`: a corrected quantity re-derives `qty_bottles` from it. */
  qty?: number | string | null;
  qty_bottles: number | string | null;
  unit_price: number | string | null;
  description: string | null;
  vendor_sku: string | null;
  uom?: string | null;
  pack_size?: number | string | null;
  price_base_qty?: number | string | null;
  price_base_uom?: string | null;
  line_total?: number | string | null;
  allowance?: number | string | null;
  deposit?: number | string | null;
  printed?: unknown;
  format_ml?: number | string | null;
  /** The house item's own unit (`restaurant_inventory.uom`), attached after the read (R8). */
  item_uom?: string | null;
  in_item_unit?: boolean;
  /** `procurement_document_lines.id`: what a credit claim names (r110). */
  id?: string;
  /** r110: credited price claims on this line, in its printed terms. */
  credit?: number | null;
  /** r115: whether that credit has its tax inside, when its memo was read. */
  credit_tax_basis?: PrintedTaxBasis | null;
  /** r112: set on the line of one good of a split mixed case (`partRows`). */
  part_no?: number | null;
}

/** The weights a house item may be kept in (`restaurant_inventory_uom_check`, ADR 0070). */
const ITEM_MASS: ReadonlySet<string> = new Set(["kg", "g", "mg"]);

/**
 * A line unit that is only a count, never a container of known size: unstated,
 * `bottle` (`procurement_document_lines.uom` defaults to it, so a line that
 * never said its unit reads `bottle`) and `each`. Into an item kept by weight it
 * is read as that many of the item's unit.
 */
const PLAIN_COUNT: ReadonlySet<string> = new Set(["", "bottle", "each"]);

/**
 * What a door-count line puts on the shelf, in the unit the ITEM is kept in
 * (R8). A container line into a container item is its `qty_bottles`, as
 * before. A weighed line converts into the item's weight (`3 kg` into a cheese
 * kept in `g` is 3000); it is refused by name when the item is not kept by
 * weight, when an item kept by weight is counted in containers, and when the
 * weight is not a whole number of the item's unit (ADR 0070: integer
 * quantities; `2.5 kg` into an item kept in `kg` is not booked as 2 or 3).
 *
 * A plain count into an item kept by weight (a line whose unit is unstated,
 * `bottle` — the column's default — or `each`) is the count in the item's own
 * unit, as it was before R8: the door has no kg or g picker, so a line typed
 * there never states a weight, and refusing it left weight-kept items with no
 * way to be booked (mail-receipts fix round, 2026-11-12, finding on #1109).
 * Only a container that is not a count (case, pack, split case, keg, liter)
 * is refused into such an item: its weight is not known.
 */
export function shelfQuantity(
  line: { qty_bottles: unknown; uom?: string | null; format_ml?: unknown },
  itemUom: string | null | undefined,
): { ok: true; qty: number } | { ok: false; reason: string } {
  const n = Number(line.qty_bottles ?? 0);
  if (!Number.isFinite(n) || n < 0)
    return { ok: false, reason: `the counted quantity reads ${String(line.qty_bottles)}, which is not a number` };
  const byVolume = volumeShelf(n, line, itemUom);
  if (byVolume) return byVolume;
  const weighed = isMass(line.uom);
  const keptByWeight = itemUom != null && ITEM_MASS.has(itemUom);
  if (!weighed && !keptByWeight) return { ok: true, qty: Math.round(n) };
  if (weighed && !itemUom)
    return { ok: false, reason: `this line is weighed in ${line.uom}, and the item it names states no unit, so how much of it this is cannot be put on the shelf` };
  if (weighed && !keptByWeight)
    return { ok: false, reason: `this line is weighed in ${line.uom}, but the item it names is kept in ${itemUom}s, and a weight is not a number of ${itemUom}s. It is NOT booked; keep the item by weight, or link the line to one that is.` };
  if (!weighed && PLAIN_COUNT.has(line.uom ?? "")) return { ok: true, qty: Math.round(n) };
  if (!weighed)
    return { ok: false, reason: `the item this line names is kept in ${itemUom}, but the line counts ${String(line.uom).replace("_", " ")}s, and what one weighs is not known. It is NOT booked; state the line's weight, or count it in ${itemUom}.` };
  // R4: a US weight (lb, oz) into g or mg rounds to the nearest one; see `inItemUnit`.
  const put = inItemUnit(n, String(line.uom), String(itemUom));
  if (put.ok) return { ok: true, qty: put.qty };
  if (put.exact == null)
    return { ok: false, reason: `${line.uom} does not convert into ${itemUom}` };
  return { ok: false, reason: `${n} ${line.uom} is ${put.exact} ${itemUom}, not a whole number of ${itemUom}, the unit the item is kept in. It is NOT rounded; keep the item in a finer unit (g), or count the line in one.` };
}

/** What one bottle or keg of a line holds in ml, or null when not stated (r21). */
function sizeMl(v: unknown): number | null {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * r21: a line into an item kept by volume, or a litre line anywhere; null when
 * neither. `5 liter` into ml is 5000; `12 bottle` of 200 ml is 2400 (by
 * `format_ml`); a plain count with no size is the item's unit (the door's
 * rule); a case or keg with no size, or litres into a non-volume item (30
 * liters booked as 30 kegs), is refused by name.
 */
function volumeShelf(
  n: number,
  line: { uom?: string | null; format_ml?: unknown },
  itemUom: string | null | undefined,
): { ok: true; qty: number } | { ok: false; reason: string } | null {
  // R4: a US gallon or fluid ounce is measured too, as a liter is.
  const measured = isVolumeLineUnit(line.uom);
  const unitSaid = measured ? (line.uom === "floz" ? "fl oz" : String(line.uom)) : "";
  if (!isVolumeItemUnit(itemUom)) {
    if (!measured) return null;
    return {
      ok: false,
      reason: itemUom
        ? `this line is measured in ${unitSaid}, but the item it names is kept in ${itemUom}s, and a ${unitSaid} is not a number of ${itemUom}s. It is NOT booked; keep the item in ml, or link the line to one that is.`
        : `this line is measured in ${unitSaid}, and the item it names states no unit, so how much of it this is cannot be put on the shelf`,
    };
  }
  if (isMass(line.uom))
    return { ok: false, reason: `this line is weighed in ${line.uom}, but the item it names is kept in ${itemUom}, and a weight is not a volume. It is NOT booked.` };
  const fmt = sizeMl(line.format_ml);
  let exact: number;
  let said: string;
  if (measured) {
    // R4: a US volume into ml rounds to the nearest ml; see `inItemUnit`.
    const put = inItemUnit(n, String(line.uom), itemUom);
    if (put.ok) return { ok: true, qty: put.qty };
    exact = put.exact as number;
    said = `${n} ${unitSaid}`;
  } else if (fmt != null) {
    exact = n * fmt * (volumeFactor("ml", itemUom) as number);
    said = `${n} of ${fmt} ml`;
  } else if (PLAIN_COUNT.has(line.uom ?? "")) {
    return { ok: true, qty: Math.round(n) };
  } else {
    return {
      ok: false,
      reason: `the item this line names is kept in ${itemUom}, but the line counts ${String(line.uom).replace("_", " ")}s and does not say how much one holds. It is NOT booked; state the line's size in ml, or count it in ${itemUom}.`,
    };
  }
  const whole = Math.round(exact);
  if (Math.abs(exact - whole) > 1e-9)
    return { ok: false, reason: `${said} is ${exact} ${itemUom}, not a whole number of ${itemUom}, the unit the item is kept in. It is NOT rounded; keep the item in ml.` };
  return { ok: true, qty: whole };
}

/** The item units in one counted unit of the line (R8 weight, r21 volume); null: read as is. */
function itemScale(line: LineRow): { factor: number; volume: boolean } | null {
  if (!line.item_uom) return null;
  if (isVolumeItemUnit(line.item_uom)) {
    if (isVolumeLineUnit(line.uom)) return { factor: volumeFactor(String(line.uom), line.item_uom) as number, volume: true };
    if (isMass(line.uom)) return null;
    const fmt = sizeMl(line.format_ml);
    return fmt == null ? null : { factor: fmt * (volumeFactor("ml", line.item_uom) as number), volume: true };
  }
  if (!isMass(line.uom)) return null;
  const f = massFactor(String(line.uom), line.item_uom);
  return f == null ? null : { factor: f, volume: false };
}

/**
 * A weighed line as the landed rule reads it (R8): its listed and free counts
 * in the ITEM's unit, so they meet the door's booking (also in that unit) and
 * the gatekeeper's price per one of it. `3 kg` into a cheese kept in `g` lists
 * 3000. Any other line is returned as it is.
 */
function inItemUnits(line: LineRow): LineRow {
  const scaled = itemScale(line);
  if (!scaled) return line;
  const f = scaled.factor;
  // R4: a US line lists what the door booked from it, rounded the same way
  // (`inItemUnit`), so 10 lb is 4536 g on both sides and the paper's money is
  // spread over the grams that are on the shelf.
  const round = isImperial(line.uom) && line.item_uom != null && inItemUnit(1, String(line.uom), line.item_uom).ok;
  const scale = (v: unknown) =>
    v == null || v === "" || !Number.isFinite(Number(v)) ? v : round ? Math.round(Number(v) * f) : Number(v) * f;
  return {
    ...line,
    ...(scaled.volume ? { in_item_unit: true } : {}),
    qty_bottles: scale(line.qty_bottles) as LineRow["qty_bottles"],
    ...("free_goods_qty" in line ? { free_goods_qty: scale((line as { free_goods_qty?: unknown }).free_goods_qty) } : {}),
  } as LineRow;
}

const positiveOrZero = (v: unknown): number => {
  const n = v == null || v === "" ? NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * One invoice line's per-bottle price, cross-checked against its printed total
 * as landedCost will read that total (lane 1.4 audit follow-up).
 *
 * The gatekeeper reads `line_total` as the line before anything comes off. A
 * total printed AFTER the line's own allowance (iskonto), or with the line's
 * deposit inside it, is the same price — `reconcileLineValue` takes each out
 * exactly once — yet it missed the gatekeeper's 1% tolerance and was held as
 * "the price's unit is not what the line says", holding every other item on a
 * paper with charges too. So the gatekeeper is asked about every reading the
 * reconcile accepts: as printed, with the allowance put back, with the deposit
 * taken out, or both. A total that matches none of them is still refused
 * (24 bottles @ 264 printed as 528), and landedCost re-checks the reading it
 * uses at its own, tighter tolerance.
 */
function perBottleOfLine(line: LineRow): LotUnitCost {
  return perBottleLotCost(readableLine(line), { uom: line.item_uom });
}

/** The line with the reading of its printed total the gatekeeper accepts (as
 * printed, allowance put back, deposit taken out, or both), PAID bottles; the
 * line as printed when none does. A proposal is read in this line's base. */
function readableLine(line: LineRow): LineRow {
  const paid = paidLine(line);
  const total = Number(line.line_total);
  const item = { uom: line.item_uom };
  if (perBottleLotCost(paid, item).ok || line.line_total == null || !Number.isFinite(total))
    return paid;
  const allowance = positiveOrZero(line.allowance);
  const deposit = positiveOrZero(line.deposit);
  const readings: number[] = [];
  if (allowance > 0) readings.push(total + allowance);
  if (deposit > 0) readings.push(total - deposit);
  if (allowance > 0 && deposit > 0) readings.push(total + allowance - deposit);
  for (const reading of readings) {
    if (!(reading > 0)) continue;
    const read = { ...paid, line_total: reading };
    if (perBottleLotCost(read, item).ok) return read;
  }
  return paid;
}

/** QA 12b D1: the invoice line whose price base a door-count proposal is read
 * in — the item's own, else the delivery's only, unattached, invoice line.
 * Several lines count only when their printed prices settle one base. */
function baseLine(invoice: LineRow[], id: string | null): LineRow | undefined {
  const own = id ? invoice.filter((l) => l.inventory_id === id) : [];
  const lines = own.length ? own : invoice.length === 1 && !invoice[0].inventory_id ? invoice : [];
  if (lines.length === 1) return lines[0];
  const bases = new Set(lines.map((l) => {
    const c = perBottleOfLine(l);
    return c.ok ? c.bottles : NaN;
  }));
  return lines.length && bases.size === 1 && !bases.has(NaN) ? lines[0] : undefined;
}

/** A line as the unit gatekeeper reads it: a free bottle inside it has no
 * price, so its printed total is checked against the PAID bottles. */
function paidLine(l: LineRow): LineRow {
  return { ...l, qty_bottles: paidBottles(l) };
}

/**
 * Each invoice's lines with its corrections laid over them (r109); a door
 * count's lines as stored. A corrected line kind comes back on its paper's
 * `extracted_lines`, the only place costing reads it (r110 invoices-8, D-r110-8b).
 */
function overlaid(
  rows: LineRow[],
  corrections: Map<string, CorrectionRowLite[]>,
  papers: PaperHeaderRow[],
): { rows: LineRow[]; papers: PaperHeaderRow[] } {
  if (!corrections.size) return { rows, papers };
  const out = [...rows];
  const heads = new Map(papers.map((p) => [p.id, p]));
  for (const [docId, list] of corrections) {
    const at = rows.map((r, i) => (r.document_id === docId ? i : -1)).filter((i) => i >= 0);
    const paper = heads.get(docId);
    const head = (paper ?? { id: docId }) as unknown as Record<string, unknown>;
    const laid = overlayCorrections(head, at.map((i) => rows[i] as unknown as Record<string, unknown>), list);
    at.forEach((i, k) => (out[i] = laid.lines[k] as unknown as LineRow));
    if (paper && laid.header.extracted_lines !== head.extracted_lines)
      heads.set(docId, { ...paper, extracted_lines: laid.header.extracted_lines });
  }
  return { rows: out, papers: papers.map((p) => heads.get(p.id) ?? p) };
}

/** What a correction re-cost did, per delivery the paper is the invoice on (r109). */
export interface CorrectionRecost {
  /** False when the corrected field cannot move a cost: nothing was read or posted. */
  costField: boolean;
  deliveries: {
    deliveryId: string;
    /** Items whose lots now carry the corrected paper's cost (a lot already there writes nothing). */
    recosted: FinalisedItem[];
    /** Items the corrected paper cannot cost: their lots keep the cost they had, and why. */
    kept: { inventoryId: string; reason: string }[];
    /** Sales rows moved to the corrected cost (`restate_sale_cost`); 0 with no order. */
    salesRestated: number;
    /** Units this delivery booked that were drawn before the correction: their draws keep their cost. */
    drawnBefore: number;
    /** Why nothing moved on this delivery, when nothing did. */
    note?: string;
  }[];
}

/** The credited price claims on one invoice line (r110), and the memo behind each (r115). */
interface CreditedLine {
  amount: number;
  currencies: Set<string>;
  claims: { amount: number; memoId: string | null }[];
}

interface AgreedPrice {
  unitCost: number;
  provenance: "invoice" | "manual";
  source: "accepted_proposal" | "invoice_line";
  basis?: string;
  landed?: LandedBlock;
}

/**
 * The price an item is posted at. ONE item, ONE priced line: the pairing is
 * not ambiguous, so it is not a guess. Any other shape is left alone rather
 * than matched by description.
 */
function pickPrice(
  inventoryId: string,
  itemCount: number,
  priced: { byItem: Map<string, AgreedPrice>; unattached: AgreedPrice[] },
): AgreedPrice | null {
  const price = priced.byItem.get(inventoryId) ?? null;
  if (!price && itemCount === 1 && priced.unattached.length === 1) return priced.unattached[0];
  return price;
}

/**
 * THE CONSOLIDATION GUARANTEE (ADR 0103 A5), as a free function so the two
 * legacy receiving paths can ask it without taking a dependency on this module.
 *
 * `recordDoorReceipt` and `markDelivered` still exist — the web door outbox,
 * the orders screen and the mobile app call them, and retiring the endpoints is
 * a client change, not a service one. What they are no longer allowed to be is
 * a SECOND WRITER. Both ask this first, and a `true` means the bottles are
 * already on the shelf under the delivery's own (delivery, document, line)
 * keys, so booking them again would double the count.
 *
 * A FAILED READ IS NOT A `false` (ADR 0067). `ok: false` comes back and the
 * callers refuse to book on it: "I could not tell" must never resolve to "go
 * ahead", which is exactly how one delivery lands on the shelf twice.
 */
export async function deliveryHasBookedOrder(
  client: {
    from: (table: string) => any;
  },
  orderId: string,
): Promise<StockResult<{ booked: boolean; deliveryIds: string[] }>> {
  // The null filter is applied in JS rather than as `.not("delivery_id","is",
  // null)` so this reads through every Supabase-shaped client the repository
  // has, including the test doubles. The predicate is identical.
  const read = await client
    .from("inventory_transactions")
    .select("delivery_id")
    .eq("order_id", orderId);
  if (read?.error)
    return {
      ok: false,
      status: 503,
      error: `whether the delivery model has already booked stock for order ${orderId} could not be read (${read.error.message}), so nothing was booked. Booking without this answer is how one delivery lands on the shelf twice (ADR 0103 A5).`,
    };
  const ids = [
    ...new Set(
      ((read?.data ?? []) as { delivery_id: string | null }[])
        .map((r) => r.delivery_id)
        .filter((x): x is string => !!x),
    ),
  ];
  return { ok: true, value: { booked: ids.length > 0, deliveryIds: ids } };
}

@Injectable()
export class DeliveryStockService {
  private readonly logger = new Logger(DeliveryStockService.name);

  constructor(private readonly db: DatabaseService) {}

  // -------------------------------------------------------------------------
  // The door
  // -------------------------------------------------------------------------

  /**
   * Book the stock a door count recorded, once per (delivery, document, line).
   *
   * A CORRECTION MOVES THE DELTA, IT DOES NOT EDIT (ADR 0104 D5). A second door
   * count on the same delivery is a different document, so it gets its own
   * keys; what it books is the difference between what it says the shelf should
   * hold for that item and what this delivery has already put there. Nothing is
   * rewritten and nothing is deleted — the ledger keeps both movements and the
   * arithmetic still lands on the corrected number.
   */
  async bookAtTheDoor(
    restaurantId: string,
    deliveryId: string,
    documentId: string,
    userId: string | null,
  ): Promise<StockResult<BookingReceipt>> {
    const delivery = await this.deliveryFor(restaurantId, deliveryId);
    if (!delivery.ok) return delivery;

    // A settled delivery does not book more stock. REJECTED and CANCELLED are
    // reversals' business; VERIFIED already had its cost posted.
    if (["CANCELLED", "REJECTED", "LAPSED"].includes(delivery.value.state))
      return {
        ok: false,
        status: 409,
        error: `This delivery is ${delivery.value.state}. Nothing new is booked onto it — a ${delivery.value.state} delivery either never took the goods or has already given them back.`,
      };

    const read = await this.db
      .getClient()
      .from("procurement_document_lines")
      .select(
        "document_id, line_no, inventory_id, qty_bottles, unit_price, description, vendor_sku, uom, format_ml, printed",
      )
      .eq("restaurant_id", restaurantId)
      .eq("document_id", documentId);
    // ADR 0067: a failed read is never an empty one. Returning "0 lines, all
    // booked" here would be this stop's own version of finding 2.
    if (read.error)
      return {
        ok: false,
        status: 500,
        error: `the counted lines of document ${documentId} could not be read (${read.error.message}), so nothing was booked. Retry is safe — every booking is keyed on (delivery, document, line).`,
      };
    // R4: a line stored as `each` whose paper printed a weight or volume counts in it.
    const lines = ((read.data ?? []) as unknown as LineRow[]).map(withStatedUnit);
    if (!lines.length)
      return {
        ok: false,
        status: 409,
        error: `Document ${documentId} has no lines, so there is nothing to book. A delivery nobody counted is "not counted" (ADR 0103 A6), never zero stock.`,
      };

    const booked: BookedLine[] = [];
    const notBooked: UnbookedLine[] = [];
    let bottlesMoved = 0;

    // What THIS delivery has already put on each shelf, so a corrected count
    // moves the difference rather than the whole number a second time.
    const already = await this.bookedSoFar(deliveryId);
    if (!already.ok) return already;

    // R8: what each line puts on the shelf is in its ITEM's unit.
    const units = await this.itemUnits(
      restaurantId,
      lines.map((l) => l.inventory_id ?? (lines.length === 1 ? delivery.value.orderInventoryId : null)),
    );
    if (!units.ok) return units;

    // A5 THE OTHER WAY ROUND (r24): what the order's own door already put on
    // the shelf, outside any delivery. The legacy door asks the delivery model
    // before it books; this is the delivery asking the legacy door.
    const elsewhere = delivery.value.orderId
      ? await this.bookedAtTheOrdersDoor(restaurantId, delivery.value.orderId)
      : ({ ok: true, value: new Map<string, number>() } as const);
    if (!elsewhere.ok) return elsewhere;

    // Pass 1: what each line puts on the shelf, in its item's unit, and what
    // THIS count says of each item in all. Two lines of one item in one count
    // (two wheels of a cheese, two cases of a wine) are one count of that item
    // and add up (browser walk 2026-11-12: 3 kg then 2.5 kg booked +3000 then
    // -500, leaving 2500 g on the shelf for 5500 g delivered).
    type Bookable = { line: LineRow; inventoryId: string; qty: number; weighed: boolean };
    const bookable: Bookable[] = [];
    const counted = new Map<string, number>();
    for (const line of lines) {
      const label = line.description ?? line.vendor_sku ?? `line ${line.line_no}`;
      if (line.line_no == null) {
        notBooked.push({
          documentId,
          lineNo: -1,
          label,
          reason:
            "this line carries no line number, so it cannot be given an idempotency key — booking it could not be made safe to retry",
        });
        continue;
      }
      const inventoryId =
        line.inventory_id ??
        (lines.length === 1 ? delivery.value.orderInventoryId : null);
      if (!inventoryId) {
        notBooked.push({
          documentId,
          lineNo: line.line_no,
          label,
          reason:
            "this line names no item on the shelf. It is NOT booked and NOT guessed at from its description — a wrong guess puts the bottles on the wrong wine. Link the line to an item and re-post the count.",
        });
        continue;
      }

      const atOrderDoor = elsewhere.value.get(inventoryId) ?? 0;
      if (atOrderDoor > 0) {
        notBooked.push({
          documentId,
          lineNo: line.line_no,
          label,
          reason: `this order's goods for this item were already put on the shelf at the order's own door (${atOrderDoor} there). Booking this count too would count them twice. It is NOT booked; correct the count at the order's door.`,
        });
        continue;
      }

      const itemUnit = units.value.get(inventoryId);
      const onShelf = shelfQuantity(line, itemUnit);
      if (!onShelf.ok) {
        notBooked.push({ documentId, lineNo: line.line_no, label, reason: onShelf.reason });
        continue;
      }
      const weighed = itemUnit === "kg" || itemUnit === "g" || itemUnit === "mg" || isVolumeItemUnit(itemUnit);
      bookable.push({ line, inventoryId, qty: onShelf.qty, weighed });
      counted.set(inventoryId, (counted.get(inventoryId) ?? 0) + onShelf.qty);
    }

    // Pass 2: move the difference between this count and what the delivery
    // already put on each shelf. Each line owns its slice of the item's count
    // (the running total before it, up to the running total after it) and
    // books only the part of its slice above what is already booked. So a
    // first count books every line in full, a retry books nothing, a retry
    // after a failure part-way books only the lines that were not booked, and
    // a corrected count higher than before books only the rise. A corrected
    // count LOWER than before gives the difference back once, on the item's
    // first line. The deltas of an item always add up to (this count − already
    // booked), and each line keeps its own idempotency key.
    const runningBefore = new Map<string, number>();
    for (const { line, inventoryId, qty, weighed } of bookable) {
      const lineNo = line.line_no as number;
      const before = runningBefore.get(inventoryId) ?? 0;
      const after = before + qty;
      runningBefore.set(inventoryId, after);
      const total = counted.get(inventoryId) ?? 0;
      const booked0 = already.value.get(inventoryId) ?? 0;
      const delta =
        total >= booked0
          ? Math.max(0, after - Math.max(booked0, before))
          : before === 0
            ? total - booked0
            : 0;
      if (delta === 0) {
        booked.push({
          documentId,
          lineNo,
          inventoryId,
          delta: 0,
          transactionId: null,
        });
        continue;
      }

      const moved = await this.move({
        restaurantId,
        inventoryId,
        delta,
        deliveryId,
        orderId: delivery.value.orderId,
        userId,
        transactionType: delta > 0 ? "purchase" : "adjustment",
        reason: `door count for delivery ${deliveryId}, document ${documentId} line ${lineNo}`,
        idempotencyKey: `delivery-line:${deliveryId}:${documentId}:${lineNo}`,
      });
      if (!moved.ok) return moved;

      if (!weighed) bottlesMoved += delta;
      booked.push({
        documentId,
        lineNo,
        inventoryId,
        delta,
        transactionId: moved.value,
      });
    }

    // THE SAME RULE AT THE DOOR (founder, 2026-09-22, verbatim pick: "Yes,
    // same rule (Recommended)"): every item this count booked stock into that
    // the wine library lacks is queued for research by its id, once per item.
    // After the bookings, never undoing them; a failure is listed and logged.
    const research: NonNullable<BookingReceipt["research"]> = [];
    const bookedInto = [...new Set(booked.filter((b) => b.delta > 0).map((b) => b.inventoryId))];
    for (const inventoryId of bookedInto) {
      const queued = await queueResearchIfLibraryLacks(this.db.getClient(), {
        restaurantId,
        inventoryId,
        queuedFrom: "receiving",
        sourceOrderId: delivery.value.orderId,
        queuedBy: userId,
      });
      if (queued === null) continue;
      if (queued.ok) {
        research.push({ inventoryId, status: queued.status });
      } else {
        this.logger.error(
          `bookAtTheDoor: delivery ${deliveryId} booked item ${inventoryId}, but it was not queued for research: ${queued.error}`,
        );
        research.push({ inventoryId, error: queued.error });
      }
    }

    // A STALE NAME ASK CLOSES BY ITSELF (founder, 2026-09-22, round 6z,
    // verbatim pick 2: "Close by itself (Recommended)"): this count just
    // booked the order's stock at the door, so any open delivery_item_to_name
    // ask for it no longer needs naming. Once per order, never per item; a
    // failure is logged, not surfaced (the booking stands either way). A
    // delivery with no order has no ask keyed to it, so there is none to close.
    const bookedOrderId = delivery.value.orderId;
    if (bookedInto.length > 0 && bookedOrderId) {
      const closed = await closeDeliveryItemToNameBookedElsewhere(this.db.getClient(), {
        restaurantId,
        orderId: bookedOrderId,
        via: "receiving_door",
      });
      if (!closed.ok) {
        this.logger.error(
          `bookAtTheDoor: delivery ${deliveryId} booked order ${bookedOrderId}, but its stale name-item ask was not closed: ${closed.error}`,
        );
      }
    }

    return {
      ok: true,
      value: { deliveryId, documentId, booked, notBooked, bottlesMoved, research },
    };
  }

  // -------------------------------------------------------------------------
  // Verification
  // -------------------------------------------------------------------------

  /**
   * Settle the cost of what the door booked (A1's second half).
   *
   * The agreed price comes from the record of the agreement, in this order:
   *   1. an ACCEPTED proposal on the line — the price the two sides settled on,
   *      which is the whole reason `RECONCILING` exists;
   *   2. the invoice's LANDED cost per accepted bottle (`landDelivery`,
   *      lane 1.4), each line first converted to ONE BOTTLE by
   *      `perBottleLotCost` or refused by name (QA round 7c B1).
   * A line with neither leaves its lot PROVISIONAL and says so. It never
   * becomes a final cost of zero, and it never becomes a final cost of
   * whatever the purchase order once quoted — that is the ADR 0078 defect this
   * repository already paid for once.
   *
   * QUANTITY IS NEVER TOUCHED HERE. `finalise_delivery_cost` writes no
   * `inventory_transactions` row at all: money moved, bottles did not.
   */
  async finaliseAtVerified(
    restaurantId: string,
    deliveryId: string,
    userId: string | null,
    only?: ReadonlySet<string>,
    reason?: string,
  ): Promise<StockResult<CostReceipt>> {
    const delivery = await this.deliveryFor(restaurantId, deliveryId);
    if (!delivery.ok) return delivery;

    const booked = await this.bookedSoFar(deliveryId);
    if (!booked.ok) return booked;
    const items = [...booked.value.entries()].filter(([, qty]) => qty !== 0);
    if (!items.length)
      return {
        ok: true,
        value: { deliveryId, finalised: [], salesCosted: 0, stillProvisional: [] },
      };

    const priced = await this.agreedPrices(
      restaurantId,
      deliveryId,
      booked.value,
    );
    if (!priced.ok) return priced;

    const finalised: FinalisedItem[] = [];
    const stillProvisional: { inventoryId: string; reason: string }[] = [];

    for (const [inventoryId] of items) {
      // `only`: a re-verify finishing a post that failed partway (QA round 15
      // (4)) posts the items whose lots are still provisional and no other.
      // The pairing rules below still see every booked item.
      if (only && !only.has(inventoryId)) continue;
      const price = pickPrice(inventoryId, items.length, priced.value);
      if (!price) {
        // QA 12b D1, kept through lane 1.4: one item, and the one accepted
        // proposal on the delivery names no line, so its refusal is this item's.
        const lone =
          items.length === 1 && priced.value.unattached.length === 0 && priced.value.unattachedRefused.length === 1
            ? `the invoice prices this item, but not per bottle: ${priced.value.unattachedRefused[0]}. The lot stays provisional.`
            : undefined;
        stillProvisional.push({
          inventoryId,
          reason:
            lone ??
            priced.value.held.get(inventoryId) ??
            "no agreed price reaches this item — the invoice line does not name it and no accepted proposal covers it. The lot stays provisional: a cost nobody agreed is not a final cost.",
        });
        continue;
      }

      const posted = await this.post(restaurantId, deliveryId, inventoryId, price, userId, reason ?? `delivery ${deliveryId} verified (ADR 0103 A1)`);
      if (!posted.ok)
        return {
          ok: false,
          status: 503,
          error: `the delivery is VERIFIED but its cost could not be posted for item ${inventoryId}: ${posted.error}. The stock is correct and the lot stays provisional; verifying the delivery again posts the cost of every item still provisional, once.`,
        };
      // r110 g3: the sales of this good that sold with no cost are costed by
      // the first checked paper for it (first seal wins, so a re-cost finds none).
      const sales = await this.costUnpricedSales(
        restaurantId,
        delivery.value.orderId,
        inventoryId,
        price.unitCost,
        userId,
      );
      finalised.push({ ...posted.value, salesCosted: sales.rowsCosted, salesNote: sales.note });
    }

    return {
      ok: true,
      value: {
        deliveryId,
        finalised,
        salesCosted: finalised.reduce((n, f) => n + f.salesCosted, 0),
        stillProvisional,
        papers: priced.value.papers,
      },
    };
  }

  /**
   * r109 (DD-r108-20): a correction to a paper's money re-costs the lots it
   * settled and restates the sales already made from them.
   *
   * Runs after `DocumentCorrectionService.correct` lands revision `revision`.
   * Only a field that can move a cost (`movesCost`) reads anything. Only a
   * delivery the paper is the INVOICE on, and that is VERIFIED, is re-costed:
   * before VERIFIED its lots are provisional and verify will cost the corrected
   * paper itself (`agreedPrices` reads the corrections). The derivation is
   * verify's own (`finaliseAtVerified`): landed cost per bottle, charges shared
   * the same way, posted through `finalise_delivery_cost`, which writes the
   * prior cost to `inventory_lot_revaluations` with the reason
   * `correction revision n of document X`, and writes nothing for a lot already
   * at that cost (a replay posts nothing new).
   *
   * Supersedes ADR 0103 QA 10a (6) for a correction only: a lot whose line was
   * CORRECTED is revalued; a lot revalued by hand is still only flagged.
   *
   * An item the corrected paper cannot cost (a unit that does not map, a price
   * and total that now disagree) is NOT revalued: its lots keep the cost they
   * had and `kept` says why. Draws already made keep their cost
   * (`invoice_lot_wac` rows are not touched); a sale costed at the estimate,
   * or restated before, follows the paper through `restate_sale_cost`, and only
   * when the delivery has an order, because that is what a sale names.
   */
  async recostAfterCorrection(
    restaurantId: string,
    documentId: string,
    revision: number,
    userId: string | null,
    path: string,
  ): Promise<StockResult<CorrectionRecost>> {
    if (!movesCost(path)) return { ok: true, value: { costField: false, deliveries: [] } };
    const paper = await this.db
      .getClient()
      .from("procurement_documents")
      .select("id")
      .eq("restaurant_id", restaurantId)
      .eq("id", documentId)
      .maybeSingle();
    if (paper.error)
      return { ok: false, status: 500, error: `the paper ${documentId} could not be read to re-cost it: ${paper.error.message}. The correction stands; nothing was revalued.` };
    if (!paper.data) return { ok: false, status: 404, error: "Document not found" };
    const join = await this.db
      .getClient()
      .from("document_deliveries")
      .select("delivery_id, role")
      .eq("document_id", documentId)
      .eq("role", "invoice");
    if (join.error)
      return { ok: false, status: 500, error: `the deliveries this paper prices could not be read: ${join.error.message}. The correction stands; nothing was revalued.` };
    const reason = `correction revision ${revision} of document ${documentId}`;
    const out: CorrectionRecost = { costField: true, deliveries: [] };
    const ids = [...new Set(((join.data ?? []) as { delivery_id: string }[]).map((r) => r.delivery_id))];
    for (const deliveryId of ids) {
      const delivery = await this.deliveryFor(restaurantId, deliveryId);
      if (!delivery.ok) return delivery;
      if (delivery.value.state !== "VERIFIED") {
        out.deliveries.push({ deliveryId, recosted: [], kept: [], salesRestated: 0, drawnBefore: 0, note: `delivery ${deliveryId} is not verified yet, so its lots are still provisional; verifying it costs the corrected paper` });
        continue;
      }
      // Two corrections landing together each re-cost from the corrections THEY read, and the
      // later post wins: A (revision 2) can read {r2}, B (revision 3) lands and posts cost3, then
      // A posts cost2 over it. So the newest revision is read before the derivation and again
      // after the post, and the delivery is re-costed while it moved (every pass reads the
      // corrections afresh and posts nothing for a lot already at that cost).
      let entry: CorrectionRecost["deliveries"][number];
      for (let attempt = 1; ; attempt++) {
        const seen = await this.newestRevision(deliveryId);
        if (!seen.ok) return seen;
        const booked = await this.bookedSoFar(deliveryId);
        if (!booked.ok) return booked;
        // A line's correction revalues that line's item and every item whose
        // cost it moved, and no other: another item's lot may have been moved
        // since verify (a hand revaluation, a credit), and re-posting it to the
        // paper's cost would undo that. The invoice's freight and discount are
        // shared over its lines by value, so one line's correction moves the
        // others too: each item's cost is worked out before and after. A header
        // field (currency, totals) can move every item, so it posts all.
        const only = await this.itemOfCorrectedLine(restaurantId, documentId, path);
        if (!only.ok) return only;
        let posting = only.value;
        if (posting) {
          const after = await this.agreedPrices(restaurantId, deliveryId, booked.value);
          if (!after.ok) return after;
          const prior = await this.agreedPrices(restaurantId, deliveryId, booked.value, { documentId, revision });
          if (!prior.ok) return prior;
          const live = [...booked.value].filter(([, qty]) => qty !== 0).length;
          const moved = new Set(posting);
          for (const [inventoryId, qty] of booked.value) {
            if (qty === 0) continue;
            const was = pickPrice(inventoryId, live, prior.value)?.unitCost ?? null;
            const now = pickPrice(inventoryId, live, after.value)?.unitCost ?? null;
            if (was !== now) moved.add(inventoryId);
          }
          posting = moved;
        }
        const costed = await this.finaliseAtVerified(restaurantId, deliveryId, userId, posting, reason);
        if (!costed.ok) return costed;
        const kept = costed.value.stillProvisional.map((k) => ({
          inventoryId: k.inventoryId,
          reason: `${k.reason.replace(/\s*The lot stays provisional[^]*$/, "")} Its lots keep the cost they had; nothing was revalued.`,
        }));
        let salesRestated = 0;
        let drawnBefore = 0;
        for (const item of costed.value.finalised) {
          drawnBefore += Math.max(0, (booked.value.get(item.inventoryId) ?? 0) - item.bottlesMatched);
          if (!delivery.value.orderId) continue;
          const restated = await this.db.getClient().rpc("restate_sale_cost", {
            p_restaurant_id: restaurantId,
            p_inventory_id: item.inventoryId,
            p_source_order_id: delivery.value.orderId,
            p_unit_cost: item.unitCost,
            p_performed_by: userId,
            // One order can arrive as two deliveries, each with its own paper:
            // this paper restates the parts of the delivery it prices, not the
            // order's other delivery (needs restate_sale_cost's p_delivery_id, #2532).
            p_delivery_id: deliveryId,
          });
          if (restated.error)
            return { ok: false, status: 503, error: `the lots of item ${item.inventoryId} carry the corrected cost, but the sales already made from them were not restated: ${restated.error.message}. Correcting again, or verifying the delivery again, is safe.` };
          salesRestated += Number((restated.data as { rows_restated?: number } | null)?.rows_restated ?? 0);
        }
        entry = { deliveryId, recosted: costed.value.finalised, kept, salesRestated, drawnBefore };
        const now = await this.newestRevision(deliveryId);
        if (!now.ok) return now;
        if (now.value <= seen.value) break;
        if (attempt >= 3)
          return { ok: false, status: 503, error: `a newer correction to the paper of delivery ${deliveryId} landed while it was being re-costed, three times running, so its lots may carry the cost of an earlier revision. Correcting again, or verifying the delivery again, is safe.` };
      }
      out.deliveries.push(entry);
    }
    return { ok: true, value: out };
  }

  /**
   * The item a `lines[n].*` correction is about: `lines[n]` is the n-th row of
   * this paper by `line_no`, as the canonical read numbers them. Undefined (every
   * booked item) for a header path, and for a line that names no item (it is
   * priced through the delivery's sole item or a proposal, so which lot it moves
   * is not the line's to say). A failed read stops the re-cost (ADR 0020).
   */
  private async itemOfCorrectedLine(
    restaurantId: string,
    documentId: string,
    path: string,
  ): Promise<StockResult<ReadonlySet<string> | undefined>> {
    const at = splitPath(path);
    if (!at || at.line == null) return { ok: true, value: undefined };
    const read = await this.db
      .getClient()
      .from("procurement_document_lines")
      .select("line_no, inventory_id")
      .eq("restaurant_id", restaurantId)
      .eq("document_id", documentId)
      .order("line_no", { ascending: true });
    if (read.error)
      return { ok: false, status: 500, error: `the lines of the paper ${documentId} could not be read to find the corrected item: ${read.error.message}. The correction stands; nothing was revalued.` };
    const row = ((read.data ?? []) as { line_no: number | null; inventory_id: string | null }[])[at.line];
    return { ok: true, value: row?.inventory_id ? new Set([row.inventory_id]) : undefined };
  }

  /** The newest correction revision on any invoice paper of a delivery (0 when none). A failed read is not 0 (ADR 0067). */
  private async newestRevision(deliveryId: string): Promise<StockResult<number>> {
    const docs = await this.db
      .getClient()
      .from("document_deliveries")
      .select("document_id")
      .eq("delivery_id", deliveryId)
      .eq("role", "invoice");
    if (docs.error)
      return { ok: false, status: 500, error: `the papers of delivery ${deliveryId} could not be read to see whether a newer correction landed: ${docs.error.message}. The correction stands; retry is safe.` };
    const ids = [...new Set(((docs.data ?? []) as { document_id: string }[]).map((r) => r.document_id))];
    if (!ids.length) return { ok: true, value: 0 };
    const read = await this.db
      .getClient()
      .from("document_corrections")
      .select("revision")
      .in("document_id", ids)
      .order("revision", { ascending: false })
      .limit(1);
    if (read.error)
      return { ok: false, status: 500, error: `the newest correction of delivery ${deliveryId} could not be read (${read.error.message}), so no cost is posted that may be an earlier revision's. Retry is safe.` };
    const top = ((read.data ?? []) as { revision: number | string }[]).reduce((m, r) => Math.max(m, Number(r.revision) || 0), 0);
    return { ok: true, value: top };
  }

  /**
   * The credited PRICE claims on these invoices, summed per line, read a page
   * at a time (r110). A failed read is not "none" (ADR 0067): no cost is posted
   * on a paper whose credits could not be seen.
   */
  private async creditedPriceClaims(
    restaurantId: string,
    documentIds: string[],
  ): Promise<StockResult<Map<string, CreditedLine>>> {
    const out = new Map<string, CreditedLine>();
    if (!documentIds.length) return { ok: true, value: out };
    for (let from = 0; ; from += 1000) {
      const read = await this.db
        .getClient()
        .from("procurement_credits")
        .select("id, document_line_id, credited_amount, credit_document_id, currency")
        .eq("restaurant_id", restaurantId)
        .in("document_id", documentIds)
        .eq("state", "credited")
        .eq("reason", "price_variance")
        .order("id", { ascending: true })
        .range(from, from + 999);
      if (read.error)
        return { ok: false, status: 500, error: `the credits on the invoices could not be read (${read.error.message}), so no cost is posted on a paper that may have been credited. Retry is safe.` };
      const rows = (read.data ?? []) as { document_line_id: string | null; credited_amount: number | string | null; credit_document_id?: string | null; currency: string | null }[];
      for (const r of rows) {
        if (!r.document_line_id || r.credited_amount == null) continue;
        const was = out.get(r.document_line_id) ?? { amount: 0, currencies: new Set<string>(), claims: [] };
        // Cents, so two credits of 0.10 and 0.20 are 0.30 and not 0.30000000000000004.
        was.amount = Math.round(was.amount * 100 + Number(r.credited_amount) * 100) / 100;
        const money = currencyOf(r.currency);
        if (money) was.currencies.add(money);
        was.claims.push({ amount: Number(r.credited_amount), memoId: r.credit_document_id ?? null });
        out.set(r.document_line_id, was);
      }
      if (rows.length < 1000) break;
    }
    return { ok: true, value: out };
  }

  /**
   * r115 (DD-r114-35): by invoice line, what its credit memos prove about the
   * tax in the credit (`creditedTaxBasis`). Null when one of them proves
   * nothing or two disagree; no entry when no claim names a memo. A memo is
   * read as corrected, like an invoice (r109). A read that FAILED is an error,
   * never "unknown": unknown holds a cost and says the memo does not say, which
   * nobody read. A memo that is not this house's is not read, so it proves
   * nothing.
   */
  private async creditMemoBases(
    restaurantId: string,
    credited: Map<string, CreditedLine>,
  ): Promise<StockResult<Map<string, PrintedTaxBasis | null>>> {
    const out = new Map<string, PrintedTaxBasis | null>();
    const ids = [...new Set([...credited.values()].flatMap((c) => c.claims.map((x) => x.memoId)).filter((id): id is string => !!id))];
    if (!ids.length) return { ok: true, value: out };
    const failed = (message: string) =>
      ({ ok: false as const, status: 500, error: `the credit memos behind the credits on the invoices could not be read (${message}), so whether those credits include tax is not known and no cost is posted. Retry is safe.` });
    const memos: CreditMemoRow[] = [];
    for (let from = 0; ; from += 1000) {
      const read = await this.db
        .getClient()
        .from("procurement_documents")
        .select(
          "id, discount_total, freight, fuel_surcharge, split_case_fee, delivery_fee, other_charges, deposit_total, tax, total, extracted_lines:extracted->lines, tax_breakdown:extracted->taxBreakdown, einvoice:extracted->einvoice",
        )
        .eq("restaurant_id", restaurantId)
        .in("id", ids)
        .order("id", { ascending: true })
        .range(from, from + 999);
      if (read.error) return failed(read.error.message);
      const rows = (read.data ?? []) as unknown as CreditMemoRow[];
      memos.push(...rows);
      if (rows.length < 1000) break;
    }
    const lines: CreditMemoLineRow[] = [];
    for (let from = 0; ; from += 1000) {
      const read = await this.db
        .getClient()
        .from("procurement_document_lines")
        .select("id, document_id, line_no, qty, qty_bottles, unit_price, uom, pack_size, price_base_qty, price_base_uom, line_total, allowance, deposit, printed")
        .eq("restaurant_id", restaurantId)
        .in("document_id", ids)
        .order("document_id", { ascending: true })
        .order("line_no", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + 999);
      if (read.error) return failed(read.error.message);
      const rows = (read.data ?? []) as unknown as CreditMemoLineRow[];
      lines.push(...rows);
      if (rows.length < 1000) break;
    }
    const corrections = await this.correctionsOf(ids);
    if (!corrections.ok) return corrections;
    const byMemo = new Map<string, { memo: CreditMemoRow; lines: CreditMemoLineRow[] }>();
    for (const m of memos) {
      const laid = overlayCorrections(
        m as unknown as Record<string, unknown>,
        lines.filter((l) => l.document_id === m.id) as unknown as Record<string, unknown>[],
        corrections.value.get(m.id) ?? [],
      );
      byMemo.set(m.id, { memo: laid.header as unknown as CreditMemoRow, lines: laid.lines as unknown as CreditMemoLineRow[] });
    }
    for (const [lineId, c] of credited) {
      if (!c.claims.some((x) => x.memoId)) continue;
      const proven = new Set(
        c.claims.map((x) => {
          const m = x.memoId ? byMemo.get(x.memoId) : undefined;
          return m ? creditedTaxBasis(m.memo, m.lines, x.amount) : null;
        }),
      );
      out.set(lineId, proven.size === 1 ? [...proven][0] : null);
    }
    return { ok: true, value: out };
  }

  /**
   * r110 (DD-r109-29): a credited PRICE claim lowers the cost of the lots its
   * line settled, and the sales already made from them follow.
   *
   * Runs after a claim moves to `credited`. Only a `price_variance` claim moves
   * a bottle's cost: a claim for bottles short, damaged or never sent pays back
   * bottles that are not on the shelf, so what a bottle on the shelf cost is
   * unchanged. Only the claimed line's item is posted (`only`), on each VERIFIED
   * delivery the claim's paper is the invoice on, through verify's own
   * derivation (`agreedPrices` now takes the credit off the line), so a later
   * verify or correction keeps the credit instead of undoing it. The reason
   * `credit <id> of document <doc>` makes a replay post the same arguments,
   * and `finalise_delivery_cost` writes nothing for a lot already at that cost.
   */
  async recostAfterCredit(
    restaurantId: string,
    creditId: string,
    userId: string | null,
  ): Promise<StockResult<CorrectionRecost & { note?: string }>> {
    const credit = await this.db
      .getClient()
      .from("procurement_credits")
      .select("id, state, reason, document_id, document_line_id")
      .eq("restaurant_id", restaurantId)
      .eq("id", creditId)
      .maybeSingle();
    if (credit.error)
      return { ok: false, status: 500, error: `the claim ${creditId} could not be read to re-cost its lots: ${credit.error.message}. The claim stands; nothing was revalued.` };
    if (!credit.data) return { ok: false, status: 404, error: "Claim not found" };
    const c = credit.data as { state: string; reason: string; document_id: string | null; document_line_id: string | null };
    const none = (note: string) => ({ ok: true as const, value: { costField: false, deliveries: [], note } });
    if (c.state !== "credited") return none("the claim is not credited, so no cost moves");
    if (c.reason !== "price_variance")
      return none("a credit for bottles short, damaged or never sent pays back bottles that are not on the shelf, so what a bottle on the shelf cost does not change");
    if (!c.document_id || !c.document_line_id) return none("the claim names no invoice line, so which lots it lowers is not known; nothing was revalued");
    const line = await this.db
      .getClient()
      .from("procurement_document_lines")
      .select("inventory_id, line_no")
      .eq("restaurant_id", restaurantId)
      .eq("id", c.document_line_id)
      .maybeSingle();
    if (line.error)
      return { ok: false, status: 500, error: `the claimed line could not be read: ${line.error.message}. The claim stands; nothing was revalued.` };
    const claimed = line.data as { inventory_id?: string | null; line_no?: number | null } | null;
    // r112 (invoices-r112-8): a claim on a mixed case split into its goods
    // lowers the lots of every good on it, each by its part of the credit.
    const split = await this.invoiceParts(restaurantId, [c.document_id]);
    if (!split.ok)
      return { ok: false, status: 500, error: `${split.error.replace(/, so no cost was posted\. Retry is safe\.$/, "")}. The claim stands; nothing was revalued.` };
    const parts = split.value.get(`${c.document_id}:${claimed?.line_no}`) ?? [];
    const goods = parts.length
      ? [...new Set(parts.map((p) => p.inventoryId).filter((id): id is string => !!id))]
      : claimed?.inventory_id
        ? [claimed.inventory_id]
        : [];
    if (!goods.length) return none("the claimed line names no item on the shelf, so no lot's cost moves");
    const join = await this.db
      .getClient()
      .from("document_deliveries")
      .select("delivery_id, role")
      .eq("document_id", c.document_id)
      .eq("role", "invoice");
    if (join.error)
      return { ok: false, status: 500, error: `the deliveries this claim's paper prices could not be read: ${join.error.message}. The claim stands; nothing was revalued.` };
    const reason = `credit ${creditId} of document ${c.document_id}`;
    const out: CorrectionRecost = { costField: true, deliveries: [] };
    const only = new Set(goods);
    for (const deliveryId of [...new Set(((join.data ?? []) as { delivery_id: string }[]).map((r) => r.delivery_id))]) {
      const delivery = await this.deliveryFor(restaurantId, deliveryId);
      if (!delivery.ok) return delivery;
      if (delivery.value.state !== "VERIFIED") {
        out.deliveries.push({ deliveryId, recosted: [], kept: [], salesRestated: 0, drawnBefore: 0, note: `delivery ${deliveryId} is not verified yet, so its lots are still provisional; verifying it costs the credited price` });
        continue;
      }
      const booked = await this.bookedSoFar(deliveryId);
      if (!booked.ok) return booked;
      const costed = await this.finaliseAtVerified(restaurantId, deliveryId, userId, only, reason);
      if (!costed.ok) return costed;
      const kept = costed.value.stillProvisional.map((k) => ({
        inventoryId: k.inventoryId,
        reason: `${k.reason.replace(/\s*The lot stays provisional[^]*$/, "")} Its lots keep the cost they had; nothing was revalued.`,
      }));
      let salesRestated = 0;
      let drawnBefore = 0;
      for (const f of costed.value.finalised) {
        drawnBefore += Math.max(0, (booked.value.get(f.inventoryId) ?? 0) - f.bottlesMatched);
        if (!delivery.value.orderId) continue;
        const restated = await this.db.getClient().rpc("restate_sale_cost", {
          p_restaurant_id: restaurantId,
          p_inventory_id: f.inventoryId,
          p_source_order_id: delivery.value.orderId,
          p_unit_cost: f.unitCost,
          p_performed_by: userId,
        });
        if (restated.error)
          return { ok: false, status: 503, error: `the lots of item ${f.inventoryId} carry the credited cost, but the sales already made from them were not restated: ${restated.error.message}. Recording the credit again, or verifying the delivery again, is safe.` };
        salesRestated += Number((restated.data as { rows_restated?: number } | null)?.rows_restated ?? 0);
      }
      out.deliveries.push({ deliveryId, recosted: costed.value.finalised, kept, salesRestated, drawnBefore });
    }
    return { ok: true, value: out };
  }

  /** Each paper's corrections, oldest first, read a page at a time (r109). A failed read is not "none" (ADR 0067). */
  private async correctionsOf(documentIds: string[]): Promise<StockResult<Map<string, CorrectionRowLite[]>>> {
    const out = new Map<string, CorrectionRowLite[]>();
    for (let from = 0; ; from += 1000) {
      const read = await this.db
        .getClient()
        .from("document_corrections")
        .select("id, document_id, revision, kind, field_path, after")
        .in("document_id", documentIds)
        // A TOTAL order: pages cut on revision alone repeat or skip rows that
        // share a revision at a page boundary, and a paper would be costed
        // without one of its corrections.
        .order("document_id", { ascending: true })
        .order("revision", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + 999);
      if (read.error)
        return { ok: false, status: 500, error: `the corrections to the invoices could not be read (${read.error.message}), so no cost is posted on a paper that may have been corrected. Retry is safe.` };
      const rows = (read.data ?? []) as (CorrectionRowLite & { document_id: string })[];
      for (const r of rows) out.set(r.document_id, [...(out.get(r.document_id) ?? []), r]);
      if (rows.length < 1000) break;
    }
    return { ok: true, value: out };
  }

  /**
   * QA round 15 (4): a RE-VERIFY finishes a VERIFIED post that failed partway.
   * Only items with a live lot of this delivery still `provisional` are posted,
   * through the same finalise_delivery_cost, which skips a lot already final at
   * that cost (so two retries post once). A FINAL lot is never touched here: a
   * hand revaluation, or a line edited after the cost posted (ADR 0103, QA 10a
   * (6)), is repairPrintedCost's to judge, not this method's.
   */
  async finishProvisional(
    restaurantId: string,
    deliveryId: string,
    userId: string | null,
  ): Promise<StockResult<CostReceipt>> {
    const delivery = await this.deliveryFor(restaurantId, deliveryId);
    if (!delivery.ok) return delivery;
    const lots = await this.db
      .getClient()
      .from("inventory_lots")
      .select("inventory_id, cost_state, qty")
      .eq("restaurant_id", restaurantId)
      .eq("delivery_id", deliveryId)
      .eq("stock_state", "live")
      .eq("cost_state", "provisional");
    if (lots.error)
      return { ok: false, status: 500, error: `the lots of delivery ${deliveryId} could not be read: ${lots.error.message}` };
    type Lot = { inventory_id: string | null; cost_state: string; qty: number };
    const open = new Set(
      ((lots.data ?? []) as Lot[])
        .filter((l) => l.cost_state === "provisional" && Number(l.qty) > 0 && l.inventory_id)
        .map((l) => l.inventory_id as string),
    );
    if (!open.size)
      return { ok: true, value: { deliveryId, finalised: [], salesCosted: 0, stillProvisional: [] } };
    return this.finaliseAtVerified(restaurantId, deliveryId, userId, open);
  }

  /**
   * QA 9a (2): a RE-VERIFY revalues a final lot booked at its item's PRINTED
   * price (B1) or a proposal's raw price (10a (1)), when that is not the
   * per-bottle cost; a hand revaluation is left alone. A line that now refuses
   * keeps the cost and returns why. QA 10a (6): an invoice lot that no longer
   * matches its line is FLAGGED, never revalued (ADR 0103). Lines that name no
   * item are not repaired.
   */
  async repairPrintedCost(
    restaurantId: string,
    deliveryId: string,
    userId: string | null,
  ): Promise<StockResult<CostRepair>> {
    const delivery = await this.deliveryFor(restaurantId, deliveryId);
    if (!delivery.ok) return delivery;
    const lots = await this.db
      .getClient()
      .from("inventory_lots")
      .select("inventory_id, unit_cost, cost_state, cost_provenance, qty")
      .eq("delivery_id", deliveryId)
      .eq("stock_state", "live");
    if (lots.error)
      return { ok: false, status: 500, error: `the lots of delivery ${deliveryId} could not be read: ${lots.error.message}` };
    const bookedNow = await this.bookedSoFar(deliveryId);
    if (!bookedNow.ok) return bookedNow;
    const priced = await this.agreedPrices(
      restaurantId,
      deliveryId,
      bookedNow.value,
    );
    if (!priced.ok) return priced;
    const { byItem, unattached, refused, printed, held, lineOnly } = priced.value;

    type Lot = { inventory_id: string; unit_cost: number | string | null; cost_state: string; cost_provenance: string | null; qty: number };
    const live = ((lots.data ?? []) as Lot[]).filter((l) => Number(l.qty) > 0);
    // The same single-item pairing `finaliseAtVerified` makes, so a lot it
    // costed from a line that names no item is not flagged as changed.
    const sole = new Set(live.map((l) => l.inventory_id)).size === 1 && unattached.length === 1 ? unattached[0] : undefined;

    const out: CostRepair = { repaired: [], flagged: [] };
    const done = new Set<string>();
    for (const lot of live) {
      const id = lot.inventory_id;
      const booked = Number(lot.unit_cost);
      if (done.has(id) || lot.cost_state !== "final") continue;
      const price = byItem.get(id) ?? sole;
      if (price?.unitCost === booked) continue;
      const why = refused.get(id);
      if (printed.get(id)?.has(booked)) {
        done.add(id);
        if (why) {
          out.flagged.push({ inventoryId: id, kind: "refused", reason: `its lot was finalised at the printed price ${booked}, which is not known to be a cost per bottle: ${why}. It keeps that cost until someone revalues it.` });
          continue;
        }
        // QA 15 (2): when the paper's landed cost cannot be said, the line's own
        // per-bottle price still beats a final cost that is a case's price.
        const fix = price ?? lineOnly.get(id);
        if (!fix) {
          const waits = held.get(id);
          if (waits)
            out.flagged.push({ inventoryId: id, kind: "refused", reason: `its lot was finalised at the printed price ${booked}, and its cost per bottle cannot be said yet: ${waits.replace(/ The lot stays provisional.*$/, "")} It keeps that cost until someone revalues it.` });
          continue;
        }
        if (fix.unitCost === booked) continue;
        const posted = await this.post(restaurantId, deliveryId, id, fix, userId, `delivery ${deliveryId} re-verified: the printed ${booked} was booked as a bottle's cost (QA 7c B1)`);
        if (!posted.ok)
          return { ok: false, status: 503, error: `the cost of item ${id} could not be corrected: ${posted.error}. This is safe to retry.` };
        out.repaired.push(posted.value);
        continue;
      }
      if (lot.cost_provenance !== "invoice") continue;
      done.add(id);
      const now = price
        ? `its invoice now makes ${price.unitCost} a bottle`
        : why
          ? `its invoice line now refuses a cost: ${why}`
          : held.get(id)
            ? `its landed cost cannot be said now: ${held.get(id)!.replace(/ The lot stays provisional.*$/, "")}`
            : "no invoice line prices it any more";
      out.flagged.push({ inventoryId: id, kind: "line_changed", reason: `its lot was costed at ${booked} a bottle, but ${now}. The line was changed after the lot was costed, the lot was costed before the invoice's charges were shared over its bottles, or the lot was revalued by hand; it keeps ${booked} until someone revalues it.` });
    }
    return { ok: true, value: out };
  }

  /**
   * The sales of one good that sold with no cost are costed by the first
   * checked paper for it (r110 g3): the same step and the same guard as the
   * order door's verifyReceipt (ProcurementService.costUnpricedSales), for the
   * receipts page's path. House money only: a paper in another currency, or one
   * whose currency or the house's is not stated, costs nothing and says why.
   * It never un-verifies and never throws: a failure is a sentence on the item,
   * and the next checked paper for this good costs those sales (first seal wins).
   */
  private async costUnpricedSales(
    restaurantId: string,
    orderId: string | null,
    inventoryId: string,
    unitCost: number,
    userId: string | null,
  ): Promise<{ rowsCosted: number; note: string | null }> {
    if (!orderId) return { rowsCosted: 0, note: null };
    const client = this.db.getClient();
    const failed = (why: string) => ({
      rowsCosted: 0,
      note: `The sales of this good that sold with no cost were not costed: ${why}. The next checked paper for it costs them.`,
    });
    const [order, house] = await Promise.all([
      client.from("procurement_orders").select("currency").eq("id", orderId).eq("restaurant_id", restaurantId).maybeSingle(),
      client.from("restaurants").select("currency").eq("id", restaurantId).maybeSingle(),
    ]);
    if (order.error || house.error)
      return failed(`the paper's currency could not be read (${(order.error ?? house.error)?.message})`);
    const paper = String((order.data as { currency?: string | null } | null)?.currency ?? "").trim().toUpperCase();
    const home = String((house.data as { currency?: string | null } | null)?.currency ?? "").trim().toUpperCase();
    if (!paper || !home)
      return { rowsCosted: 0, note: "The paper's or the house's currency is not stated, so the sales that sold with no cost were not costed from it." };
    if (paper !== home)
      return { rowsCosted: 0, note: `A paper in ${paper} costs nothing in a ${home} house, so the sales that sold with no cost were not costed from it.` };
    const rpc = await client.rpc("cost_unpriced_sales", {
      p_restaurant_id: restaurantId,
      p_inventory_id: inventoryId,
      p_order_id: orderId,
      p_unit_cost: unitCost,
      p_performed_by: userId,
    });
    if (rpc.error) return failed(rpc.error.message);
    return { rowsCosted: Number((rpc.data as { rows_costed?: number } | null)?.rows_costed ?? 0), note: null };
  }

  /** One `finalise_delivery_cost` call, and its receipt. */
  private async post(
    restaurantId: string,
    deliveryId: string,
    inventoryId: string,
    price: AgreedPrice,
    userId: string | null,
    reason: string,
  ): Promise<StockResult<FinalisedItem>> {
    const rpc = await this.db
      .getClient()
      .rpc("finalise_delivery_cost", {
        p_delivery_id: deliveryId,
        p_inventory_id: inventoryId,
        p_unit_cost: price.unitCost,
        p_cost_provenance: price.provenance,
        p_performed_by: userId,
        p_reason: price.basis ? `${reason}; ${price.basis}` : reason,
      });
    if (rpc.error) return { ok: false, status: 503, error: rpc.error.message };
    const receipt = (rpc.data ?? {}) as Record<string, unknown>;
    const stamped = await this.stampTaxBasis(restaurantId, deliveryId, inventoryId, price);
    return {
      ok: true,
      value: {
        inventoryId,
        unitCost: price.unitCost,
        provenance: price.provenance,
        lotsMatched: Number(receipt.lots_matched ?? 0),
        lotsFinalised: Number(receipt.lots_finalised ?? 0),
        bottlesFinalised: Number(receipt.bottles_finalised ?? 0),
        bottlesMatched: Number(receipt.bottles_matched ?? 0),
        source: price.source,
        salesCosted: 0,
        salesNote: null,
        ...(price.basis ? { basis: price.basis } : {}),
        ...(price.landed ? { landed: price.landed } : {}),
        costTaxBasis: stamped.basis,
        ...(stamped.error ? { taxStampError: stamped.error } : {}),
      },
    };
  }

  /**
   * ADR 0359 C3: say on the lots what the cost just posted holds for tax.
   *
   * Only an invoice's landed cost carries a stamp: a settled proposal's price
   * was typed by a person, and nothing says whether tax is inside it. A null
   * stamp writes nothing, because the lots already read "not stated" (a new
   * cost clears the old stamp by trigger). A failed stamp does not undo the
   * cost, which is right either way; the lots read "not stated", the receipt
   * says why, and nothing claims a basis no row holds.
   */
  private async stampTaxBasis(
    restaurantId: string,
    deliveryId: string,
    inventoryId: string,
    price: AgreedPrice,
  ): Promise<{ basis: CostTaxBasis; error?: string }> {
    const basis = price.provenance === "invoice" ? (price.landed?.costTaxBasis ?? null) : null;
    if (basis == null) return { basis: null };
    const rpc = await this.db
      .getClient()
      .rpc("stamp_delivery_cost_tax_basis", {
        p_restaurant_id: restaurantId,
        p_delivery_id: deliveryId,
        p_inventory_id: inventoryId,
        p_unit_cost: price.unitCost,
        p_cost_tax_basis: basis,
      });
    if (rpc.error)
      return {
        basis: null,
        error: `the cost posted, but what it holds for tax (${basis === "net" ? "before tax" : "with tax"}) could not be written on its lots, so they read "not stated": ${rpc.error.message}`,
      };
    return { basis };
  }

  // -------------------------------------------------------------------------
  // Reversal
  // -------------------------------------------------------------------------

  /**
   * Give back what the door booked (D1's exits: REJECTED, CANCELLED).
   *
   * A reversal is a MOVEMENT, not a deletion: the ledger keeps the arrival and
   * the return, because "these bottles were here for six hours" is true and a
   * deleted row says it never happened. Keyed per item so a partial retry
   * converges.
   */
  async reverse(
    restaurantId: string,
    deliveryId: string,
    userId: string | null,
    why: string,
  ): Promise<StockResult<{ deliveryId: string; bottlesReturned: number }>> {
    const delivery = await this.deliveryFor(restaurantId, deliveryId);
    if (!delivery.ok) return delivery;

    const booked = await this.bookedSoFar(deliveryId);
    if (!booked.ok) return booked;

    let bottlesReturned = 0;
    for (const [inventoryId, qty] of booked.value.entries()) {
      if (qty <= 0) continue;
      const moved = await this.move({
        restaurantId,
        inventoryId,
        delta: -qty,
        deliveryId,
        orderId: delivery.value.orderId,
        userId,
        transactionType: "adjustment",
        reason: `delivery ${deliveryId} reversed: ${why}`,
        idempotencyKey: `delivery-reversal:${deliveryId}:${inventoryId}`,
      });
      if (!moved.ok) return moved;
      bottlesReturned += qty;
    }
    return { ok: true, value: { deliveryId, bottlesReturned } };
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /**
   * THE ONLY PLACE THIS SERVICE MOVES STOCK.
   *
   * Every receiving movement goes through `apply_stock_movement` — never a
   * direct write to a lot or to `restaurant_inventory.stock_live`, which is a
   * projection (`scripts/check_no_direct_stock_writes.sh`). The reference pair
   * is what tells the function this movement belongs to a delivery, which is
   * what makes the lot provisional and stamps both rows with the delivery id.
   */
  private async move(input: {
    restaurantId: string;
    inventoryId: string;
    delta: number;
    deliveryId: string;
    orderId: string | null;
    userId: string | null;
    transactionType: string;
    reason: string;
    idempotencyKey: string;
  }): Promise<StockResult<string | null>> {
    const rpc = await this.db.getClient().rpc("apply_stock_movement", {
      p_inventory_id: input.inventoryId,
      p_stock_state: "live",
      p_delta: input.delta,
      p_transaction_type: input.transactionType,
      // 'order' is the enum member that means "sourced from a procurement
      // order"; 'receiving' is not one and casting it raises (ADR 0078 D3).
      p_source: "order",
      p_performed_by: input.userId,
      p_reason: input.reason,
      // NO PRICE AT THE DOOR (A6). Absent, not zero.
      p_order_id: input.orderId,
      p_idempotency_key: input.idempotencyKey,
      p_reference_type: "delivery",
      p_reference_id: input.deliveryId,
      // ADR 0141 — WHICH HOUSE this delivery is being booked for.
      //
      // The lines come from `procurement_document_lines` read with
      // `.eq("restaurant_id", restaurantId)`, so the LINE belongs to this
      // restaurant. `procurement_document_lines.inventory_id` is a plain FK to
      // `restaurant_inventory` with no tenant constraint on it, so a line of
      // ours may name an item that is not — and before this argument existed,
      // booking such a line moved the other house's shelf.
      p_restaurant_id: input.restaurantId,
    });
    if (rpc.error) {
      this.logger.error(
        `delivery ${input.deliveryId} stock movement failed for item ${input.inventoryId}: ${rpc.error.message}`,
      );
      return {
        ok: false,
        status: 503,
        error: `The count is recorded but the shelf could not be moved (${rpc.error.message}). Nothing was lost and nothing was half-booked: every movement is keyed on (delivery, document, line), so retrying books exactly what is missing.`,
      };
    }
    return { ok: true, value: (rpc.data as string | null) ?? null };
  }

  /**
   * HAS THE DELIVERY MODEL ALREADY BOOKED THIS ORDER'S STOCK? (A5)
   *
   * This is the whole of the consolidation guarantee. `recordDoorReceipt` and
   * `markDelivered` still exist — the web door outbox, the orders screen and
   * the mobile app all call them, and retiring the endpoints is a client
   * change, not a service one. What they no longer are is a SECOND WRITER: both
   * ask this question first, and a `true` means the bottles are already on the
   * shelf under the delivery's own keys, so booking them again would double the
   * count. They then record their event and say, in the response, that the
   * delivery owns the stock.
   *
   * A FAILED READ IS NOT A `false` (ADR 0067). It comes back as an error, and
   * the callers refuse to book on it — "I could not tell" must never resolve to
   * "go ahead and book", which is how a delivery gets counted twice.
   */
  async deliveryAlreadyBookedForOrder(
    orderId: string,
  ): Promise<StockResult<{ booked: boolean; deliveryIds: string[] }>> {
    return deliveryHasBookedOrder(this.db.getClient(), orderId);
  }

  /** Bottles this delivery has already put on each shelf, by item. */
  /**
   * Each named item's own unit (`restaurant_inventory.uom`, ADR 0070), this
   * house only. A failed read is never "no unit": it stops the caller (ADR 0067).
   */
  private async itemUnits(
    restaurantId: string,
    ids: Array<string | null | undefined>,
  ): Promise<StockResult<Map<string, string | null>>> {
    const wanted = [...new Set(ids.filter((x): x is string => !!x))];
    const out = new Map<string, string | null>();
    for (let i = 0; i < wanted.length; i += 100) {
      const read = await this.db
        .getClient()
        .from("restaurant_inventory")
        .select("id, uom")
        .eq("restaurant_id", restaurantId)
        .in("id", wanted.slice(i, i + 100));
      if (read.error)
        return {
          ok: false,
          status: 500,
          error: `the units the items on this paper are kept in could not be read (${read.error.message}), so nothing was booked or costed. Retry is safe.`,
        };
      for (const r of (read.data ?? []) as Array<{ id: string; uom: string | null }>) out.set(r.id, r.uom);
    }
    return { ok: true, value: out };
  }

  private async bookedSoFar(
    deliveryId: string,
  ): Promise<StockResult<Map<string, number>>> {
    const read = await this.db
      .getClient()
      .from("inventory_transactions")
      .select("inventory_id, quantity_change")
      .eq("delivery_id", deliveryId);
    if (read.error)
      return {
        ok: false,
        status: 500,
        error: `what delivery ${deliveryId} has already booked could not be read (${read.error.message}). Nothing was written — booking on top of an unknown total is how a delivery gets counted twice.`,
      };
    const totals = new Map<string, number>();
    for (const row of (read.data ?? []) as unknown as {
      inventory_id: string | null;
      quantity_change: number | string | null;
    }[]) {
      if (!row.inventory_id) continue;
      totals.set(
        row.inventory_id,
        (totals.get(row.inventory_id) ?? 0) + Number(row.quantity_change ?? 0),
      );
    }
    return { ok: true, value: totals };
  }

  /**
   * Per item, what an order's LEGACY door booked: its live movements that carry
   * the order and no delivery (`door-receipt:` events, `order-delivered:`). Read
   * a page at a time, so an order past the 1,000-row cap is read whole. A failed
   * read is not "nothing" (ADR 0067): the caller books nothing on it.
   */
  private async bookedAtTheOrdersDoor(
    restaurantId: string,
    orderId: string,
  ): Promise<StockResult<Map<string, number>>> {
    const totals = new Map<string, number>();
    const page = 1000;
    for (let from = 0; ; from += page) {
      const read = await this.db
        .getClient()
        .from("inventory_transactions")
        .select("id, inventory_id, quantity_change, delivery_id")
        .eq("restaurant_id", restaurantId)
        .eq("order_id", orderId)
        .eq("stock_type", "live")
        .is("delivery_id", null)
        .order("id", { ascending: true })
        .range(from, from + page - 1);
      if (read.error)
        return {
          ok: false,
          status: 503,
          error: `what order ${orderId}'s own door already booked could not be read (${read.error.message}), so nothing was booked. Booking without this answer is how one truck lands on the shelf twice.`,
        };
      const rows = (read.data ?? []) as { inventory_id: string | null; quantity_change: number | string | null; delivery_id?: string | null }[];
      for (const r of rows) {
        if (!r.inventory_id || r.delivery_id) continue;
        totals.set(r.inventory_id, (totals.get(r.inventory_id) ?? 0) + Number(r.quantity_change ?? 0));
      }
      if (rows.length < page) break;
    }
    return { ok: true, value: totals };
  }

  /**
   * What this paper's deliveries could not cost, said back to the receipts page
   * (r107, DD-r106-23). `agreedPrices` has always decided which items hold
   * their landed cost; the page never saw the answer, so a paper whose lots
   * stayed provisional read as an ordinary paper. House-scoped: a document that
   * is not this house's is a 404 (the same answer as one that does not exist),
   * and an unreadable step is a 500 in words, never an empty list.
   */
  async heldCostsOfDocument(
    restaurantId: string,
    documentId: string,
  ): Promise<
    StockResult<{
      taxBasisKnown: boolean;
      held: {
        inventoryId: string;
        deliveryIds: string[];
        why: string;
        /** The hold's own cause (r108 #2202): tax_basis, currency, lines or other. */
        cause: HeldCause;
      }[];
    }>
  > {
    const doc = await this.db
      .getClient()
      .from("procurement_documents")
      .select("id")
      .eq("restaurant_id", restaurantId)
      .eq("id", documentId)
      .maybeSingle();
    if (doc.error)
      return { ok: false, status: 500, error: `the document could not be read: ${doc.error.message}` };
    if (!doc.data) return { ok: false, status: 404, error: "Document not found" };

    const house = await this.db
      .getClient()
      .from("restaurants")
      .select("tax_basis, reclaims_input_tax")
      .eq("id", restaurantId)
      .maybeSingle();
    if (house.error)
      return {
        ok: false,
        status: 500,
        error: `whether this house has said how it treats tax could not be read: ${house.error.message}`,
      };
    const taxBasisKnown =
      houseReclaims(houseTaxForLotCost((house.data ?? null) as HouseTaxRow | null)).reclaims !== null;

    // Which items are on THIS paper. A delivery carries every paper attached to
    // it, so a hold read off the delivery is not yet this paper's.
    const own = await this.db
      .getClient()
      .from("procurement_document_lines")
      .select("document_id, inventory_id")
      .eq("restaurant_id", restaurantId)
      .eq("document_id", documentId);
    if (own.error)
      return {
        ok: false,
        status: 500,
        error: `the lines of this document could not be read: ${own.error.message}`,
      };
    const onPaper = new Set(
      ((own.data ?? []) as unknown as { document_id: string; inventory_id: string | null }[])
        .filter((r) => r.document_id === documentId && r.inventory_id)
        .map((r) => r.inventory_id as string),
    );

    const joins = await this.db
      .getClient()
      .from("document_deliveries")
      .select("delivery_id")
      .eq("document_id", documentId);
    if (joins.error)
      return {
        ok: false,
        status: 500,
        error: `the deliveries of this document could not be read: ${joins.error.message}`,
      };
    const deliveryIds = [
      ...new Set(((joins.data ?? []) as unknown as { delivery_id: string }[]).map((r) => r.delivery_id)),
    ];
    // One entry per item on THIS paper (r107 #2424): a sibling invoice's hold is
    // not this paper's, and one item held on two deliveries counts once. The
    // cause is the landed-cost read's own (r108 #2202).
    const byItem = new Map<string, { inventoryId: string; deliveryIds: string[]; why: string; cause: HeldCause }>();
    for (const deliveryId of deliveryIds) {
      const delivery = await this.deliveryFor(restaurantId, deliveryId);
      if (!delivery.ok) return delivery;
      const booked = await this.bookedSoFar(deliveryId);
      if (!booked.ok) return booked;
      const priced = await this.agreedPrices(restaurantId, deliveryId, booked.value);
      if (!priced.ok) return priced;
      for (const [inventoryId, why] of priced.value.held) {
        if (!onPaper.has(inventoryId)) continue;
        const cause: HeldCause = priced.value.heldCause.get(inventoryId) ?? "other";
        const seen = byItem.get(inventoryId);
        if (seen) {
          if (!seen.deliveryIds.includes(deliveryId)) seen.deliveryIds.push(deliveryId);
          // Two deliveries holding one item for different reasons: no single
          // cause is true, so the page speaks the first hold's own words.
          if (seen.cause !== cause) seen.cause = "other";
        } else byItem.set(inventoryId, { inventoryId, deliveryIds: [deliveryId], why, cause });
      }
    }
    return { ok: true, value: { taxBasisKnown, held: [...byItem.values()] } };
  }

  /**
   * r113 (DD-r111-34): the price each good on THIS paper would be sealed at,
   * per delivery, worked by verify's own `agreedPrices` and `pickPrice`, so a
   * preview of what the seal moves uses the very figure the seal posts.
   * Writes nothing. A good the seal would leave provisional is in `held` with
   * verify's own sentence; a delivery with nothing counted at the door adds
   * nothing (the seal has no lot to re-cost). House-scoped like
   * `heldCostsOfDocument`: another house's paper is a 404.
   */
  async sealPricesOfDocument(
    restaurantId: string,
    documentId: string,
  ): Promise<
    StockResult<{
      prices: { inventoryId: string; deliveryId: string; unitCost: number; provenance: "invoice" | "manual" }[];
      held: { inventoryId: string; why: string }[];
      deliveryIds: string[];
    }>
  > {
    const client = this.db.getClient();
    const doc = await client
      .from("procurement_documents")
      .select("id")
      .eq("restaurant_id", restaurantId)
      .eq("id", documentId)
      .maybeSingle();
    if (doc.error) return { ok: false, status: 500, error: `the document could not be read: ${doc.error.message}` };
    if (!doc.data) return { ok: false, status: 404, error: "Document not found" };
    const own = await client
      .from("procurement_document_lines")
      .select("document_id, inventory_id")
      .eq("restaurant_id", restaurantId)
      .eq("document_id", documentId);
    if (own.error)
      return { ok: false, status: 500, error: `the lines of this document could not be read: ${own.error.message}` };
    const onPaper = new Set(
      ((own.data ?? []) as unknown as { document_id: string; inventory_id: string | null }[])
        .filter((r) => r.document_id === documentId && r.inventory_id)
        .map((r) => r.inventory_id as string),
    );
    const joins = await client.from("document_deliveries").select("delivery_id").eq("document_id", documentId);
    if (joins.error)
      return { ok: false, status: 500, error: `the deliveries of this document could not be read: ${joins.error.message}` };
    const deliveryIds = [
      ...new Set(((joins.data ?? []) as unknown as { delivery_id: string }[]).map((r) => r.delivery_id)),
    ];
    const prices: { inventoryId: string; deliveryId: string; unitCost: number; provenance: "invoice" | "manual" }[] = [];
    const held = new Map<string, string>();
    for (const deliveryId of deliveryIds) {
      const delivery = await this.deliveryFor(restaurantId, deliveryId);
      if (!delivery.ok) return delivery;
      const booked = await this.bookedSoFar(deliveryId);
      if (!booked.ok) return booked;
      const items = [...booked.value.entries()].filter(([, qty]) => qty !== 0);
      if (!items.length) continue;
      const priced = await this.agreedPrices(restaurantId, deliveryId, booked.value);
      if (!priced.ok) return priced;
      for (const [inventoryId] of items) {
        if (!onPaper.has(inventoryId)) continue;
        const price = pickPrice(inventoryId, items.length, priced.value);
        if (price) prices.push({ inventoryId, deliveryId, unitCost: price.unitCost, provenance: price.provenance });
        else if (!held.has(inventoryId))
          held.set(
            inventoryId,
            priced.value.held.get(inventoryId) ??
              "no agreed price reaches this item, so sealing leaves its lot provisional and its cost where it is.",
          );
      }
    }
    return {
      ok: true,
      value: { prices, held: [...held].map(([inventoryId, why]) => ({ inventoryId, why })), deliveryIds },
    };
  }

  private async deliveryFor(
    restaurantId: string,
    deliveryId: string,
  ): Promise<
    StockResult<{ state: string; orderId: string | null; orderInventoryId: string | null }>
  > {
    const read = await this.db
      .getClient()
      .from("deliveries")
      .select("id, state, order_id")
      .eq("restaurant_id", restaurantId)
      .eq("id", deliveryId)
      .maybeSingle();
    if (read.error)
      return {
        ok: false,
        status: 500,
        error: `delivery ${deliveryId} could not be read: ${read.error.message}`,
      };
    if (!read.data) return { ok: false, status: 404, error: "Delivery not found" };
    const row = read.data as unknown as { state: string; order_id: string | null };

    let orderInventoryId: string | null = null;
    if (row.order_id) {
      const order = await this.db
        .getClient()
        .from("procurement_orders")
        .select("inventory_id")
        .eq("restaurant_id", restaurantId)
        .eq("id", row.order_id)
        .maybeSingle();
      if (order.error)
        return {
          ok: false,
          status: 500,
          error: `the order behind delivery ${deliveryId} could not be read: ${order.error.message}`,
        };
      orderInventoryId =
        (order.data as unknown as { inventory_id: string | null } | null)
          ?.inventory_id ?? null;
    }
    return {
      ok: true,
      value: { state: row.state, orderId: row.order_id, orderInventoryId },
    };
  }

  /**
   * The prices the two sides ended up agreeing, by item.
   *
   * An ACCEPTED proposal beats the invoice line it is about: that is what
   * agreement means. `unattached` holds settled prices that name no item, kept
   * separately so the single-item case above can use one without any
   * matching-by-description creeping in (`landDelivery` pairs invoice lines).
   */
  private async agreedPrices(
    restaurantId: string,
    deliveryId: string,
    booked: Map<string, number>,
    /** Cost the paper as it stood before this revision of this document (r100: what a correction moved). */
    before?: { documentId: string; revision: number },
    /** A what-if only: cost under this tax answer instead of the house's own. */
    houseTaxOverride?: HouseTax,
  ): Promise<
    StockResult<{
      byItem: Map<string, AgreedPrice>;
      unattached: AgreedPrice[];
      refused: Map<string, string>;
      /** Items whose landed cost cannot be said, each with the sentence. */
      held: Map<string, string>;
      /** Why each held item is held; an item with no entry is `other`. */
      heldCause: Map<string, HeldCause>;
      /** Refusals of accepted proposals that name no item (QA 12b D1). */
      unattachedRefused: string[];
      /** Each held item's own per-bottle line price: a re-verify's repair only. */
      lineOnly: Map<string, AgreedPrice>;
      papers: PaperNote[];
      /** Each item's printed prices that are NOT its per-bottle cost (QA 9a). */
      printed: Map<string, Set<number>>;
    }>
  > {
    const join = await this.db
      .getClient()
      .from("document_deliveries")
      .select("document_id, role")
      .eq("delivery_id", deliveryId);
    if (join.error)
      return {
        ok: false,
        status: 500,
        error: `the documents on delivery ${deliveryId} could not be read: ${join.error.message}`,
      };
    const attached = (join.data ?? []) as unknown as {
      document_id: string;
      role: string;
    }[];
    // Prices come from the INVOICE — that is what an invoice is for.
    const invoiceIds = attached
      .filter((r) => r.role === "invoice")
      .map((r) => r.document_id);
    /**
     * BUT A PROPOSAL IS KEYED TO WHATEVER DOCUMENT THE DIFFERENCE LIVES ON, AND
     * THAT IS USUALLY THE DOOR COUNT (measured live 2026-09-06).
     *
     * `recordedDifferences` keys a difference by the document the comparison
     * found it on, so the accepted proposal that settles a price is keyed to the
     * door count — the one document that actually carries `inventory_id`. Looking
     * the proposal's line up only among invoice lines therefore found nothing,
     * the settled price fell through to `unattached`, and a delivery whose price
     * WAS agreed came back "no agreed price reaches this item". The agreement
     * existed; the lookup could not see it.
     */
    const allIds = [...new Set(attached.map((r) => r.document_id))];

    const byItem = new Map<string, AgreedPrice>();
    const unattached: AgreedPrice[] = [];
    const printed = new Map<string, Set<number>>();
    const fed: PaperLine[] = [];
    const unattachedRefused: string[] = [];
    // Each item's own per-bottle line price, used only to repair a printed
    // price on a lot already final when its landed cost is held (QA 15 (2)).
    const lineOnly = new Map<string, AgreedPrice>();
    const lineClash = new Set<string>();

    // Each invoice's money columns: its charges and discount are shared over
    // its lines (F3), so a paper that cannot be read is not read as "none".
    let papers: PaperHeaderRow[] = [];
    let corrections = new Map<string, CorrectionRowLite[]>();
    if (invoiceIds.length) {
      const heads = await this.db
        .getClient()
        .from("procurement_documents")
        .select(
          "id, doc_number, currency, subtotal, discount_total, freight, fuel_surcharge, split_case_fee, delivery_fee, other_charges, deposit_total, tax, total, charge_share_rule, extracted_lines:extracted->lines, tax_breakdown:extracted->taxBreakdown, einvoice:extracted->einvoice",
        )
        .eq("restaurant_id", restaurantId)
        .in("id", invoiceIds);
      if (heads.error)
        return {
          ok: false,
          status: 500,
          error: `the invoices on delivery ${deliveryId} could not be read for their charges and discount: ${heads.error.message}`,
        };
      papers = (heads.data ?? []) as unknown as PaperHeaderRow[];
      // r109 (DD-r108-20): a paper is costed as corrected, never as first read.
      const read = await this.correctionsOf(invoiceIds);
      if (!read.ok) return read;
      corrections = read.value;
      if (before) {
        const kept = (corrections.get(before.documentId) ?? []).filter((c) => c.revision < before.revision);
        corrections = new Map(corrections).set(before.documentId, kept);
      }
      papers = papers.map((h) => overlayCorrections(h as unknown as Record<string, unknown>, [], corrections.get(h.id) ?? []).header as unknown as PaperHeaderRow);
    }
    // QA 15 (5): an unreadable house is not "no currency named". ADR 0359
    // C2: nor is it "has not said whether it reclaims tax" — the same read
    // carries both, and a failure refuses both.
    let houseCurrency: string | null = null;
    let houseTax: HouseTax = houseTaxForLotCost();
    if (papers.length) {
      const house = await this.db
        .getClient()
        .from("restaurants")
        .select("currency, tax_basis, reclaims_input_tax")
        .eq("id", restaurantId)
        .maybeSingle();
      if (house.error)
        return {
          ok: false,
          status: 500,
          error: `the currency this house keeps its costs in could not be read: ${house.error.message}. Whether the house reclaims the tax it pays is in the same read, so no cost is posted on a guess about either.`,
        };
      const row = (house.data ?? null) as ({ currency?: string | null } & HouseTaxRow) | null;
      houseCurrency = row?.currency ?? null;
      houseTax = houseTaxForLotCost(row);
    }
    if (houseTaxOverride) houseTax = houseTaxOverride;
    const moneyOfPaper = new Map(papers.map((r) => [r.id, notHouseMoney(r.currency, houseCurrency)]));

    const creditHeld = new Map<string, string>();
    const lineByKey = new Map<string, LineRow>();
    const splitKeys = new Set<string>();
    const splitHeld = new Set<string>();
    const invoiceLines: LineRow[] = [];
    const invoiceSet = new Set(invoiceIds);
    if (allIds.length) {
      const read = await this.db
        .getClient()
        .from("procurement_document_lines")
        .select(
          "id, document_id, line_no, inventory_id, qty, qty_bottles, free_goods_qty, unit_price, uom, pack_size, price_base_qty, price_base_uom, line_total, allowance, deposit, printed, description, vendor_sku, format_ml",
        )
        .eq("restaurant_id", restaurantId)
        .in("document_id", allIds)
        .order("document_id")
        .order("line_no");
      if (read.error)
        return {
          ok: false,
          status: 500,
          error: `the lines of the documents on delivery ${deliveryId} could not be read: ${read.error.message}`,
        };
      // r109: the paper as corrected, then R4: a line stored as `each` whose
      // paper printed a weight or volume counts in it.
      // r110 (D-r110-8b): a corrected line kind comes back on its paper's
      // extracted_lines, the only place costing reads it.
      const laid = overlaid((read.data ?? []) as unknown as LineRow[], corrections, papers);
      papers = laid.papers;
      const rows = laid.rows.map(withStatedUnit);
      // r110 (DD-r109-29): a credited PRICE claim lowers its line's cost.
      const foreignCredit = new Map<string, string>();
      const credited = await this.creditedPriceClaims(restaurantId, invoiceIds);
      if (!credited.ok) return credited;
      // r115: the memo's own tax basis, read only where it can move a cost: a
      // house that charges no VAT, or has not answered, is costed without it.
      const asks = houseTax.tax_basis !== "not_vat_charging" && houseReclaims(houseTax).reclaims != null;
      const memoBases = asks ? await this.creditMemoBases(restaurantId, credited.value) : null;
      if (memoBases && !memoBases.ok) return memoBases;
      const paperMoney = new Map(papers.map((h) => [h.id, currencyOf(h.currency)]));
      for (const line of rows) {
        const c = line.id ? credited.value.get(line.id) : undefined;
        if (!c) continue;
        const money = paperMoney.get(line.document_id) ?? null;
        if (c.currencies.size !== 1 || !money || !c.currencies.has(money)) {
          // A credit in another money (or none) is not subtracted unconverted.
          const why = `a credit of ${c.amount} on line ${line.line_no} is not in the invoice's money (${[...c.currencies].join(", ") || "none named"} against ${money ?? "none named"}), so it is not taken off its cost. The lot stays provisional.`;
          if (line.inventory_id) creditHeld.set(line.inventory_id, why);
          // r112: on a split line it is every good's credit (held below).
          foreignCredit.set(`${line.document_id}:${line.line_no}`, why);
          continue;
        }
        line.credit = c.amount;
        const basis = line.id ? memoBases?.value.get(line.id) : undefined;
        if (basis !== undefined) line.credit_tax_basis = basis;
      }
      // r112 (invoices-r112-8): a MIXED CASE SPLIT INTO ITS GOODS is costed as
      // the lines of its goods, after its credit is known, so the credit, the
      // allowance, the deposit and the paper's charges reach each good by its
      // part. A split that no longer fits its line holds its goods by name.
      const split = await this.invoiceParts(restaurantId, invoiceIds);
      if (!split.ok) return split;
      const priced: LineRow[] = [];
      for (const line of rows) {
        const parts = invoiceSet.has(line.document_id) ? split.value.get(`${line.document_id}:${line.line_no}`) : undefined;
        if (!parts?.length) {
          priced.push(line);
          continue;
        }
        splitKeys.add(`${line.document_id}:${line.line_no}`);
        const foreign = foreignCredit.get(`${line.document_id}:${line.line_no}`);
        if (foreign) for (const p of parts) if (p.inventoryId) creditHeld.set(p.inventoryId, foreign);
        const laid = partRows(line, parts);
        if (laid.ok) {
          priced.push(...laid.rows);
          continue;
        }
        // The line stays on its paper as printed, so the paper's charges are
        // still shared over the same value; none of its goods is costed from it.
        priced.push(line);
        for (const id of [line.inventory_id, ...parts.map((p) => p.inventoryId)])
          if (id) {
            creditHeld.set(id, `${laid.reason}. The lot stays provisional.`);
            splitHeld.add(id);
          }
      }
      rows.splice(0, rows.length, ...priced);
      // R8: a weighed line is costed per one of its ITEM's unit.
      const units = await this.itemUnits(restaurantId, rows.map((l) => l.inventory_id));
      if (!units.ok) return units;
      for (const line of rows) {
        line.item_uom = line.inventory_id ? (units.value.get(line.inventory_id) ?? null) : null;
        lineByKey.set(`${line.document_id}:${line.line_no}`, line);
        // Only an INVOICE line is a price the vendor is asking for. A door
        // count carries no money at all (ADR 0104 D11), so it is indexed for
        // the proposal lookup and never read as a price.
        if (!invoiceSet.has(line.document_id)) continue;
        invoiceLines.push(line);
        // QA 7c B1: `unit_price` is as PRINTED, per its price base.
        const cost = perBottleOfLine(line);
        const id = line.inventory_id;
        // A printed price that IS the per-bottle cost was never a wrong unit.
        if (
          id &&
          "printed" in cost &&
          cost.printed != null &&
          !(cost.ok && cost.unitCost === cost.printed)
        )
          printed.set(id, (printed.get(id) ?? new Set<number>()).add(cost.printed).add(toCentsAsBooked(cost.printed)));
        if (id && cost.ok) {
          const prior = lineOnly.get(id);
          if (prior && prior.unitCost !== cost.unitCost) lineClash.add(id);
          else lineOnly.set(id, { unitCost: cost.unitCost, provenance: "invoice", source: "invoice_line", basis: cost.basis });
        } else if (id && !cost.ok && cost.kind === "refused") lineClash.add(id);
        // Every line goes to its paper, priced or not (a refusal holds).
        fed.push({ row: inItemUnits(line), cost });
      }
    }

    const landed = landDelivery({ papers, lines: fed, booked, houseCurrency, houseTax });
    const refused = landed.refused;
    const held = landed.held;
    const heldCause = landed.heldCause;
    for (const [id, why] of creditHeld) {
      landed.byItem.delete(id);
      held.set(id, why);
    }
    // A split that no longer fits its line prices none of its goods, not even
    // as the line's price without the paper's charges.
    for (const id of splitHeld) lineOnly.delete(id);
    for (const [id, p] of [...lineOnly]) {
      const why = held.get(id);
      // A line price in another currency is no stand-in either (QA 15 (5)).
      if (!why || lineClash.has(id) || refused.has(id) || landed.foreign.has(id)) lineOnly.delete(id);
      else
        p.basis = `${p.basis}. The invoice's charges and discount are not in this cost, because its landed cost cannot be said: ${why.replace(/ The lot stays provisional.*$/, "")}`;
    }
    for (const [id, p] of landed.byItem)
      byItem.set(id, { ...p, provenance: "invoice", source: "invoice_line" });
    // Before the proposals: a price both sides settled still wins.
    for (const id of refused.keys()) byItem.delete(id);

    const props = await this.db
      .getClient()
      .from("delivery_proposals")
      .select("document_id, line_no, unit_price_proposed, status")
      .eq("delivery_id", deliveryId)
      .eq("status", "accepted");
    if (props.error)
      return {
        ok: false,
        status: 500,
        error: `the accepted proposals on delivery ${deliveryId} could not be read: ${props.error.message}`,
      };
    for (const p of (props.data ?? []) as unknown as {
      document_id: string | null;
      line_no: number | null;
      unit_price_proposed: number | string | null;
    }[]) {
      if (p.unit_price_proposed == null) continue;
      const key = `${p.document_id}:${p.line_no}`;
      // A price agreed on a whole mixed-case line is a price for none of its
      // goods alone; its parts are priced above (r111 g5).
      if (splitKeys.has(key)) continue;
      const keyed = lineByKey.get(key);
      const id = keyed?.inventory_id ?? landed.paired.get(key) ?? null;
      const said = Number(p.unit_price_proposed);
      // QA 10a (1): a settled price is a counter to its line's printed price,
      // so it is in that line's price base. QA 12b D1: a door count prints no
      // price, so a proposal keyed to it is read in the base of the item's
      // invoice line (or the delivery's only invoice line); none, or several
      // that disagree, and it is refused. A proposal on no line has no unit.
      const line = keyed && !invoiceSet.has(keyed.document_id) ? baseLine(invoiceLines, id) : keyed;
      const cost = line
        ? proposalPerBottle(p.unit_price_proposed, readableLine(line), { uom: line.item_uom })
        : !(said > 0)
          ? ({ ok: false, kind: "no_price" } as const)
          : ({
              ok: false,
              kind: "refused",
              reason: keyed
                ? `an accepted proposal settles a price of ${said} on the door count, which prints no price, and no single invoice line of this item says what unit that price is for`
                : `an accepted proposal settles a price of ${said} but names no invoice line, so what unit that price is for is not known`,
            } as const);
      if (id && "printed" in cost && cost.printed != null)
        printed.set(id, (printed.get(id) ?? new Set<number>()).add(cost.printed).add(toCentsAsBooked(cost.printed)));
      // QA 15 (5): a settled price is in its line's money.
      const foreignWhy = line ? moneyOfPaper.get(line.document_id) : undefined;
      if (foreignWhy && said > 0) {
        const reason = `the accepted proposal's price ${said} is on an invoice not in this house's money: ${foreignWhy}`;
        if (!id) unattachedRefused.push(reason);
        else {
          byItem.delete(id);
          lineOnly.delete(id);
          held.set(id, `${reason}. The lot stays provisional.`);
          heldCause.set(id, "currency");
        }
        continue;
      }
      if (!cost.ok) {
        if (cost.kind !== "refused") continue;
        const reason = line
          ? `the accepted proposal's price ${said} is read in its invoice line's unit, and ${cost.reason}`
          : cost.reason;
        if (!id) unattachedRefused.push(reason);
        else {
          byItem.delete(id);
          lineOnly.delete(id);
          refused.set(id, reason);
          held.set(id, `the invoice prices this item, but not per bottle: ${reason}. The lot stays provisional.`);
          heldCause.set(id, "lines");
        }
        continue;
      }
      // A settled price is one a person put their name to, so its provenance is
      // `manual` — calling it `invoice` would claim a document said it. It
      // carries no share of the invoice's charges or discount.
      const agreed: AgreedPrice = {
        unitCost: cost.unitCost,
        provenance: "manual",
        source: "accepted_proposal",
        basis: `accepted proposal: ${cost.basis.replace(/^invoice price/, "price")}; a settled price carries no share of the invoice's charges or discount`,
      };
      if (id) {
        byItem.set(id, agreed);
        refused.delete(id);
        held.delete(id);
        heldCause.delete(id);
        lineOnly.delete(id);
      } else unattached.push(agreed);
    }

    return {
      ok: true,
      value: {
        byItem,
        unattached,
        refused,
        unattachedRefused,
        held,
        heldCause,
        lineOnly,
        papers: landed.papers,
        printed,
      },
    };
  }
  /**
   * The split invoice lines of a delivery, by `document:line`, each part with
   * the good it lands on (r111 invoices-r111-g5). A part that names only an
   * order line lands on that order line's good. House-scoped on both reads and
   * read a page at a time (r112: one paper may split past 1000 parts). A failed
   * read is a 500, never "no splits" (ADR 0067), since reading it as none would
   * price a mixed case as one good.
   */
  private async invoiceParts(restaurantId: string, invoiceIds: string[]): Promise<StockResult<Map<string, StoredPart[]>>> {
    const out = new Map<string, StoredPart[]>();
    if (!invoiceIds.length) return { ok: true, value: out };
    type PartRow = {
      document_id: string;
      line_no: number;
      part_no: number;
      inventory_id: string | null;
      order_line_id: string | null;
      qty_bottles: number | string;
      amount: number | string | null;
    };
    const rows: PartRow[] = [];
    for (let from = 0; ; from += 1000) {
      const read = await this.db
        .getClient()
        .from("procurement_line_parts")
        .select("document_id, line_no, part_no, inventory_id, order_line_id, qty_bottles, amount")
        .eq("restaurant_id", restaurantId)
        .in("document_id", invoiceIds)
        .order("document_id", { ascending: true })
        .order("line_no", { ascending: true })
        .order("part_no", { ascending: true })
        .range(from, from + 999);
      if (read.error)
        return {
          ok: false,
          status: 500,
          error: `the split lines of this delivery's invoice could not be read (${read.error.message}), so no cost was posted. Retry is safe.`,
        };
      const page = (read.data ?? []) as unknown as PartRow[];
      rows.push(...page);
      if (page.length < 1000) break;
    }
    const needGood = [...new Set(rows.filter((r) => !r.inventory_id && r.order_line_id).map((r) => r.order_line_id as string))];
    const goodOf = new Map<string, string | null>();
    for (let at = 0; at < needGood.length; at += 500) {
      const items = await this.db
        .getClient()
        .from("procurement_order_items")
        .select("id, inventory_id")
        .eq("restaurant_id", restaurantId)
        .in("id", needGood.slice(at, at + 500));
      if (items.error)
        return {
          ok: false,
          status: 500,
          error: `the order lines of this delivery's split invoice lines could not be read (${items.error.message}), so no cost was posted. Retry is safe.`,
        };
      for (const i of (items.data ?? []) as { id: string; inventory_id: string | null }[]) goodOf.set(i.id, i.inventory_id ?? null);
    }
    for (const r of rows) {
      const key = `${r.document_id}:${r.line_no}`;
      const list = out.get(key) ?? [];
      list.push({
        partNo: r.part_no,
        inventoryId: r.inventory_id ?? (r.order_line_id ? (goodOf.get(r.order_line_id) ?? null) : null),
        orderLineId: r.order_line_id,
        qtyBottles: Number(r.qty_bottles),
        amount: r.amount,
      });
      out.set(key, list);
    }
    return { ok: true, value: out };
  }
}
