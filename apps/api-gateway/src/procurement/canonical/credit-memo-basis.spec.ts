/**
 * r115 invoices-r115-1 (DD-r114-35, DD-r115-22 part 2): the credit memo is
 * READ, and what it proves about its tax reaches the lot. Fixtures are
 * SYNTHETIC. The rule that converts the credit is credit-memo-tax-basis.spec.
 *
 * P: the lot posts at the line's net less the credit's PRE-TAX amount, for a
 *    house that reclaims, whichever way the memo prints its tax or its sign.
 * F: a memo, its lines or its corrections that could not be read post nothing
 *    and are a 500, never "tax basis unknown".
 * K: a house that charges no VAT, or has not answered, reads no memo at all.
 */
import { DatabaseService } from "../../database/database.service";
import { creditedTaxBasis, CreditMemoRow } from "./credit-memo-basis";
import { DeliveryStockService } from "./delivery-stock.service";

const REST = "house-1";
const DEL = "del-1";
const ITEM = "item-1";
type Row = Record<string, any>;

/** A supabase-js stand-in that FILTERS, sorts and pages, so a read that does
 * not name the house, or stops at one page, is seen to. */
function db(tables: Record<string, Row[]>) {
  const reads: { table: string; eq: Row; in: Record<string, unknown[]>; select: string }[] = [];
  const rpc: { fn: string; args: Row }[] = [];
  const fail: { when?: (r: (typeof reads)[number]) => boolean } = {};
  const from = (table: string) => {
    const r = { table, eq: {} as Row, in: {} as Record<string, unknown[]>, select: "" };
    let range: [number, number] = [0, 999]; // PostgREST's own cap
    const order: string[] = [];
    const run = () => {
      reads.push(r);
      if (fail.when?.(r)) return { data: null, error: { message: "connection reset" } };
      const rows = (tables[table] ?? [])
        .filter((x) => Object.entries(r.eq).every(([k, v]) => !(k in x) || x[k] === v) && Object.entries(r.in).every(([k, v]) => v.includes(x[k])))
        .sort((a, b) => order.reduce((s, k) => s || (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0), 0));
      return { data: rows.slice(range[0], range[1] + 1), error: null };
    };
    const c: Row = {};
    for (const v of ["neq", "gte", "lte", "is", "not", "limit"]) c[v] = () => c;
    c.select = (s: string) => ((r.select = s), c);
    c.eq = (k: string, v: unknown) => ((r.eq[k] = v), c);
    c.in = (k: string, v: unknown[]) => ((r.in[k] = v), c);
    c.order = (k: string) => (order.push(k), c);
    c.range = (a: number, b: number) => ((range = [a, b]), c);
    c.maybeSingle = c.single = async () => {
      const a = run();
      return a.error ? a : { data: (a.data as Row[])[0] ?? null, error: null };
    };
    c.then = (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, no);
    return c;
  };
  return {
    reads, rpc, fail,
    client: {
      getClient: () => ({
        from,
        rpc: async (fn: string, args: Row) => {
          rpc.push({ fn, args });
          return { data: fn === "restate_sale_cost" ? { rows_restated: 0 } : { lots_matched: 1, lots_finalised: 1, bottles_matched: 10, bottles_finalised: 10 }, error: null };
        },
      }),
    },
  };
}

