import { AnalyticsService } from "./analytics.service";
import { AdvancedAnalyticsService } from "./advanced-analytics.service";
import { separableExtremes, type WeekdayProfile } from "./engine/comparisons";

/**
 * Regression guard — three places where analytics answered an ABSENCE with a
 * confident value (filed as `/reports` §9.2-9.4, fixed 2026-09-03).
 *
 *   1. `financial.cogs` / `financial.revenue` were unconditional sums, and
 *      `E.stats.sum([]) === 0`. Both loaders degrade a FAILED query to `[]`,
 *      so "the read failed" and "this restaurant bought nothing in a year"
 *      rendered as the same `$0`.
 *   2. `forecast.totalForecastDemand` was `result ? sum : 0`, and — worse —
 *      `toDailySeries` zero-fills, so a restaurant with no consumption feed
 *      hands Holt-Winters 120 zeros, HW "fits" them, and the endpoint
 *      published a 14-day projection of nothing as a prediction.
 *   3. `seasonality.bestDay` / `worstDay` came from a `reduce` that resolves an
 *      exact tie to whichever weekday came first, so a flat week named Sunday
 *      as both the busiest and the quietest night.
 *
 * Every test below fails against the pre-fix tree. They are one file because
 * they are one fault: a system reporting on itself reports absence as health
 * unless it is forced to prove presence.
 */

type Rows = Record<string, any[] | null>;

/** The fake's pos_item_sales answer; unset is a null payload, a failed read. */
type Rpc = { data?: unknown; error?: unknown; throws?: boolean };

function makeClient(rowsByTable: Rows, rpc: Rpc = {}) {
  const passthrough = [
    "select",
    "eq",
    "neq",
    "gt",
    "gte",
    "lt",
    "lte",
    "is",
    "or",
    "not",
    "order",
    "limit",
    "in",
  ];
  return {
    from: jest.fn((table: string) => {
      const builder: any = {};
      for (const m of passthrough) builder[m] = jest.fn(() => builder);
      builder.maybeSingle = jest.fn(() =>
        Promise.resolve({ data: null, error: null }),
      );
      // A table set to `null` is a FAILED read; absent is empty.
      builder.then = (resolve: any, reject: any) =>
        Promise.resolve(
          rowsByTable[table] === null
            ? { data: null, error: { message: "statement timeout" } }
            : { data: rowsByTable[table] ?? [], error: null },
        ).then(resolve, reject);
      return builder;
    }),
    rpc: jest.fn(() =>
      rpc.throws
        ? Promise.reject(new Error("fetch failed"))
        : Promise.resolve({ data: rpc.data ?? null, error: rpc.error ?? null }),
    ),
  };
}

const RESTAURANT = "33333333-3333-3333-3333-333333333333";

/** A caller with the sales class: an owner or manager (ADR 0290 §5). */
const HOLDER = { withSales: true };

const analytics = (rows: Rows, rpc?: Rpc) =>
  new AnalyticsService({ getClient: () => makeClient(rows, rpc) } as any);

const daysAgo = (n: number) =>
  new Date(Date.now() - n * 86400000).toISOString();

/** A pos_item_sales payload, in the function's own snake_case shape. */
const till = (over: Record<string, unknown> = {}) => ({
  data: {
    items: [],
    checks: 0,
    lines: 0,
    unmapped_lines: 0,
    unmapped_sales: 0,
    unreadable_lines: 0,
    ...over,
  },
});

const sold = (id: string, bottles_out: number, sales = 60 * bottles_out) => ({
  inventory_id: id,
  sales,
  units: Math.max(bottles_out, 1),
  lines: 1,
  bottles_out,
  mapped: true,
});

/** The till sold 3 bottles of STOCKED (cost 20) for 180 over 60 days. */
const SOLD_THREE = till({
  items: [sold("inv-1", 3, 180)],
  checks: 2,
  lines: 3,
  first_sale_at: daysAgo(60),
});

