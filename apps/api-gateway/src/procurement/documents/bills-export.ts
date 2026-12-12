/**
 * BILLS FOR THE BOOKS (r114 invoices-g1).
 *
 * A verified invoice goes to Xero or QuickBooks as a bill, a verified credit
 * memo as a credit note, one row per class the paper bought, each on the
 * account the house named for that class (`house_account_codes`).
 *
 * INVARIANT: for every paper written to the file, in the paper's own
 * currency, Σ (row amount + row tax) = the total the paper prints, to the
 * cent. A paper that cannot be made to tie is HELD and named with the reason;
 * it is never forced (no plug row, no rounding row, no default account).
 *
 *  - Rows are Quantity 1 (−1 for a credit note in Xero) at an amount in whole
 *    cents. Never qty × unit price: the books recompute qty × unit at 4 dp
 *    and the drift breaks the tie.
 *  - A class row is Σ that class's line nets. The paper's charges (freight,
 *    fuel, split case, delivery, other) are one "freight" row, its deposits a
 *    "deposit" row, its header discount a negative "discount" row. Nothing is
 *    spread over the classes, so each row says what the paper printed.
 *  - Tax: the paper's printed tax is put on its non-deposit rows pro rata by
 *    largest remainder, so Σ row tax = the printed tax exactly. Whether the
 *    printed prices hold that tax is read by `paperTaxFacts` (ADR 0359 C3),
 *    never assumed. Every row is then written tax-exclusive (amount before
 *    tax, tax beside it): one file imports under one "amounts are" setting,
 *    and a paper priced with tax inside still ties, because its rows are
 *    gross − tax + tax.
 *  - A paper that prints tax 0 is NoTax. One that prints no tax figure is
 *    held: whether its prices hold tax is not known.
 *  - QuickBooks' bill import takes no supplier credits, so a credit memo is
 *    held for QuickBooks by name, never written as a negative bill.
 */
import { paperTaxFacts, type PaperTaxLine } from "../canonical/paper-tax-facts";
import type { PrintedTaxBasis } from "../landed-cost";
import { allocateSigned, cell, formatCents, toCents } from "./documents-export";
import { CLASSES, PURCHASE_DOC_TYPES, type LineIn, type PaperIn } from "./purchases-by-category";

export type BillFormat = "xero" | "qbo";
export const BILL_FORMATS: readonly BillFormat[] = ["xero", "qbo"];

/** Every row class a bill can carry: the purchase classes, then the paper's own figures. */
export const BILL_CLASSES = [...CLASSES, "freight", "deposit", "discount"] as const;
export type BillClass = (typeof BILL_CLASSES)[number];

export const CLASS_WORDS: Record<BillClass, string> = {
  Wine: "Wine",
  Beer: "Beer",
  Spirits: "Spirits",
  "Cider/Sake": "Cider/Sake",
  "N/A drinks": "N/A drinks",
  Food: "Food",
  Other: "Other",
  "Not classed": "Not classed",
  freight: "Charges",
  deposit: "Deposits",
  discount: "Discount",
};

export interface AccountCode {
  class: BillClass;
  account_code: string;
  tax_type: string | null;
}

export interface BillPaper extends PaperIn {
  doc_number: string | null;
  doc_date: string | null;
  /** The vendor's name as the house knows it, else as the paper printed it. */
  vendor: string | null;
  /** `extracted->taxBreakdown` and `extracted->einvoice`, for the tax reading. */
  tax_breakdown?: unknown;
  einvoice?: unknown;
}

export interface BillRow {
  documentId: string;
  cls: BillClass;
  /** Before tax, in cents, as the paper's own sign reads (a discount is negative). */
  amount: number;
  tax: number;
  accountCode: string;
  taxType: string | null;
  description: string;
}

export type BillBasis = "Exclusive" | "Inclusive" | "NoTax";

export type PaperBill =
  | { ok: true; credit: boolean; basis: BillBasis; rows: BillRow[]; total: number }
  | { ok: false; reason: string };

export interface HeldPaper {
  documentId: string;
  docNumber: string | null;
  vendor: string | null;
  reason: string;
}

