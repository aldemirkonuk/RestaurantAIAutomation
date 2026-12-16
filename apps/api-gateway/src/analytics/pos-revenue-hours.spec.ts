/**
 * reports-r114-g1, gateway half: "When the till rings", the weekday x hour
 * grid the till window carries (`hourGrid`, `tradingDays`).
 *
 * The grid is filed by the very instant the day is (ADR 0296: closed, else
 * opened), over the window's whole days (today is still trading), so its
 * cells sum to the window's takings less today's. `pos_checks` here honours
 * eq/gte/lte/gt/order/limit as PostgREST does, so the paged read is real.
 *
 * [REVERT-FAILS] marks the cases a named mutant of goals.service.ts /
 * house-day.ts fails.
 */
import "reflect-metadata";
import { readFileSync } from "fs";
import { join } from "path";
import { GoalsService } from "./goals.service";
import { InsightGeneratorService } from "./insights/insight-generator.service";
import { DatabaseService } from "../database/database.service";
import { AnalyticsController } from "./analytics.controller";
import { houseDayOf, houseSlotOf } from "../common/house-day";

const LA = "America/Los_Angeles";
let nextId = 0;

interface Check {
  id: string;
  restaurant_id: string;
  total: number | null;
  opened_at: string;
  closed_at: string | null;
  voided: boolean;
  items: [];
}

