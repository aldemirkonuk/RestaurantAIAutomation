import { comparePrinted } from "./printed-number";
import { moneyEquals, lineNetFromPrice, ParsedDocument, ParsedLine } from "./parsed-document";

/** One place on the paper a person should look at, and why. */
export interface FieldCheck {
  /** Null for a figure of the whole paper. */
  lineNo: number | null;
  field: string;
  why: string;
}

const m = (n: number): string => n.toFixed(2);

const FIELD_WORDS: Record<string, string> = {
  qty: "quantity",
  unitPrice: "unit price",
  lineTotal: "line total",
  priceBaseQty: "price basis",
  packSize: "pack size",
  docDate: "date",
  deliveredDate: "delivery date",
};
/** "unitPrice" as a person says it. */
export const fieldWords = (field: string): string => FIELD_WORDS[field] ?? field.replace(/([A-Z])/g, " $1").toLowerCase();

export const checkSentence = (c: FieldCheck): string => `${c.lineNo === null ? "" : `Line ${c.lineNo}: `}${c.why}`;

/**
 * Does the line make its own total, on any reading the paper allows? Null when
 * it does not print quantity, price and total together.
 *
 * The discount may already be inside the total, a deposit may be on it, and a
 * Turkish till prints the total with the line's own KDV inside. None of those
 * is a misread. The tolerance covers a price printed to the cent: half a cent
 * a unit, so 144 bottles may honestly be 72 cents away.
 */
export function lineAddsUp(l: ParsedLine): { ok: boolean; expected: number } | null {
  if (l.lineTotal == null || l.unitPrice == null || !(l.qty > 0)) return null;
  const { net } = lineNetFromPrice(l);
  if (net === null) return null;
  const units = Math.abs(l.unitPrice) > 0 ? Math.abs(net / l.unitPrice) : 0;
  const rounded = Math.abs(l.unitPrice * 100 - Math.round(l.unitPrice * 100)) < 1e-6 ? 0.5 : 0.005;
  const tolerance = Math.max(1, Math.ceil(units * rounded));
  const kept = (l.discountPercents ?? []).reduce((acc, p) => acc * (1 - p / 100), 1);
  // Off the size of the line, so a credit printed in negatives shrinks too.
  const less = l.allowance != null ? Math.sign(net) * Math.abs(l.allowance) : net * (1 - kept);
  const more = l.deposit ?? 0;
  const vat = 1 + (l.vatRatePercent ?? 0) / 100;
  const bases = [net - less, net, net - less + more, net + more];
  const stated = Math.abs(l.lineTotal);
  const ok = bases.some((b) => moneyEquals(Math.abs(b), stated, tolerance) || moneyEquals(Math.abs(b * vat), stated, tolerance));
  return { ok, expected: net - less };
}

/**
 * The lines whose own figures disagree. A line can be wrong while the paper
 * still adds up: 72 read for 12 leaves the line total, and so the sum, right,
 * and books six times the stock.
 */
export function lineArithmeticChecks(lines: ParsedLine[]): FieldCheck[] {
  const out: FieldCheck[] = [];
  for (const l of lines) {
    const sum = lineAddsUp(l);
    if (!sum || sum.ok) continue;
    const base = l.priceBaseQty ? ` per ${l.priceBaseQty}` : "";
    const stated = l.lineTotal as number;
    const less = l.allowance
      ? ` less ${m(Math.abs(l.allowance))}`
      : l.allowance == null && l.discountPercents?.length
        ? ` less ${l.discountPercents.map((p) => `${p}%`).join(" and ")}`
        : "";
    const perBottle =
      l.packSize > 1 && l.priceBaseQty == null && moneyEquals(Math.abs(sum.expected * l.packSize), Math.abs(stated), Math.max(1, Math.ceil(l.qtyBottles * 0.5)));
    out.push(
      perBottle
        ? {
            lineNo: l.lineNo,
            field: "unitPrice",
            why: `the total of ${m(stated)} is right only if ${m(l.unitPrice as number)} is the price of one bottle, not of one ${l.uom}. The paper did not say which, so check the price before it is compared or booked.`,
          }
        : {
            lineNo: l.lineNo,
            field: "qty",
            why: `${l.qty} × ${m(l.unitPrice as number)}${base}${less} comes to ${m(sum.expected)}, but the line says ${m(stated)}. Check its quantity, price and total against the paper.`,
          },
    );
  }
  return out;
}

/** The figures a second, focused read may put again. */
export const REREAD_LINE_FIELDS = ["qty", "unitPrice", "lineTotal", "allowance", "deposit"] as const;
export const REREAD_DOC_FIELDS = [
  "freight",
  "fuelSurcharge",
  "splitCaseFee",
  "deliveryFee",
  "depositTotal",
  "tax",
  "otherCharges",
  "discountTotal",
  "total",
] as const;

/** Past this many failing lines the photo is the problem, not a figure. */
const REREAD_MAX_LINES = 12;

export interface RereadPlan {
  lineNos: number[];
  /** True when the sum of the paper fails and no one line explains it. */
  totals: boolean;
}

