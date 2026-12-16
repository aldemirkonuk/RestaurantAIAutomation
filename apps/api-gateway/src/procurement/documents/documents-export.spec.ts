import { HttpException } from "@nestjs/common";
import { DocumentsController } from "./documents.controller";
import { formatCents, toCents, verifiedCsv, verifiedLinesCsv, type ExportRow } from "./documents-export";
import { purchasesByCategory } from "./purchases-by-category";

const row = (o: Partial<ExportRow> = {}): ExportRow => ({
  doc_number: "A-1", doc_date: "2026-11-01", doc_type: "invoice", vendor: "Acme",
  currency: "USD", subtotal: "10.10", freight: null, tax: "0.30", total: "10.40", ...o,
});

describe("verified papers CSV: exact decimals (r106 g5)", () => {
  it("a seeded property: the totals row is the exact cent-sum of the rows, whatever the floats", () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let run = 0; run < 200; run++) {
      const rows = Array.from({ length: 1 + Math.floor(rnd() * 30) }, () =>
        row({ total: (Math.floor(rnd() * 1_000_000) / 100).toFixed(2), subtotal: null, tax: null }),
      );
      const expected = rows.reduce((a, r) => a + (toCents(r.total) ?? 0), 0);
      const csv = verifiedCsv(rows).trim().split("\r\n");
      const totalLine = csv[csv.length - 1].split(",");
      expect(totalLine[0]).toBe("Total");
      expect(totalLine[8]).toBe(formatCents(expected));
      const summed = csv.slice(1, -1).reduce((a, l) => a + (toCents(l.split(",")[8]) ?? 0), 0);
      expect(summed).toBe(expected);
    }
  });
  it("0.1 + 0.2 style floats do not leak: 10.10 + 0.30 is 10.40", () => {
    expect(formatCents((toCents("10.10") ?? 0) + (toCents("0.30") ?? 0))).toBe("10.40");
  });
  it("an unprinted figure is empty, never 0; currencies never share a total; basis says not stated", () => {
    const csv = verifiedCsv([row({ freight: null }), row({ currency: "TRY", total: "5.00" })]);
    expect(csv).toContain("A-1,2026-11-01,invoice,Acme,USD,10.10,,0.30,10.40,not stated");
    expect(csv.match(/^Total,/gm)?.length).toBe(2);
  });
  it("a packing slip or a statement is never added to the invoice it repeats; a credit memo comes off (r106 fz, r111-2)", () => {
    const csv = verifiedCsv([
      row({ doc_number: "I-1", doc_type: "invoice", total: "1000.00" }),
      row({ doc_number: "P-1", doc_type: "packing_slip", total: "1000.00" }),
      row({ doc_number: "S-1", doc_type: "statement", total: "1000.00" }),
      row({ doc_number: "C-1", doc_type: "credit_memo", total: "200.00" }),
    ]);
    const totals = csv.split("\r\n").filter((l) => l.startsWith("Total"));
    expect(totals.map((l) => l.split(",")[0])).toEqual(["Total", "Total packing_slip", "Total statement"]);
    // 1000.00 billed less the 200.00 memo: what the house owes (r106 fz's own figure).
    expect(totals.map((l) => l.split(",")[8])).toEqual(["800.00", "1000.00", "1000.00"]);
    expect(csv).not.toContain("3200.00");
  });
  it("a column no paper printed totals empty, and one some left out says how many (r106 fz)", () => {
    const none = verifiedCsv([row({ freight: null }), row({ freight: null })]).split("\r\n").find((l) => l.startsWith("Total,"))!.split(",");
    expect(none[6]).toBe("");
    const some = verifiedCsv([row({ total: "5.00" }), row({ total: null }), row({ total: "7.00" })]).split("\r\n").find((l) => l.startsWith("Total,"))!.split(",");
    expect(some[8]).toBe("12.00");
    expect(some[9]).toBe("1 of 3 papers prints no total; not in this total");
  });
  it("a column only some papers printed totals the ones that did and says how many did not", () => {
    // 9 TRY papers print tax, 1 is tax-inclusive and prints none; every paper prints a total.
    const papers = Array.from({ length: 10 }, (_, i) =>
      row({ currency: "TRY", doc_number: `T-${i}`, subtotal: null, freight: null, tax: i === 9 ? null : "1.00", total: "10.00" }),
    );
    const total = verifiedCsv(papers).trim().split("\r\n").pop()!;
    expect(total).toBe("Total,,,,TRY,,,9.00,100.00,1 of 10 papers prints no tax; not in this total");
  });
  it("an unread total is said too, and a column nobody or everybody printed needs no word", () => {
    const papers = [row({ total: null }), row({ total: "5.00" }), row({ total: "6.00" })];
    const total = verifiedCsv(papers).trim().split("\r\n").pop()!;
    expect(total).toBe("Total,,,,USD,30.30,,0.90,11.00,1 of 3 papers prints no total; not in this total");
    // freight printed by none: empty, no note for it
    expect(total).not.toContain("freight");
  });
  it("a vendor name cannot open as a formula", () => {
    expect(verifiedCsv([row({ vendor: "=HYPERLINK(1)" })])).toContain("'=HYPERLINK(1)");
  });
});

