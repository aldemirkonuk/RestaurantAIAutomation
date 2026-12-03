/**
 * r111 invoices-r111-g4, the read behind GET procurement/documents/price-movers.
 * A fake client applies eq / in / gt / order(id) / limit like PostgREST, so the
 * keyset paging and the house filter are exercised, not assumed.
 */
import { HttpException } from "@nestjs/common";
import { DocumentsController } from "./documents.controller";
import { PAGE, paperTaxBasis, readPriceMovers, centsToDecimal, type MoversDoc } from "./price-movers.reader";

type Row = Record<string, unknown> & { id: string };
type Call = { table: string; eq: [string, unknown][]; in: [string, unknown[]][]; or: string[] };

function fakeClient(tables: Record<string, Row[]>) {
  const calls: Call[] = [];
  const from = (table: string) => {
    const call: Call = { table, eq: [], in: [], or: [] };
    calls.push(call);
    let gt: string | null = null;
    let limit = Infinity;
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => (call.eq.push([c, v]), q),
      in: (c: string, v: unknown[]) => (call.in.push([c, v]), q),
      not: () => q,
      or: (s: string) => (call.or.push(s), q),
      gt: (_c: string, v: string) => ((gt = v), q),
      order: () => q,
      limit: (n: number) => ((limit = n), q),
      then: (res: (r: { data: Row[]; error: null }) => unknown) => {
        let rows = (tables[table] ?? []).filter(
          (r) => call.eq.every(([c, v]) => r[c] === v) && call.in.every(([c, vs]) => vs.includes(r[c])),
        );
        rows = rows.sort((a, b) => (a.id < b.id ? -1 : 1)).filter((r) => gt == null || r.id > gt);
        return Promise.resolve({ data: rows.slice(0, limit), error: null }).then(res);
      },
    };
    return q;
  };
  return { client: { from }, calls };
}

const HOUSE = "house-a";
const OTHER = "house-b";
const pad = (n: number) => String(n).padStart(6, "0");

function doc(id: string, over: Partial<MoversDoc> & { restaurant_id?: string } = {}): Row {
  return {
    id,
    restaurant_id: HOUSE,
    status: "verified",
    doc_date: "2026-11-01",
    verified_at: "2026-11-01T10:00:00Z",
    currency: "USD",
    subtotal: 100,
    tax: 0,
    total: 100,
    computed_lines_total: 100,
    ...over,
  };
}
function line(id: string, document_id: string, inventory_id: string | null, line_total: number, qty_bottles: number, over: Record<string, unknown> = {}): Row {
  return { id, document_id, inventory_id, restaurant_id: HOUSE, description: inventory_id, line_total, qty_bottles, uom: "bottle", format_ml: 750, ...over };
}