const advanced = (rows: Rows) =>
  new AdvancedAnalyticsService(
    { getClient: () => makeClient(rows) } as any,
    { getDemandForecast: async () => ({}) } as any,
    {} as any,
    {} as any,
  );

/** A priced, on-hand inventory row. */
const STOCKED = {
  id: "inv-1",
  wine_name: "Invoiced Chablis",
  stock_live: 5,
  menu_price_current: 60,
  last_purchase_price: 20,
  threshold_min: 2,
  master_wine_id: "mw-1",
};

/** A delivered order that really was placed. */
const DELIVERED = {
  id: "po-1",
  provider_id: "prov-1",
  total_cost: 480,
  final_price: null,
  bottles_total: 12,
  quantity: 12,
  status: "DELIVERED",
  delivered_at: new Date(Date.now() - 10 * 86400000).toISOString(),
  created_at: new Date(Date.now() - 14 * 86400000).toISOString(),
};

/** One consumption row per day for `n` days, ending today. */
const consumption = (n: number, qty: (i: number) => number) =>
  Array.from({ length: n }, (_, i) => ({
    inventory_id: "inv-1",
    consumption_type: "bottle",
    quantity: qty(i),
    volume_ml: null,
    created_at: new Date(Date.now() - (n - 1 - i) * 86400000).toISOString(),
    restaurant_inventory: { master_wine_id: "mw-1" },
  }));

// ---------------------------------------------------------------------------
// 1. financial.cogs / financial.revenue
// ---------------------------------------------------------------------------

