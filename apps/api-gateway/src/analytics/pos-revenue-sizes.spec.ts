/**
 * reports-r115-g3, gateway half: "How big the checks run". The till window
 * carries its priced checks banded by size (`sizes`, pos-check-sizes.ts), in
 * integer cents, so a band never drifts from the window's takings.
 *
 * `pos_checks` here honours eq/gte/lte/gt/order/limit as PostgREST does, so
 * the paged read (ADR 0292) is real: 1,200 checks come in two pages.
 */
import "reflect-metadata";
import { GoalsService } from "./goals.service";
import { InsightGeneratorService } from "./insights/insight-generator.service";
import { DatabaseService } from "../database/database.service";
import { AnalyticsController } from "./analytics.controller";
import { checkSizes, sizeStepCents } from "./pos-check-sizes";
import { AnalyticsController as Ctl } from "./analytics.controller";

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
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("checkSizes, the bands themselves", () => {
  it("steps on the 1/2/5 dollar ladder so the p95 needs at most 12 bands", () => {
    expect(sizeStepCents(1)).toBe(100);
    expect(sizeStepCents(1200)).toBe(100); // $12 = 12 x $1
    expect(sizeStepCents(1201)).toBe(200); // 7 x $2
    expect(sizeStepCents(2400)).toBe(200);
    expect(sizeStepCents(2401)).toBe(500);
    expect(sizeStepCents(6000)).toBe(500);
    expect(sizeStepCents(6001)).toBe(1000);
    expect(sizeStepCents(250_000)).toBe(50_000);
  });

  it("puts comps in their own band and refunds apart, never in a sale band", () => {
    const s = checkSizes([0, 0, -12.5, 30, 45.25]);
    expect(s.zero.checks).toBe(2);
    expect(s.refunds).toEqual({ checks: 1, revenueCents: -1250 });
    expect(s.paidChecks).toBe(2);
    expect(sum(s.bands.map((b) => b.checks))).toBe(2);
    expect(s.bands.every((b) => b.fromCents >= 0)).toBe(true);
  });

  it("closes the bands at the p95 edge and opens one band for the tail", () => {
    // 19 checks of $20..$38 and one of $400: p95 is $38, step $5, 8 closed
    // bands up to $40, and the $400 check alone in "$40 and above".
    const totals = Array.from({ length: 19 }, (_, i) => 20 + i).concat([400]);
    const s = checkSizes(totals);
    expect(s.stepCents).toBe(500);
    const closed = s.bands.filter((b) => b.toCents !== null);
    expect(closed).toHaveLength(8);
    expect(closed[closed.length - 1].toCents).toBe(4000);
    expect(s.bands[s.bands.length - 1]).toEqual({
      fromCents: 4000,
      toCents: null,
      checks: 1,
      revenueCents: 40000,
    });
    expect(s.bands.map((b) => b.fromCents)).toEqual(
      s.bands.map((b) => b.fromCents).slice().sort((a, b) => a - b),
    );
  });

  it("reads median and p90 off the sales alone", () => {
    // Comps and a refund would drag both down if they were counted.
    const s = checkSizes([0, 0, 0, -50, 10, 20, 30, 40]);
    expect(s.medianCents).toBe(2500);
    expect(s.p90Cents).toBe(4000);
    expect(checkSizes([10, 20, 30]).medianCents).toBe(2000);
    const tenth = checkSizes(Array.from({ length: 10 }, (_, i) => i + 1));
    expect(tenth.p90Cents).toBe(900);
  });

  it("sums in cents, so a band never drifts from the takings", () => {
    // 19.99 * 100 is 1998.9999999999998 in a float.
    const totals = Array.from({ length: 1000 }, () => 19.99);
    const s = checkSizes(totals);
    expect(sum(s.bands.map((b) => b.revenueCents))).toBe(1_999_000);
    expect(s.medianCents).toBe(1999);
  });

  it("answers no bands, no median, for a window with no sale", () => {
    const s = checkSizes([0, -4]);
    expect(s).toMatchObject({ stepCents: null, bands: [], medianCents: null, p90Cents: null });
    expect(s.zero.checks + s.refunds.checks).toBe(2);
  });
});

describe("the till window carries the size bands (reports-r115-g3)", () => {
  beforeEach(() => {
    nextId = 0;
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-09-09T03:00:00.000Z"));
  });
  afterEach(() => jest.useRealTimers());

  it("counts every priced check of a 1,200-check window, read whole, today included", async () => {
    const rows: Check[] = [];
    for (let i = 0; i < 1200; i++) {
      const day = String(2 + (i % 7)).padStart(2, "0");
      // A comp every 50th, a refund every 97th, an unpriced every 61st.
      const total =
        i % 61 === 0 ? null : i % 50 === 0 ? 0 : i % 97 === 0 ? -15 : 12.37 + (i % 40);
      rows.push(check(total, `2026-09-${day}T18:00:00Z`, `2026-09-${day}T19:00:00Z`));
    }
    // A voided check is not revenue and not a band.
    rows.push(check(999, "2026-09-05T18:00:00Z", "2026-09-05T19:00:00Z", true));
    const w = await makeService(rows).getPosRevenueWindow("r1", 7);
    const s = w.sizes!;
    expect(w.checkCount).toBe(1200);
    const banded = sum(s.bands.map((b) => b.checks)) + s.zero.checks + s.refunds.checks;
    expect(banded).toBe(w.pricedCheckCount);
    expect(w.pricedCheckCount).toBeLessThan(1200);
    const cents = sum(s.bands.map((b) => b.revenueCents)) + s.refunds.revenueCents;
    expect(cents).toBe(Math.round((w.revenue as number) * 100));
    expect(s.bands.every((b) => b.fromCents < 99900)).toBe(true);
  });

  it("is the same with a comparison asked for", async () => {
    const rows = [
      check(10, "2026-09-03T18:00:00Z", "2026-09-03T19:00:00Z"),
      check(30, "2026-09-04T18:00:00Z", "2026-09-04T19:00:00Z"),
    ];
    const w = await makeService(rows).getPosRevenueWindow("r1", 7, "prior");
    expect(w.sizes!.paidChecks).toBe(2);
    expect((w.prior as any).sizes).toBeUndefined();
  });

  it("is absent when the house has no zone", async () => {
    const rows = [check(10, "2026-09-03T18:00:00Z", "2026-09-03T19:00:00Z")];
    const w = await makeService(rows, null as unknown as string).getPosRevenueWindow("r1", 7);
    expect(w.sizes).toBeUndefined();
  });

  it("never reaches a staff reply", async () => {
    const c = Object.create(Ctl.prototype) as Ctl;
    const goalsService = { getPosRevenueWindow: jest.fn() };
    Object.assign(c, { goalsService, analyticsService: {} });
    const out: any = await c.getPosRevenue("r1", "30", undefined, { role: "staff" } as never);
    expect(out.salesWithheld).toBe(true);
    expect(out.sizes).toBeUndefined();
    expect(goalsService.getPosRevenueWindow).not.toHaveBeenCalled();
  });
});
