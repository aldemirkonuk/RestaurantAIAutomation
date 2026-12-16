/**
 * VERIFIED PAPERS AS ONE CSV (r106 g5).
 *
 * Pure: rows in, text out. Money is carried as INTEGER CENTS, never a float
 * sum, so the totals row is the exact sum of the rows above it and a
 * spreadsheet's own total ties to the cent. A cell the paper left empty is
 * empty, never 0.
 *
 * The currency/tax-basis column says "not stated" because main stores no tax
 * basis per paper yet (#2029 / #1813 carry it); the column exists now so the
 * file's shape does not change when they land.
 *
 * Totals are keyed by currency and by what a paper's money is: invoices and
 * credit memos are the money owed and share one "Total" per currency, the memo
 * coming off; every other paper type (a packing slip, a statement, an
 * unlabelled paper) repeats money an invoice already bills and keeps a
 * "Total <type>" row of its own, never added in. A Total column no paper
 * printed is empty, and one some papers left out says "n of m papers printed
 * no <column>" in the basis cell.
 */
export interface ExportRow {
  doc_number: string | null;
  doc_date: string | null;
  doc_type: string | null;
  vendor: string | null;
  currency: string | null;
  subtotal: number | string | null;
  freight: number | string | null;
  tax: number | string | null;
  total: number | string | null;
}

export const EXPORT_COLUMNS = [
  "Paper number",
  "Date",
  "Type",
  "Vendor",
  "Currency",
  "Subtotal",
  "Freight",
  "Tax",
  "Total",
  "Currency and tax basis",
] as const;

/** A decimal string or number to whole cents; null when the paper printed none. */
export function toCents(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) {
    const n = Number(s);
    return Number.isFinite(n) ? Math.round(n * 100) : null;
  }
  const frac = (m[3] ?? "").padEnd(3, "0");
  let cents = Number(m[2]) * 100 + Number(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) cents += 1;
  return m[1] ? -cents : cents;
}

export function formatCents(c: number | null): string {
  if (c === null) return "";
  const neg = c < 0;
  const a = Math.abs(c);
  return `${neg ? "-" : ""}${Math.floor(a / 100)}.${String(a % 100).padStart(2, "0")}`;
}

