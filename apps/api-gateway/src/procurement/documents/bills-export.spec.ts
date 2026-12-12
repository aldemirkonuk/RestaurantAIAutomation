import {
  billOf,
  billsFile,
  type AccountCode,
  type BillClass,
  type BillPaper,
} from "./bills-export";
import type { LineIn, PurchaseClass } from "./purchases-by-category";

const KINDS: PurchaseClass[] = ["Wine", "Beer", "Spirits", "Food", "Not classed"];
const ALL: BillClass[] = [...KINDS, "N/A drinks", "Other", "Cider/Sake", "freight", "deposit", "discount"];
const CODES: AccountCode[] = ALL.map((c, i) => ({ class: c, account_code: String(500 + i), tax_type: "INPUT2" }));
const codeMap = (cs: AccountCode[] = CODES) => new Map(cs.map((c) => [c.class, c]));
const m = (c: number) => (c / 100).toFixed(2);

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function paper(over: Partial<BillPaper> = {}): BillPaper {
  return {
    id: "p1",
    doc_type: "invoice",
    doc_number: "INV-1",
    doc_date: "2026-11-03",
    vendor: "Kavaklidere",
    currency: "TRY",
    total: "121.00",
    tax: "11.00",
    freight: null,
    discount_total: null,
    deposit_total: null,
    ...over,
  };
}
const line = (cls: PurchaseClass | null, total: string | null, extra: Partial<LineIn> = {}): LineIn => ({
  document_id: "p1",
  line_no: 1,
  line_total: total,
  cls,
  ...extra,
});

/** Σ quantity × unit + tax per invoice number, read back out of a Xero file. */
function xeroTotals(csv: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of csv.trim().split("\r\n").slice(1)) {
    const c = row.split(",");
    const cents = (s: string) => Math.round(Number(s) * 100);
    out.set(c[1], (out.get(c[1]) ?? 0) + Number(c[5]) * cents(c[6]) + cents(c[9]));
  }
  return out;
}

