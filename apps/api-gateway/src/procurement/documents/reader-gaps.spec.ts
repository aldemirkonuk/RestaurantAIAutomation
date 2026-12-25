import { ConfigService } from "@nestjs/config";
import { DocumentExtractorService, SYSTEM_PROMPT } from "./document-extractor.service";

const svc = new DocumentExtractorService({ get: () => undefined } as unknown as ConfigService, {} as any, {} as any);
const read = (o: Record<string, unknown>) => svc.normalize(JSON.stringify({ docType: "invoice", currency: "TRY", ...o }), "test");
const goods = { description: "Rakı", qty: 2, uom: "bottle", unitPrice: 500, lineTotal: 1000 };

describe("a paper's own discount", () => {
  it("is filed as an amount off, also when it is printed with a minus", () => {
    const d = read({ discountTotal: -50, total: 950, lines: [goods] });
    expect(d.discountTotal).toBe(50);
    expect(d.tiesOut).toBe(true);
  });

  it("keeps the credit's own sign on a paper printed all in negatives", () => {
    const line = { ...goods, qty: -2, lineTotal: -1000 };
    const d = read({ docType: "credit_memo", discountTotal: -50, total: -1050, lines: [line] });
    expect(d.discountTotal).toBe(-50);
  });
});

describe("a paper with two tax rates and no single tax figure", () => {
  const rows = [
    { rate: 10, taxableBase: 500, amount: 50 },
    { rate: 20, taxableBase: 500, amount: 100 },
  ];

  it("files the sum of its rows as the tax", () => {
    const d = read({ tax: null, taxBreakdown: rows, total: 1150, lines: [goods] });
    expect(d.tax).toBe(150);
    expect(d.tiesOut).toBe(true);
  });

  it("leaves the tax empty when one row was not read", () => {
    const d = read({ tax: null, taxBreakdown: [rows[0], { ...rows[1], amount: null }], total: 1150, lines: [goods] });
    expect(d.tax).toBeNull();
  });

  it("never replaces a tax figure that is printed and could not be read", () => {
    const d = read({ tax: "15O", taxBreakdown: rows, total: 1150, lines: [goods] });
    expect(d.tax).toBeNull();
  });
});

describe("a quantity the paper does not print", () => {
  it("is asked for as null, never as 0", () => {
    expect(SYSTEM_PROMPT).toContain('"qty":null');
    expect(SYSTEM_PROMPT).not.toContain('"qty":0');
  });

  it("is unread when a 0 comes back beside goods that cost something", () => {
    const d = read({ total: 1000, lines: [{ ...goods, qty: 0 }] });
    expect(d.lines[0].unreadQty).toBe(true);
    expect(d.warnings.join(" ")).toContain("could not be read");
  });

  it("stays 0 when the paper prints the 0, or charges nothing", () => {
    const d = read({ total: 0, lines: [{ ...goods, qty: 0, lineTotal: 0 }, { ...goods, qty: 0, printed: { qty: "0" } }] });
    expect(d.lines.map((l) => l.unreadQty)).toEqual([undefined, undefined]);
  });

  it("is not missing from a price list, which orders nothing", () => {
    const d = read({ docType: "price_list", lines: [{ description: "Rakı", qty: null, uom: "bottle", unitPrice: 500 }] });
    expect(d.lines[0].unreadQty).toBe(true);
    expect(d.warnings.join(" ")).not.toContain("quantity");
  });
});

describe("a till receipt for goods the house bought", () => {
  it.each(["receipt", "till_receipt", "Cash register receipt", "fiş", "yazar kasa fişi"])("%s is an invoice", (docType) => {
    expect(read({ docType, total: 1000, lines: [goods] }).docType).toBe("invoice");
  });

  it.each(["goods receipt", "teslim fişi", "menu"])("%s is not guessed into one", (docType) => {
    const d = read({ docType, total: 1000, lines: [goods] });
    expect(d.docType).toBe("unknown");
    expect(d.warnings.join(" ")).toContain("not recognised");
  });

  it("without an amount stays unknown", () => {
    expect(read({ docType: "receipt", total: null, lines: [] }).docType).toBe("unknown");
  });
});

describe("two papers in one photo", () => {
  it("names the one that was not read", () => {
    const d = read({
      total: 1000,
      lines: [goods],
      otherPapers: [{ docType: "delivery_note", docNumber: "IRS-77", vendorName: "Doluca" }],
    });
    expect(d.warnings).toContain(
      "The photo shows another paper that was not read: delivery note no. IRS-77 from Doluca. Take a separate photo of it.",
    );
  });

  it("says nothing when there is one", () => {
    expect(read({ total: 1000, lines: [goods], otherPapers: [] }).warnings).toEqual([]);
  });
});

it("a ruble sign is one currency", () => {
  const d = read({ currency: "₽", total: "1 000,00 ₽", lines: [goods] });
  expect([d.currency, d.total]).toEqual(["RUB", 1000]);
});
