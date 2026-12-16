/**
 * Whether the amount a claim was credited has the tax inside it, proven by the
 * credit memo that settled it (r115, DD-r114-35, DD-r115-22 part 2).
 *
 * `landedCost` already knows what to do with the answer (`credit_tax_basis`).
 * This reads it, from the memo and nothing else: `paperTaxFacts`, the reading
 * every invoice gets, on the memo's own figures. Two things a memo needs that
 * an invoice does not:
 *
 *   SIGN. Nothing decides how a memo's sign is stored: the EDI reader files
 *   magnitudes, the photo reader files the minus the paper prints. Each group
 *   of figures is turned by its OWN minus (the total; the tax with the charges
 *   and the discount; the tax rows; the lines). A figure printed against its
 *   group (freight withheld from the credit) stays against it, so the sums do
 *   not tie and the basis stays unproven, never guessed.
 *
 *   THE AMOUNT. A person types what the vendor allowed, beside the memo's
 *   TOTAL. On a memo proven to print its lines before tax, an amount that is
 *   exactly its total has the tax in it, unless a line prints that same figure
 *   (after a discount it can): then which was typed is not known. Any other
 *   amount is read as the memo's lines are.
 */
import { CHARGE_FIELDS, PrintedTaxBasis } from "../landed-cost";
import { snapshotLineKinds } from "./from-document-rows";
import { PaperTaxFigures, paperTaxFacts, snapshotLineRates } from "./paper-tax-facts";

/** One credit memo, as `procurement_documents` holds it. */
export interface CreditMemoRow extends PaperTaxFigures {
  id: string;
  /** `extracted->lines`: each line's kind and the rate printed beside it. */
  extracted_lines?: unknown;
}

export interface CreditMemoLineRow {
  document_id: string;
  line_no: number | null;
  line_total: number | string | null;
}

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const cents = (n: number): number => Math.round(n * 100);
const turn = (v: unknown, by: 1 | -1): number | null => {
  const n = num(v);
  return n == null ? null : n * by;
};
const signOf = (n: number | null): 1 | -1 => (n != null && n < 0 ? -1 : 1);

/** The memo's figures as amounts credited: each group turned by its own minus. */
function asCredited(memo: CreditMemoRow): PaperTaxFigures {
  const by = signOf(num(memo.tax));
  const figures: PaperTaxFigures = {
    tax: turn(memo.tax, by),
    total: turn(memo.total, signOf(num(memo.total))),
    discount_total: turn(memo.discount_total, by),
    deposit_total: turn(memo.deposit_total, by),
    einvoice: memo.einvoice,
  };
  for (const f of CHARGE_FIELDS) figures[f] = turn(memo[f], by);
  if (Array.isArray(memo.tax_breakdown)) {
    const rows = memo.tax_breakdown.map((r) => (r ?? {}) as Record<string, unknown>);
    const all = (k: string) => signOf(rows.reduce((s, r) => s + (num(r[k]) ?? 0), 0));
    const base = all("taxableBase");
    const amount = all("amount");
    figures.tax_breakdown = rows.map((r) => ({ ...r, taxableBase: turn(r.taxableBase, base), amount: turn(r.amount, amount) }));
  }
  return figures;
}

/**
 * Null: the memo does not prove it. `credited` is one claim's amount, read on
 * its own: summing a memo's claims would let a later claim change what an
 * earlier one already posted.
 */
export function creditedTaxBasis(
  memo: CreditMemoRow,
  lines: readonly CreditMemoLineRow[],
  credited: number,
): PrintedTaxBasis | null {
  const figures = asCredited(memo);
  // A charge or discount against the rest is not in `paperTaxFacts`' sums (it
  // reads them as zero), so a memo that carries one proves nothing.
  if ([...CHARGE_FIELDS, "discount_total" as const, "deposit_total" as const].some((f) => (num(figures[f]) ?? 0) < 0)) return null;
  const by = signOf(lines.reduce((s, l) => s + (num(l.line_total) ?? 0), 0));
  const kinds = snapshotLineKinds({ lines: memo.extracted_lines });
  const rates = snapshotLineRates({ lines: memo.extracted_lines });
  const { basis } = paperTaxFacts(
    figures,
    lines.map((l) => {
      const n = Number(l.line_no ?? 0);
      const printedTotal = turn(l.line_total, by);
      const kind = kinds.get(n);
      return {
        kind: kind === "deposit" || kind === "fee" ? "not_stocked" : printedTotal == null ? "open" : "value",
        printedTotal,
        printedRatePercent: rates.get(n) ?? null,
        input: {
          line_no: n, qty: null, uom: null, pack_size: null, price_base_qty: null, unit_price: null,
          line_total: printedTotal, allowance: null, deposit: null, listed_bottles: null,
          price_tax_basis: null, vat_rate_percent: null,
        },
      };
    }),
  );
  const total = num(figures.total);
  const tax = num(figures.tax);
  if (basis !== "excludes_tax" || total == null || tax == null || !(cents(tax) > 0) || cents(credited) !== cents(total)) return basis;
  const aLine = lines.some((l) => cents(Math.abs(num(l.line_total) ?? 0)) === cents(total));
  return aLine ? null : "includes_tax";
}