/** 10 bottles, 1,000.00 before 10 % tax; a credit of 110.00 settled by memo cm-1. */
function given(o: { memo?: Row; memoLines?: Row[]; claims?: Row[]; house?: Row; corrections?: Row[]; memo2?: Row; invoice?: Row } = {}) {
  const line = (doc: string, over: Row) => ({
    id: `${doc}-${over.line_no ?? 1}`, restaurant_id: REST, document_id: doc, line_no: 1, inventory_id: null,
    qty: null, qty_bottles: null, unit_price: null, uom: "bottle", pack_size: 1, ...over,
  });
  return db({
    document_deliveries: [{ document_id: "inv-1", delivery_id: DEL, role: "invoice" }],
    deliveries: [{ id: DEL, restaurant_id: REST, state: "VERIFIED", order_id: null }],
    restaurants: [{ id: REST, currency: "EUR", tax_basis: "prices_exclude_tax", reclaims_input_tax: true, ...o.house }],
    inventory_transactions: [{ inventory_id: ITEM, quantity_change: 10 }],
    procurement_documents: [
      { id: "inv-1", restaurant_id: REST, currency: "EUR", tax: 100, total: 1100, tax_breakdown: [{ rate: 10, taxableBase: 1000, amount: 100 }], ...o.invoice },
      // Printed with its tax inside: 110.00 of which 10.00, on a base of 100.00.
      { id: "cm-1", restaurant_id: REST, currency: "EUR", tax: 10, total: 110, tax_breakdown: [{ rate: 10, taxableBase: 100, amount: 10 }], ...o.memo },
      // Before tax: 100.00 and 10.00 of tax make its total.
      { id: "cm-2", restaurant_id: REST, currency: "EUR", tax: 10, total: 110, ...o.memo2 },
    ],
    procurement_document_lines: [
      line("inv-1", { inventory_id: ITEM, qty: 10, qty_bottles: 10, unit_price: 100, line_total: 1000 }),
      ...(o.memoLines ?? [{ line_no: 1, line_total: 110 }]).map((l) => line("cm-1", l)),
      line("cm-2", { line_total: 100 }),
    ],
    procurement_credits: (o.claims ?? [{}]).map((c, i) => ({
      id: `cr-${i + 1}`, restaurant_id: REST, state: "credited", reason: "price_variance", document_id: "inv-1",
      document_line_id: "inv-1-1", credited_amount: "110.00", currency: "EUR", credit_document_id: "cm-1", ...c,
    })),
    document_corrections: o.corrections ?? [],
  });
}
const settle = async (d: ReturnType<typeof db>) => {
  const r = await new DeliveryStockService(d.client as unknown as DatabaseService).recostAfterCredit(REST, "cr-1", "u1");
  const posted = d.rpc.filter((c) => c.fn === "finalise_delivery_cost").map((c) => Number(c.args.p_unit_cost));
  const kept = r.ok ? r.value.deliveries.flatMap((x) => x.kept.map((k) => k.reason)).join(" ") : "";
  return { r, posted, kept };
};
const memoReads = (d: ReturnType<typeof db>) =>
  d.reads.filter((r) => (r.in.id ?? r.in.document_id ?? []).includes("cm-1"));

describe("P: the credit comes off at its pre-tax amount, as its memo proves it", () => {
  it.each<[string, Parameters<typeof given>[0]]>([
    ["tax inside its prices", {}],
    ["the same memo printed with minuses", {
      memo: { tax: -10, total: -110, tax_breakdown: [{ rate: 10, taxableBase: -100, amount: -10 }] }, memoLines: [{ line_no: 1, line_total: -110 }],
    }],
    ["only its total printed with a minus", { memo: { total: -110 } }],
    ["before tax, credited by its line", { memoLines: [{ line_no: 1, line_total: 100 }], claims: [{ credited_amount: "100.00" }] }],
    ["before tax, credited by the total the picker shows", { memoLines: [{ line_no: 1, line_total: 100 }] }],
    ["corrected to what it prints", {
      memo: { total: 999 },
      corrections: [{ id: "k1", document_id: "cm-1", revision: 1, kind: "correction", field_path: "totals.taxInclusiveAmount", after: { value: 110 } }],
    }],
    ["two claims on one line, the memo's lines paid apart", { claims: [{ credited_amount: "60.00" }, { credited_amount: "50.00" }] }],
  ])("%s: 1,000.00 less 100.00 over 10 bottles is 90.00", async (_n, o) => {
    const { posted, r } = await settle(given(o));
    expect(r.ok).toBe(true);
    expect(posted).toEqual([90]);
  });

  // Freight 50.00 shared by bottles (#2884), the credit (#2989) and its memo's
  // tax, on one line: freight is billed whole, the credit comes off after it.
  const FREIGHT = { freight: 50, charge_share_rule: "bottles", tax: 105, total: 1155, tax_breakdown: [{ rate: 10, taxableBase: 1050, amount: 105 }] };
  it.each<[string, Row, number]>([
    ["reclaims: 1,050.00 less 100.00", {}, 95],
    ["does not: 1,155.00 less 110.00", { tax_basis: "prices_include_tax", reclaims_input_tax: false }, 104.5],
  ])("with freight by bottles, a house that %s", async (_n, house, per) => {
    const { posted } = await settle(given({ invoice: FREIGHT, house }));
    expect(posted).toEqual([per]);
  });

  it("a memo whose sums prove nothing holds the cost and says so", async () => {
    const { posted, kept } = await settle(given({ memo: { tax: null } }));
    expect(posted).toEqual([]);
    expect(kept).toMatch(/tax basis unknown/);
  });

  it("two memos that prove different things hold it: one basis is never read for both", async () => {
    const { posted, kept } = await settle(given({ claims: [{ credited_amount: "55.00" }, { credited_amount: "50.00", credit_document_id: "cm-2" }] }));
    expect(posted).toEqual([]);
    expect(kept).toMatch(/tax basis unknown/);
  });

  it("a memo of 1,100 lines is read past the first 1,000: cut there, its sums prove the opposite", async () => {
    const { posted } = await settle(given({
      memo: { tax: 1000, total: 11000, tax_breakdown: [{ rate: 10, taxableBase: 10000, amount: 1000 }] },
      memoLines: Array.from({ length: 1100 }, (_, i) => ({ line_no: i + 1, line_total: 10 })),
    }));
    expect(posted).toEqual([90]);
  });

  it("another house's paper is not read as the memo: nothing is proven", async () => {
    const { posted, kept } = await settle(given({ memo: { restaurant_id: "house-2" } }));
    expect(posted).toEqual([]);
    expect(kept).toMatch(/tax basis unknown/);
  });
});

