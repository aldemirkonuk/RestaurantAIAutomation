/**
 * What a till line cost when it sold, and what a check's margin reads from it
 * (r57, table side decision D4). Pure, so the arithmetic is tested without a
 * database.
 *
 * The cost of a line is written on its consumption row at the moment of sale.
 * A later invoice, a re-priced lot or a corrected unit price changes what the
 * next sale costs and nothing already sold: every reader of a check's cost and
 * margin reads the row, never the lot.
 */
import { resolveUnitCost } from "../analytics/inventory-cost";
import { glassCostFrom } from "../pricing/margin-to-target";

export type SaleCostBasis =
  | "invoice_lot_wac"
  | "invoice_lot_wac_partial"
  | "agreed_lot_wac"
  | "last_purchase_price"
  /** A whole-bottle line costed from the lots its ledger row says it drew (measured, not recorded). */
  | "ledger_lot_draw"
  /** A pour's share of a bottle costed at the recorded WAC: no ledger row prices a pour (r105). */
  | "pour_lot_wac"
  | "pour_lot_wac_partial";

/** Written only by restate_sale_cost, when a verified invoice moves a sale's cost. */
export const RESTATED_BASIS = "invoice_restated";

/**
 * Written only by cost_unpriced_sales (r110 g3): a sale that sold with no cost,
 * costed by the first paper for its good checked after it. An estimate, never
 * 'checked': the paper is real, but it is not the delivery the sale came from.
 */
export const COSTED_AFTER_SALE_BASIS = "costed_after_sale";
export const COSTED_AFTER_SALE_WORDS =
  "costed from the first paper checked after the sale";

/** The unit (one bottle) cost a sale was costed at, and where it came from. */
export interface SaleCostSource {
  unitCost: number;
  basis: SaleCostBasis;
  /**
   * The lot FIFO draws from first, named only when that lot carries a cost.
   * FIFO draws every live lot, costed or not, so when the oldest live lot has
   * no cost the line is drawn from it and names nothing (r102 F2).
   */
  lotId: string | null;
  /** The order (invoice) that lot arrived on, when it names one. */
  orderId: string | null;
  /**
   * Bottles still in the named lot for the lines of THIS check not yet costed.
   * `snapshotLineCost` takes from it line by line, so it belongs to one check:
   * `loadSaleCosts` builds a fresh source per check.
   */
  lotQtyLeft: number;
   * r109 g1: every live lot the unit cost was read over, so each delivery's
   * paper restates its own share of the WAC. Null when there were none, or
   * when there were more than COST_PARTS_CAP (then `partsCapped`).
   */
  parts: CostPart[] | null;
  /** More live lots than COST_PARTS_CAP: the row keeps no parts and is never restated. */
  partsCapped: boolean;
}

/** One live lot on the shelf at sale: what a paper restates, part by part. */
export interface CostPart {
  order_id: string | null;
  /** The delivery that booked the lot: one order can arrive as two, each with its own paper. */
  delivery_id: string | null;
  lot_id: string | null;
  qty: number;
  unit_cost: number;
  /** The lot's cost came from a checked paper (cost_provenance = invoice). */
  invoiced: boolean;
}

/** A sale keeps at most this many parts; past it, it says it cannot be restated. */
export const COST_PARTS_CAP = 20;

/** The four columns a consumption row keeps for its cost. */
export interface CostSnapshot {
  cost_at_sale: number | null;
  cost_basis: SaleCostBasis | null;
  /** One whole bottle's cost the line was costed at; a verified invoice restates from it. */
  cost_unit_at_sale: number | null;
  cost_source_lot_id: string | null;
  cost_source_order_id: string | null;
  /** r109 g1: the shelf the unit cost was read over (restate_sale_cost v2). */
  cost_parts: CostPart[] | null;
  cost_parts_capped: boolean;
  /**
   * r110 g3: the row's share of one bottle, kept on EVERY row, costed or not,
   * so a paper checked later can cost a sale that sold with no cost. Null when
   * the bottle size is not known.
   */
  cost_share: number | null;
}

export const NO_COST_SNAPSHOT: CostSnapshot = {
  cost_at_sale: null,
  cost_basis: null,
  cost_unit_at_sale: null,
  cost_source_lot_id: null,
  cost_source_order_id: null,
  cost_parts: null,
  cost_parts_capped: false,
  cost_share: null,
};

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * A line's share of one bottle: the quantity for whole bottles, ml over bottle
 * ml for a pour, to 6 places (cost_share numeric(14,6)). Null when it cannot
 * be told: a pour from a bottle of unknown size, or an unreadable quantity.
 */
