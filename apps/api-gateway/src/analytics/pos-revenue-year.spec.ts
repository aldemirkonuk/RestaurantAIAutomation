/**
 * reports-r114-g4, gateway half: compare=year, "Same weeks last year".
 *
 * The year window is this window moved back 364 days (52 whole weeks), so
 * each day lands on its own weekday. Every rule of the prior branch holds:
 * a till that began inside it is partial (`since`, figures null); staff get
 * the withheld reply and no read. Over 364 days it would overlap this
 * window, so it is refused with a sentence, never cut.
 *
 * [REVERT-FAILS] marks the cases a named mutant fails.
 */
import "reflect-metadata";
import { GoalsService, YEAR_COMPARE_TOO_LONG } from "./goals.service";
import { InsightGeneratorService } from "./insights/insight-generator.service";
import { DatabaseService } from "../database/database.service";
import { AnalyticsController } from "./analytics.controller";

const LA = "America/Los_Angeles";
let nextId = 0;

interface Check {
  id: string;
  restaurant_id: string;
  total: number;
  opened_at: string;
  closed_at: string | null;
  voided: boolean;
  items: [];
}

const check = (
  total: number,
  opened_at: string,
  closed_at: string | null,
  voided = false,
): Check => ({
  id: `c${String(++nextId).padStart(6, "0")}`,
  restaurant_id: "r1",
  total,
  opened_at,
  closed_at,
  voided,
  items: [],
});

function makeService(checks: Check[], zone = LA) {
  const client = {
    from: (table: string) => {
      const filters: Array<(r: any) => boolean> = [];
      let limit = Infinity;
      // Honoured, as the header says: the till's first check is read
      // `.order("opened_at").limit(1)`, unwindowed (goals.service.ts).
      let orderBy: string | null = null;
      const b: any = {};
      const add = (f: (r: any) => boolean) => (b._f = [...(b._f ?? []), f]);
      b.select = () => b;
      b.eq = (c: string, v: unknown) => (add((r) => r[c] === v), b);
      b.gte = (c: string, v: string) => (add((r) => r[c] >= v), b);
      b.lte = (c: string, v: string) => (add((r) => r[c] <= v), b);
      b.gt = (c: string, v: string) => (add((r) => r[c] > v), b);
      b.order = (c: string) => ((orderBy = c), b);
      b.limit = (n: number) => ((limit = n), b);
      const rows = () => {
        if (table === "restaurants") return [{ timezone: zone, country: "US" }];
        const kept = checks
          .filter((r) => (b._f ?? filters).every((f: any) => f(r)))
          .sort((a: any, c: any) => {
            const k = orderBy ?? "id";
            return a[k] < c[k] ? -1 : a[k] > c[k] ? 1 : a.id < c.id ? -1 : 1;
          });
        return kept.slice(0, limit);
      };
      const all = () =>
        table === "restaurants"
          ? 1
          : checks.filter((r) => (b._f ?? []).every((f: any) => f(r))).length;
      b.single = b.maybeSingle = () =>
        Promise.resolve({ data: rows()[0] ?? null, error: null });
      b.then = (res: any, rej: any) =>
        Promise.resolve({ data: rows(), error: null, count: all() }).then(res, rej);
      return b;
    },
  };
  const db = { getClient: () => client } as unknown as DatabaseService;
  return new GoalsService(
    db,
    { getStored: async () => [] } as unknown as InsightGeneratorService,
    { get: () => undefined } as never,
    {} as never,
    { record: () => {}, recordForEvent: () => {} } as any,
    { getFinancialSummary: async () => ({}) } as any,
  );
}

const at = (iso: string) => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(iso));
};
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const seriesOf = (r: { dailySeries: Array<{ date: string; revenue: number }> }) =>
  Object.fromEntries(r.dailySeries.map((d) => [d.date, d.revenue]));