describe("DocumentsController.exportVerified (r106 g5)", () => {
  const calls: [string, unknown][] = [];
  let result: any;
  const chain: any = {
    from: jest.fn(() => chain),
    select: jest.fn(() => chain),
    eq: jest.fn((k: string, v: unknown) => (calls.push([k, v]), chain)),
    order: jest.fn(() => chain),
    in: jest.fn(() => chain),
    or: jest.fn(() => chain),
    limit: jest.fn(() => Promise.resolve(result)),
  };
  const ctrl = () =>
    new DocumentsController(
      {} as any, { getClient: () => chain } as any, {} as any, {} as any, {} as any,
      {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      {} as never, // RecipesService: no route under test prices a drink
    );
  beforeEach(() => { calls.length = 0; result = { data: [], error: null }; });

  it("a waiter is refused in words and nothing is read", async () => {
    await expect(ctrl().exportVerified({ userId: "u", restaurantId: "r1", role: "waiter" } as any)).rejects.toThrow(HttpException);
    expect(chain.from).not.toHaveBeenCalledWith("procurement_documents");
  });
  it("a manager gets only their own house's verified papers", async () => {
    result = { data: [{ id: "d1", doc_number: "A-1", currency: "USD", total: "1.05", provider_id: null, extracted: { vendorName: "Acme" } }], error: null };
    const out = await ctrl().exportVerified({ userId: "u", restaurantId: "r1", role: "manager" } as any);
    expect(calls).toEqual(expect.arrayContaining([["restaurant_id", "r1"], ["status", "verified"]]));
    expect(out).toContain("A-1");
    expect(out).toContain("1.05");
  });
  it("pages by (created_at, id) with the raw timestamp, never an offset or a Date (r106 fz)", async () => {
    const mk = (i: number) => ({ id: `d${String(i).padStart(4, "0")}`, created_at: "2026-11-01T10:00:00.123456+00:00", currency: "USD", total: "1.00", provider_id: null, extracted: {} });
    const pages = [Array.from({ length: 1000 }, (_, i) => mk(i)), [mk(1000)]];
    chain.limit.mockImplementation(() => Promise.resolve({ data: pages.shift(), error: null }));
    chain.or.mockClear(); chain.order.mockClear();
    await ctrl().exportVerified({ userId: "u", restaurantId: "r1", role: "manager" } as any);
    expect(chain.order).toHaveBeenCalledWith("id", { ascending: true });
    expect(chain.or).toHaveBeenCalledTimes(1);
    expect(chain.or.mock.calls[0][0]).toBe(
      'created_at.gt."2026-11-01T10:00:00.123456+00:00",and(created_at.eq."2026-11-01T10:00:00.123456+00:00",id.gt."d0999")',
    );
    chain.limit.mockImplementation(() => Promise.resolve(result));
  });
  it("a failed read throws a 500 in words, never an empty file", async () => {
    result = { data: null, error: { message: "boom" } };
    await expect(ctrl().exportVerified({ userId: "u", restaurantId: "r1", role: "manager" } as any)).rejects.toThrow(/no file was made/);
  });
});

describe("the verified papers, one row per line (r110 g4, ?lines=1)", () => {
  const paper = (o: Partial<Parameters<typeof verifiedLinesCsv>[0][number]> = {}) => ({
    doc_number: "A-1", doc_date: "2026-11-02", doc_type: "invoice", vendor: "Acme",
    currency: "USD", subtotal: null, freight: null, tax: "3.00", total: null,
    lines: [
      { line_no: 1, description: "Rioja", line_total: "20.00", deposit: "0.10", vat_rate_percent: 20, cls: "Wine" },
      { line_no: 2, description: "Water", line_total: "10.00", vat_rate_percent: null, cls: null },
    ],
    ...o,
  });
  const rowsOf = (csv: string) => csv.trim().split("\r\n").map((l) => l.split(","));

  it("gives each line its category, printed rate, net, tax share and deposit", () => {
    const [head, a, b, total] = rowsOf(verifiedLinesCsv([paper()]));
    expect(head.slice(7)).toEqual(["Category", "VAT rate", "Net", "Tax share", "Deposit"]);
    expect(a.slice(5)).toEqual(["1", "Rioja", "Wine", "20%", "20.00", "2.00", "0.10"]);
    expect(b.slice(7)).toEqual(["Not classed", "rate not printed", "10.00", "1.00", ""]);
    // the tax shares sum to the paper's tax to the cent
    expect(total).toEqual(["Total", "", "", "", "USD", "", "", "", "", "30.00", "3.00", "0.10"]);
  });

  it("a credit memo is negative, and two currencies are two Total rows", () => {
    const csv = verifiedLinesCsv([
      paper({ doc_type: "credit_memo", tax: null, lines: [{ line_no: 1, line_total: "5.00", cls: "Beer" }] }),
      paper({ currency: "TRY", tax: null, lines: [{ line_no: 1, line_total: "100.00", cls: "Food" }] }),
      paper({ currency: null, tax: null }),
    ]);
    const rows = rowsOf(csv);
    expect(rows[1][9]).toBe("-5.00");
    expect(rows.filter((r) => r[0] === "Total").map((r) => [r[4], r[9]])).toEqual([
      ["USD", "-5.00"],
      ["TRY", "100.00"],
      ["", ""],
    ]);
    expect(csv).toContain("1 paper states no currency; not added up");
  });
});

describe("the lines file says what the lines do not, and agrees with the papers file (r110 F11)", () => {
  const base = { doc_date: "2026-11-02", doc_type: "invoice", vendor: "Acme", currency: "USD", subtotal: null };
  // C-1: charges, tax and a total, no line total read. C-2: a header-only invoice.
  const c1 = { ...base, doc_number: "C-1", freight: "15.00", tax: "20.00", total: "135.00", lines: [{ line_no: 1, description: "Rioja", line_total: null, cls: "Wine" }] };
  const c2 = { ...base, doc_number: "C-2", freight: null, tax: null, total: "80.00", lines: [] as never[] };
  const rowsOf = (csv: string) => csv.trim().split("\r\n").map((l) => l.split(","));
  const totalRow = (csv: string) => rowsOf(csv).filter((r) => /^Total( |$)/.test(r[0]));

  it("an unknown tax share is empty, never 0.00", () => {
    const [, line] = rowsOf(verifiedLinesCsv([c1]));
    expect(line.slice(5)).toEqual(["1", "Rioja", "Wine", "rate not printed", "", "", ""]);
  });

  it("a paper's charges get a row and a header-only paper says it has no lines", () => {
    const rows = rowsOf(verifiedLinesCsv([c1, c2]));
    expect(rows.find((r) => r[0] === "C-1" && r[5] === "")?.[9]).toBe("135.00");
    const header = rows.find((r) => r[0] === "C-2");
    expect(header?.[6]).toBe("no lines read; paper total 80.00");
    expect(header?.[9]).toBe("80.00");
  });

  it("the lines, papers and category files give one total per currency", () => {
    const papers = [c1, c2];
    const [lines] = totalRow(verifiedLinesCsv(papers));
    const linesTotal = Number(lines[9]) + Number(lines[10] || 0) + Number(lines[11] || 0);
    const [paperTot] = totalRow(verifiedCsv(papers));
    expect(paperTot[8]).toBe("215.00");
    expect(linesTotal.toFixed(2)).toBe("215.00");
    const cat = purchasesByCategory(
      papers.map((p) => ({ id: p.doc_number, doc_type: p.doc_type, currency: p.currency, total: p.total, tax: p.tax })),
      new Map([["C-1", [{ document_id: "C-1", line_total: null, cls: "Wine" as const }]]]),
    );
    expect((cat.currencies[0].total / 100).toFixed(2)).toBe("215.00");
  });
});

describe("a credit memo comes off in all three files (r111 invoices-r111-2, walk F11)", () => {
  const base = { doc_date: "2026-11-02", vendor: "Acme", currency: "USD", subtotal: null, freight: null };
  // Two invoices and a credit memo for 10.00 of wine, one house, one currency.
  const papers = [
    { ...base, doc_number: "I-1", doc_type: "invoice", tax: "100.00", total: "8100.00",
      lines: [{ line_no: 1, description: "Rioja", line_total: "6000.00", cls: "Wine" as const },
              { line_no: 2, description: "Pils", line_total: "2000.00", cls: "Beer" as const }] },
    { ...base, doc_number: "I-2", doc_type: "invoice", tax: null, total: "750.00",
      lines: [{ line_no: 1, description: "Gin", line_total: "750.00", cls: "Spirits" as const }] },
    { ...base, doc_number: "CM-1", doc_type: "credit_memo", tax: null, total: "10.00",
      lines: [{ line_no: 1, description: "Rioja back", line_total: "10.00", cls: "Wine" as const }] },
  ];
  const rowsOf = (csv: string) => csv.trim().split("\r\n").map((l) => l.split(","));
  const cents = (s: string) => toCents(s || null) ?? 0;

  it("the papers, lines and category files give the same Total to the cent", () => {
    const paperRows = rowsOf(verifiedCsv(papers));
    const [paperTot] = paperRows.filter((r) => r[0] === "Total");
    const [linesTot] = rowsOf(verifiedLinesCsv(papers)).filter((r) => r[0] === "Total");
    const cat = purchasesByCategory(
      papers.map((p) => ({ id: p.doc_number, doc_type: p.doc_type, currency: p.currency, total: p.total, tax: p.tax })),
      new Map(papers.map((p) => [p.doc_number, p.lines.map((l) => ({ ...l, document_id: p.doc_number }))])),
    );
    // 8100 + 750 - 10: the walk read 8860.00 here because the memo was added.
    expect(paperTot[8]).toBe("8840.00");
    expect(cents(linesTot[9]) + cents(linesTot[10]) + cents(linesTot[11])).toBe(884000);
    expect(cat.currencies[0].total).toBe(884000);
  });

  it("the memo's own row has a minus, so a spreadsheet's sum of the rows is the Total row", () => {
    const rows = rowsOf(verifiedCsv(papers));
    expect(rows.find((r) => r[0] === "CM-1")?.[8]).toBe("-10.00");
    const body = rows.slice(1).filter((r) => r[0] !== "Total");
    expect(formatCents(body.reduce((a, r) => a + cents(r[8]), 0))).toBe("8840.00");
  });

  it("a memo figure the paper did not print stays empty, never -0.00 or 0.00", () => {
    const [, row] = rowsOf(verifiedCsv([{ ...papers[2], tax: null, subtotal: null }]));
    expect(row.slice(5, 9)).toEqual(["", "", "", "-10.00"]);
  });
});

describe("a credit memo whose line total was not read (r112 #2690 under #2709)", () => {
  const base = { doc_date: "2026-11-03", vendor: "Acme", currency: "USD", subtotal: null, freight: null, tax: null };
  const papers = [
    { ...base, doc_number: "I-9", doc_type: "invoice", total: "6000.00",
      lines: [{ line_no: 1, description: "Rioja", line_total: "6000.00", cls: "Wine" as const }] },
    { ...base, doc_number: "CM-9", doc_type: "credit_memo", total: "25.00",
      lines: [{ line_no: 1, description: "Rioja back", line_total: "10.00", cls: "Wine" as const },
              { line_no: 2, description: "Pils back", line_total: null, cls: "Beer" as const }] },
  ];
  const rowsOf = (csv: string) => csv.trim().split("\r\n").map((l) => l.split(","));
  const cents = (s: string) => toCents(s || null) ?? 0;
  const cat = () =>
    purchasesByCategory(
      papers.map((p) => ({ id: p.doc_number, doc_type: p.doc_type, currency: p.currency, total: p.total, tax: p.tax })),
      new Map(papers.map((p) => [p.doc_number, p.lines.map((l) => ({ ...l, document_id: p.doc_number }))])),
    ).currencies[0];

  it("the three files give 5975.00: the memo comes off even when its line is unread", () => {
    const [paperTot] = rowsOf(verifiedCsv(papers)).filter((r) => r[0] === "Total");
    const [linesTot] = rowsOf(verifiedLinesCsv(papers)).filter((r) => r[0] === "Total");
    expect(paperTot[8]).toBe("5975.00");
    expect(cents(linesTot[9]) + cents(linesTot[10]) + cents(linesTot[11])).toBe(597500);
    expect(cat().total).toBe(597500);
  });

  it("the memo's unread 15.00 comes off 'Not classed', never off Wine, and the split says it is partial", () => {
    const c = cat();
    expect(c.classes.Wine).toBe(599000);
    expect(c.classes.Beer).toBe(0);
    expect(c.classes["Not classed"]).toBe(-1500);
    expect(c.linesWithoutTotal).toBe(1);
  });
});

describe("a credit memo comes off however its minus was printed", () => {
  // The EDI 812 reader stores a memo's money as positive magnitudes
  // (x12-credit.ts); the photo and PDF reader transcribes what is printed, and
  // many vendors print a credit with a minus. Both reach the same columns.
  type Paper = Parameters<typeof verifiedLinesCsv>[0][number];
  const invoice: Paper = {
    doc_number: "I-1", doc_date: "2026-11-02", doc_type: "invoice", vendor: "Acme", currency: "USD",
    subtotal: "500.00", freight: null, tax: "0.00", total: "500.00",
    lines: [{ line_no: 1, description: "Rioja", line_total: "500.00", cls: "Wine" }],
  };
  const memo: Paper = {
    doc_number: "CM-1", doc_date: "2026-11-03", doc_type: "credit_memo", vendor: "Acme", currency: "USD",
    subtotal: "110.00", freight: "-5.00", tax: "11.00", total: "118.00",
    lines: [
      { line_no: 1, description: "Rioja back", line_total: "80.00", deposit: "2.00", cls: "Wine" },
      { line_no: 2, description: "Pils back", line_total: "30.00", cls: "Beer" },
    ],
  };
  const neg = (v: number | string | null | undefined) =>
    v === null || v === undefined ? v ?? null : formatCents(0 - (toCents(v) as number));
  const lines = (p: Paper) => p.lines.map((l) => ({ ...l, line_total: neg(l.line_total), deposit: neg(l.deposit) }));
  const header = (p: Paper) => ({ subtotal: neg(p.subtotal), freight: neg(p.freight), tax: neg(p.tax) });
  const printed: Array<[string, Paper]> = [
    ["every figure with a minus", { ...memo, ...header(memo), total: neg(memo.total), lines: lines(memo) }],
    ["only the total with a minus", { ...memo, total: neg(memo.total) }],
    ["the total and header with a minus, the lines without", { ...memo, ...header(memo), total: neg(memo.total) }],
    ["the lines with a minus, the header without", { ...memo, lines: lines(memo) }],
  ];
  const totalOf = (csv: string) => csv.trim().split("\r\n").map((l) => l.split(",")).filter((r) => r[0] === "Total")[0];

  it.each(printed)("%s: both files are the ones the positive memo makes", (_how, p) => {
    expect(verifiedCsv([invoice, p])).toBe(verifiedCsv([invoice, memo]));
    expect(verifiedLinesCsv([invoice, p])).toBe(verifiedLinesCsv([invoice, memo]));
  });

  it("500.00 bought less 118.00 credited is 382.00 in both files, and its tax comes off", () => {
    for (const [, p] of printed) {
      const papers = totalOf(verifiedCsv([invoice, p]));
      expect(papers.slice(5, 9)).toEqual(["390.00", "5.00", "-11.00", "382.00"]);
      const [net, tax, dep] = totalOf(verifiedLinesCsv([invoice, p])).slice(9).map((v) => toCents(v) ?? 0);
      expect([tax, dep, net + tax + dep]).toEqual([-1100, -200, 38200]);
    }
  });

  it("a memo whose total was not read still takes its own minus from its other figures", () => {
    const p = { ...memo, total: null };
    const n = { ...p, ...header(p), lines: lines(p) };
    expect(verifiedCsv([n])).toBe(verifiedCsv([p]));
    expect(verifiedLinesCsv([n])).toBe(verifiedLinesCsv([p]));
    expect(verifiedCsv([n])).toContain(",-110.00,5.00,-11.00,,");
  });

  it("a header-only memo printed -40.00 is -40.00, never +40.00", () => {
    const p: Paper = { ...memo, subtotal: null, freight: null, tax: null, total: "-40.00", lines: [] };
    expect(totalOf(verifiedCsv([p]))[8]).toBe("-40.00");
    expect(totalOf(verifiedLinesCsv([p]))[9]).toBe("-40.00");
  });

  it("an invoice's own negative figure keeps its minus: only a credit memo is turned", () => {
    const p: Paper = { ...invoice, subtotal: "-20.00", tax: "-1.00", total: "-21.00", lines: [{ line_no: 1, line_total: "-20.00", cls: "Wine" }] };
    expect(totalOf(verifiedCsv([p])).slice(5, 9)).toEqual(["-20.00", "", "-1.00", "-21.00"]);
    expect(totalOf(verifiedLinesCsv([p]))[9]).toBe("-21.00");
  });
});