export function costShareOf(
  mode: "whole_bottle" | "volume",
  volumeMl: number,
  bottleMl: number | null,
  qty: number,
): number | null {
  if (mode === "whole_bottle")
    return Number.isFinite(qty) && qty >= 0 ? round6(qty) : null;
  if (bottleMl == null || !(bottleMl > 0)) return null;
  if (!Number.isFinite(volumeMl) || volumeMl < 0) return null;
  return round6(volumeMl / bottleMl);
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;
// cost_unit_at_sale is a six-place column; restate_sale_cost divides by it, so a
// four-place figure drifts about 0.0001 a line (31.00 over 3 bottles is 10.333333).
const round6 = (n: number) => Math.round(n * 1000000) / 1000000;

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

interface LotRow {
  id?: unknown;
  qty?: unknown;
  unit_cost?: unknown;
  cost_provenance?: unknown;
  source_order_id?: unknown;
  delivery_id?: unknown;
  received_at?: unknown;
  stock_state?: unknown;
}

/**
 * The cost source for one inventory item: the recorded unit cost by the same
 * rule every other margin reader uses (invoiced lot WAC, else last purchase
 * price), and the oldest live lot that carries a cost as its source. Null when
 * the house has recorded no cost for the item.
 */
export function pickSaleCostSource(
  row: { last_purchase_price?: unknown } | null | undefined,
  rollup: Record<string, unknown> | null | undefined,
  lots: LotRow[] | null | undefined,
): SaleCostSource | null {
  const { unitCost, costBasis } = resolveUnitCost(row, rollup);
  if (unitCost === null || costBasis === "unknown") return null;
  let lotId: string | null = null;
  let orderId: string | null = null;
  let lotQtyLeft = 0;
  let parts: CostPart[] | null = null;
  let partsCapped = false;
  {
    // The lot FIFO draws first, whatever the basis: a line costed at the last
    // price paid still came off a delivery, and the invoice that verifies that
    // delivery restates the line (r102). FIFO draws every live lot, costed or
    // not, so the first one is picked over all of them and named only when it
    // carries a cost: a line drawn from an uncosted lot names no delivery.
    // The lots arrive unfiltered by cost (every live lot FIFO can draw, #2533),
    // so the cap is judged over all of them and the costed ones are picked out
    // here for the parts only, never for the naming (integration: #2533 named
    // priced[0], the oldest PRICED lot, which re-opens r102 F2).
    const live = (lots ?? [])
      .filter((l) => (l.stock_state ?? "live") === "live" && Number(l.qty) > 0)
      .sort((a, b) =>
        String(a.received_at ?? "").localeCompare(String(b.received_at ?? "")),
      );
    const first = live[0];
    if (first && first.unit_cost != null && first.cost_provenance !== "sample") {
      lotId = first.id ? String(first.id) : null;
      orderId = first.source_order_id ? String(first.source_order_id) : null;
      lotQtyLeft = Number(first.qty);
    }
    // r109 g1: the same live lots the rollup's WAC is read over (live, priced,
    // not a sample), each with its own qty and cost. A paper replaces its own
    // order's part, so a lot spent before its paper is checked still restates.
    // `live` above is every live lot (FIFO naming, r102 F2), costed or not; the
    // WAC is read over the priced, non-sample ones only, so the parts are too:
    // an uncosted lot as a part would enter the restated average at 0.
    // The lots read stops one past the cap over EVERY live lot (#2533), so more
    // than the cap live means the priced ones may not all have been read:
    // capped, never a short shelf.
    const priced = live.filter((l) => l.unit_cost != null && l.cost_provenance !== "sample");
    if (live.length > COST_PARTS_CAP) partsCapped = true;
    else if (priced.length > 0)
      parts = priced.map((l) => ({
        order_id: l.source_order_id ? String(l.source_order_id) : null,
        delivery_id: l.delivery_id ? String(l.delivery_id) : null,
        lot_id: l.id ? String(l.id) : null,
        qty: Number(l.qty),
        unit_cost: Number(l.unit_cost),
        invoiced: l.cost_provenance === "invoice",
      }));
  }
  return { unitCost, basis: costBasis, lotId, orderId, lotQtyLeft, parts, partsCapped };
}

/** The depletion row a whole-bottle sale wrote (inventory_transactions), as read back by its key. */
export interface SaleLedgerRow {
  quantity_change?: unknown;
  unit_cost?: unknown;
  cost_total?: unknown;
  unpriced_qty?: unknown;
}

/**
 * What the ledger row of a whole-bottle sale says each bottle cost: the
 * quantity-weighted cost of the lots it drew (cost_total / bottles). Null
 * unless every bottle left priced; with any bottle unpriced the weighted cost
 * of the whole line is unknown, and a lower number from the priced part is
 * never offered (ADR 0067).
 */
export function ledgerUnitCost(
  row: SaleLedgerRow | null | undefined,
  qty: number,
): { unitCost: number; total: number } | null {
  if (!row) return null;
  const total = num(row.cost_total);
  const unpriced = num(row.unpriced_qty);
  const moved = num(row.quantity_change);
  if (total === null || unpriced !== 0 || moved === null || moved >= 0) {
    return null;
  }
  if (-moved !== qty) return null;
  // The ledger's own six-place unit cost when it agrees with the total, else the
  // total spread over the bottles; never a figure that disagrees with cost_total.
  const derived = total / qty;
  const own = num(row.unit_cost);
  const unitCost = own !== null && Math.abs(own - derived) < 0.0001 ? own : derived;
  return { unitCost: round6(unitCost), total };
}

/** What a measured (drawn) line is worded as: the invoiced-lot words mean a recorded WAC, so a draw gets its own. */
const DRAWN_BASIS: Partial<Record<SaleCostBasis, SaleCostBasis>> = {
  invoice_lot_wac: "ledger_lot_draw",
  invoice_lot_wac_partial: "ledger_lot_draw",
};

const POUR_BASIS: Partial<Record<SaleCostBasis, SaleCostBasis>> = {
  invoice_lot_wac: "pour_lot_wac",
  invoice_lot_wac_partial: "pour_lot_wac_partial",
};

/**
 * The cost snapshot of one line. A whole-bottle line costs one bottle per unit
 * sold, and when its ledger row priced every bottle the line IS that row's
 * cost_total (the lots it really drew, r105), so the two figures cannot
 * disagree. A pour costs its share of the bottle: bottle cost x ml / bottle ml
 * (`glassCostFrom`), so a bottle's worth of pours costs the bottle; no ledger
 * row prices a pour (record_glass_pour writes none), so a pour stays on the
 * recorded WAC under its own basis word. A line with no recorded cost, or a
 * pour from a bottle of unknown size, keeps no cost: null, never 0.
 */
export function snapshotLineCost(
  source: SaleCostSource | null,
  mode: "whole_bottle" | "volume",
  volumeMl: number,
  bottleMl: number | null,
  qty: number,
  ledgerRow?: SaleLedgerRow | null,
  part: "whole" | "fraction" = "whole",
): CostSnapshot {
  const cost_share = costShareOf(mode, volumeMl, bottleMl, qty);
  if (!source) return { ...NO_COST_SNAPSHOT, cost_share };
  // The fractional share of a bottle-mode line is a pour (record_glass_pour): it
  // has no ledger row and is worded as a pour, whatever mode the line is in.
  const pour = mode === "volume" || part === "fraction";
  const drawn = !pour ? ledgerUnitCost(ledgerRow, qty) : null;
  const cost =
    mode === "whole_bottle"
      ? drawn
        ? drawn.total
        : Number.isFinite(qty) && qty >= 0
          ? source.unitCost * qty
          : null
      : glassCostFrom(source.unitCost, volumeMl, bottleMl);
  if (cost === null || !Number.isFinite(cost))
    return { ...NO_COST_SNAPSHOT, cost_share };
  // A line names its delivery only when every bottle it drew came from that
  // lot: the whole line fits in what the lot has left for this check. A line
  // that does not fit was split across lots by FIFO, so it names none, and the
  // lot is spent for the lines after it (r102 F2).
  const bottles =
    mode === "whole_bottle"
      ? qty
      : bottleMl && bottleMl > 0
        ? volumeMl / bottleMl
        : NaN;
  let named = false;
  if (source.lotId && Number.isFinite(bottles) && bottles <= source.lotQtyLeft) {
    source.lotQtyLeft -= bottles;
    named = true;
  } else {
    source.lotQtyLeft = 0;
  }
  return {
    cost_at_sale: round4(cost),
    // A last-price basis keeps its word either way: a verified invoice restates it.
    cost_basis: pour
      ? (POUR_BASIS[source.basis] ?? source.basis)
      : drawn
        ? (DRAWN_BASIS[source.basis] ?? source.basis)
        : source.basis,
    cost_unit_at_sale: drawn ? drawn.unitCost : source.unitCost,
    cost_source_lot_id: named ? source.lotId : null,
    cost_source_order_id: named ? source.orderId : null,
    // r109 g1: the WAC's parts, for a line costed AT the WAC. A whole-bottle
    // line priced from its ledger row is the lots it really drew, not the
    // shelf's average, so it keeps no parts (the r102 single-order rule).
    cost_parts: drawn ? null : (source.parts ?? null),
    cost_parts_capped: drawn ? false : (source.partsCapped ?? false),
    cost_share,
  };
}

// ---------------------------------------------------------------------------
// The reader: a check's cost of goods and margin, from the snapshots.
// ---------------------------------------------------------------------------

export interface ConsumptionCostRow {
  wine_name?: string | null;
  quantity?: number | null;
  volume_ml?: number | null;
  total_revenue?: number | string | null;
  cost_at_sale?: number | string | null;
  cost_basis?: string | null;
  /** Null when no single delivery is named for the line (r102 F2). */
  cost_source_order_id?: string | null;
  notes?: string | null;
}

export interface CheckMarginLine {
  wine: string | null;
  volumeMl: number;
  revenue: number | null;
  cost: number | null;
  costKept: boolean;
  /** Why this line has no cost in the totals, in words; null when it has one. */
  costNote: string | null;
  /** A verified invoice moved this line's cost off the delivery's estimate. */
  restated: boolean;
}

export interface CheckMargin {
  lines: CheckMarginLine[];
  /** Lines the till voided: they sold nothing and are not in any total. */
  voidedLines: number;
  /** Revenue and cost over the lines that have both. */
  revenue: number;
  cost: number;
  margin: number | null;
  marginPct: number | null;
  linesWithoutCost: number;
  /** Lines whose cost a verified invoice restated. */
  restatedLines: number;
  /** What the owner reads; says outright when part of the check is unknown. */
  sentence: string;
}

/**
 * COGS and margin of a check from what each line cost when it sold. A row
 * with no snapshot (booked before costs were kept, or when no cost was
 * recorded) reads as "cost not kept" and is left out of the totals: it is
 * never costed at today's lot cost, which would let a later invoice move a
 * closed check's margin.
 */
export function checkMarginFromRows(rows: ConsumptionCostRow[]): CheckMargin {
  const lines: CheckMarginLine[] = [];
  let voidedLines = 0;
  let revenue = 0;
  let cost = 0;
  let linesWithoutCost = 0;
  let restatedLines = 0;
  let unnamedLines = 0;
  for (const r of rows) {
    if (Number(r.quantity) === 0 && Number(r.volume_ml) === 0) {
      voidedLines++;
      continue;
    }
    const c = num(r.cost_at_sale);
    const rev = num(r.total_revenue);
    const costKept = c !== null;
    let costNote: string | null = null;
    const restated = costKept && r.cost_basis === RESTATED_BASIS;
    if (restated) restatedLines++;
    if (!costKept) {
      linesWithoutCost++;
      costNote = "cost not kept";
    } else if (rev === null) {
      costNote = "price not kept";
    } else if (restated) {
      costNote = "cost restated to the invoice";
    } else if (r.cost_basis === COSTED_AFTER_SALE_BASIS) {
      costNote = COSTED_AFTER_SALE_WORDS;
    } else if (r.cost_source_order_id === null) {
      unnamedLines++;
      costNote = "no single delivery named, so a later invoice will not restate it";
    }
    if (costKept && rev !== null) {
      revenue += rev;
      cost += c as number;
    }
    lines.push({
      wine: r.wine_name ?? null,
      volumeMl: num(r.volume_ml) ?? 0,
      revenue: rev,
      cost: c,
      costKept,
      costNote,
      restated,
    });
  }
  const counted = lines.filter((l) => l.costKept && l.revenue !== null).length;
  const margin = counted > 0 ? round4(revenue - cost) : null;
  const marginPct =
    margin !== null && revenue > 0
      ? Math.round((margin / revenue) * 1000) / 10
      : null;
  const unknown = lines.length - counted;
  const base =
    lines.length === 0
      ? "No wine lines on this check."
      : unknown === 0
        ? "Every line's cost was kept when it sold."
        : `Cost or price was not kept for ${unknown} of ${lines.length} line${lines.length === 1 ? "" : "s"}; the margin covers only the other ${counted}.`;
  const restatedSentence =
    restatedLines > 0
      ? `${base} ${restatedLines} line${restatedLines === 1 ? "" : "s"} ${restatedLines === 1 ? "was" : "were"} restated to the invoice cost once the invoice was checked.`
      : base;
  const sentence =
    unnamedLines > 0
      ? `${restatedSentence} ${unnamedLines} line${unnamedLines === 1 ? " has" : "s have"} no single delivery named, so a later invoice will not restate ${unnamedLines === 1 ? "it" : "them"}.`
      : restatedSentence;
  return {
    lines,
    voidedLines,
    revenue: round4(revenue),
    cost: round4(cost),
    margin,
    marginPct,
    linesWithoutCost,
    restatedLines,
    sentence,
  };
}