describe("bills for the books: one paper", () => {
  it("one row per class, charges, deposit and discount apart; tax-exclusive rows tie to the total", () => {
    const b = billOf(
      paper({ total: "116.00", tax: "10.00", freight: "8.00", discount_total: "2.00" }),
      [line("Wine", "60.00"), line("Wine", "20.00", { line_no: 2 }), line("Food", "20.00", { line_no: 3 })],
      codeMap(),
      "xero",
    );
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(b.basis).toBe("Exclusive");
    expect(b.rows.map((r) => [r.cls, r.amount])).toEqual([
      ["Wine", 8000],
      ["Food", 2000],
      ["freight", 800],
      ["discount", -200],
    ]);
    expect(b.rows.reduce((s, r) => s + r.tax, 0)).toBe(1000);
    expect(b.rows.reduce((s, r) => s + r.amount + r.tax, 0)).toBe(11600);
    expect(b.rows[0].description).toBe("Wine · 2 lines · INV-1");
  });

  it("tax inside the prices: written before tax with the tax beside it, still tying", () => {
    const b = billOf(
      paper({ total: "110.00", tax: "10.00", tax_breakdown: [{ rate: 10, taxableBase: 100, amount: 10 }] }),
      [line("Wine", "110.00")],
      codeMap(),
      "xero",
    );
    expect(b.ok && b.basis).toBe("Inclusive");
    if (!b.ok) return;
    expect(b.rows[0]).toMatchObject({ amount: 10000, tax: 1000 });
  });

  it("tax printed as 0 is NoTax and a deposit row ties", () => {
    const b = billOf(paper({ total: "53.00", tax: "0", deposit_total: "3.00" }), [line("Beer", "50.00")], codeMap(), "qbo");
    expect(b.ok && b.basis).toBe("NoTax");
    if (!b.ok) return;
    expect(b.rows.map((r) => [r.cls, r.amount, r.tax])).toEqual([
      ["Beer", 5000, 0],
      ["deposit", 300, 0],
    ]);
  });

  it("an e-Fatura's deposit carries none of the tax: it sits on the goods", () => {
    const b = billOf(
      paper({ total: "113.00", tax: "10.00", deposit_total: "3.00", einvoice: { kind: "e-fatura" } }),
      [line("Wine", "100.00")],
      codeMap(),
      "xero",
    );
    expect(b.ok && b.basis).toBe("Exclusive");
    if (!b.ok) return;
    expect(b.rows.map((r) => [r.cls, r.amount, r.tax])).toEqual([
      ["Wine", 10000, 1000],
      ["deposit", 300, 0],
    ]);
  });

  it.each([
    ["a class with no code", paper(), [line("Spirits", "110.00")], codeMap(CODES.filter((c) => c.class !== "Spirits")), "xero", "Spirits has no account code"],
    ["no paper number", paper({ doc_number: " " }), [line("Wine", "110.00")], codeMap(), "xero", "no paper number"],
    ["no vendor", paper({ vendor: null }), [line("Wine", "110.00")], codeMap(), "xero", "names no vendor"],
    ["no currency", paper({ currency: null }), [line("Wine", "110.00")], codeMap(), "xero", "states no currency"],
    ["no tax figure", paper({ tax: null, total: "110.00" }), [line("Wine", "110.00")], codeMap(), "xero", "prints no tax figure"],
    ["an unread tax basis", paper({ total: "110.00", tax: "10.00" }), [line("Wine", "110.00")], codeMap(), "xero", "is not read"],
    ["rows that do not add up", paper({ total: "121.01", tax: "11.00" }), [line("Wine", "110.00")], codeMap(), "xero", "so it does not tie"],
    ["a line with no total", paper(), [line("Wine", null)], codeMap(), "xero", "line 1 has no total read"],
    ["Xero with no tax type", paper(), [line("Wine", "110.00")], codeMap(CODES.map((c) => ({ ...c, tax_type: null }))), "xero", "no tax type, and Xero needs one"],
    ["a QuickBooks credit memo", paper({ doc_type: "credit_memo" }), [line("Wine", "110.00")], codeMap(), "qbo", "takes no supplier credits"],
  ] as const)("holds %s, by name", (_n, p, ls, codes, fmt, words) => {
    const b = billOf(p, [...ls], codes, fmt);
    expect(b.ok).toBe(false);
    if (b.ok) return;
    expect(b.reason).toContain(words);
  });

  it("a tie that misses by one cent is held, never forced", () => {
    // NoTax, so the basis is known and only the sum is wrong.
    const b = billOf(paper({ total: "110.01", tax: "0" }), [line("Wine", "110.00")], codeMap(), "xero");
    expect(b.ok).toBe(false);
    if (b.ok) return;
    expect(b.reason).toBe("its rows come to 110.00 and it prints 110.01, so it does not tie");
  });

  it("QuickBooks takes the tax code as optional", () => {
    const b = billOf(paper(), [line("Wine", "110.00")], codeMap(CODES.map((c) => ({ ...c, tax_type: null }))), "qbo");
    expect(b.ok).toBe(true);
  });

  it("a credit memo is a Xero credit note: quantity -1, and the file keeps each paper's own currency", () => {
    const f = billsFile(
      [paper({ id: "a", doc_type: "credit_memo", doc_number: "CM-9" }), paper({ id: "b", doc_number: "EU-1", currency: "eur" })],
      new Map([
        ["a", [line("Wine", "110.00", { document_id: "a" })]],
        ["b", [line("Wine", "110.00", { document_id: "b" })]],
      ]),
      CODES,
      "xero",
    );
    expect([f.bills, f.creditNotes, f.held.length]).toEqual([1, 1, 0]);
    const rows = f.csv.trim().split("\r\n");
    expect(rows[0]).toBe("*ContactName,*InvoiceNumber,*InvoiceDate,*DueDate,Description,*Quantity,*UnitAmount,*AccountCode,*TaxType,TaxAmount,Currency");
    expect(rows[1]).toBe("Kavaklidere,CM-9,2026-11-03,,Wine · 1 line · CM-9,-1,110.00,500,INPUT2,-11.00,TRY");
    expect(rows[2].endsWith(",EUR")).toBe(true);
    expect(xeroTotals(f.csv)).toEqual(new Map([["CM-9", -12100], ["EU-1", 12100]]));
  });

  it("a credit memo read negative is the same credit note, never a +110 bill", () => {
    const neg = paper({ doc_type: "credit_memo", doc_number: "CM-1", total: "-110.00", tax: "0.00" });
    const f = billsFile([neg], new Map([["p1", [line("Wine", "-110.00")]]]), CODES, "xero");
    expect([f.bills, f.creditNotes, f.held]).toEqual([0, 1, []]);
    expect(f.csv.trim().split("\r\n")[1]).toBe("Kavaklidere,CM-1,2026-11-03,,Wine · 1 line · CM-1,-1,110.00,500,INPUT2,0.00,TRY");
    expect(xeroTotals(f.csv).get("CM-1")).toBe(-11000);
    const taxed = paper({ doc_type: "credit_memo", doc_number: "CM-2", total: "-121.00", tax: "-11.00" });
    const g = billsFile([taxed], new Map([["p1", [line("Wine", "-110.00")]]]), CODES, "xero");
    expect(g.held).toEqual([]);
    expect(xeroTotals(g.csv).get("CM-2")).toBe(-12100);
  });

  it("a credit memo that prints a negative total with a positive line is held, in words", () => {
    const mixed = paper({ doc_type: "credit_memo", doc_number: "CM-3", total: "-110.00", tax: "0.00" });
    const f = billsFile([mixed], new Map([["p1", [line("Wine", "-200.00"), line("Wine", "90.00", { line_no: 2 })]]]), CODES, "xero");
    expect([f.creditNotes, f.held.length]).toEqual([0, 1]);
    expect(f.held[0].reason).toContain("which way it runs is not read");
  });

  it("a vendor name that starts like a formula cannot run in a spreadsheet", () => {
    const f = billsFile([paper({ vendor: "=HYPERLINK(1)" })], new Map([["p1", [line("Wine", "110.00")]]]), CODES, "qbo");
    expect(f.csv.split("\r\n")[1]).toContain(",'=HYPERLINK(1),");
  });
});

