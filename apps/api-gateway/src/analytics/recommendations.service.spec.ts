import { AnalyticsController } from "./analytics.controller";
import { RecommendationsService } from "./recommendations.service";

/**
 * r111 reports-2: the third staff margin door. GET /analytics/recommendations
 * is open to staff, and four of its rules speak margin: the plowhorse and
 * puzzle rules rank wines against the median margin (menu engineering), the
 * margin-to-target entry names each wine's margin beside its price (ADR 0193),
 * and the lock review counts locked prices outside the target margin.
 *
 * Every case runs the real role path: the controller's own handler, called with
 * the token's role, into the real service, over sources that would make all four
 * rules fire. Only the reads are stubs.
 */

const HOUSE = "r-1";
const MARGIN_RULES = ["plowhorse_repricing", "puzzle_activation", "margin_to_target", "price_locks_to_review"];

const wine = (name: string, quadrant: string) => ({ name, quadrant });
const MENU = {
  items: [
    wine("Barolo", "plowhorse"),
    wine("Chianti", "plowhorse"),
    wine("Gavi", "puzzle"),
    wine("Soave", "puzzle"),
  ],
};
const ADVICE = {
  target: { set: true, glassPct: null, pourConfirmed: true },
  counts: { no_cost: 0, no_price: 0, pour_unconfirmed: 0 },
  locks: { readable: true },
  wines: [
    {
      inventoryId: "inv-a",
      wineName: "Barolo",
      bottle: {
        kind: "bottle",
        state: "raise",
        locked: false,
        price: 50,
        advisedPrice: 64,
        currentMarginPct: 48,
        targetPct: 70,
        gapPct: 28,
        sentence: "raise to 64.00",
      },
      glass: null,
    },
  ],
};
const LOCKS = {
  readable: true,
  markersReadable: true,
  counts: { open: 1, toReview: 1 },
  locks: [{ markers: ["off_target"] }],
};

const FINANCIAL = { deadStockCapital: 18400, deadStockTop: [{ name: "Brunello" }] };
const CASHFLOW = { paceDeltaPct: 0.41, spendLast30d: 12310 };
const MONEY_RULES = ["dead_stock_capital", "spend_acceleration"];

function controllerOverRealFeed(over: { insights?: unknown[]; risk?: unknown; goals?: unknown[] } = {}) {
  const reads = { menu: 0, advice: 0, locks: 0, financial: 0, cashflow: 0, risk: 0 };
  const svc = new RecommendationsService(
    { getFinancialSummary: async () => (reads.financial++, FINANCIAL), getRiskProfile: async () => (reads.risk++, over.risk ?? null), getInventoryScience: async () => null } as any,
    {
      getMenuEngineering: async () => (reads.menu++, MENU),
      getSeasonality: async () => null,
      getCashflow: async () => (reads.cashflow++, CASHFLOW),
    } as any,
    { generate: async () => ({ insights: over.insights ?? [] }) } as any,
    // The real goals service withholds a goal the role may not read as a stub (r108).
    {
      listGoals: async (_h: string, _s: string, gate: { goalSees?: readonly string[] } = {}) =>
        (over.goals ?? []).map((g: any) =>
          gate.goalSees && !gate.goalSees.includes("sales") && g.metric_key !== "days_of_inventory"
            ? { id: g.id, withheldForRole: true }
            : g,
        ),
    } as any,
    {
      readDispositions: async () => ({ map: new Map(), readable: true, problem: null }),
      viewFor: async (_h: string, _u: string, list: unknown[]) => ({ kept: list, hiddenForYou: 0, personalSnoozesReadable: true }),
    } as any,
    // The house's zone (`readHouseZone` reads `restaurants` by id): the goal rule paces only on the house's clock.
    {
      getClient: () => ({
        from: () => {
          const q: any = {};
          for (const m of ["select", "eq", "order", "limit"]) q[m] = () => q;
          q.maybeSingle = async () => ({ data: { timezone: "America/Los_Angeles", country: "US" }, error: null });
          q.then = (ok: any, no: any) => Promise.resolve({ data: [], error: null }).then(ok, no);
          return q;
        },
      }),
    } as any,
    { adviseHouse: async () => (reads.advice++, ADVICE) } as any,
    { list: async () => (reads.locks++, LOCKS) } as any,
  );
  const c = Object.create(AnalyticsController.prototype) as AnalyticsController;
  Object.assign(c, { recommendationsService: svc });
  return { c, reads };
}

async function feedFor(role: string | undefined, over: Parameters<typeof controllerOverRealFeed>[0] = {}) {
  const { c, reads } = controllerOverRealFeed(over);
  const out: any = await c.getRecommendations(
    HOUSE,
    undefined,
    role === undefined ? undefined : ({ userId: `u-${role}`, role } as never),
  );
  return { out, reads, keys: (out.recommendations as any[]).map((r) => r.ruleKey) };
}