describe("financial never reports an empty result set as $0", () => {
  const read = (rows: Rows, rpc?: Rpc) =>
    analytics(rows, rpc).getFinancialSummary(RESTAURANT, 0, HOLDER) as any;

  it("reads a refused, thrown or misshapen till call as a failed read, and says so", async () => {
    const noFlag = till({
      items: [{ ...sold("inv-1", 1), mapped: undefined }],
    });
    for (const rpc of [
      { error: { message: "permission denied" } },
      { throws: true },
      { data: { items: "x" } },
      {},
      noFlag,
    ]) {
      const out = await read({ restaurant_inventory: [STOCKED] }, rpc);
      expect(out.cogs).toBeNull();
      expect(out.cogsCoverage).toBeNull();
      // A null with no explanation is only half a fix.
      expect(out.basis.cogs).toContain("the POS sales read failed");
    }
  });

  it("keeps delivered purchases under their own name, null when absent", async () => {
    const out = await read({}, SOLD_THREE);
    expect(out.deliveredPurchases).toBeNull();
    expect(out.basis.deliveredPurchases).toContain("read that failed");
  });

  it("returns null COGS when the till recorded nothing, or moved no stock", async () => {
    const cases: [Rpc, string][] = [
      [till(), "recorded no closed check"],
      [
        till({ checks: 4 }),
        "4 closed checks, but no line sold a stock item and the POS moved no stock",
      ],
      [
        till({ items: [sold("inv-1", 0, 500)], checks: 5 }),
        "1 item sold at the till but the POS moved no stock for any item",
      ],
    ];
    for (const [rpc, why] of cases) {
      const out = await read({ restaurant_inventory: [STOCKED] }, rpc);
      expect(out.cogs).toBeNull();
      expect(out.basis.cogs).toContain(why);
    }
  });

  it("returns null revenue when no inventory row came back", async () => {
    const out: any = await analytics({}).getFinancialSummary(RESTAURANT);
    expect(out.revenue).toBeNull();
    expect(out.revenue).not.toBe(0);
    expect(out.basis.revenue).toContain("no inventory row was returned");
  });

  it("cost of goods is what sold at its cost, not what was delivered (A-046)", async () => {
    const out = await read(
      { restaurant_inventory: [STOCKED], procurement_orders: [DELIVERED] },
      SOLD_THREE,
    );
    // 3 bottles out × the recorded cost of 20. The pre-fix figure was 480,
    // the delivered order, printed as "Cost of goods (365d)".
    expect(out.cogs).toBe(60);
    expect(out.deliveredPurchases).toBe(480);
    expect(out.basis.cogs).toContain("1 item, 3 bottles out");
    expect(out.basis.deliveredPurchases).toContain("1 order summed");
    expect(out.cogsCoverage).toMatchObject({
      total: 1,
      priced: 1,
      complete: true,
      bottlesSold: 3,
      bottlesCosted: 3,
      itemsNetReturned: 0,
      itemsNoLongerActive: 0,
      itemsNotInBooks: 0,
      itemsCostUnread: 0,
    });
    // ADR 0298 decision 4: 60 of cost over the 60 days the till observed is
    // 365 a year, against 100 on the shelf; the 480 delivered feeds no turn.
    expect(out.cogsWindow).toMatchObject({ days: 60 });
    expect(out.inventoryTurnover).toBeCloseTo(3.65, 10);
    expect(out.daysInventoryOutstanding).toBeCloseTo(100, 10);
    expect(out.basis.costDerived).toContain("60 days observed");
    // Revenue is still the shelf proxy, 5 × 60.
    expect(out.revenue).toBe(300);
    expect(out.basis.revenue).toContain("1 inventory row valued");
  });

  it("leaves out an item that sold without moving stock, and says so", async () => {
    const out = await read(
      { restaurant_inventory: [STOCKED] },
      till({ items: [sold("inv-1", 3), sold("inv-2", 0, 50)], checks: 3 }),
    );
    expect(out.cogs).toBe(60);
    expect(out.basis.cogs).toContain(
      "1 item sold without moving stock, and its cost is not in it",
    );
  });

  it("withholds COGS when an item that sold has no cost, is not in the books, or no read can cost it", async () => {
    const uncosted = await read(
      { restaurant_inventory: [{ ...STOCKED, last_purchase_price: null }] },
      SOLD_THREE,
    );
    expect(uncosted.cogs).toBeNull();
    expect(uncosted.basis.cogs).toContain("0 of 1 items that sold");

    const gone = await read(
      { restaurant_inventory: [STOCKED] },
      till({
        items: [sold("inv-1", 3), sold("inv-9", 1), sold("inv-3", -1, 0)],
        checks: 4,
      }),
    );
    expect(gone.cogs).toBeNull();
    expect(gone.basis.cogs).toContain(
      "1 of 2 items that sold carry a recorded cost",
    );
    expect(gone.basis.cogs).toContain(
      "1 item that sold is no longer in the books (no inventory row of this house)",
    );
    expect(gone.cogsCoverage).toMatchObject({
      itemsNotInBooks: 1,
      itemsNetReturned: 1,
    });

    // Both restaurant_inventory reads fail: the active one and the sold one.
    const failed = await read({ restaurant_inventory: null }, SOLD_THREE);
    expect(failed.cogs).toBeNull();
    expect(failed.cogsCoverage).toMatchObject({ itemsCostUnread: 1 });
    expect(failed.basis.cogs).toContain(
      "the active inventory read failed, and so did the read of the rows",
    );
  });

  it("reads the till only for a caller holding the sales class (ADR 0290 §5)", async () => {
    for (const opts of [undefined, {}, { withSales: false }, HOLDER]) {
      const client = makeClient(
        { restaurant_inventory: [STOCKED], procurement_orders: [DELIVERED] },
        SOLD_THREE,
      );
      const out: any = await new AnalyticsService({
        getClient: () => client,
      } as any).getFinancialSummary(RESTAURANT, 0, opts);
      if (opts === HOLDER) {
        expect(client.rpc).toHaveBeenCalledWith("pos_item_sales", {
          p_restaurant_id: RESTAURANT,
          p_since: expect.any(String),
        });
        expect(out.cogs).toBe(60);
        expect(out.salesWithheld).toBe(false);
        continue;
      }
      expect(client.rpc).not.toHaveBeenCalled();
      expect(out.cogs).toBeNull();
      expect(out.cogsCoverage).toBeNull();
      expect(out.cogsWindow).toBeNull();
      // Turns no longer fall back to purchases for a caller without sales.
      expect(out.inventoryTurnover).toBeNull();
      expect(out.daysInventoryOutstanding).toBeNull();
      expect(out.salesWithheld).toBe(true);
      expect(out.basis.cogs).toContain("withheld: sales figures");
    }
  });

  // PR #617's audit at 847f2470d: first_sale_at is the earlier of the first
  // closed check and the first POS stock move. Where they are a day or more
  // apart the basis says which starts first and how many days later the
  // other does, and names no date (ADR 0296).
  it("names which clock starts first, and no date", async () => {
    const at = (check: number, move: number) =>
      till({
        ...SOLD_THREE.data,
        first_sale_at: daysAgo(Math.max(check, move)),
        first_check_at: daysAgo(check),
        first_move_at: daysAgo(move),
      });
    for (const [rpc, says] of [
      [at(60, 45), "sales start at the first closed check in the window and stock moves at the first POS ledger row 15 days later, so cost of goods holds no stock move from those days while the span annualised includes them"],
      [at(50, 60), "stock moves start at the first POS ledger row in the window and sales at the first closed check 10 days later, so cost of goods and the span annualised include those days"],
      [at(60, 60), null],
      [till({ ...SOLD_THREE.data, first_check_at: daysAgo(60) }), null],
    ] as [Rpc, string | null][]) {
      const out = await read({ restaurant_inventory: [STOCKED] }, rpc);
      expect(out.cogs).toBe(60);
      if (says) expect(out.basis.cogs).toContain(says);
      else expect(out.basis.cogs).not.toContain("first POS ledger row");
      expect(out.basis.cogs).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    }
  });

  it("withholds turns and days of stock under 28 days of till history", async () => {
    const out = await read(
      { restaurant_inventory: [STOCKED] },
      till({ ...SOLD_THREE.data, first_sale_at: daysAgo(10) }),
    );
    expect(out.cogsWindow).toMatchObject({ days: 10 });
    expect(out.cogs).toBe(60);
    expect(out.inventoryTurnover).toBeNull();
    expect(out.daysInventoryOutstanding).toBeNull();
    expect(out.basis.costDerived).toContain("at least 28 days of POS sales");
  });

  it("withholds every ratio that would divide by an absent cost of goods or revenue", async () => {
    // Inventory is fully priced here, so the cost-coverage gate is OPEN — the
    // only thing left to withhold these is the missing till and revenue.
    const out: any = await analytics({
      restaurant_inventory: [STOCKED],
    }).getFinancialSummary(RESTAURANT);
    expect(out.costCoverage.complete).toBe(true);
    expect(out.inventoryValue).toBe(100); // 5 × 20 — knowable, and kept
    expect(out.inventoryTurnover).toBeNull();
    expect(out.daysInventoryOutstanding).toBeNull();
    expect(out.basis.costDerived).toContain("absent denominator");
  });
});

