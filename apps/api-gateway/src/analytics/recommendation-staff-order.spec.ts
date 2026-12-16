import { RecommendationsService } from "./recommendations.service";
import { readerSees, registerReadable } from "./report-registers-role";

/**
 * r114 reports-3 (DD-r113-3): a staff reader's recommendations feed, on the
 * page and in the per-reader digest, is ranked by nothing a staff member may
 * not read. Both doors pass the gates built here (analytics.controller.ts
 * getRecommendations, recommendation-digest.service.ts gatesForRole): the
 * margin, money and spend registers withheld, and the role's own classes.
 *
 * The feed sorts by pin, then by the rule's score, and every rule's score is
 * a constant. So the proof is behavioural: two houses whose margin and money
 * differ, ranked the other way round, must give a staff reader the same feed,
 * and the margin, money and spend sources must not be read at all.
 */

const gatesFor = (role: string) => {
  const sees = readerSees({ role });
  return {
    withSales: false,
    withMargin: registerReadable("menu-engineering", sees),
    withMoney: registerReadable("financial", sees),
    withSpend: registerReadable("cashflow", sees),
    sees,
  };
};

// What a staff reader is allowed: stock risk and the week's shape.
const INV_SCI = {
  reorderList: [
    { name: "Barolo", stockoutProbability: 0.6, onHand: 2, reorderPoint: 5 },
  ],
};
const SEASONALITY = { worstDay: "Monday", bestDay: "Friday" };

// Two houses that differ only in margin and money. A puts margin cards and
// idle capital high; B puts different margin cards and no idle capital.
const MONEY_A = {
  financial: { deadStockCapital: 9000, deadStockTop: [{ name: "Idle Rioja", value: 9000 }] },
  menu: {
    items: [
      { name: "Fast Cheap", quadrant: "plowhorse" },
      { name: "Fast Cheaper", quadrant: "plowhorse" },
    ],
  },
  cashflow: null,
};
const MONEY_B = {
  financial: { deadStockCapital: 0, deadStockTop: [] },
  menu: {
    items: [
      { name: "Slow Dear", quadrant: "puzzle" },
      { name: "Slow Dearer", quadrant: "puzzle" },
    ],
  },
  cashflow: null,
};

function feed(money: typeof MONEY_A) {
  const client: any = {
    from: () => {
      const b: any = {};
      for (const m of ["select", "order", "limit", "range", "insert", "eq", "gte", "in", "is", "gt", "neq"]) b[m] = () => b;
      b.maybeSingle = async () => ({ data: { currency: "USD", timezone: "America/Los_Angeles" }, error: null });
      b.then = (resolve: any, reject: any) => Promise.resolve({ data: [], error: null }).then(resolve, reject);
      return b;
    },
  };
  const analytics = {
    getFinancialSummary: jest.fn(async () => money.financial),
    getRiskProfile: jest.fn(async () => null),
    getInventoryScience: jest.fn(async () => INV_SCI),
  };
  const advanced = {
    getMenuEngineering: jest.fn(async () => money.menu),
    getSeasonality: jest.fn(async () => SEASONALITY),
    getCashflow: jest.fn(async () => money.cashflow),
  };
  const marginAdvice = { adviseHouse: jest.fn(async () => null) };
  const priceLocks = { list: jest.fn(async () => ({ readable: true, markersReadable: true, counts: { open: 0 }, locks: [] })) };
  const svc = new RecommendationsService(
    analytics as any,
    advanced as any,
    { generate: async () => ({ insights: [] }) } as any,
    { listGoals: async () => [] } as any,
    {
      readDispositions: async () => ({ map: new Map(), readable: true, problem: null }),
      viewFor: async (_r: string, _v: string, rows: any[]) => ({ kept: rows, hiddenForYou: 0, personalSnoozesReadable: true }),
    } as any,
    { supabase: client, getClient: () => client } as any,
    marginAdvice as any,
    priceLocks as any,
  );
  return { svc, analytics, advanced, marginAdvice, priceLocks };
}

const keys = (out: { recommendations: Array<{ ruleKey: string }> }) =>
  out.recommendations.map((r) => r.ruleKey);

describe("a staff reader's recommendations are ranked by nothing they may not read (r114 reports-3)", () => {
  it("staff gates withhold margin, money and spend", () => {
    const g = gatesFor("staff");
    expect([g.withMargin, g.withMoney, g.withSpend]).toEqual([false, false, false]);
  });

  it("gives a staff reader the same cards in the same order whatever the house's margin and money", async () => {
    const a = feed(MONEY_A);
    const b = feed(MONEY_B);
    const outA = await a.svc.getRecommendations("r-1", { recordImpressions: false, ...gatesFor("staff") });
    const outB = await b.svc.getRecommendations("r-1", { recordImpressions: false, ...gatesFor("staff") });
    expect(keys(outA)).toEqual(["stockout_imminent", "weekday_gap"]);
    expect(keys(outB)).toEqual(keys(outA));
    // Not read at all, so nothing they hold can rank a card.
    for (const f of [a, b]) {
      expect(f.analytics.getFinancialSummary).not.toHaveBeenCalled();
      expect(f.advanced.getMenuEngineering).not.toHaveBeenCalled();
      expect(f.advanced.getCashflow).not.toHaveBeenCalled();
      expect(f.marginAdvice.adviseHouse).not.toHaveBeenCalled();
      expect(f.priceLocks.list).not.toHaveBeenCalled();
    }
    const text = JSON.stringify([outA.recommendations, outB.recommendations]);
    for (const leak of ["Idle Rioja", "Fast Cheap", "Slow Dear", "9,000"])
      expect(text).not.toContain(leak);
  });

  it("an owner's feed does move with margin and money, so the staff test above has teeth", async () => {
    const outA = await feed(MONEY_A).svc.getRecommendations("r-1", { recordImpressions: false, ...gatesFor("owner") });
    const outB = await feed(MONEY_B).svc.getRecommendations("r-1", { recordImpressions: false, ...gatesFor("owner") });
    expect(keys(outA)).toContain("plowhorse_repricing");
    expect(keys(outB)).toContain("puzzle_activation");
    expect(keys(outA)).not.toEqual(keys(outB));
  });
});