export interface BillsFile {
  format: BillFormat;
  csv: string;
  bills: number;
  creditNotes: number;
  held: HeldPaper[];
}

const BASIS: Record<PrintedTaxBasis, BillBasis> = {
  excludes_tax: "Exclusive",
  includes_tax: "Inclusive",
};

const CHARGE_FIELDS = [
  "freight",
  "fuel_surcharge",
  "split_case_fee",
  "delivery_fee",
  "other_charges",
] as const;

const c0 = (v: unknown) => toCents(v as number | string | null) ?? 0;
const money = (c: number) => formatCents(c);

const NEG_PAPER_FIELDS = [
  "total",
  "tax",
  "freight",
  "fuel_surcharge",
  "split_case_fee",
  "delivery_fee",
  "other_charges",
  "deposit_total",
] as const;

const flip = <V extends number | string | null | undefined>(v: V): V | string => {
  const c = toCents(v);
  return c === null ? v : formatCents(-c);
};

/**
 * A credit memo whose figures were read negative (credit notes print negative)
 * is the same credit as one read positive: the doc type already gives the
 * direction. Flip every figure to its magnitude so the file does not write a
 * -1 x -110.00 line, which Xero files as a +110 bill. A paper that mixes
 * signs is not a clean credit, so it is held rather than guessed at.
 */
function creditMagnitudes(
  paper: BillPaper,
  lines: LineIn[],
): { paper: BillPaper; lines: LineIn[] } | { reason: string } | null {
  const G = toCents(paper.total as number | string | null);
  if (paper.doc_type !== "credit_memo" || G === null || G >= 0) return null;
  const positive = [
    ...NEG_PAPER_FIELDS.filter((f) => f !== "total").map((f) => paper[f]),
    ...lines.flatMap((l) => [l.line_total, l.deposit]),
  ].some((v) => (toCents(v as number | string | null) ?? 0) > 0);
  if (positive)
    return {
      reason:
        "it is a credit memo that prints a negative total but carries a positive line or charge, so which way it runs is not read",
    };
  const out: BillPaper = { ...paper };
  for (const f of NEG_PAPER_FIELDS) if (paper[f] != null && paper[f] !== "") (out as unknown as Record<string, unknown>)[f] = flip(paper[f]);
  if (Array.isArray(paper.tax_breakdown))
    out.tax_breakdown = paper.tax_breakdown.map((b) =>
      b && typeof b === "object"
        ? Object.fromEntries(
            Object.entries(b as Record<string, unknown>).map(([k, v]) =>
              (k === "taxableBase" || k === "amount") && typeof v === "number" ? [k, Math.abs(v)] : [k, v],
            ),
          )
        : b,
    );
  return {
    paper: out,
    lines: lines.map((l) => ({
      ...l,
      line_total: l.line_total == null || l.line_total === "" ? l.line_total : flip(l.line_total),
      deposit: l.deposit == null || l.deposit === "" ? l.deposit : flip(l.deposit),
    })),
  };
}