describe("the recommendations feed keeps margin from staff, by the role path (r111 reports-2)", () => {
  it.each(["owner", "manager"])("[REVERT-FAILS] %s gets all four margin rules, unchanged", async (role) => {
    const { keys, out } = await feedFor(role);
    expect(keys).toEqual(expect.arrayContaining(MARGIN_RULES));
    expect(out.recommendations.find((r: any) => r.ruleKey === "plowhorse_repricing").observation).toContain(
      "below-median margin",
    );
    expect(out.sourcesUnread).not.toEqual(expect.arrayContaining(["menu engineering"]));
  });

  it.each(["staff", "waiter", "", undefined])(
    "[REVERT-FAILS] %p gets no plowhorse, puzzle, margin-to-target or lock-review rule, and no read is made",
    async (role) => {
      const { keys, out, reads } = await feedFor(role);
      for (const k of MARGIN_RULES) expect(keys).not.toContain(k);
      expect(reads).toMatchObject({ menu: 0, advice: 0, locks: 0 });
      const body = JSON.stringify(out);
      for (const said of ["median margin", "currentMarginPct", "target margin", "Barolo", "Gavi"])
        expect(body).not.toContain(said);
      expect(out.priceAdviceReadable).toBe(false);
      expect(out.sourcesUnread).toEqual(expect.arrayContaining(["menu engineering", "price advice"]));
    },
  );
});

describe("the recommendations feed keeps the money registers from staff, by the role path (r111 reports)", () => {
  it.each(["owner", "manager"])("[REVERT-FAILS] %s still gets the dead-stock and spend rules", async (role) => {
    const { keys, out, reads } = await feedFor(role);
    expect(keys).toEqual(expect.arrayContaining(MONEY_RULES));
    expect(reads).toMatchObject({ financial: 1, cashflow: 1 });
    expect(out.sourcesUnread).not.toEqual(expect.arrayContaining(["financial summary"]));
    expect(out.sourcesUnread).not.toEqual(expect.arrayContaining(["cashflow"]));
  });

  it.each(["staff", "waiter", "", undefined])(
    "[REVERT-FAILS] %p gets neither money rule, no read is made, and the feed says both were not read",
    async (role) => {
      const { keys, out, reads } = await feedFor(role);
      for (const k of MONEY_RULES) expect(keys).not.toContain(k);
      expect(reads).toMatchObject({ financial: 0, cashflow: 0 });
      const body = JSON.stringify(out);
      for (const said of ["18,400", "locked in inventory", "12,310", "Purchasing spend", "Brunello"])
        expect(body).not.toContain(said);
      expect(out.sourcesUnread).toEqual(expect.arrayContaining(["financial summary", "cashflow"]));
    },
  );
});

const TILL_SENTENCE = "Wednesday sales came in 40% lower than your average Wednesday ($600 vs $1.0k, over 12 past Wednesdays).";
const WAITER_SENTENCE = "Ayşe takes $92 a check, 50% above the floor's $61.";
const INSIGHTS = [
  { candidateKey: "overall.revenue.vs_same_weekday", category: "sales", sentence: TILL_SENTENCE, effectPct: -0.4, subject: "Wednesday" },
  { candidateKey: "waiter.avg_check.peer_rank", category: "staff", sentence: WAITER_SENTENCE, effectPct: 0.5 },
];
const RISK = { vendorConcentration: { hhi: 0.5, effectiveVendors: 2 }, revenueConcentration: { gini: 0.7 } };
const GOALS = [
  { id: "g-till", name: "Wine revenue", metric_key: "wine_revenue", target_value: 9000, current_value: 100, deadline: "2026-09-30", created_at: "2026-01-01",
    // Merge train car 1: the integ goal rule judges only a dated reading (reports lane r2).
    current_read_at: "2026-06-01T12:00:00.000Z" },
];
const INSIGHT_RULES = ["sales_below_weekday_baseline", "staff_spread"];
const RISK_RULES = ["vendor_concentration", "revenue_concentration"];

describe("the recommendations feed gives staff only the insights, risk and goals their role reads (r112 reports)", () => {
  it.each(["owner", "manager"])("[REVERT-FAILS] %s still gets the till, server, risk and goal rules", async (role) => {
    const { keys, reads } = await feedFor(role, { insights: INSIGHTS, risk: RISK, goals: GOALS });
    expect(keys).toEqual(expect.arrayContaining([...INSIGHT_RULES, ...RISK_RULES, "goal_behind_g-till"]));
    expect(reads.risk).toBe(1);
  });

  it.each(["staff", "waiter", "", undefined])(
    "[REVERT-FAILS] %p gets no till sentence, no named server, no risk figure and no goal card",
    async (role) => {
      const { keys, out, reads } = await feedFor(role, { insights: INSIGHTS, risk: RISK, goals: GOALS });
      for (const k of [...INSIGHT_RULES, ...RISK_RULES, "goal_behind_g-till"]) expect(keys).not.toContain(k);
      expect(reads.risk).toBe(0);
      const body = JSON.stringify(out);
      for (const said of ["$600", "Ayşe", "$92", "HHI", "effectively", "Gini", "Wine revenue"])
        expect(body).not.toContain(said);
      expect(out.sourcesUnread).toEqual(expect.arrayContaining(["risk profile"]));
    },
  );
});