// ---------------------------------------------------------------------------
// 2. forecast.totalForecastDemand
// ---------------------------------------------------------------------------

describe("forecast publishes nothing when there is nothing to project from", () => {
  it("returns null — not 0 — for a restaurant with no consumption at all", async () => {
    const out: any = await analytics({
      wine_consumption_log: [],
    }).getDemandForecast(RESTAURANT);
    expect(out.totalForecastDemand).toBeNull();
    expect(out.totalForecastDemand).not.toBe(0);
    expect(out.modelFitted).toBe(false);
    expect(out.model).toBeNull();
    expect(out.forecast).toEqual([]);
  });

  it("names the reason: every day of the history reads zero", async () => {
    const out: any = await analytics({
      wine_consumption_log: [],
    }).getDemandForecast(RESTAURANT);
    expect(out.basis.model).toContain("reads zero");
    expect(out.basis.total).toContain("no projection to total");
  });

  it("still projects, and still totals, when the log holds real movement", async () => {
    const out: any = await analytics({
      wine_consumption_log: consumption(120, (i) => 4 + (i % 7)),
    }).getDemandForecast(RESTAURANT);
    expect(out.modelFitted).toBe(true);
    expect(out.model).toBe("holt_winters");
    expect(out.forecast).toHaveLength(14);
    expect(typeof out.totalForecastDemand).toBe("number");
    expect(out.totalForecastDemand).toBeGreaterThan(0);
    expect(out.basis.model).toContain("fitted on 120 days");
  });
});