/** One paper as a bill, or the reason it is held. Pure. */
export function billOf(
  paper: BillPaper,
  lines: LineIn[],
  codes: Map<BillClass, AccountCode>,
  format: BillFormat,
): PaperBill {
  const flipped = creditMagnitudes(paper, lines);
  if (flipped) {
    if ("reason" in flipped) return { ok: false, reason: flipped.reason };
    return billOf(flipped.paper, flipped.lines, codes, format);
  }
  const why: string[] = [];
  const credit = paper.doc_type === "credit_memo";
  if (!(PURCHASE_DOC_TYPES as readonly string[]).includes(String(paper.doc_type ?? "")))
    return { ok: false, reason: "it is not an invoice or a credit memo, so it is not a bill" };
  if (credit && format === "qbo")
    return {
      ok: false,
      reason:
        "it is a credit memo, and QuickBooks' bill import takes no supplier credits; enter it in QuickBooks as a supplier credit by hand",
    };
  if (!String(paper.doc_number ?? "").trim()) why.push("it has no paper number, and the books need the bill's number");
  if (!String(paper.vendor ?? "").trim()) why.push("it names no vendor, and the books need the contact");
  if (!String(paper.currency ?? "").trim()) why.push("it states no currency");
  if (!paper.doc_date) why.push("it has no date");
  const G = toCents(paper.total as number | string | null);
  if (G === null) why.push("it prints no total, so nothing can tie to it");

  // Rows from what the paper printed, each on its own class.
  const gross = new Map<BillClass, number>();
  const count = new Map<BillClass, number>();
  const add = (k: BillClass, c: number) => gross.set(k, (gross.get(k) ?? 0) + c);
  const unread = lines.filter((l) => toCents(l.line_total as number | string | null) === null);
  if (unread.length)
    why.push(
      `${unread.length === 1 ? `line ${unread[0].line_no ?? "?"} has` : `${unread.length} lines have`} no total read, so ${unread.length === 1 ? "its" : "their"} money has no class`,
    );
  let lineDeposits = 0;
  let anyLineDeposit = false;
  for (const l of lines) {
    const k: BillClass = l.cls ?? "Not classed";
    add(k, c0(l.line_total));
    count.set(k, (count.get(k) ?? 0) + 1);
    if (l.deposit != null && l.deposit !== "") {
      anyLineDeposit = true;
      lineDeposits += c0(l.deposit);
    }
  }
  add("freight", CHARGE_FIELDS.reduce((s, f) => s + c0(paper[f]), 0));
  add("deposit", anyLineDeposit ? lineDeposits : c0(paper.deposit_total));
  add("discount", -Math.abs(c0(paper.discount_total)));
  const kept = BILL_CLASSES.filter((k) => (gross.get(k) ?? 0) !== 0);
  if (G !== null && kept.length === 0) why.push("it has no amount to post");

  // Tax: printed, and its basis read from the paper's own figures.
  const T = toCents(paper.tax as number | string | null);
  let basis: BillBasis | null = null;
  if (T === null) why.push("it prints no tax figure, so whether its prices hold tax is not known");
  else if (T < 0) why.push("it prints a negative tax");
  else if (T === 0) basis = "NoTax";
  else {
    const facts = paperTaxFacts(
      {
        tax: paper.tax,
        total: paper.total,
        discount_total: paper.discount_total,
        deposit_total: paper.deposit_total,
        freight: paper.freight,
        fuel_surcharge: paper.fuel_surcharge,
        split_case_fee: paper.split_case_fee,
        delivery_fee: paper.delivery_fee,
        other_charges: paper.other_charges,
        tax_breakdown: paper.tax_breakdown,
        einvoice: paper.einvoice,
      },
      lines.map((l, i): PaperTaxLine => {
        const t = l.line_total == null || l.line_total === "" ? null : Number(l.line_total);
        return {
          kind: t === null ? "open" : "value",
          printedTotal: t,
          input: {
            line_no: l.line_no ?? i + 1,
            qty: null,
            uom: null,
            pack_size: null,
            price_base_qty: null,
            unit_price: null,
            line_total: t,
            allowance: null,
            deposit: l.deposit == null || l.deposit === "" ? null : Number(l.deposit),
            price_tax_basis: null,
            vat_rate_percent: null,
            listed_bottles: null,
          },
          printedRatePercent:
            l.vat_rate_percent == null || l.vat_rate_percent === "" ? null : Number(l.vat_rate_percent),
        };
      }),
    );
    if (facts.basis) basis = BASIS[facts.basis];
    else
      why.push(
        `whether its prices include its tax of ${money(T)} is not read${facts.said ? ` (${facts.said.replace(/\.$/, "")})` : ""}`,
      );
  }

  // Accounts: every row needs one, and Xero needs the tax type too.
  for (const k of kept) {
    const code = codes.get(k);
    if (!code || !code.account_code.trim()) why.push(`${CLASS_WORDS[k]} has no account code`);
    else if (format === "xero" && !code.tax_type?.trim())
      why.push(`${CLASS_WORDS[k]} has an account but no tax type, and Xero needs one`);
  }

  if (why.length || basis === null || G === null || T === null) return { ok: false, reason: why.join("; ") };

  // The tax over the rows that carry it (not deposits), largest remainder.
  const taxed = kept.filter((k) => k !== "deposit");
  const shares =
    basis === "NoTax"
      ? taxed.map(() => 0)
      : allocateSigned(
          taxed.map((k) => gross.get(k) ?? 0),
          T,
        );
  const taxOf = new Map<BillClass, number>(taxed.map((k, i) => [k, shares[i]]));
  const placed = shares.reduce((s, x) => s + x, 0);
  if (basis !== "NoTax" && placed !== T)
    return { ok: false, reason: `its tax of ${money(T)} has no goods row to sit on` };

  const rows: BillRow[] = kept.map((k) => {
    const g = gross.get(k) ?? 0;
    const tax = taxOf.get(k) ?? 0;
    const n = count.get(k) ?? 0;
    const code = codes.get(k) as AccountCode;
    return {
      documentId: paper.id,
      cls: k,
      amount: basis === "Inclusive" ? g - tax : g,
      tax,
      accountCode: code.account_code.trim(),
      taxType: code.tax_type?.trim() || null,
      description: n
        ? `${CLASS_WORDS[k]} · ${n} ${n === 1 ? "line" : "lines"} · ${String(paper.doc_number).trim()}`
        : `${CLASS_WORDS[k]} · ${String(paper.doc_number).trim()}`,
    };
  });
  const sum = rows.reduce((s, r) => s + r.amount + r.tax, 0);
  if (sum !== G)
    return {
      ok: false,
      reason: `its rows come to ${money(sum)} and it prints ${money(G)}, so it does not tie`,
    };
  return { ok: true, credit, basis, rows, total: G };
}

