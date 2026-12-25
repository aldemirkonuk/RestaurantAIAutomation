import { DashboardService } from "./dashboard.service";
import { ProcurementOrderStatus } from "../procurement/dto/procurement.dto";

/** A client that answers as PostgREST does: filtered, ordered, 1,000 rows at most. */
function service(tables: Record<string, any[]>, failing: string[] = []) {
  const limits: number[] = [];
  const client = {
    from: (table: string) => {
      let rows = tables[table] ?? [];
      let cap = 1000;
      const keep = (f: (r: any) => boolean) => {
        rows = rows.filter(f);
        return b;
      };
      const b: any = {
        select: () => b,
        or: () => b,
        eq: () => b,
        is: () => b,
        in: (c: string, vs: any[]) => keep((r) => vs.includes(r[c])),
        gt: (c: string, v: any) => keep((r) => r[c] > v),
        gte: (c: string, v: any) => keep((r) => r[c] >= v),
        lte: (c: string, v: any) => keep((r) => r[c] <= v),
        order: (c: string, o: { ascending: boolean }) => {
          rows = [...rows].sort(
            (x, y) => (o.ascending ? 1 : -1) * String(x[c]).localeCompare(String(y[c])),
          );
          return b;
        },
        limit: (n: number) => {
          limits.push(n);
          cap = Math.min(cap, n);
          return b;
        },
        then: (ok: any, no: any) =>
          Promise.resolve(
            failing.includes(table)
              ? { data: null, count: null, error: { message: "timeout" } }
              : { data: rows.slice(0, cap), count: rows.length, error: null },
          ).then(ok, no),
      };
      return b;
    },
  };
  const db = {
    getClient: () => client,
    getRestaurantInventory: async () => [],
    getLowStockItems: async () => [],
    getProcurementOrders: async () => [],
  };
  return { svc: new DashboardService(db as any), limits };
}

const CHICAGO = [{ timezone: "America/Chicago", country: "US" }];
const pad = (n: number) => String(n).padStart(5, "0");
const delivered = (n: number, at: string) =>
  Array.from({ length: n }, (_, i) => ({
    id: pad(i),
    status: ProcurementOrderStatus.DELIVERED,
    total_cost: 10,
    bottles_total: 1,
    delivered_at: at,
    created_at: at,
  }));

describe("DashboardService — whole reads, honest refusals, the house's day", () => {
  beforeEach(() => {
    // 20:30 on Oct 1 in Chicago; already Oct 2 in UTC.
    jest.useFakeTimers().setSystemTime(new Date("2026-10-02T01:30:00Z"));
  });
  afterEach(() => jest.useRealTimers());

  it("sums every order and every low-stock good, not the first 1,000", async () => {
    const { svc } = service({
      restaurants: CHICAGO,
      procurement_orders: delivered(1250, "2026-10-01T17:00:00Z"),
      v_low_stock_items: Array.from({ length: 1100 }, (_, i) => ({ id: pad(i) })),
    });
    const stats: any = await svc.getStats("r1");
    expect(stats.monthProcurementSpend).toBe(12_500);
    expect(stats.todayDeliveries).toBe(1250);
    expect(stats.lowStockItems).toBe(1100);
  });

  it("calls an order overdue once its day has ended for the house, not while it is due", async () => {
    const due = (id: string, day: string) => ({
      id,
      status: ProcurementOrderStatus.CONFIRMED,
      expected_delivery_date: day,
      created_at: "2026-09-20T12:00:00Z",
    });
    const { svc } = service({
      restaurants: CHICAGO,
      procurement_orders: [
        due("yesterday", "2026-09-30"),
        due("today", "2026-10-01"),
        due("tomorrow", "2026-10-02"),
      ],
    });
    const alerts = await svc.getAlerts("r1");
    expect(alerts.map((a) => a.id)).toEqual(["overdue-yesterday"]);
  });

  it.each([
    [NaN, 20],
    [-5, 1],
    [1_000_000, 100],
    [50, 50],
  ])("asks Lately for a sane number of rows (limit %p reads %p)", async (asked, read) => {
    const { svc, limits } = service({});
    await svc.getActivity("r1", asked);
    expect(new Set(limits)).toEqual(new Set([read]));
  });

  it.each([
    ["notifications", "notifications"],
    ["calendar_events", "calendar"],
    ["procurement_orders", "procurementSpend"],
  ])("names a failed %s read instead of calling its zeros healthy", async (table, leg) => {
    const { svc } = service({ restaurants: CHICAGO }, [table]);
    const out: any = await svc.getDashboardSummary("r1", "u1");
    expect(out[leg]).toBeNull();
    expect(out.errors.map((e: any) => e.service)).toEqual([leg]);
    expect(out.allServicesHealthy).toBe(false);
  });

  it("files the summary's month on the house's clock", async () => {
    const { svc } = service({
      restaurants: CHICAGO,
      // 21:00 on Sep 30 in Chicago.
      procurement_orders: delivered(1, "2026-10-01T02:00:00Z"),
    });
    const { procurementSpend }: any = await svc.getDashboardSummary("r1", "u1");
    expect(procurementSpend.monthlyProcurementSpend).toBe(0);
    expect(procurementSpend.spendByMonth).toEqual([
      { month: "2026-09", spend: 10, bottles: 1 },
    ]);
  });

  it("refuses the chart and the breakdown when their read fails", async () => {
    await expect(
      service({}, ["procurement_orders"]).svc.getSalesChart("r1"),
    ).rejects.toThrow(/could not be read/);
    await expect(
      service({}, ["restaurant_inventory"]).svc.getInventoryBreakdown("r1"),
    ).rejects.toThrow(/could not be read/);
  });
});
