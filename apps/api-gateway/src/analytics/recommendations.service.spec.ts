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

function controllerOverRealFeed() {
  const reads = { menu: 0, advice: 0, locks: 0 };
  const svc = new RecommendationsService(
    { getFinancialSummary: async () => null, getRiskProfile: async () => null, getInventoryScience: async () => null } as any,
    {
      getMenuEngineering: async () => (reads.menu++, MENU),
      getSeasonality: async () => null,
      getCashflow: async () => null,
    } as any,
    { generate: async () => ({ insights: [] }) } as any,
    { listGoals: async () => [] } as any,
    {
      readDispositions: async () => ({ map: new Map(), readable: true, problem: null }),
      viewFor: async (_h: string, _u: string, list: unknown[]) => ({ kept: list, hiddenForYou: 0, personalSnoozesReadable: true }),
    } as any,
    { getClient: () => ({}) } as any,
    { adviseHouse: async () => (reads.advice++, ADVICE) } as any,
    { list: async () => (reads.locks++, LOCKS) } as any,
  );
  const c = Object.create(AnalyticsController.prototype) as AnalyticsController;
  Object.assign(c, { recommendationsService: svc });
  return { c, reads };
}

async function feedFor(role: string | undefined) {
  const { c, reads } = controllerOverRealFeed();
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
      expect(reads).toEqual({ menu: 0, advice: 0, locks: 0 });
      const body = JSON.stringify(out);
      for (const said of ["median margin", "currentMarginPct", "target margin", "Barolo", "Gavi"])
        expect(body).not.toContain(said);
      expect(out.priceAdviceReadable).toBe(false);
      expect(out.sourcesUnread).toEqual(expect.arrayContaining(["menu engineering", "price advice"]));
    },
  );
});
