/** r114 invoices-r114-3 (DD-r113-35): a closed month's cost of goods two ways. */
import { HttpException } from "@nestjs/common";
import { CostPeriodsController } from "./cost-periods.controller";
import { costTwoWays, microToCents, toMicro, type Count } from "./cost-two-ways";

const HOUSE = "house-a";
type Row = Record<string, unknown>;

/** An in-memory PostgREST: eq / is / in / gte / lt, ordered by id, paged by range. */
function store(tables: Record<string, Row[]>, rpcRow: Row) {
  const reads: { table: string; eq: [string, unknown][] }[] = [];
  const client = {
    rpc: (fn: string, args: Row) => Promise.resolve(fn === "cost_of_goods_by_month" && args.p_restaurant_id === HOUSE ? { data: [rpcRow], error: null } : { data: [], error: null }),
    from: (table: string) => {
      const read = { table, eq: [] as [string, unknown][] };
      reads.push(read);
      const preds: ((r: Row) => boolean)[] = [];
      const rows = () => (tables[table] ?? []).filter((r) => preds.every((p) => p(r))).sort((a, b) => String(a.id).localeCompare(String(b.id)));
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (c: string, v: unknown) => (read.eq.push([c, v]), preds.push((r) => r[c] === v), q),
        is: (c: string, v: unknown) => (preds.push((r) => (r[c] ?? null) === v), q),
        in: (c: string, vs: unknown[]) => (preds.push((r) => vs.includes(r[c])), q),
        gte: (c: string, v: string) => (preds.push((r) => Date.parse(String(r[c])) >= Date.parse(v)), q),
        lt: (c: string, v: string) => (preds.push((r) => Date.parse(String(r[c])) < Date.parse(v)), q),
        order: () => q,
        range: (a: number, b: number) => Promise.resolve({ data: rows().slice(a, b + 1), error: null }),
        maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
      };
      return q;
    },
  };
  return { client, reads };
}

const SEP = { id: "p9", restaurant_id: HOUSE, period_start: "2026-09-01", starts_at: "2026-08-31T21:00:00Z", ends_at: "2026-09-30T21:00:00Z", closed_at: "2026-10-02T07:00:00Z", reopened_at: null };
const OCT = { id: "p10", restaurant_id: HOUSE, period_start: "2026-10-01", starts_at: "2026-09-30T21:00:00Z", ends_at: "2026-10-31T21:00:00Z", closed_at: "2026-11-03T07:00:00Z", reopened_at: null };
const snap = (id: string, end: string, value: string | null, wine: string | null, unpriced = "0.000000") => ({
  id, restaurant_id: HOUSE, period_end: end, master_wine_id: wine, value, unpriced_qty: unpriced,
});
const paper = (id: string, doc_type: string, total: number, doc_date = "2026-10-12", currency = "TRY") => ({
  id, restaurant_id: HOUSE, status: "verified", doc_type, doc_date, currency, total, deposit_total: null, tax: null,
});
const line = (id: string, document_id: string, line_total: number) => ({ id, restaurant_id: HOUSE, document_id, line_no: 1, line_total, inventory_id: null });
const sale = (id: string, at: string, cost: string | null, quantity = 1) => ({ id, restaurant_id: HOUSE, recorded_at: at, cost_at_sale: cost, quantity });

/** The worked month: Istanbul, TRY; Sep and Oct closed; one food lot (no wine) in each count. */
function october(over: Partial<Record<string, Row[]>> = {}, till: Row = {}) {
  const tables: Record<string, Row[]> = {
    restaurants: [{ id: HOUSE, timezone: "Europe/Istanbul", currency: "TRY" }],
    cost_periods: [SEP, OCT],
    period_stock_snapshots: [
      snap("s1", "2026-09-30", "100.000000", "w1"),
      snap("s2", "2026-09-30", "10.000000", null), // 4 x 2.50, a food lot: no wine
      snap("s3", "2026-10-31", "200.000000", "w1"),
      snap("s4", "2026-10-31", "7.500000", null),
    ],
    procurement_documents: [paper("d1", "invoice", 500), paper("d2", "credit_memo", 50)],
    procurement_document_lines: [line("l1", "d1", 500), line("l2", "d2", 50)],
    wine_consumption_log: [
      sale("w-before", "2026-10-01T12:00:00Z", "3.500000"), // in October, before the opening count
      sale("w-mid", "2026-10-15T12:00:00Z", "340.125000"),
      sale("w-after", "2026-11-01T10:00:00Z", "4.000000"), // after October ended, before its count
    ],
    ...over,
  };
  const { client, reads } = store(tables, { sales_cost: "340.125000", adjustments: "0.000000", cost_of_goods: "340.125000", sales_uncosted: 0, corrections: 0, ...till });
  const c = new CostPeriodsController({ getClient: () => client } as never);
  const as = (role: string) => ({ userId: `u-${role}`, restaurantId: HOUSE, role });
  return { c, as, reads };
}