/** What to read again, or null when the first read holds together or cannot be helped. */
export function planReread(doc: ParsedDocument): RereadPlan | null {
  if (doc.docType !== "invoice" && doc.docType !== "credit_memo") return null;
  if (!doc.lines.length) return null;
  const wrong = doc.lines.filter((l) => lineAddsUp(l)?.ok === false);
  const unread = doc.lines.filter((l) => l.unreadQty || (l.unitPrice == null && l.lineTotal == null));
  const all = [...new Set([...wrong, ...unread].map((l) => l.lineNo))].sort((a, b) => a - b);
  if (doc.tiesOut !== false && !all.length) return null;
  if (all.length > REREAD_MAX_LINES) return null;
  return { lineNos: all, totals: doc.tiesOut === false };
}

/**
 * The question of the second read. It names the lines and never the figures
 * already read, nor what would make the sums work: told the answer, a model
 * gives it back.
 */
export function rereadQuestion(plan: RereadPlan, lines: ParsedLine[]): string {
  const rows = plan.lineNos
    .map((n) => lines.find((l) => l.lineNo === n))
    .filter((l): l is ParsedLine => !!l)
    .map((l) => ({ lineNo: l.lineNo, description: l.description ?? null, vendorSku: l.vendorSku ?? null }));
  return [
    "Read part of this paper again, slowly, digit by digit. Transcribe only what is printed; do not calculate, and do not make figures fit each other. If a digit cannot be read, answer null for that field.",
    `In "printed" give the literal text of each figure you read, exactly as the page shows it, under the same key.`,
    rows.length ? `Lines to read again, by their place on the paper: ${JSON.stringify(rows)}.` : "",
    plan.totals ? "Read the paper's own totals block again too." : "",
    `Answer only valid JSON: {"lines":[{"lineNo":1,"qty":null,"unitPrice":null,"lineTotal":null,"allowance":null,"deposit":null,"printed":{}}],"document":{${plan.totals ? `${REREAD_DOC_FIELDS.map((f) => `"${f}":null`).join(",")},"printed":{}` : ""}}}. Plain numbers with a decimal point and no thousands separators.`,
  ]
    .filter(Boolean)
    .join("\n");
}

export interface RereadChange {
  lineNo: number | null;
  field: string;
  from: number | null;
  to: number;
  /** The paper's own text for `to`, when the second read gave one that shows that number. */
  printed?: string;
  /** The text the first read took down. */
  wasPrinted?: string;
}

type NumberReader = (v: unknown) => number | null;

/** Where the second read says another number than the first. A null is no answer, never a change. */
export function rereadChanges(doc: ParsedDocument, plan: RereadPlan, answer: unknown, num: NumberReader): RereadChange[] {
  const a = (answer && typeof answer === "object" ? answer : {}) as { lines?: unknown; document?: unknown };
  const out: RereadChange[] = [];
  const texts = (row: Record<string, unknown>, field: string, to: number, was: Record<string, string> | undefined) => {
    const map = row.printed && typeof row.printed === "object" ? (row.printed as Record<string, unknown>) : {};
    const text = map[field];
    return {
      ...(typeof text === "string" && comparePrinted(to, text, null).kind === "agrees" ? { printed: text } : {}),
      ...(was?.[field] ? { wasPrinted: was[field] } : {}),
    };
  };
  const seen = new Set<number>();
  for (const raw of Array.isArray(a.lines) ? a.lines : []) {
    const row = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const lineNo = num(row.lineNo);
    if (lineNo === null || seen.has(lineNo) || !plan.lineNos.includes(lineNo)) continue;
    seen.add(lineNo);
    const line = doc.lines.find((l) => l.lineNo === lineNo) as ParsedLine;
    for (const field of REREAD_LINE_FIELDS) {
      const to = num(row[field]);
      const from = field === "qty" && line.unreadQty ? null : (line[field] ?? null);
      if (to !== null && to !== from) out.push({ lineNo, field, from, to, ...texts(row, field, to, line.printed) });
    }
  }
  if (plan.totals && a.document && typeof a.document === "object") {
    const row = a.document as Record<string, unknown>;
    for (const field of REREAD_DOC_FIELDS) {
      const to = num(row[field]);
      const from = doc[field] ?? null;
      if (to !== null && to !== from) out.push({ lineNo: null, field, from, to, ...texts(row, field, to, doc.printed) });
    }
  }
  return out;
}

const figure = (n: number | null): string => (n === null ? "nothing" : String(n));

export function changeCheck(c: RereadChange, taken: boolean): FieldCheck {
  const words = fieldWords(c.field);
  return {
    lineNo: c.lineNo,
    field: c.field,
    why: taken
      ? `the ${words} was read twice, first as ${figure(c.from)} and then as ${figure(c.to)}. ${figure(c.to)} was kept because the paper's own sums hold with it.${c.wasPrinted ? ` The first reading had it printed as "${c.wasPrinted.slice(0, 40)}".` : ""} Check it against the paper.`
      : `the ${words} was read twice, as ${figure(c.from)} and as ${figure(c.to)}, and neither reading makes the paper add up. The first was kept. Check it against the paper.`,
  };
}
