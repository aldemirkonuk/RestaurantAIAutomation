import { InsightGeneratorService } from "./insight-generator.service";

/**
 * ADR 0296 / A-060: an insight's day is the house's. The bundle cut the UTC
 * date off each timestamp, so a Los Angeles check closed at 19:00 on Tuesday
 * was part of "Wednesday sales".
 */
const EVENING = "2026-09-16T02:00:00.000Z"; // Tuesday the 15th, 19:00, in Los Angeles

function bundle(restaurants: { rows?: any[]; error?: { message: string } }) {
  const rows: Record<string, any[]> = {
    restaurants: restaurants.rows ?? [],
    pos_checks: [{ id: "c1", closed_at: EVENING, opened_at: EVENING, total: 90 }],
    wine_consumption_log: [
      { id: "l1", consumption_type: "bottle", quantity: 1, created_at: EVENING },
    ],
    procurement_orders: [
      { id: "o1", provider_id: "v1", total_cost: 50, delivered_at: EVENING },
    ],
  };
  const client = {
    from: (table: string) => {
      const error = table === "restaurants" ? (restaurants.error ?? null) : null;
      const data = error ? null : (rows[table] ?? []);
      const b: any = {};
      for (const m of ["select", "eq", "neq", "gt", "gte", "lt", "lte", "is", "or", "not", "order", "limit", "in"])
        b[m] = () => b;
      b.maybeSingle = async () => ({ data: data?.[0] ?? null, error });
      b.then = (ok: any, no: any) => Promise.resolve({ data, error }).then(ok, no);
      return b;
    },
  };
  const svc = new InsightGeneratorService(
    { getClient: () => client } as any,
    { load: async () => ({ dates: new Set(), readable: true, problem: null }) } as any,
    {} as any,
  );
  return (svc as any).loadBundle("r1");
}

describe("the insight bundle files each row on the house's day", () => {
  beforeEach(() => {
    // 21:00 on Tuesday the 15th in Los Angeles; already the 16th in UTC.
    jest.useFakeTimers().setSystemTime(new Date("2026-09-16T04:00:00Z"));
  });
  afterEach(() => jest.useRealTimers());

  it("puts an evening on the day the house traded it", async () => {
    const b = await bundle({
      rows: [{ timezone: "America/Los_Angeles", country: "US", currency: "USD" }],
    });
    expect(b.today).toBe("2026-09-15");
    expect(b.checks[0].day).toBe("2026-09-15");
    expect(b.consumption[0].date).toBe("2026-09-15");
    expect(b.orders[0].date).toBe("2026-09-15");
  });

  it("stays on UTC for a house with no zone recorded", async () => {
    const b = await bundle({ rows: [{ currency: "USD" }] });
    expect(b.checks[0].day).toBe("2026-09-16");
    expect(b.unread).not.toContain("house time zone");
  });

  it("files nothing on a day, and says why, when the zone cannot be read", async () => {
    const b = await bundle({ error: { message: "timeout" } });
    expect(b.checks[0].day).toBe("");
    expect(b.unread).toContain("house time zone");
  });
});