describe("compare=year, same weeks last year (reports-r114-g4)", () => {
  beforeEach(() => {
    nextId = 0;
    // 03:00 UTC Sep 9 2026 is 20:00 Tue Sep 8 in Los Angeles.
    at("2026-09-09T03:00:00.000Z");
  });
  afterEach(() => jest.useRealTimers());

  it.each([[7], [30], [90]])(
    "[REVERT-FAILS] a %i-day window is set against the same weekdays 364 days back",
    async (n) => {
      const first = check(1, "2024-01-02T20:00:00Z", "2024-01-02T21:00:00Z");
      const w: any = await makeService([first]).getPosRevenueWindow("r1", n, "year");
      expect(w.to).toBe("2026-09-08");
      expect(w.prior.to).toBe("2025-09-09");
      expect(weekday(w.prior.from)).toBe(weekday(w.from));
      expect(weekday(w.prior.to)).toBe(weekday(w.to));
      const span = (Date.parse(w.prior.to) - Date.parse(w.prior.from)) / 86_400_000 + 1;
      expect(span).toBe(n);
      expect(w.priorRefused).toBeUndefined();
    },
  );

  it("[REVERT-FAILS] it sums the checks of those days, filed on the house clock", async () => {
    const first = check(1, "2024-01-02T20:00:00Z", "2024-01-02T21:00:00Z");
    // Fri Sep 5 2025, 12:00 PDT: inside the year window of Sep 3..9 2025.
    const lastYear = check(120, "2025-09-05T19:00:00Z", "2025-09-05T19:30:00Z");
    // Tue Sep 2 2025: one day before the year window.
    const outside = check(999, "2025-09-02T19:00:00Z", "2025-09-02T19:30:00Z");
    // The window just before this one (Aug 26..Sep 1 2026) is not read.
    const priorWeek = check(55, "2026-08-28T19:00:00Z", "2026-08-28T19:30:00Z");
    const w: any = await makeService([first, lastYear, outside, priorWeek]).getPosRevenueWindow(
      "r1",
      7,
      "year",
    );
    expect(w.prior.from).toBe("2025-09-03");
    expect(seriesOf(w.prior)).toEqual({ "2025-09-05": 120 });
    expect(w.prior.revenue).toBe(120);
    expect(w.prior.checkCount).toBe(1);
    expect(w.prior.pricedCheckCount).toBe(1);
  });

  it("[REVERT-FAILS] a till that began inside last year's weeks is partial: since set, figures null", async () => {
    const first = check(10, "2025-09-06T19:00:00Z", "2025-09-06T19:30:00Z");
    const w: any = await makeService([first]).getPosRevenueWindow("r1", 7, "year");
    expect(w.prior.since).toBe("2025-09-06");
    expect(w.prior.revenue).toBeNull();
    expect(w.prior.checkCount).toBeNull();
    expect(w.prior.dailySeries).toEqual([{ date: "2025-09-06", revenue: 10, checks: 1, pricedChecks: 1 }]);
  });

  it("[REVERT-FAILS] over 364 days the year window would overlap, so it is refused with a sentence", async () => {
    const first = check(1, "2024-01-02T20:00:00Z", "2024-01-02T21:00:00Z");
    const w: any = await makeService([first]).getPosRevenueWindow("r1", 365, "year");
    expect(w.prior).toBeUndefined();
    expect(w.priorRefused).toBe(YEAR_COMPARE_TOO_LONG);
    const ok: any = await makeService([first]).getPosRevenueWindow("r1", 364, "year");
    expect(ok.prior.to < ok.from).toBe(true);
  });

  it("compare=prior is unchanged: the window just before", async () => {
    const first = check(1, "2024-01-02T20:00:00Z", "2024-01-02T21:00:00Z");
    const w: any = await makeService([first]).getPosRevenueWindow("r1", 7, "prior");
    expect(w.prior.from).toBe("2026-08-26");
    expect(w.prior.to).toBe("2026-09-01");
  });
});

describe("the controller and compare=year", () => {
  function controller() {
    const goalsService = { getPosRevenueWindow: jest.fn().mockResolvedValue({ revenue: 71120, prior: { revenue: 64000 } }) };
    const c = Object.create(AnalyticsController.prototype) as AnalyticsController;
    Object.assign(c, { goalsService, analyticsService: {} });
    return { c, goalsService };
  }

  it("[REVERT-FAILS] year reaches the service as year", async () => {
    const { c, goalsService } = controller();
    await c.getPosRevenue("r1", "30", "year", { role: "owner" } as never);
    expect(goalsService.getPosRevenueWindow).toHaveBeenCalledWith("r1", 30, "year");
  });

  it("any other value is ignored, as before", async () => {
    const { c, goalsService } = controller();
    await c.getPosRevenue("r1", "30", "decade", { role: "manager" } as never);
    expect(goalsService.getPosRevenueWindow).toHaveBeenCalledWith("r1", 30);
  });

  it.each([["staff"], [undefined]])("role %p asking for year gets the withheld reply and no read", async (role) => {
    const { c, goalsService } = controller();
    const out: any = await c.getPosRevenue("r1", "30", "year", { role } as never);
    expect(out.salesWithheld).toBe(true);
    expect(out.prior).toBeUndefined();
    expect(JSON.stringify(out)).not.toMatch(/71120|64000/);
    expect(goalsService.getPosRevenueWindow).not.toHaveBeenCalled();
  });
});