export const XERO_COLUMNS = [
  "*ContactName",
  "*InvoiceNumber",
  "*InvoiceDate",
  "*DueDate",
  "Description",
  "*Quantity",
  "*UnitAmount",
  "*AccountCode",
  "*TaxType",
  "TaxAmount",
  "Currency",
] as const;

export const QBO_COLUMNS = [
  "Bill No",
  "Supplier",
  "Bill Date",
  "Due Date",
  "Account",
  "Line Description",
  "Line Amount",
  "Line Tax Code",
  "Line Tax Amount",
  "Currency",
] as const;

/**
 * Every paper as a bill row set, or held. The due date is left empty: no
 * paper column holds one, and the books fill it from the contact's own terms
 * rather than from a date this file would have to invent.
 */
export function billsFile(
  papers: BillPaper[],
  linesByPaper: Map<string, LineIn[]>,
  codes: AccountCode[],
  format: BillFormat,
): BillsFile {
  const map = new Map<BillClass, AccountCode>(codes.map((c) => [c.class, c]));
  const out: string[] = [(format === "xero" ? XERO_COLUMNS : QBO_COLUMNS).join(",")];
  const held: HeldPaper[] = [];
  let bills = 0;
  let creditNotes = 0;
  for (const p of papers) {
    const b = billOf(p, linesByPaper.get(p.id) ?? [], map, format);
    if (!b.ok) {
      held.push({ documentId: p.id, docNumber: p.doc_number ?? null, vendor: p.vendor ?? null, reason: b.reason });
      continue;
    }
    if (b.credit) creditNotes++;
    else bills++;
    const cur = String(p.currency).trim().toUpperCase();
    const day = String(p.doc_date).slice(0, 10);
    for (const r of b.rows) {
      const cells =
        format === "xero"
          ? [
              cell(p.vendor),
              cell(p.doc_number),
              day,
              "",
              cell(r.description),
              // Xero files a bill whose lines come to less than nothing as a credit note.
              b.credit ? "-1" : "1",
              money(r.amount),
              cell(r.accountCode),
              cell(r.taxType),
              money(b.credit ? -r.tax : r.tax),
              cur,
            ]
          : [
              cell(p.doc_number),
              cell(p.vendor),
              day,
              "",
              cell(r.accountCode),
              cell(r.description),
              money(r.amount),
              cell(r.taxType),
              money(r.tax),
              cur,
            ];
      out.push(cells.join(","));
    }
  }
  return { format, csv: out.join("\r\n") + "\r\n", bills, creditNotes, held };
}