/** Quote a cell; neutralise a leading formula character so a vendor name cannot run in a spreadsheet. */
export function cell(v: string | null): string {
  if (v === null || v === "") return "";
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const MONEY_COLUMNS = ["subtotal", "freight", "tax", "total"] as const;

/**
 * A credit memo's money comes off (r111 invoices-r111-2, walk F11): each of its
 * figures is printed with a minus and its Total subtracts it, the same sign
 * rule the lines file and purchases by category use, so the three files give
 * one house the same Total to the cent. The row is signed too, not only the
 * Total, so a spreadsheet's own sum of the rows still equals the Total row.
 */
export const paperSign = (docType: string | null): 1 | -1 => (docType === "credit_memo" ? -1 : 1);

/**
 * A paper's figures in cents, a credit memo's as amounts credited (positive),
 * so paperSign turns them once. INVARIANT: a credit memo's total comes off by
 * its magnitude, however its minus was stored.
 *
 * The stored sign is not one convention: the EDI 812 reader files magnitudes
 * (x12-credit.ts), the photo and PDF reader files what the paper prints, and
 * credit notes print a minus on every figure or only on the total. So the
 * total, the header's other figures and the lines each say their own way by
 * their first figure that is not 0. Within a group the signs are kept: freight
 * withheld from a credit stays opposite to the goods. Only a credit memo is
 * turned; any other paper's minus is the paper's own.
 */
export function creditedCents(
  p: ExportRow,
  lines: Array<{ line_total: number | string | null; deposit?: number | string | null }> = [],
): { header: Array<number | null>; nets: Array<number | null>; deposits: Array<number | null> } {
  const [subtotal, freight, tax, total] = [p.subtotal, p.freight, p.tax, p.total].map(toCents);
  const nets = lines.map((l) => toCents(l.line_total));
  const deposits = lines.map((l) => toCents(l.deposit));
  if (paperSign(p.doc_type) === 1) return { header: [subtotal, freight, tax, total], nets, deposits };
  const turn = (...says: Array<number | null>) => {
    const minus = (says.find((c) => c) ?? 0) < 0;
    return (c: number | null) => (c !== null && minus ? 0 - c : c);
  };
  const sum = (xs: Array<number | null>) => xs.reduce<number>((a, c) => a + (c ?? 0), 0);
  const part = turn(subtotal, tax, total, freight);
  const line = turn(sum(nets), sum(deposits), total);
  return {
    header: [part(subtotal), part(freight), part(tax), turn(total)(total)],
    nets: nets.map(line),
    deposits: deposits.map(line),
  };
}

/**
 * One total per (currency, money kind). INVARIANTS: two amounts are added only
 * when both papers state the same currency (r109, DD-r109-8b) AND carry the
 * same kind of money. Invoices and credit memos are the money owed: they share
 * one "Total" and the memo comes off (r111 invoices-r111-2), so the papers file,
 * the lines file and purchases by category agree to the cent. Any other paper
 * type is never added to an invoice (r106 fz: an invoice, its packing slip and
 * the vendor's statement of it summed to 3200.00 when the house owed 800.00);
 * each keeps its own "Total <type>" (train B4 joins the two rules). A paper that states no currency
 * is added to nothing: its money could be either, and one Total row says so in
 * words. An empty cell is never 0, and a column only SOME papers printed
 * totals the ones that did and says how many printed none (r109, #2539).
 */
export function verifiedCsv(rows: ExportRow[]): string {
  const lines: string[] = [EXPORT_COLUMNS.join(",")];
  /** `type` is null for the owed money (invoices and credit memos). */
  type Acc = { cur: string; type: string | null; n: number; sum: number[]; nulls: number[] };
  const sums = new Map<string, Acc>();
  let unstated = 0;
  for (const r of rows) {
    const cur = (r.currency ?? "").trim().toUpperCase();
    const type = (r.doc_type ?? "").trim();
    // A credit memo comes off (r111 invoices-r111-2): its row and the Total are signed.
    const sign = paperSign(r.doc_type);
    const cents = creditedCents(r).header.map((c) => (c === null ? null : sign * c || 0));
    if (!cur) unstated += 1;
    else {
      // Invoices and credit memos are one money (owed); every other type keeps its own.
      const owed = type === "invoice" || type === "credit_memo";
      const key = `${cur}\u0000${owed ? "\u0001owed" : type}`;
      const s = sums.get(key) ?? { cur, type: owed ? null : type, n: 0, sum: [0, 0, 0, 0], nulls: [0, 0, 0, 0] };
      s.n += 1;
      cents.forEach((c, i) => {
        if (c === null) s.nulls[i] += 1;
        else s.sum[i] += c;
      });
      sums.set(key, s);
    }
    lines.push(
      [
        cell(r.doc_number),
        cell(r.doc_date),
        cell(r.doc_type),
        cell(r.vendor),
        cell(cur || null),
        ...cents.map(formatCents),
        "not stated",
      ].join(","),
    );
  }
  for (const s of sums.values()) {
    // A column no paper printed stays empty; a column some papers left out says
    // how many, so the total does not read as the book.
    const figures = s.sum.map((v, i) => (s.nulls[i] === s.n ? "" : formatCents(v)));
    const notes = MONEY_COLUMNS.flatMap((name, i) =>
      s.nulls[i] > 0 && s.nulls[i] < s.n ? [`${s.nulls[i]} of ${s.n} papers ${s.nulls[i] === 1 ? "prints" : "print"} no ${name}; not in this total`] : [],
    );
    lines.push(
      [s.type === null ? "Total" : `Total ${s.type || "unlabelled"}`, "", "", "", cell(s.cur), ...figures, cell(notes.join("; ") || null)].join(","),
    );
  }
  if (unstated > 0)
    lines.push(
      [
        "Total",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        `${unstated} ${unstated === 1 ? "paper states" : "papers state"} no currency; not added up`,
      ].join(","),
    );
  return lines.join("\r\n") + "\r\n";
}

/**
 * Split `target` cents (either sign) over `weights` (cents, each > 0) pro
 * rata, by largest remainder: floor shares of |target|, then one cent each to
 * the largest remainders, ties to the earlier class. Σ shares = target.
 */
export function allocateSigned(weights: number[], target: number): number[] {
  const w = weights.map((x) => BigInt(Math.max(0, Math.round(x))));
  const W = w.reduce((a, b) => a + b, 0n);
  if (W === 0n) return weights.map(() => 0);
  const neg = target < 0;
  const T = BigInt(Math.abs(Math.round(target)));
  const q = w.map((x) => (T * x) / W);
  const r = w.map((x, i) => T * x - q[i] * W);
  let left = T - q.reduce((a, b) => a + b, 0n);
  const order = r
    .map((x, i) => ({ x, i }))
    .sort((a, b) => (a.x === b.x ? a.i - b.i : a.x > b.x ? -1 : 1));
  for (let k = 0; left > 0n; k++, left--) q[order[k].i] += 1n;
  return q.map((x) => (neg ? 0 - Number(x) : Number(x)));
}

export const LINE_EXPORT_COLUMNS = [
  "Paper number",
  "Date",
  "Type",
  "Vendor",
  "Currency",
  "Line",
  "Description",
  "Category",
  "VAT rate",
  "Net",
  "Tax share",
  "Deposit",
] as const;

/** One paper of the lines view: its row and its lines, each already classed. */
export interface LineExportPaper extends ExportRow {
  lines: Array<{
    line_no?: number | null;
    description?: string | null;
    line_total: number | string | null;
    deposit?: number | string | null;
    vat_rate_percent?: number | string | null;
    cls: string | null;
  }>;
}

/**
 * The verified papers one row per line (r110 g4, ?lines=1). A line's
 * category is the class of the good it is linked to ('Not classed' when it is
 * linked to none). Its VAT rate is the printed one, else 'rate not printed'.
 * Its tax share is the paper's printed tax spread over its lines by net, by
 * largest remainder, so a paper's shares sum to its tax to the cent; a line
 * printed no tax of its own. A credit memo's figures are negative. One Total
 * row per currency; a paper with no currency is added to nothing.
 */
export function verifiedLinesCsv(papers: LineExportPaper[]): string {
  const out: string[] = [LINE_EXPORT_COLUMNS.join(",")];
  type Sum = { net: number; tax: number; dep: number };
  const sums = new Map<string, Sum>();
  let unstated = 0;
  for (const p of papers) {
    const cur = (p.currency ?? "").trim().toUpperCase();
    const sign = paperSign(p.doc_type);
    const { header, nets, deposits } = creditedCents(p, p.lines);
    const [, , taxCents, total] = header;
    // A line whose net was not read has no tax share: its share is unknown, not
    // 0.00. When no line has a net, none has a share and the paper's tax stays
    // in the paper's own row below.
    const weights = nets.map((n) => Math.max(0, n ?? 0));
    const spread = taxCents !== null && weights.some((w) => w > 0) ? allocateSigned(weights, taxCents) : null;
    const shares = nets.map((n, i) => (spread === null || n === null ? null : spread[i]));
    if (!cur) unstated += 1;
    const s = sums.get(cur) ?? { net: 0, tax: 0, dep: 0 };
    p.lines.forEach((l, i) => {
      const net = nets[i] === null ? null : sign * (nets[i] as number) || 0;
      const tax = shares[i] === null ? null : sign * (shares[i] as number) || 0;
      const dc = deposits[i];
      const dep = dc === null ? null : sign * dc || 0;
      const r = l.vat_rate_percent;
      const rate =
        r === null || r === undefined || r === "" || !Number.isFinite(Number(r))
          ? "rate not printed"
          : `${Number(r)}%`;
      if (cur) {
        s.net += net ?? 0;
        s.tax += tax ?? 0;
        s.dep += dep ?? 0;
      }
      out.push(
        [
          cell(p.doc_number),
          cell(p.doc_date),
          cell(p.doc_type),
          cell(p.vendor),
          cell(cur || null),
          l.line_no == null ? "" : String(l.line_no),
          cell(l.description ?? null),
          cell(l.cls ?? "Not classed"),
          cell(rate),
          formatCents(net),
          formatCents(tax),
          formatCents(dep),
        ].join(","),
      );
    });
    // What the lines do not explain: the paper's charges, discounts, rounding,
    // and any tax or line money that was not read. Without this row the lines'
    // Total would disagree with the papers file for the same papers (r110 F11).
    // A paper with no lines is one row saying so, with its total.
    const knownDeposits = deposits.reduce<number>((a, d) => a + (d ?? 0), 0);
    const knownNet = nets.reduce<number>((a, n) => a + (n ?? 0), 0);
    const knownTax = shares.reduce<number>((a, t) => a + (t ?? 0), 0);
    const rest =
      p.lines.length === 0
        ? total
        : total === null
          ? null
          : total - knownNet - knownTax - knownDeposits;
    if (p.lines.length === 0 || (rest !== null && rest !== 0)) {
      const net = rest === null ? null : sign * rest || 0;
      if (cur) s.net += net ?? 0;
      out.push(
        [
          cell(p.doc_number),
          cell(p.doc_date),
          cell(p.doc_type),
          cell(p.vendor),
          cell(cur || null),
          "",
          cell(
            p.lines.length === 0
              ? `no lines read; paper total ${total === null ? "not read" : formatCents(total)}`
              : "charges; discounts; rounding; money not read on a line",
          ),
          "",
          "",
          formatCents(net),
          "",
          "",
        ].join(","),
      );
    }
    if (cur) sums.set(cur, s);
  }
  for (const [cur, s] of sums)
    out.push(
      ["Total", "", "", "", cell(cur), "", "", "", "", formatCents(s.net), formatCents(s.tax), formatCents(s.dep)].join(","),
    );
  if (unstated > 0)
    out.push(
      [
        "Total", "", "", "", "", "", "", "", "", "", "",
        `${unstated} ${unstated === 1 ? "paper states" : "papers state"} no currency; not added up`,
      ].join(","),
    );
  return out.join("\r\n") + "\r\n";
}
