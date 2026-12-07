import { ServiceUnavailableException } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { TableAnalyticsService } from "./table-analytics.service";

/**
 * A-040 (analytics walk on Tuzlu Rüzgar, 2026-10-03) — what an empty POS
 * window is, said as what it is.
 *
 * Before: every POS register keyed `dataStatus` on the WINDOW's check count and
 * said "awaiting POS check feed (pos_checks is empty)" when it was zero. The
 * /reports page fixes the window at 90 days, so a house whose feed stopped on
 * Aug 30 would read, from about Nov 28, that it had no checks at all — and the
 * server register would blame "an absent field on the POS feed". And a FAILED
 * read returned `[]`, so a broken query printed the same sentence (ADR 0067).
 *
 * After: three facts, three answers — checks in the window ("live"), none in
 * the window but older ones (the window, and the latest day), none ever — and
 * a failed read throws.
 */

type Result = { data: unknown; error: { message: string } | null };

/**
 * Chainable Supabase stub. Each `.from(table)` takes the next queued result
 * for that table; the builder resolves it whether awaited directly or through
 * `.maybeSingle()`. Every builder call is recorded so a test can assert the
 * probe's filters (`voided = false`, newest first, one row).
 */
function makeService(queue: Record<string, Result[]>) {
  const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
  const from = jest.fn((table: string) => {
    const next = queue[table]?.shift();
    if (!next) throw new Error(`unexpected read of ${table}`);
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "eq", "gte", "order", "limit"])
      builder[method] = (...args: unknown[]) => {
        calls.push({ table, method, args });
        return builder;
      };
    builder.maybeSingle = () => {
      calls.push({ table, method: "maybeSingle", args: [] });
      return Promise.resolve(next);
    };
    builder.then = (
      resolve: (r: Result) => unknown,
      reject: (e: unknown) => unknown,
    ) => Promise.resolve(next).then(resolve, reject);
    return builder;
  });
  const db = { getClient: () => ({ from }) } as unknown as DatabaseService;
  return { service: new TableAnalyticsService(db), from, calls };
}

const ok = (data: unknown): Result => ({ data, error: null });
const fail = (message: string): Result => ({ data: null, error: { message } });

const check = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  table_id: "t1",
  server_name: "Maya",
  server_external_id: null,
  opened_at: "2026-08-20T19:00:00+00:00",
  closed_at: "2026-08-20T20:30:00+00:00",
  covers: 2,
  total: 180,
  tip: 20,
  items: [],
  ...over,
});

