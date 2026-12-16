/**
 * The till's Z or PLU report into the day import (r113 invoices-r113-7,
 * DD-r112-46).
 *
 * A photographed report is read into `extracted.salesReport` ({reportDate,
 * lines:[{name, qty, net}], printedTotal}). Before anything is brought in, the
 * lines must tie to the total the report prints for them:
 *
 *     |Σ net − printedTotal| ≤ 0.01 × (lines + 1)
 *
 * a cent of reading slack per line and one for the total, modelled on
 * canonical-invariants.ts `documentLinesTotal` (BR-CO-10). A report that does
 * not tie, or cannot be tested, is HELD with words and nothing moves.
 *
 * Quantity, which is what draws stock, is checked only as far as the report
 * lets it be: when the report prints an item count, the line quantities must
 * add to it. A report that prints no count has no total to test a quantity
 * against, and a quantity misread so that its amount still ties (2 read as 12)
 * is NOT caught by this check.
 *
 * What ties out is then written as the till's own item-sales CSV and goes
 * through `PosDayImportService.importDay`, so every guard of the CSV door (the
 * house's zone, a day with the till's own checks, a day brought in as past
 * sales, a line already drawn with another count, a refund, a future day, the
 * 90-day window, an unreadable row) applies unchanged and the draw keys are the
 * ones a CSV of the same day would use.
 */
import type { ParsedSalesReport } from "../procurement/documents/parsed-document";

export type SalesReportTieOut =
  | { ok: true; sum: number; printedTotal: number }
  | { ok: false; held: string };

const cents = (n: number) => Math.round(n * 100);
const money = (c: number) => (c / 100).toFixed(2);

/** Whether a read report may be brought in, and if not, why, in words. */
export function salesReportTieOut(r: ParsedSalesReport | null | undefined): SalesReportTieOut {
  if (!r) return { ok: false, held: "This paper holds no till report as read, so there is nothing to bring in." };
  if (!r.reportDate) return { ok: false, held: "The report's day could not be read, so it is held. Photograph it again with its date in view." };
  if (r.lines.length === 0) return { ok: false, held: "No item line was read on the report, so it is held." };
  if (r.printedTotal === null)
    return { ok: false, held: "The report's printed total for its items could not be read, so its lines cannot be checked and it is held." };
  const noNet = r.lines.filter((l) => l.net === null).length;
  if (noNet > 0)
    return {
      ok: false,
      held: `${noNet} of ${r.lines.length} lines have no amount read, so their sum cannot be checked against the printed ${r.printedTotal.toFixed(2)} and the report is held.`,
    };
  const sumC = r.lines.reduce((a, l) => a + cents(l.net as number), 0);
  const totalC = cents(r.printedTotal);
  const slackC = r.lines.length + 1;
  if (Math.abs(sumC - totalC) > slackC)
    return {
      ok: false,
      held: `The lines add up to ${money(sumC)} and the report prints ${money(totalC)}, ${money(Math.abs(sumC - totalC))} apart, more than the ${money(slackC)} a reading may be off. A number was likely misread, so the report is held.`,
    };
  // The count the report prints, when it prints one, is what a quantity is tested against.
  if (r.printedQtyTotal != null) {
    const noQty = r.lines.filter((l) => l.qty === null).length;
    if (noQty > 0)
      return {
        ok: false,
        held: `${noQty} of ${r.lines.length} lines have no quantity read, so their count cannot be checked against the printed ${r.printedQtyTotal} and the report is held.`,
      };
    const qtySum = r.lines.reduce((a, l) => a + (l.qty as number), 0);
    if (Math.abs(qtySum - r.printedQtyTotal) > 0.0005)
      return {
        ok: false,
        held: `The quantities add up to ${plain(qtySum)} and the report prints ${plain(r.printedQtyTotal)}. A count was likely misread, so the report is held.`,
      };
  }
  return { ok: true, sum: sumC / 100, printedTotal: r.printedTotal };
}

/**
 * The stored reading (`procurement_documents.extracted.salesReport`, written
 * by the extractor's `normalizeSalesReport`), or null when it is not that
 * shape. Nothing is coerced here: a value of the wrong kind is not read.
 */
export function storedSalesReport(v: unknown): ParsedSalesReport | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const numOrNull = (x: unknown) => x === null || (typeof x === "number" && Number.isFinite(x));
  if (!(o.reportDate === null || typeof o.reportDate === "string")) return null;
  if (!numOrNull(o.printedTotal) || !Array.isArray(o.lines)) return null;
  if (o.printedQtyTotal !== undefined && !numOrNull(o.printedQtyTotal)) return null;
  const lines: ParsedSalesReport["lines"] = [];
  for (const raw of o.lines) {
    const l = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
    if (!l || !(l.name === null || typeof l.name === "string") || !numOrNull(l.qty) || !numOrNull(l.net)) return null;
    lines.push({ name: l.name as string | null, qty: l.qty as number | null, net: l.net as number | null });
  }
  return {
    reportDate: o.reportDate as string | null,
    lines,
    printedTotal: o.printedTotal as number | null,
    ...(o.printedQtyTotal === undefined ? {} : { printedQtyTotal: o.printedQtyTotal as number | null }),
  };
}

const field = (s: string) => `"${s.replace(/"/g, '""')}"`;
/** A plain number with no thousands separator, so the CSV reader reads it one way only. */
const plain = (n: number) => String(Number(n.toFixed(3)));

/**
 * The report as the till's item-sales CSV the day import reads. Every value is
 * written as read (an unread name or count stays empty, so the CSV reader
 * refuses that row in words). Amounts carry two decimals with a point, which
 * settles the file's number style for the reader.
 */
export function salesReportCsv(r: ParsedSalesReport): string {
  const day = r.reportDate ?? "";
  const rows = r.lines.map((l) =>
    [field(day), field(l.name ?? ""), field(l.qty === null ? "" : plain(l.qty)), field(l.net === null ? "" : l.net.toFixed(2))].join(","),
  );
  return [["date", "item", "qty", "net"].join(","), ...rows].join("\n");
}
