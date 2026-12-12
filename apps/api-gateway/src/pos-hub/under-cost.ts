/**
 * RUNG UNDER COST (r114 invoices-g4).
 *
 * Which till buttons took less than they cost, over the last 7 or 30 house
 * days. The line maths is the check margin's own (`checkMarginFromRows`, r110
 * g5 like with like), run per check, so a line here reads exactly as it does
 * when the check is opened.
 *
 * INVARIANT: a line is under cost iff
 *   (a) its like-with-like revenue is known (net of the check's discount, ex
 *       tax in a tax-inside house; never at a guessed rate),
 *   (b) its cost_at_sale was kept when it sold (never today's lot cost, which
 *       would move a closed check),
 *   (c) it was neither comped nor voided, and
 *   (d) cents(revenue) < cents(cost). Equal is not under.
 * A line whose check's discount is not stated is read at the price rung: it is
 * listed when even that is under cost, else counted apart as discountNotStated.
 * A comp (or any line rung at zero) took nothing on purpose: it is "given",
 * a figure of its own, never under cost. A line whose tax inside the price is
 * not known, and a line with no kept cost or price, are counted apart, in
 * words, never guessed into or out of the list.
 */
import {
  checkMarginFromRows,
  type CheckFacts,
  type ConsumptionCostRow,
  type HouseTaxBasis,
} from "./sale-cost";

export const UNDER_COST_DAYS = [7, 30] as const;
export type UnderCostDays = (typeof UNDER_COST_DAYS)[number];

/** One `pos_checks` row as the facts read it. */
export interface PosCheckRow {
  external_check_id: string;
  subtotal?: number | string | null;
  items?: unknown;
  voided?: boolean | null;
}

/**
 * What a check says beside its wine lines, from the `pos_checks` rows that
 * carry its id (lifted out of `getCheckMargin`, output unchanged). Two tills
 * with the same id: which subtotal is this one's is not known, so none is used.
 */
export function checkFactsFrom(found: PosCheckRow[], taxBasis: HouseTaxBasis): CheckFacts {
  if (found.length !== 1) return { subtotal: null, rungTotal: null, statedTax: null, taxBasis };
  const c = found[0] as any;
  const S = c.subtotal == null ? null : Number(c.subtotal);
  let G: number | null = 0;
  if (c.voided === true) G = 0;
  else
    for (const it of Array.isArray(c.items) ? c.items : []) {
      if (it?.comped === true) continue;
      const price = it?.price == null ? null : Number(it.price);
      const qty = Number(it?.qty);
      if (price === null || !Number.isFinite(price) || !Number.isFinite(qty)) {
        G = null;
        break;
      }
      G += price * qty;
    }
  return {
    subtotal: S !== null && Number.isFinite(S) ? S : null,
    rungTotal: G,
    statedTax: null,
    taxBasis,
  };
}

/** A consumption row with the check it was rung on (its id, read from `notes`). */
export interface UnderCostRow extends ConsumptionCostRow {
  checkId: string;
}

export interface UnderCostButton {
  /** The till button, as the till named the line. */
  button: string;
  lines: number;
  /** Σ (cost − revenue), in cents, over this button's under-cost lines. */
  underCents: number;
  /** The check where this button lost the most. */
  worst: { checkId: string; underCents: number };
}

export interface UnderCost {
  buttons: UnderCostButton[];
  linesUnder: number;
  underCents: number;
  /** Comped (rung at zero): what they cost, apart. */
  given: { lines: number; costCents: number };
  /** Counted apart, never in the list. */
  apart: {
    taxWithheld: number;
    costNotKept: number;
    priceNotKept: number;
    voided: number;
    notOnACheck: number;
    /** Rung at or above cost, but the check's discount was not stated: it may be under. */
    discountNotStated: number;
  };
  checks: number;
}

const cents = (n: number) => Math.round(n * 100);

/** Every line of these checks, folded by till button. Pure. */
export function underCost(
  rows: Array<ConsumptionCostRow & { checkId: string | null }>,
  checks: Map<string, PosCheckRow[]>,
  taxBasis: HouseTaxBasis,
): UnderCost {
  const byCheck = new Map<string, UnderCostRow[]>();
  let notOnACheck = 0;
  for (const r of rows) {
    if (!r.checkId) {
      notOnACheck++;
      continue;
    }
    const list = byCheck.get(r.checkId) ?? [];
    list.push(r as UnderCostRow);
    byCheck.set(r.checkId, list);
  }
  const out = new Map<string, { lines: number; underCents: number; per: Map<string, number> }>();
  const given = { lines: 0, costCents: 0 };
  const apart = { taxWithheld: 0, costNotKept: 0, priceNotKept: 0, voided: 0, notOnACheck, discountNotStated: 0 };
  for (const [checkId, mine] of byCheck) {
    const found = checks.get(checkId) ?? [];
    // A voided check sold nothing, whatever its lines say.
    if (found.length === 1 && found[0].voided === true) {
      apart.voided += mine.length;
      continue;
    }
    const m = checkMarginFromRows(mine, checkFactsFrom(found, taxBasis));
    apart.voided += m.voidedLines;
    for (const l of m.lines) {
      if (!l.costKept) {
        apart.costNotKept++;
        continue;
      }
      if (l.revenue === null) {
        apart.priceNotKept++;
        continue;
      }
      if (l.rungRevenue === 0) {
        given.lines++;
        given.costCents += cents(l.cost as number);
        continue;
      }
      if (l.taxWithheld) {
        apart.taxWithheld++;
        continue;
      }
      const gap = cents(l.cost as number) - cents(l.revenue);
      if (gap <= 0) {
        // The rung is an upper bound when the discount is not stated: say so.
        if (l.discountUnknown) apart.discountNotStated++;
        continue;
      }
      const button = (l.wine ?? "").trim() || "A line the till did not name";
      const b = out.get(button) ?? { lines: 0, underCents: 0, per: new Map<string, number>() };
      b.lines++;
      b.underCents += gap;
      b.per.set(checkId, (b.per.get(checkId) ?? 0) + gap);
      out.set(button, b);
    }
  }
  const buttons: UnderCostButton[] = [...out.entries()]
    .map(([button, b]) => {
      const [checkId, worst] = [...b.per.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0];
      return { button, lines: b.lines, underCents: b.underCents, worst: { checkId, underCents: worst } };
    })
    .sort((a, b) => b.underCents - a.underCents || a.button.localeCompare(b.button));
  return {
    buttons,
    linesUnder: buttons.reduce((s, b) => s + b.lines, 0),
    underCents: buttons.reduce((s, b) => s + b.underCents, 0),
    given,
    apart,
    checks: byCheck.size,
  };
}

/**
 * The check a consumption row was rung on. `notes` is the line's key,
 * `pos:<source>:<check id>:<line>`; a check id may hold colons (a day import's
 * `day:<house>:<date>`), so the id is the longest prefix that names a check
 * this read holds, never a guess at where the id ends.
 */
export function checkIdOf(notes: string | null | undefined, known: Set<string>): string | null {
  const n = String(notes ?? "");
  if (!n.startsWith("pos:")) return null;
  const at = n.indexOf(":", 4);
  if (at < 0) return null;
  const rest = n.slice(at + 1);
  let found: string | null = null;
  for (let i = rest.indexOf(":"); i > 0; i = rest.indexOf(":", i + 1)) {
    const id = rest.slice(0, i);
    if (known.has(id)) found = id;
  }
  return found;
}