describe("F: a memo that could not be read is a 500, never 'unknown'", () => {
  it.each(["procurement_documents", "procurement_document_lines", "document_corrections"])("%s", async (table) => {
    const d = given();
    d.fail.when = (r) => r.table === table && (r.in.id ?? r.in.document_id ?? []).includes("cm-1");
    const { r, posted } = await settle(d);
    expect(r).toMatchObject({ ok: false, status: 500, error: expect.stringMatching(/could not be read/) });
    expect(JSON.stringify(r)).not.toMatch(/tax basis unknown/);
    expect(posted).toEqual([]);
  });
});

describe("K: a memo is read only where it can move a cost", () => {
  it.each<[string, Row]>([
    ["charges no VAT", { tax_basis: "not_vat_charging", reclaims_input_tax: false }],
    ["has not answered", { tax_basis: "unset", reclaims_input_tax: null }],
  ])("a house that %s reads no memo", async (_n, house) => {
    const d = given({ house });
    await settle(d);
    expect(memoReads(d)).toEqual([]);
  });

  it("a credit that names no memo stays in the line's terms, as before", async () => {
    const { posted } = await settle(given({ claims: [{ credit_document_id: null }] }));
    expect(posted).toEqual([89]);
  });
});

describe("creditedTaxBasis", () => {
  const memo = (o: Partial<CreditMemoRow> = {}): CreditMemoRow => ({ id: "m", tax: 10, total: 110, ...o });
  const lines = (...t: number[]) => t.map((line_total, i) => ({ document_id: "m", line_no: i + 1, line_total }));

  it("part of a before-tax memo is before tax; exactly its total is with tax", () => {
    expect(creditedTaxBasis(memo(), lines(60, 40), 60)).toBe("excludes_tax");
    expect(creditedTaxBasis(memo(), lines(60, 40), 110)).toBe("includes_tax");
  });
  it("a total that a line prints too does not say which was credited", () => {
    expect(creditedTaxBasis(memo({ discount_total: 10 }), lines(110), 110)).toBeNull();
    expect(creditedTaxBasis(memo({ discount_total: 10 }), lines(110), 50)).toBe("excludes_tax");
  });
  it("freight withheld from the credit is printed against it, so nothing is proven", () => {
    expect(creditedTaxBasis(memo({ freight: -5, total: 105 }), lines(100), 100)).toBeNull();
    // Read as no freight, these sums would tie.
    expect(creditedTaxBasis(memo({ freight: -5 }), lines(100), 100)).toBeNull();
  });
  it("the rate printed beside a line proves tax inside, when the memo prints no base", () => {
    expect(creditedTaxBasis(memo(), lines(110), 110)).toBeNull();
    expect(creditedTaxBasis(memo({ extracted_lines: [{ lineNo: 1, vatRatePercent: 10 }] }), lines(110), 110)).toBe("includes_tax");
  });
});