// ---------------------------------------------------------------------------
// 3. seasonality.bestDay / worstDay
// ---------------------------------------------------------------------------

describe("separableExtremes refuses an extreme that is shared", () => {
  const p = (weekday: number, mean: number): WeekdayProfile => ({
    weekday,
    mean,
    median: mean,
    stdev: 0,
    n: 4,
  });

  it("returns both extremes when exactly one weekday holds each", () => {
    const out = separableExtremes([p(0, 1), p(1, 5), p(2, 3)]);
    expect(out.best?.weekday).toBe(1);
    expect(out.worst?.weekday).toBe(0);
    expect(out.tie).toBe(false);
  });

  it("returns nothing for a flat profile — the case that named Sunday twice", () => {
    const flat = [0, 1, 2, 3, 4, 5, 6].map((d) => p(d, 0));
    expect(separableExtremes(flat)).toEqual({
      best: null,
      worst: null,
      tie: true,
    });
  });

  it("withholds only the shared end when one extreme is separable", () => {
    // Two weekdays tie for the top; the bottom is unique. Nulling both would
    // throw away a true answer, so only the ambiguous end is withheld.
    const out = separableExtremes([p(0, 9), p(1, 9), p(2, 2)]);
    expect(out.best).toBeNull();
    expect(out.worst?.weekday).toBe(2);
    expect(out.tie).toBe(true);
  });

  it("calls a single observed weekday unrankable rather than best and worst", () => {
    const out = separableExtremes([p(3, 7)]);
    expect(out.best).toBeNull();
    expect(out.worst).toBeNull();
    expect(out.tie).toBe(true);
  });
});

describe("seasonality withholds a day it cannot separate", () => {
  it("reports null for both days on a week with no movement", async () => {
    const out: any = await advanced({}).getSeasonality(RESTAURANT);
    expect(out.bestDay).toBeNull();
    expect(out.worstDay).toBeNull();
    expect(out.tie).toBe(true);
    expect(out.basis.extremes).toContain("arbitrary tie-break");
  });

  it("does not report the same day as both busiest and quietest", async () => {
    // The exact pre-fix payload: bestDay === worstDay === "Sunday".
    const out: any = await advanced({}).getSeasonality(RESTAURANT);
    expect(out.bestDay).not.toBe("Sunday");
    expect(out.bestDay === out.worstDay && out.bestDay !== null).toBe(false);
  });

  it("names a real busiest and quietest day when the week has a shape", async () => {
    // Seven consecutive days, seven distinct quantities — every weekday ends
    // with a distinct mean, so both extremes are separable.
    const out: any = await advanced({
      wine_consumption_log: consumption(7, (i) => (i + 1) * 3),
    }).getSeasonality(RESTAURANT);
    expect(out.tie).toBe(false);
    expect(typeof out.bestDay).toBe("string");
    expect(typeof out.worstDay).toBe("string");
    expect(out.bestDay).not.toBe(out.worstDay);
    expect(out.basis.extremes).toContain("single weekdays");
  });
});