const check = (
  total: number | null,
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

const NY = "America/New_York";
const at = (iso: string) => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(iso));
};
const cellOf = (w: any, weekday: number, hour: number) =>
  (w.hourGrid as any[]).find((c) => c.weekday === weekday && c.hour === hour);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("the till's weekday x hour grid (reports-r114-g1)", () => {
  beforeEach(() => {
    nextId = 0;
  });
  afterEach(() => jest.useRealTimers());

  // 03:00 UTC Sep 9 is 20:00 Tue Sep 8 in Los Angeles: 7 days = Sep 2..8,
  // whole days Sep 2 (Wed) .. Sep 7 (Mon).
  describe("in Los Angeles", () => {
    beforeEach(() => at("2026-09-09T03:00:00.000Z"));

    it("[REVERT-FAILS] its cells sum to the window's takings less today's, each on its house day's weekday", async () => {
      const rows = [
        check(40, "2026-09-02T19:00:00Z", "2026-09-02T19:40:00Z"), // Wed 12:40
        check(55.5, "2026-09-03T02:00:00Z", "2026-09-03T03:10:00Z"), // Wed 20:10
        check(12, "2026-09-05T18:00:00Z", "2026-09-05T18:30:00Z"), // Sat 11:30
        check(70, "2026-09-08T00:00:00Z", "2026-09-08T01:00:00Z"), // Mon 18:00
        check(9, "2026-09-08T19:00:00Z", "2026-09-08T19:30:00Z"), // today (Tue)
      ];
      const w: any = await makeService(rows).getPosRevenueWindow("r1", 7);
      expect(w.to).toBe("2026-09-08");
      const before = w.dailySeries.filter((d: any) => d.date < w.to);
      expect(sum(w.hourGrid.map((c: any) => c.revenue))).toBeCloseTo(
        sum(before.map((d: any) => d.revenue)),
        6,
      );
      expect(w.revenue - 9).toBeCloseTo(sum(w.hourGrid.map((c: any) => c.revenue)), 6);
      for (const r of rows.slice(0, 4)) {
        const day = houseDayOf(r, LA) as string;
        const wd = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
        expect(houseSlotOf(r, LA)?.day).toBe(day);
        expect(houseSlotOf(r, LA)?.weekday).toBe(wd);
      }
      expect(cellOf(w, 2, 12)).toEqual({ weekday: 2, hour: 12, revenue: 40, checks: 1, pricedChecks: 1 });
      expect(cellOf(w, 2, 20)?.revenue).toBe(55.5);
      expect(cellOf(w, 5, 11)?.revenue).toBe(12);
      expect(cellOf(w, 0, 18)?.revenue).toBe(70);
    });

    it("[REVERT-FAILS] today is not in the grid: it is still trading", async () => {
      const w: any = await makeService([
        check(9, "2026-09-08T19:00:00Z", "2026-09-08T19:30:00Z"),
      ]).getPosRevenueWindow("r1", 7);
      expect(w.revenue).toBe(9);
      expect(w.hourGrid).toEqual([]);
      expect(w.tradingDays).toEqual([0, 0, 0, 0, 0, 0, 0]);
    });

    it("[REVERT-FAILS] a check opened 23:50 and closed 00:20 sits at hour 0 of the next day", async () => {
      // Opened 23:50 PDT Fri Sep 4, closed 00:20 PDT Sat Sep 5.
      const w: any = await makeService([
        check(80, "2026-09-05T06:50:00Z", "2026-09-05T07:20:00Z"),
      ]).getPosRevenueWindow("r1", 7);
      expect(w.hourGrid).toEqual([{ weekday: 5, hour: 0, revenue: 80, checks: 1, pricedChecks: 1 }]);
      expect(w.tradingDays).toEqual([0, 0, 0, 0, 0, 1, 0]);
    });

    it("[REVERT-FAILS] an unpriced check is counted in its cell but adds nothing to the takings", async () => {
      const w: any = await makeService([
        check(30, "2026-09-05T19:00:00Z", "2026-09-05T19:20:00Z"),
        check(null, "2026-09-05T19:10:00Z", "2026-09-05T19:30:00Z"),
      ]).getPosRevenueWindow("r1", 7);
      expect(w.hourGrid).toEqual([{ weekday: 5, hour: 12, revenue: 30, checks: 2, pricedChecks: 1 }]);
    });

    it("a voided check is absent", async () => {
      const w: any = await makeService([
        check(500, "2026-09-05T19:00:00Z", "2026-09-05T19:20:00Z", true),
      ]).getPosRevenueWindow("r1", 7);
      expect(w.hourGrid).toEqual([]);
    });

    it("[REVERT-FAILS] tradingDays counts the dates of each weekday with a check, not the checks", async () => {
      // 14 days = Aug 26..Sep 8; Saturdays Aug 29 and Sep 5 both rang.
      const w: any = await makeService([
        check(10, "2026-08-29T19:00:00Z", "2026-08-29T19:20:00Z"),
        check(10, "2026-08-29T20:00:00Z", "2026-08-29T20:20:00Z"),
        check(10, "2026-09-05T19:00:00Z", "2026-09-05T19:20:00Z"),
        check(10, "2026-09-02T19:00:00Z", "2026-09-02T19:20:00Z"),
      ]).getPosRevenueWindow("r1", 14);
      expect(w.tradingDays).toEqual([0, 0, 1, 0, 0, 2, 0]);
    });

    it("a window over 1,000 checks is read whole into the grid", async () => {
      const rows: Check[] = [];
      for (let i = 0; i < 1200; i++) {
        const m = String(i % 60).padStart(2, "0");
        rows.push(check(1, `2026-09-05T19:${m}:00Z`, `2026-09-05T19:${m}:30Z`));
      }
      const w: any = await makeService(rows).getPosRevenueWindow("r1", 7);
      expect(w.checkCount).toBe(1200);
      expect(cellOf(w, 5, 12)).toEqual({ weekday: 5, hour: 12, revenue: 1200, checks: 1200, pricedChecks: 1200 });
    });
  });

  it("[REVERT-FAILS] on the night New York's clock goes back, the repeated 01 hour holds both", async () => {
    at("2026-11-03T17:00:00.000Z"); // Tue Nov 3, 12:00 EST; 7 days = Oct 28..Nov 3
    const w: any = await makeService(
      [
        check(11, "2026-11-01T05:10:00Z", "2026-11-01T05:30:00Z"), // 01:30 EDT
        check(22, "2026-11-01T06:10:00Z", "2026-11-01T06:30:00Z"), // 01:30 EST
      ],
      NY,
    ).getPosRevenueWindow("r1", 7);
    expect(w.hourGrid).toEqual([{ weekday: 6, hour: 1, revenue: 33, checks: 2, pricedChecks: 2 }]);
    expect(w.tradingDays).toEqual([0, 0, 0, 0, 0, 0, 1]);
  });

  it("a house with no zone gets no grid", async () => {
    at("2026-09-09T03:00:00.000Z");
    const w: any = await makeService(
      [check(10, "2026-09-05T19:00:00Z", "2026-09-05T19:20:00Z")],
      null as never,
    ).getPosRevenueWindow("r1", 7);
    expect(w.zoneUnset).toBe(true);
    expect(w.hourGrid).toBeUndefined();
  });

  it("goal sweeps never build it: the grid is asked for by the till window alone", () => {
    const src = readFileSync(join(__dirname, "goals.service.ts"), "utf8");
    expect(src.match(/hoursBefore: /g)?.length).toBe(1);
  });

  it("[REVERT-FAILS] staff get the withheld reply, which carries no grid", async () => {
    const goalsService = {
      getPosRevenueWindow: jest.fn().mockResolvedValue({ hourGrid: [{ weekday: 0, hour: 1, revenue: 9, checks: 1, pricedChecks: 1 }], tradingDays: [1, 0, 0, 0, 0, 0, 0] }),
    };
    const c = Object.create(AnalyticsController.prototype) as AnalyticsController;
    Object.assign(c, { goalsService, analyticsService: {} });
    const out: any = await c.getPosRevenue("r1", "30", undefined, { role: "staff" } as never);
    expect(out.salesWithheld).toBe(true);
    expect(out.hourGrid).toBeUndefined();
    expect(out.tradingDays).toBeUndefined();
    expect(goalsService.getPosRevenueWindow).not.toHaveBeenCalled();
  });
});
