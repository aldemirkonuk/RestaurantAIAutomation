/**
 * r111 invoices-r111-g1, the gateway half of #2761 (the SQL invariants I1-I3,
 * the race and the boundary are proven there by pgtest). This pins who may
 * close, reopen and read, that the house is always the token's, that the
 * SQL's refusals reach the owner in words, and that money is rounded once.
 */
import { HttpException } from "@nestjs/common";
import { CostPeriodsController, addMonths, houseMonth, sixPlacesToCents, NO_TIME_ZONE } from "./cost-periods.controller";

const HOUSE = "house-a";
type Rpc = { data?: unknown; error?: { code?: string; message: string } | null };

function setup(opts: { tz?: string | null; rpc?: Record<string, Rpc>; closed?: { period_start: string; closed_at: string; closed_by: string }[] } = {}) {
  const rpcCalls: [string, Record<string, unknown>][] = [];
  const reads: { table: string; eq: [string, unknown][] }[] = [];
  const client = {
    rpc: (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push([fn, args]);
      const r = opts.rpc?.[fn] ?? { data: fn === "cost_of_goods_by_month" ? [] : {} };
      return Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
    },
    from: (table: string) => {
      const read = { table, eq: [] as [string, unknown][] };
      reads.push(read);
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => (read.eq.push([c, v]), q),
        is: () => q,
        order: () => q,
        limit: () => Promise.resolve({ data: opts.closed ?? [], error: null }),
        maybeSingle: () => Promise.resolve({ data: { timezone: opts.tz === undefined ? "Europe/Istanbul" : opts.tz }, error: null }),
      };
      return q;
    },
  };
  const c = new CostPeriodsController({ getClient: () => client } as never);
  // 2026-12-03 10:00 in Istanbul: the house is in December.
  c.now = () => new Date("2026-12-03T07:00:00Z");
  const as = (role: string) => ({ userId: `u-${role}`, restaurantId: HOUSE, role });
  return { c, as, rpcCalls, reads };
}

const fails = (p: Promise<unknown>) => p.then(() => { throw new Error("expected a refusal"); }, (e: HttpException) => e);