describe("bills for the books: 2000 seeds, every exported paper ties to the cent", () => {
  it("ties every exported paper and names every held one", () => {
    let exported = 0;
    let held = 0;
    for (let seed = 1; seed <= 2000; seed++) {
      const r = rng(seed);
      const int = (n: number) => Math.floor(r() * n);
      const n = 1 + int(6);
      const lines: LineIn[] = Array.from({ length: n }, (_, i) =>
        line(KINDS[int(KINDS.length)], m(1 + int(90000)), { line_no: i + 1, document_id: `s${seed}` }),
      );
      const L = lines.reduce((s, l) => s + Math.round(Number(l.line_total) * 100), 0);
      const C = r() < 0.5 ? int(5000) : 0;
      const D = r() < 0.4 ? int(Math.min(L, 3000)) : 0;
      const shape = int(4); // 0 exclusive, 1 inclusive, 2 NoTax + deposit, 3 broken
      const T = shape === 2 ? 0 : 1 + int(Math.max(1, Math.floor(L / 5)));
      const dep = shape === 2 ? int(2000) : 0;
      const G = shape === 1 ? L + C - D : L + C - D + dep + T;
      const credit = r() < 0.2;
      const printedNeg = credit && int(2) === 1; // credit notes may print negative
      const sg = (c: number) => (printedNeg ? -c : c);
      const missingCode = shape === 3 && r() < 0.5;
      if (printedNeg) for (const l of lines) l.line_total = m(-Math.round(Number(l.line_total) * 100));
      const p = paper({
        id: `s${seed}`,
        doc_number: `N-${seed}`,
        doc_type: credit ? "credit_memo" : "invoice",
        total: m(sg(shape === 3 && !missingCode ? G + 1 + int(50) : G)),
        tax: m(sg(T)),
        freight: C ? m(sg(C)) : null,
        discount_total: D ? m(D) : null,
        deposit_total: dep ? m(sg(dep)) : null,
        tax_breakdown: shape === 1 ? [{ rate: 10, taxableBase: (G - T) / 100, amount: T / 100 }] : undefined,
      });
      const codes = missingCode ? CODES.filter((c) => c.class !== lines[0].cls) : CODES;
      const f = billsFile([p], new Map([[p.id, lines]]), codes, "xero");
      if (f.held.length) {
        held++;
        expect(f.held[0].reason.length).toBeGreaterThan(10);
        expect(f.held[0].docNumber).toBe(`N-${seed}`);
        if (missingCode) expect(f.held[0].reason).toContain("has no account code");
        expect(f.csv.trim().split("\r\n")).toHaveLength(1);
        continue;
      }
      expect(shape).not.toBe(3); // a broken paper is never exported
      exported++;
      expect(xeroTotals(f.csv).get(`N-${seed}`)).toBe((credit ? -1 : 1) * G);
    }
    // Not vacuous: most well-formed papers go out.
    expect(exported).toBeGreaterThan(1200);
    expect(held).toBeGreaterThan(400);
  });
});