const fails = (p: Promise<unknown>) => p.then(() => { throw new Error("expected a refusal"); }, (e: HttpException) => e);

describe("a closed month's cost of goods two ways (r114 invoices-r114-3)", () => {
  it("TW1: books = opening count + purchases - closing count, to the cent, rounded once; a food lot is counted", async () => {
    const { c, as } = october();
    const r = await c.twoWays(as("manager"), "2026-10");
    // 110.00 + (500.00 - 50.00) - 207.50 = 352.50
    expect(r.books).toEqual({ opening: "110.00", purchases: "450.00", closing: "207.50", costOfGoods: "352.50", purchasePapers: 2 });
    expect(r.till).toEqual({ salesCost: "340.13", adjustments: "0.00", costOfGoods: "340.13", salesNoCost: 0 });
    // 352.500000 - 340.125000 = 12.375000 -> 12.38 once; cents first would say 12.37.
    expect(r.difference).toBe("12.38");
    expect(r.counts.closing).toEqual({ countedAt: OCT.closed_at, goods: 2, goodsNotWine: 1 });
    expect(r.counts.opening).toEqual({ countedAt: SEP.closed_at, goods: 2, goodsNotWine: 1 });
    expect(r.withheld).toEqual([]);
    expect(r.sentence).toBe("2026-10's cost of goods is 352.50 by the books and 340.13 by the till; the books way is 12.38 higher.");
  });

  it("TW2: the counts are said to be taken at close, not month end, and the sales in each gap are costed and named", async () => {
    const { c, as } = october();
    const r = await c.twoWays(as("owner"), "2026-10");
    expect(r.causes[0]).toBe(
      "Stock is counted when a month is closed, not at its end. 2026-10's closing count was taken 3 Nov 2026 10:00, 2 days after the month ended.",
    );
    expect(r.causes[1]).toMatch(/^Sales rung between the month's end and that count cost 4\.00: they left the stock before it was counted/);
    expect(r.causes[2]).toMatch(/^The opening count was taken 2 Oct 2026 10:00\. Sales rung in 2026-10 before it cost 3\.50:/);
    expect(r.causes.at(-1)).toBe("What is left is not explained here: waste not written, over-pours and missed counts.");
  });

  it("TW3: a sale with no cost is 'no cost', never 0: the till says it leaves it out and the difference is withheld", async () => {
    const { c, as } = october({}, { sales_uncosted: 1 });
    const r = await c.twoWays(as("manager"), "2026-10");
    expect(r.till.salesNoCost).toBe(1);
    expect(r.difference).toBeNull();
    expect(r.books?.costOfGoods).toBe("352.50");
    expect(r.withheld).toContain("1 sale has no cost, so the till's figure leaves it out; no cost is not 0.");
    expect(r.sentence).toBe(
      "2026-10's cost of goods is 340.13 by the till, leaving out the sales with no cost; the difference from the books is not said, for the reasons below.",
    );
  });

  it("TW4: a gap sale with no cost is counted as a sale with no cost, not as 0.00 of cost", async () => {
    const { c, as } = october({
      wine_consumption_log: [sale("w-after", "2026-11-01T10:00:00Z", null), sale("w-void", "2026-11-01T11:00:00Z", null, 0)],
    });
    const r = await c.twoWays(as("manager"), "2026-10");
    expect(r.causes[1]).toMatch(/cost 0\.00 \(and 1 sale with no cost\)/);
  });

  it("TW5: the first closed month has no opening count: books and difference are withheld in words", async () => {
    const { c, as } = october({ cost_periods: [OCT] });
    const r = await c.twoWays(as("manager"), "2026-10");
    expect(r.books).toBeNull();
    expect(r.difference).toBeNull();
    expect(r.withheld[0]).toMatch(/^There is no count from the start of 2026-10/);
  });

  it("TW6: units with no cost in a count withhold the books figure", async () => {
    const { c, as } = october({
      period_stock_snapshots: [snap("s1", "2026-09-30", "100.000000", "w1"), snap("s3", "2026-10-31", "200.000000", "w1", "3.000000")],
    });
    const r = await c.twoWays(as("manager"), "2026-10");
    expect(r.books?.costOfGoods).toBeNull();
    expect(r.difference).toBeNull();
    expect(r.withheld.join(" ")).toMatch(/holds 3 units with no cost/);
  });

  it("TW7: a paper in another money is never added: books withheld, the currency named", async () => {
    const { c, as } = october({
      procurement_documents: [paper("d1", "invoice", 500), paper("d3", "invoice", 80, "2026-10-20", "EUR")],
      procurement_document_lines: [line("l1", "d1", 500), line("l3", "d3", 80)],
    });
    const r = await c.twoWays(as("manager"), "2026-10");
    expect(r.books).toBeNull();
    expect(r.withheld).toContain("1 paper dated in 2026-10 is in EUR, not TRY; two currencies are never added.");
  });

  it("TW8: a month that is not closed (or was reopened) is refused 409 in words; staff 403", async () => {
    const reopened = october({ cost_periods: [SEP, { ...OCT, reopened_at: "2026-11-04T00:00:00Z" }] });
    const e = await fails(reopened.c.twoWays(reopened.as("owner"), "2026-10"));
    expect(e.getStatus()).toBe(409);
    expect(String(e.getResponse())).toMatch(/^2026-10 is not closed\./);
    const { c, as } = october();
    expect((await fails(c.twoWays(as("staff"), "2026-10"))).getStatus()).toBe(403);
    expect((await fails(c.twoWays(as("manager"), "Oct"))).getStatus()).toBe(400);
  });

  it("TW9: every house read names the token's house; a count past 1,000 rows is read whole", async () => {
    const many = Array.from({ length: 1001 }, (_, i) => snap(`z${String(i).padStart(4, "0")}`, "2026-10-31", "1.000000", null));
    const { c, as, reads } = october({ period_stock_snapshots: [snap("s1", "2026-09-30", "1100.000000", "w1"), ...many] });
    const r = await c.twoWays(as("manager"), "2026-10");
    expect(r.books?.closing).toBe("1001.00");
    expect(r.counts.closing.goodsNotWine).toBe(1001);
    // document_corrections has no restaurant_id: it hangs off the house's own papers by document id (#3040).
    for (const rd of reads.filter((x) => x.table !== "beverages" && x.table !== "document_corrections" && x.table !== "restaurants"))
      expect(rd.eq).toContainEqual(["restaurant_id", HOUSE]);
    expect(reads.find((x) => x.table === "restaurants")?.eq).toContainEqual(["id", HOUSE]);
  });

  it("TW11: a deposit on a paper is not cost: purchases are its classes, not its total", async () => {
    const { c, as } = october({ procurement_documents: [paper("d1", "invoice", 512)], procurement_document_lines: [{ ...line("l1", "d1", 500), deposit: 12 }] });
    expect((await c.twoWays(as("manager"), "2026-10")).books?.purchases).toBe("500.00");
  });

  it("TW10: millionths round to cents once, half away from zero", () => {
    expect(microToCents(toMicro("12.375000")!)).toBe("12.38");
    expect(microToCents(toMicro("-12.375000")!)).toBe("-12.38");
    expect(microToCents(toMicro("-0.004999")!)).toBe("0.00");
    expect(toMicro(1.5)).toBe(1_500_000n);
    expect(toMicro(null)).toBeNull();
  });
});

describe("r115 invoices-7: the withheld sentences", () => {
  const count = (countedAt: string, unpricedQty: bigint): Count => ({ countedAt, value: 0n, unpricedQty, goods: 1, goodsNotWine: 1 });
  const base = (opening: Count, closing: Count) => ({
    month: "2026-11", timeZone: "UTC", houseCurrency: "USD", monthEndsAt: "2026-12-01T00:00:00Z", monthStartsAt: "2026-11-01T00:00:00Z",
    opening, closing, till: { salesCost: 0n, adjustments: 0n, costOfGoods: 0n, salesNoCost: 0, corrections: 0 },
    purchasesCents: 0, purchasePapers: 0, papersOtherMoney: [], papersWithoutCurrency: 0, taxPrintedCents: 0,
    afterEnd: { cost: 0n, noCost: 0 }, beforeOpening: null,
  });

  it("F-5: an opening and a closing count in the same minute with the same unpriced units say it once", () => {
    const r = costTwoWays(base(count("2026-12-11T18:06:10Z", 12_000_000n), count("2026-12-11T18:06:50Z", 12_000_000n)));
    expect(r.withheld.filter((w) => /holds 12 units with no cost/.test(w))).toHaveLength(1);
  });

  it("F-5: counts at different minutes, or with different units, each keep their own sentence", () => {
    const r = costTwoWays(base(count("2026-10-31T21:00:00Z", 12_000_000n), count("2026-11-30T21:00:00Z", 12_000_000n)));
    expect(r.withheld.filter((w) => /units with no cost/.test(w))).toHaveLength(2);
    const q = costTwoWays(base(count("2026-12-11T18:06:10Z", 3_000_000n), count("2026-12-11T18:06:50Z", 12_000_000n)));
    expect(q.withheld.filter((w) => /units with no cost/.test(w))).toHaveLength(2);
  });
});