describe("price movers read (r111 invoices-r111-g4)", () => {
  it("R1: the sum of impacts over goods equals the sum over lines to the cent, across keyset pages", async () => {
    let seed = 7;
    const r = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const docs: Row[] = [];
    const lines: Row[] = [];
    for (let d = 0; d < 30; d++) {
      docs.push(doc(`d${pad(d)}`, { doc_date: `2026-10-${String(1 + d).padStart(2, "0")}` }));
      for (let k = 0; k < 90; k++) {
        const bottles = 1 + Math.floor(r() * 24);
        lines.push(line(`l${pad(d)}${pad(k)}`, `d${pad(d)}`, `g${Math.floor(r() * 40)}`, Math.round(bottles * (500 + r() * 3000)) / 100, bottles));
      }
    }
    // Another house's paper and lines, same ids shape: never read.
    docs.push(doc("d999999", { restaurant_id: OTHER }));
    lines.push({ ...line("l999999000000", "d999999", "g1", 1, 1), restaurant_id: OTHER });
    const { client, calls } = fakeClient({ procurement_documents: docs, procurement_document_lines: lines });
    const read = await readPriceMovers(client, HOUSE, "2026-10-01", "2026-10-31");

    expect(read.lines).toBe(2700);
    expect(calls.filter((c) => c.table === "procurement_document_lines").length).toBeGreaterThan(2700 / PAGE);

    // Independent, from the lines' own money (never a rounded per-bottle price):
    // per group, impact = sum(C_i) - C_first x sum(B_i) / B_first cents; each
    // group's milli-cents are that exact fraction rounded once (within 0.5).
    const groups = new Map<string, { at: string; id: string; c: number; mb: number }[]>();
    for (const l of lines.filter((x) => x.restaurant_id === HOUSE)) {
      const d = docs.find((x) => x.id === l.document_id) as Row;
      const mb = Math.round(Number(l.qty_bottles) * 1000);
      const g = groups.get(String(l.inventory_id)) ?? [];
      g.push({ at: String(d.doc_date), id: l.id, c: Math.round(Number(l.line_total) * 100), mb });
      groups.set(String(l.inventory_id), g);
    }
    let want = 0;
    for (const g of groups.values()) {
      g.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
      const n = g[0].mb * g.reduce((s, x) => s + x.c, 0) - g[0].c * g.reduce((s, x) => s + x.mb, 0);
      want += (n * 1000) / g[0].mb;
    }
    const got = read.result.all.reduce((s, m) => s + m.impactMilliCents, 0n);
    expect(Math.abs(Number(got) - want)).toBeLessThanOrEqual(0.5 * groups.size);
    expect(read.result.totals).toHaveLength(1);
    expect(read.result.totals[0].impactMilliCents).toBe(got);
  });

  it("R2: every read carries the house, and another house's rows never reach the answer", async () => {
    const { client, calls } = fakeClient({
      procurement_documents: [doc("d1"), doc("d2", { restaurant_id: OTHER })],
      procurement_document_lines: [line("l1", "d1", "g1", 10, 1), { ...line("l2", "d2", "g1", 99, 1), restaurant_id: OTHER }],
      procurement_credits: [{ id: "c1", restaurant_id: OTHER, document_line_id: "l1", state: "credited", credited_amount: 5, currency: "USD" }],
    });
    const read = await readPriceMovers(client, HOUSE, "2026-11-01", "2026-11-30");
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const c of calls) expect(c.eq).toContainEqual(["restaurant_id", HOUSE]);
    expect(read.lines).toBe(1);
    expect(read.result.all[0].firstCents).toBe(1000n);
  });

  it("R3: the same good in two currencies is never compared", async () => {
    const { client } = fakeClient({
      procurement_documents: [doc("d1"), doc("d2", { currency: "try", doc_date: "2026-11-02" })],
      procurement_document_lines: [line("l1", "d1", "g1", 10, 1), line("l2", "d2", "g1", 400, 1)],
    });
    const read = await readPriceMovers(client, HOUSE, "2026-11-01", "2026-11-30");
    expect(read.result.all.map((m) => m.currency).sort()).toEqual(["TRY", "USD"]);
    expect(read.result.all.every((m) => m.impactMilliCents === 0n)).toBe(true);
    expect(read.result.totals.map((t) => t.currency).sort()).toEqual(["TRY", "USD"]);
  });

  it("R4: a paper's basis is the one its figures state; an unstated one is not compared", () => {
    expect(paperTaxBasis(doc("a", { tax: null }) as unknown as MoversDoc)).toBeNull();
    expect(paperTaxBasis(doc("b", { tax: 0 }) as unknown as MoversDoc)).toBe("exclusive");
    expect(paperTaxBasis(doc("c", { subtotal: 100, tax: 18, total: 118, computed_lines_total: 100 }) as unknown as MoversDoc)).toBe("exclusive");
    expect(paperTaxBasis(doc("d", { subtotal: 100, tax: 18, total: 118, computed_lines_total: 118 }) as unknown as MoversDoc)).toBe("inclusive");
    expect(paperTaxBasis(doc("e", { subtotal: 100, tax: 18, total: 118, computed_lines_total: 109 }) as unknown as MoversDoc)).toBeNull();
    expect(paperTaxBasis(doc("f", { tax: 18, computed_lines_total: null }) as unknown as MoversDoc)).toBeNull();
  });

  it("R5: a net and a gross paper of one good are not compared; an unstated one is listed with its cause", async () => {
    const { client } = fakeClient({
      procurement_documents: [
        doc("d1", { subtotal: 10, tax: 1.8, total: 11.8, computed_lines_total: 10 }),
        doc("d2", { doc_date: "2026-11-02", subtotal: 10, tax: 1.8, total: 11.8, computed_lines_total: 11.8 }),
        doc("d3", { doc_date: "2026-11-03", tax: null }),
      ],
      procurement_document_lines: [line("l1", "d1", "g1", 10, 1), line("l2", "d2", "g1", 11.8, 1), line("l3", "d3", "g1", 12, 1)],
    });
    const read = await readPriceMovers(client, HOUSE, "2026-11-01", "2026-11-30");
    expect(read.result.all.map((m) => m.taxBasis).sort()).toEqual(["exclusive", "inclusive"]);
    expect(read.result.notCompared).toEqual([{ lineId: "l3", goodName: "g1", cause: "no_tax_basis" }]);
  });

  it("R6: a credited line is priced at its credited cost; an open claim and another money's credit are not", async () => {
    const { client } = fakeClient({
      procurement_documents: [doc("d1"), doc("d2", { doc_date: "2026-11-02" })],
      procurement_document_lines: [line("l1", "d1", "g1", 100, 10), line("l2", "d2", "g1", 150, 10)],
      procurement_credits: [
        { id: "c1", restaurant_id: HOUSE, document_line_id: "l2", state: "credited", reason: "price_variance", credited_amount: 30, currency: "usd" },
        { id: "c2", restaurant_id: HOUSE, document_line_id: "l2", state: "open", reason: "price_variance", credited_amount: 20, currency: "USD" },
        { id: "c3", restaurant_id: HOUSE, document_line_id: "l2", state: "credited", reason: "price_variance", credited_amount: 10, currency: "EUR" },
      ],
    });
    const read = await readPriceMovers(client, HOUSE, "2026-11-01", "2026-11-30");
    // 150 - 30 = 120 over 10 bottles = 12.00, against a first price of 10.00.
    expect(read.result.all[0].lastCents).toBe(1200n);
    expect(read.result.all[0].impactCents).toBe(2000n);
    expect(read.creditsNotApplied).toBe(1);
  });

  it("R6b: a credit for damage, a short count or a never-sent line is not a price move; the price that held stays held", async () => {
    // Two papers, 12 Malbec at 120.00 each: the price never moved.
    const reasons = ["damaged", "qty_short", "short_shipped", "never_ordered"];
    const { client } = fakeClient({
      procurement_documents: [doc("d1"), doc("d2", { doc_date: "2026-11-02" })],
      procurement_document_lines: [line("l1", "d1", "g1", 120, 12), line("l2", "d2", "g1", 120, 12)],
      procurement_credits: reasons.map((reason, i) => ({
        id: `c${i}`, restaurant_id: HOUSE, document_line_id: "l1", state: "credited", reason, credited_amount: i === 3 ? 120 : 20, currency: "USD",
      })),
    });
    const read = await readPriceMovers(client, HOUSE, "2026-11-01", "2026-11-30");
    expect(read.result.increases).toEqual([]);
    expect(read.result.decreases).toEqual([]);
    expect(read.result.all[0].firstCents).toBe(1000n);
    expect(read.result.all[0].impactMilliCents).toBe(0n);
    expect(read.creditsNotApplied).toBe(0);
  });

  it("R6c: the impact is worked from the line's money, not from a price rounded to a cent", async () => {
    // 100.00 over 12 bottles shows as 8.33; the money still reads 20.00 more, not 20.04.
    const { client } = fakeClient({
      procurement_documents: [doc("d1"), doc("d2", { doc_date: "2026-11-02" })],
      procurement_document_lines: [line("l1", "d1", "g1", 100, 12), line("l2", "d2", "g1", 120, 12)],
    });
    const read = await readPriceMovers(client, HOUSE, "2026-11-01", "2026-11-30");
    expect(read.result.all[0].firstCents).toBe(833n);
    expect(read.result.all[0].impactMilliCents).toBe(2000000n);
    expect(read.result.all[0].impactCents).toBe(2000n);
    // A 600-bottle line: 2500.00 then 3000.00 is 500.00 more, to the cent.
    const big = fakeClient({
      procurement_documents: [doc("d1"), doc("d2", { doc_date: "2026-11-02" })],
      procurement_document_lines: [line("l1", "d1", "g1", 2500, 600), line("l2", "d2", "g1", 3000, 600)],
    });
    const r2 = await readPriceMovers(big.client, HOUSE, "2026-11-01", "2026-11-30");
    expect(r2.result.all[0].impactCents).toBe(50000n);
  });

  it("R7: a 375 ml and a 750 ml line of one good are never compared; a good's first line contributes 0", async () => {
    const { client } = fakeClient({
      procurement_documents: [doc("d1"), doc("d2", { doc_date: "2026-11-02" })],
      procurement_document_lines: [line("l1", "d1", "g1", 20, 1), line("l2", "d2", "g1", 11, 1, { format_ml: 375 })],
    });
    const read = await readPriceMovers(client, HOUSE, "2026-11-01", "2026-11-30");
    expect(read.result.all).toHaveLength(2);
    expect(read.result.all.every((m) => m.impactMilliCents === 0n)).toBe(true);
  });

  it("R8: exact decimal money", () => {
    expect(centsToDecimal(12345n)).toBe("123.45");
    expect(centsToDecimal(-5n)).toBe("-0.05");
    expect(centsToDecimal(900719925474099312n)).toBe("9007199254740993.12");
  });

  describe("the route", () => {
    const route = (role: string, tables: Record<string, Row[]> = {}) => {
      const c = Object.create(DocumentsController.prototype) as DocumentsController;
      (c as unknown as { db: unknown }).db = { getClient: () => fakeClient(tables).client };
      return (from?: string, to?: string) =>
        c.priceMoversInWindow({ userId: "u", restaurantId: HOUSE, role } as never, from, to);
    };

    it("R9: staff get a 403 in words, and read nothing", async () => {
      const err = await route("staff")("2026-11-01", "2026-11-30").catch((e) => e);
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(403);
      expect(String((err as HttpException).getResponse())).toMatch(/owner and managers/);
    });

    it("R10: a window that is not one is a 400 in words", async () => {
      for (const [f, t] of [[undefined, "2026-11-30"], ["2026-11-30", "2026-11-01"], ["2025-01-01", "2026-11-30"]]) {
        const err = await route("owner")(f, t).catch((e) => e);
        expect((err as HttpException).getStatus()).toBe(400);
      }
    });

    it("R11: a manager reads the house's movers with money as decimal strings", async () => {
      const out = await route("Manager", {
        procurement_documents: [doc("d1"), doc("d2", { doc_date: "2026-11-02" })],
        procurement_document_lines: [line("l1", "d1", "g1", 10, 1), line("l2", "d2", "g1", 36, 3)],
      })("2026-11-01", "2026-11-30");
      expect(out.increases[0]).toMatchObject({ inventoryId: "g1", formatMl: 750, first: "10.00", last: "12.00", impact: "6.00" });
      expect(out.totals).toEqual([{ currency: "USD", taxBasis: "exclusive", impact: "6.00" }]);
    });
  });
});