describe("cost periods (r111 invoices-r111-g1, gateway)", () => {
  it("CP1: staff are refused every door in words; a manager reads but cannot close or reopen", async () => {
    const { c, as, rpcCalls } = setup();
    // Thunks: each door is asked only when awaited, so one wrong answer cannot leave the others unhandled.
    for (const ask of [() => c.list(as("staff")), () => c.close(as("staff"), { month: "2026-10" }), () => c.reopen(as("staff"), { month: "2026-10" })]) {
      const e = await fails(ask());
      expect(e.getStatus()).toBe(403);
      expect(String(e.getResponse())).toMatch(/owner/);
    }
    await expect(c.list(as("manager"))).resolves.toMatchObject({ timeZoneMissing: false, canClose: false, canReopen: false });
    for (const ask of [() => c.close(as("manager"), { month: "2026-10" }), () => c.reopen(as("manager"), { month: "2026-10" })]) {
      const e = await fails(ask());
      expect(e.getStatus()).toBe(403);
      expect(String(e.getResponse())).toMatch(/^Only the owner can (close|reopen) a month/);
    }
    expect(rpcCalls.filter(([fn]) => fn !== "cost_of_goods_by_month")).toEqual([]);
  });

  it("CP2: the owner closes in the token's house, as themself, on the month's first day", async () => {
    const { c, as, rpcCalls } = setup({ rpc: { close_cost_period: { data: { sales_cost: "1234.564999", sales_uncosted: 2, goods_counted: 7 } } } });
    const out = await c.close(as("owner"), { month: "2026-10", restaurantId: "house-b" } as never);
    expect(rpcCalls).toEqual([["close_cost_period", { p_restaurant_id: HOUSE, p_month: "2026-10-01", p_closed_by: "u-owner" }]]);
    expect(out).toEqual({ month: "2026-10", closed: true, salesCost: "1234.56", salesUncosted: 2, goodsCounted: 7 });
  });

  it("CP3: the SQL's refusals reach the owner in its words, with the right status", async () => {
    const said = (code: string, message: string) => setup({ rpc: { close_cost_period: { error: { code, message } }, reopen_cost_period: { error: { code, message } } } });
    let s = said("22023", "close_cost_period: this house has no time zone, so its months have no edges; set one first");
    let e = await fails(s.c.close(s.as("owner"), { month: "2026-10" }));
    expect([e.getStatus(), e.getResponse()]).toEqual([409, "This house has no time zone, so its months have no edges; set one first."]);
    s = said("22023", "reopen_cost_period: a later month is closed; reopen November 2026 first");
    e = await fails(s.c.reopen(s.as("owner"), { month: "2026-10" }));
    expect([e.getStatus(), e.getResponse()]).toEqual([409, "A later month is closed; reopen November 2026 first."]);
    s = said("42501", "cost period: only the owner closes or reopens a month");
    e = await fails(s.c.close(s.as("owner"), { month: "2026-10" }));
    expect([e.getStatus(), e.getResponse()]).toEqual([403, "Only the owner closes or reopens a month."]);
    s = said("XX000", "boom");
    e = await fails(s.c.close(s.as("owner"), { month: "2026-10" }));
    expect(e.getStatus()).toBe(500);
    expect(String(e.getResponse())).toMatch(/nothing changed/);
  });

  it("CP4: a month that is not one is a 400 in words", async () => {
    const { c, as, rpcCalls } = setup();
    for (const month of [undefined, "2026-13", "2026-1", "October"]) {
      const e = await fails(c.close(as("owner"), { month }));
      expect(e.getStatus()).toBe(400);
    }
    expect(rpcCalls).toEqual([]);
  });

  it("CP5: a house with no time zone cannot close, and the page is told so (not a 500)", async () => {
    for (const tz of [null, "  ", "Mars/Olympus"]) {
      const { c, as, rpcCalls } = setup({ tz });
      const out = await c.list(as("owner"));
      expect(out).toMatchObject({ timeZoneMissing: true, canClose: false, canReopen: false, months: [] });
      expect(out.message).toContain(NO_TIME_ZONE);
      if (tz !== "Mars/Olympus") expect(out.message).toBe(NO_TIME_ZONE);
      expect(rpcCalls).toEqual([]);
    }
  });

  it("CP6: the list reads only the token's house, says the corrections, and rounds once", async () => {
    const { c, as, rpcCalls, reads } = setup({
      closed: [{ period_start: "2026-10-01", closed_at: "2026-11-02T09:00:00Z", closed_by: "u-owner" }],
      rpc: {
        cost_of_goods_by_month: {
          data: [
            { period_start: "2026-10-01", closed: true, sales_cost: "100.004000", adjustments: "0", corrections: 0, cost_of_goods: "100.004000", sales_uncosted: 0 },
            { period_start: "2026-11-01", closed: false, sales_cost: "10.004000", adjustments: "0.004000", corrections: 2, cost_of_goods: "10.008000", sales_uncosted: 1 },
            { period_start: "2026-12-01", closed: false, sales_cost: "5", adjustments: "-1.5", corrections: 1, cost_of_goods: "3.5", sales_uncosted: 0 },
          ],
        },
      },
    });
    const out = await c.list(as("owner"), "2026-10", "2026-12");
    expect(rpcCalls).toEqual([["cost_of_goods_by_month", { p_restaurant_id: HOUSE, p_from: "2026-10-01", p_to: "2026-12-01" }]]);
    expect(reads.map((r) => r.table)).toEqual(["restaurants", "cost_periods"]);
    expect(reads[0].eq).toEqual([["id", HOUSE]]);
    expect(reads[1].eq).toEqual([["restaurant_id", HOUSE]]);
    expect(out.months[0]).toMatchObject({ month: "2026-10", closed: true, closedAt: "2026-11-02T09:00:00Z", costOfGoods: "100.00", note: null });
    // 10.008 rounds to 10.01; 10.00 + 0.00 would have said 10.00.
    expect(out.months[1]).toMatchObject({ month: "2026-11", salesCost: "10.00", adjustments: "0.00", costOfGoods: "10.01", note: "includes 2 corrections to closed months" });
    expect(out.months[2]).toMatchObject({ adjustments: "-1.50", note: "includes 1 correction to closed months" });
    expect(out).toMatchObject({ latestClosed: "2026-10", nextToClose: "2026-11", canClose: true, canReopen: true });
  });

  it("CP7: the next month to close is the month after the latest closed, and only once it is over", async () => {
    let s = setup({ closed: [{ period_start: "2026-11-01", closed_at: "x", closed_by: "u" }] });
    expect(await s.c.list(s.as("owner"))).toMatchObject({ latestClosed: "2026-11", nextToClose: null, canClose: false, canReopen: true });
    s = setup();
    expect(await s.c.list(s.as("owner"))).toMatchObject({ latestClosed: null, nextToClose: "2026-11", canClose: true, canReopen: false });
    // 2026-11-30 22:30 UTC is already December in Istanbul (UTC+3): November is over.
    s = setup({ closed: [{ period_start: "2026-10-01", closed_at: "x", closed_by: "u" }] });
    s.c.now = () => new Date("2026-11-30T22:30:00Z");
    expect(await s.c.list(s.as("owner"))).toMatchObject({ nextToClose: "2026-11" });
    s.c.now = () => new Date("2026-11-30T20:30:00Z");
    expect(await s.c.list(s.as("owner"))).toMatchObject({ nextToClose: null });
  });

  it("CP8: month arithmetic and exact rounding", () => {
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(houseMonth(new Date("2026-11-30T21:00:00Z"), "Europe/Istanbul")).toBe("2026-12");
    expect(sixPlacesToCents("0.005")).toBe("0.01");
    expect(sixPlacesToCents("0.004999")).toBe("0.00");
    expect(sixPlacesToCents("-0.005")).toBe("-0.01");
    expect(sixPlacesToCents("-0.004")).toBe("0.00");
    expect(sixPlacesToCents("90071992547409.935")).toBe("90071992547409.94");
    expect(sixPlacesToCents(null)).toBeNull();
    expect(sixPlacesToCents(1e-7)).toBe("0.00");
    expect(sixPlacesToCents(10.008)).toBe("10.01");
  });
});