describe("TableAnalyticsService — an empty POS window is not an empty feed (A-040)", () => {
  it("a window with checks is 'live', counts them, and never runs the history probe", async () => {
    const { service, from } = makeService({
      pos_checks: [
        ok([
          check(),
          check({ id: "c2", opened_at: "2026-08-30T19:00:00+00:00" }),
          check({ id: "c3", opened_at: "2026-08-25T19:00:00+00:00" }),
        ]),
      ],
    });
    const out = await service.getWaiterPerformance("r1", 90);
    expect(out.dataStatus).toBe("live");
    expect(out.checksInWindow).toBe(3);
    expect(out.latestCheckAt).toBe("2026-08-30T19:00:00.000Z");
    expect(from).toHaveBeenCalledTimes(1);
  });

  it("an empty window over an older feed names the window and the latest day, and says nothing is empty", async () => {
    const { service, calls } = makeService({
      pos_checks: [ok([]), ok({ opened_at: "2026-08-30T22:15:00+00:00" })],
    });
    const out = await service.getWaiterPerformance("r1", 90);
    expect(out.checksInWindow).toBe(0);
    expect(out.latestCheckAt).toBe("2026-08-30T22:15:00.000Z");
    expect(out.dataStatus).toBe(
      "no POS check opened in the last 90 days — the latest was opened 2026-08-30 (UTC)",
    );
    expect(out.dataStatus).not.toContain("empty");
    // The probe counts what the window counts: non-voided checks, newest first, one row.
    const probe = calls.filter((c) => c.table === "pos_checks").slice(-6);
    expect(probe.map((c) => c.method)).toEqual([
      "select",
      "eq",
      "eq",
      "order",
      "limit",
      "maybeSingle",
    ]);
    expect(probe[1].args).toEqual(["restaurant_id", "r1"]);
    expect(probe[2].args).toEqual(["voided", false]);
    expect(probe[3].args).toEqual(["opened_at", { ascending: false }]);
    expect(probe[4].args).toEqual([1]);
  });

  it("a house with no check ever is awaiting a feed, with no latest day", async () => {
    const { service } = makeService({
      restaurant_tables: [ok([{ id: "t1", label: "T1", seats: 4 }])],
      pos_checks: [ok([]), ok(null)],
    });
    const out = await service.getTablePerformance("r1", 90);
    expect(out.checksInWindow).toBe(0);
    expect(out.latestCheckAt).toBeNull();
    expect(out.dataStatus).toBe(
      "awaiting POS check feed — no POS check is recorded for this restaurant (voided checks are not counted)",
    );
  });

  it("the same three answers reach the table register and the hot-table watchlist", async () => {
    const tables = makeService({
      restaurant_tables: [ok([])],
      pos_checks: [ok([]), ok({ opened_at: "2026-08-30T19:00:00+00:00" })],
    });
    expect(
      (await tables.service.getTablePerformance("r1", 90)).dataStatus,
    ).toContain("no POS check opened in the last 90 days");
    const hot = makeService({
      pos_checks: [ok([]), ok(null)],
      restaurant_tables: [ok([])],
    });
    const out = await hot.service.getHotTables("r1");
    expect(out.dataStatus).toContain(
      "no POS check is recorded for this restaurant",
    );
    expect(out.checksInWindow).toBe(0);
  });

  it("the basket tells checks-with-no-pairs apart from no checks", async () => {
    const some = makeService({
      pos_checks: [ok([check(), check({ id: "c2" })])],
    });
    expect((await some.service.getBasketAffinity("r1")).dataStatus).toBe(
      "2 POS checks in the last 90 days, none listing two or more named items",
    );
    const none = makeService({
      pos_checks: [ok([]), ok({ opened_at: "2026-08-30T19:00:00+00:00" })],
    });
    expect((await none.service.getBasketAffinity("r1")).dataStatus).toContain(
      "no POS check opened in the last 90 days",
    );
  });

  it("a failed window read throws instead of reporting an empty feed (ADR 0067)", async () => {
    for (const call of [
      (s: TableAnalyticsService) => s.getWaiterPerformance("r1", 90),
      (s: TableAnalyticsService) => s.getTablePerformance("r1", 90),
      (s: TableAnalyticsService) => s.getBasketAffinity("r1"),
      (s: TableAnalyticsService) => s.getHotTables("r1"),
    ]) {
      const { service } = makeService({
        restaurant_tables: [ok([])],
        pos_checks: [fail("statement timeout")],
      });
      await expect(call(service)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    }
  });

  it("a failed history probe throws instead of reporting 'no check ever'", async () => {
    const { service } = makeService({
      pos_checks: [ok([]), fail("connection reset")],
    });
    await expect(service.getWaiterPerformance("r1", 90)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

/**
 * r111 g5 — a check the till sent with no total is not a $0 check. Before,
 * `a.revenue += c.total || 0; a.checks += 1` folded it in as zero, so a table
 * with checks of 100, 50 and no total averaged 50 instead of 75, a register
 * with no priced check read "$0", and that $0 row sorted above nothing.
 */
describe("TableAnalyticsService — a check with no total is unpriced, not $0 (r111 g5)", () => {
  const T = (id: string, label: string) => ({ id, label, seats: 4 });

  it("[REVERT-FAILS] a table with 100, 50 and no total averages 75 over its 2 priced checks", async () => {
    const { service } = makeService({
      restaurant_tables: [ok([T("t1", "T1")])],
      pos_checks: [
        ok([
          check({ id: "a", total: 100, covers: 2 }),
          check({ id: "b", total: 50, covers: 2 }),
          check({ id: "c", total: null, covers: 4 }),
        ]),
      ],
    });
    const out: any = await service.getTablePerformance("r1", 90);
    const t = out.tables[0];
    expect(t.checks).toBe(3);
    expect(t.pricedChecks).toBe(2);
    expect(t.unpricedChecks).toBe(1);
    expect(t.revenue).toBe(150);
    expect(t.avgCheck).toBe(75);
    // 150 over the 4 covers on priced checks, not over all 8.
    expect(t.revenuePerCover).toBe(37.5);
    // 150 is only a floor for a table with an unpriced check: no per-seat figure.
    expect(t.revenuePerSeat).toBeNull();
  });

  it("[REVERT-FAILS] a table with one unpriced check has no revenue per seat and is left out of that correlation's pairs", async () => {
    const tables = [1, 2, 3, 4, 5].map((i) => ({
      id: `t${i}`,
      label: `T${i}`,
      seats: 4,
      distance_to_kitchen_m: i * 2,
    }));
    const checks = tables.flatMap((t, i) =>
      [0, 1, 2].map((k) => check({ id: `${t.id}-${k}`, table_id: t.id, total: 100 + i * 25 + k * 5 })),
    );
    // T5 gets a fourth check that carries no total: its 3 priced checks make it eligible, its takings a floor.
    checks.push(check({ id: "t5-x", table_id: "t5", total: null }));
    const { service } = makeService({ restaurant_tables: [ok(tables)], pos_checks: [ok(checks)] });
    const out: any = await service.getTablePerformance("r1", 90);
    const t5 = out.tables.find((r: any) => r.label === "T5");
    expect(t5.revenue).toBeGreaterThan(0);
    expect(t5.revenuePerSeat).toBeNull();
    const pairs = (measure: string) =>
      out.correlations.find((c: any) => c.measure === measure && c.attribute === "distance to kitchen")?.n;
    expect(pairs("revenue per seat")).toBe(4);
    expect(pairs("average check")).toBe(5);
    // A table with none unpriced still has its figure.
    expect(out.tables.find((r: any) => r.label === "T1").revenuePerSeat).toBeGreaterThan(0);
  });

  it("[REVERT-FAILS] a table whose checks all carry no total has an unknown revenue, and it sorts last", async () => {
    const { service } = makeService({
      restaurant_tables: [ok([T("t1", "T1"), T("t2", "T2"), T("t3", "T3")])],
      pos_checks: [
        ok([
          check({ id: "a", table_id: "t1", total: null }),
          check({ id: "b", table_id: "t1", total: undefined }),
          check({ id: "c", table_id: "t2", total: 0 }),
        ]),
      ],
    });
    const out: any = await service.getTablePerformance("r1", 90);
    const byLabel = Object.fromEntries(out.tables.map((r: any) => [r.label, r]));
    expect(byLabel.T1.revenue).toBeNull();
    expect(byLabel.T1.avgCheck).toBeNull();
    expect(byLabel.T1.revenuePerSeat).toBeNull();
    expect(byLabel.T1.revenuePerCover).toBeNull();
    expect(byLabel.T1.unpricedChecks).toBe(2);
    // A $0 total is a priced zero (a comped check), not unknown.
    expect(byLabel.T2.revenue).toBe(0);
    expect(byLabel.T2.avgCheck).toBe(0);
    expect(byLabel.T2.pricedChecks).toBe(1);
    // A table with no check at all took nothing: 0, not unknown.
    expect(byLabel.T3.revenue).toBe(0);
    expect(out.tables.map((r: any) => r.label)).toEqual(["T2", "T3", "T1"]);
  });

  it("[REVERT-FAILS] a server with 100, 50 and no total averages 75; a server with no priced check sorts last with no revenue", async () => {
    const { service } = makeService({
      pos_checks: [
        ok([
          check({ id: "a", server_name: "Unknown", total: null }),
          check({ id: "b", server_name: "Unknown", total: null }),
          check({ id: "c", server_name: "Maya", total: 100, covers: 1 }),
          check({ id: "d", server_name: "Maya", total: 50, covers: 1 }),
          check({ id: "e", server_name: "Maya", total: null, covers: 6 }),
          check({ id: "f", server_name: "Ali", total: 10 }),
        ]),
      ],
    });
    const out: any = await service.getWaiterPerformance("r1", 90);
    expect(out.waiters.map((w: any) => w.name)).toEqual([
      "Maya",
      "Ali",
      "Unknown",
    ]);
    const maya = out.waiters[0];
    expect(maya.avgCheck).toBe(75);
    expect(maya.revenue).toBe(150);
    expect(maya.revenuePerCover).toBe(75);
    expect(maya.pricedChecks).toBe(2);
    expect(maya.unpricedChecks).toBe(1);
    const unknown = out.waiters[2];
    expect(unknown.revenue).toBeNull();
    expect(unknown.avgCheck).toBeNull();
    expect(unknown.checks).toBe(2);
  });

  it("standings need three PRICED checks: three checks with one unpriced earn no rank", async () => {
    const { service } = makeService({
      pos_checks: [
        ok([
          check({ id: "a", server_name: "Maya", total: 100 }),
          check({ id: "b", server_name: "Maya", total: 50 }),
          check({ id: "c", server_name: "Maya", total: null }),
          check({ id: "d", server_name: "Ali", total: 10 }),
          check({ id: "e", server_name: "Ali", total: 20 }),
          check({ id: "f", server_name: "Ali", total: 30 }),
        ]),
      ],
    });
    const out: any = await service.getWaiterPerformance("r1", 90);
    const maya = out.waiters.find((w: any) => w.name === "Maya");
    const ali = out.waiters.find((w: any) => w.name === "Ali");
    expect(maya.rank).toBeNull();
    expect(ali.rank).not.toBeNull();
  });
});
