import { readFileSync } from "fs";
import { policyFor } from "../../ask-readings/reading-data-classes";
import { join } from "path";
import { AnalyticsController } from "../../analytics/analytics.controller";
import { RecommendationActionsService } from "../../analytics/recommendation-actions.service";
import { readerSees, registerReadable } from "../../analytics/report-registers-role";
import { ReportCuttingReader } from "./report-cutting-reader.service";
import { EXPORTABLE_CUTTINGS, type ExportableCutting } from "./report-export-cuttings";

/**
 * OD-81 — an export reads a cutting the way the /reports page reads it.
 *
 * The founder's bar: an export is the same data the sheet shows, never figures
 * re-derived another way. So this spec builds the real `AnalyticsController`
 * the page calls and the real `ReportCuttingReader` the export calls, on the
 * SAME service doubles — each double answers with the arguments it was given —
 * and asserts the two answer identically for every cutting, using the query
 * string the page's catalogue sends. A horizon, window, limit or status that
 * drifts on either side changes an argument, and so the answer, and fails here.
 */

const RID = "11111111-1111-4111-8111-111111111111";

/** Each service method answers with its own name and arguments. */
function echo(name: string) {
  return jest.fn(async (...args: unknown[]) => ({ served: name, args }));
}

function build(stored: unknown[] | null = null) {
  const analytics = {
    getFinancialSummary: echo("getFinancialSummary"),
    getInventoryScience: echo("getInventoryScience"),
    getDemandForecast: echo("getDemandForecast"),
    getPosConsumptionBreakdown: echo("getPosConsumptionBreakdown"),
    getRiskProfile: echo("getRiskProfile"),
  };
  const recommendations = { getRecommendations: echo("getRecommendations") };
  const consultants = { consult: echo("consult") };
  const advanced = {
    getOverview: echo("getOverview"),
    getCashflow: echo("getCashflow"),
    getSeasonality: echo("getSeasonality"),
    getMenuEngineering: echo("getMenuEngineering"),
  };
  const tables = {
    getTablePerformance: echo("getTablePerformance"),
    getWaiterPerformance: echo("getWaiterPerformance"),
  };
  const goals = {
    listGoalsWithProgress: echo("listGoalsWithProgress"),
    listGoals: echo("listGoals"),
    getGoalProgress: echo("getGoalProgress"),
    createGoal: echo("createGoal"),
    getPosRevenueWindow: jest.fn(async (rid: string, days: number) => ({
      served: "getPosRevenueWindow",
      args: [rid, days],
      posConnected: true,
      from: "2026-09-10",
      to: "2026-09-17",
    })),
  };
  // readStored answers the way the real one does: rows kept by the shared
  // item state (ADR 0191), how many were READ (a cache whose every row is
  // withheld is still an answer), what was withheld, and whether the state
  // could be read. The rows echo the arguments, as every other double does.
  const insights = {
    readStored: jest.fn(async (...args: unknown[]) => {
      const rows = stored ?? [{ served: "readStored", args }];
      return {
        rows,
        read: rows.length,
        withheld: { dismissed: 1, snoozed: 2, done: 3 },
        suppressionsReadable: true,
      };
    }),
    generate: echo("generate"),
  };
  // The REAL service: with no one looking (Nest's @CurrentUser() is undefined
  // on this direct call), viewFor never touches the database and hands the
  // house's rows back unchanged.
  const recommendationActions = new RecommendationActionsService(null as never);

  const controller = new AnalyticsController(
    analytics as never,
    advanced as never,
    recommendations as never,
    recommendationActions,
    tables as never,
    goals as never,
    null as never, // goal scenario requests
    consultants as never,
    insights as never,
    null as never, // scheduler
    null as never, // day exclusions
  );
  const reader = new ReportCuttingReader(
    analytics as never,
    advanced as never,
    goals as never,
    tables as never,
    insights as never,
  );
  return { controller, reader, insights };
}

/**
 * Exports are an owner's or a manager's (`@Roles("owner","manager")` on the
 * exports controller), so the page request they mirror is a holder's: the
 * till-read cuttings answer with sales (ADR 0298, decision 9).
 */
const HOLDER = { role: "manager" };

/**
 * The page's request for each cutting, as `rp-registers-*.tsx` builds its path,
 * turned into the controller call Nest would make for it. The path strings are
 * asserted against the web source below, so this table cannot drift from them.
 *
 * The bench reads no path of its own: its spec lists `sources`, each read once
 * and settled to `{ [key]: payload | null }` (`useReportsNextData`). Its entry
 * names each source's path and composes the same controller calls.
 */
type PageRead = {
  call: (c: AnalyticsController, days: number) => Promise<unknown>;
} & ({ path: string } | { sources: Record<string, string> });

const BENCH_SOURCES = {
  cashflow: "`/analytics/cashflow/${rid}`",
  seasonality: "`/analytics/seasonality/${rid}`",
  goals: "`/analytics/goals/${rid}?status=active`",
};

const PAGE: Record<ExportableCutting, PageRead> = {
  reading: { path: "`/analytics/insights/${rid}?limit=40`", call: (c) => c.getInsights(RID, undefined, undefined, "40", undefined, HOLDER) },
  // The page doubles the window to compare (DD-r104-22), but an export never
  // compares, so it reads the plain-window branch of the same path.
  till: {
    path: "`/analytics/pos-revenue/${rid}?days=${mode === 'prior' && compareOffered(ctx.days) ? ctx.days * 2 : ctx.days}`",
    call: (c, d) => c.getPosRevenue(RID, String(d), undefined, HOLDER),
  },
  goals: { path: "`/analytics/goals/${rid}/progress`", call: (c) => c.listGoalsWithProgress(RID, undefined, HOLDER) },
  bench: {
    sources: BENCH_SOURCES,
    call: async (c) => ({
      cashflow: await c.getCashflow(RID, HOLDER),
      seasonality: await c.getSeasonality(RID),
      goals: await c.listGoals(RID, "active", HOLDER),
    }),
  },
  pacing: { path: "`/analytics/cashflow/${rid}`", call: (c) => c.getCashflow(RID, HOLDER) },
  week: { path: "`/analytics/seasonality/${rid}`", call: (c) => c.getSeasonality(RID) },
  ahead: { path: "`/analytics/forecast/${rid}?horizon=14`", call: (c) => c.getForecast(RID, undefined, "14") },
  quadrants: { path: "`/analytics/menu-engineering/${rid}`", call: (c) => c.getMenuEngineering(RID, HOLDER) },
  ledger: { path: "`/analytics/financial/${rid}`", call: (c) => c.getFinancial(RID, undefined, HOLDER) },
  seats: { path: "`/analytics/table-performance/${rid}?sinceDays=90`", call: (c) => c.getTablePerformance(RID, "90") },
  service: { path: "`/analytics/waiters/${rid}?sinceDays=90`", call: (c) => c.getWaiters(RID, "90") },
  restock: { path: "`/analytics/inventory-science/${rid}`", call: (c) => c.getInventoryScience(RID, undefined, undefined) },
};

describe("ReportCuttingReader reads what the /reports page reads (OD-81)", () => {
  it("covers every exportable cutting, with the path the page's catalogue actually requests", () => {
    expect(Object.keys(PAGE).sort()).toEqual([...EXPORTABLE_CUTTINGS].sort());
    // Whitespace is folded so a template the page wraps onto its next line
    // (the till's, since the compare read of days=2N) still matches one line.
    const web = ["trade", "house", "bench", "goals"]
      .map((f) =>
        readFileSync(
          join(__dirname, `../../../../web/src/pages/reports/next/rp-registers-${f}.tsx`),
          "utf8",
        ),
      )
      .join("\n");
    // The page's path may wrap across lines; compare it as one line of text.
    const webOneLine = web.replace(/\s+/g, " ");
    for (const [id, p] of Object.entries(PAGE)) {
      if ("path" in p) {
        // The till's path is a block (it picks the year read, the doubled prior read or the plain
        // window by the compare mode), so its plain-window return line is what must appear; the
        // one-liner cuttings are matched whole, `path: (rid) => ...`.
        const needle = id === "till" ? `return ${p.path};` : `path: (rid) => ${p.path}`;
        expect([id, webOneLine.includes(needle)]).toEqual([id, true]);
        continue;
      }
      // A composed cutting: its own path is null, and its `sources` block names
      // exactly these keys, each with exactly this path.
      const block = /path: null,(?:\s*\/\/[^\n]*|\s*readers: \[[^\]]*\],)*\s*sources: \{([\s\S]*?)\n\s*\},/.exec(web)?.[1] ?? "";
      const named = [...block.matchAll(/(\w+): \(rid\) => (`[^`]*`)/g)].map((m) => [m[1], m[2]]);
      expect([id, Object.fromEntries(named)]).toEqual([id, p.sources]);
    }
  });

  it("the till's export reads days=N and never the compare window: an export is the register, compare is a view", async () => {
    const { reader } = build();
    const out = (await reader.read(RID, "till", 7)) as { args: unknown[] };
    expect(out.args).toEqual([RID, 7]);
    // The page doubles the window only while compare is on; the export has no
    // compare to carry, so it must not be handed the doubled read.
    expect(readFileSync(join(__dirname, "report-cutting-reader.service.ts"), "utf8")).not.toMatch(/compare/i);
  });

  it("bench: a source that throws is null in the export, as on the page, and the others still answer", async () => {
    const { reader } = build();
    const exp = reader as unknown as {
      goals: { listGoals: jest.Mock };
      advanced: { getSeasonality: jest.Mock };
    };
    exp.goals.listGoals.mockRejectedValueOnce(new Error("goals down"));
    const out = (await reader.read(RID, "bench", null)) as Record<string, unknown>;
    expect(out.goals).toBeNull();
    expect(out.cashflow).toEqual({ served: "getCashflow", args: [RID] });
    expect(out.seasonality).toEqual({ served: "getSeasonality", args: [RID] });
  });

  it("bench: when none of the three answers, the export fails with each reason rather than writing an empty file", async () => {
    const fail = (m: string) => jest.fn(async () => { throw new Error(m); });
    const reader = new ReportCuttingReader(
      null as never,
      { getCashflow: fail("cf down"), getSeasonality: fail("se down") } as never,
      { listGoals: fail("goals down") } as never,
      null as never,
      null as never,
    );
    await expect(reader.read(RID, "bench", null)).rejects.toThrow(
      "cashflow: cf down; seasonality: se down; goals: goals down",
    );
  });

  for (const id of EXPORTABLE_CUTTINGS) {
    it(`${id}: answers exactly what the page's endpoint answers`, async () => {
      const days = 7;
      const { controller, reader } = build();
      const fromPage = (await PAGE[id].call(controller, days)) as Record<string, unknown>;
      const fromExport = await reader.read(RID, id, id === "till" ? days : null);
      if (id === "till") {
        // The page's call does not ask for the per-wine breakdown (r41 gap 8),
        // so the endpoint and the export answer the same window, on the wire.
        expect(fromPage.consumption).toBeUndefined();
        expect(JSON.parse(JSON.stringify(fromExport))).toStrictEqual(
          JSON.parse(JSON.stringify(fromPage)),
        );
      } else if (id === "reading") {
        // The page's last step is the person's own snoozes (ADR 0191 round 3);
        // with no one looking it drops nothing and says it read no one's. The
        // export is the house's answer: everything before that step, equal.
        const { hiddenForYou, personalSnoozesReadable, ...rest } = fromPage;
        expect(hiddenForYou).toBe(0);
        expect(personalSnoozesReadable).toBe(false);
        expect(fromExport).toEqual(rest);
        expect((fromExport as { withheld?: unknown }).withheld).toEqual({ dismissed: 1, snoozed: 2, done: 3 });
      } else {
        expect(fromExport).toEqual(fromPage);
      }
    });
  }

  it("the till-read routes hand the caller's role gate to the service (ADR 0298, decision 9)", async () => {
    // ADR 0145 ROLE_POLICY: owner and manager see sales, and staff or an
    // unknown role read the staff row. `admin` pins ROLE_POLICY_ALIASES as it
    // stands; no route receives it today, and which reading binds it is OD-241.
    const cases: Array<[{ role?: string } | undefined, boolean]> = [
      [{ role: "owner" }, true],
      [{ role: "manager" }, true],
      [{ role: "admin" }, true], // OD-241 open: pins the alias, not a ruling
      [{ role: "staff" }, false],
      [{ role: "sommelier" }, false],
      [{}, false],
      [undefined, false],
    ];
    for (const [user, withSales] of cases) {
      const { controller } = build();
      const gate = { withSales };
      // The goal routes also hand on what the role may read of a goal (r108);
      // Figures of record is answered before the service for a role without money.
      const goalGate = { withSales, goalSees: readerSees(user) };
      const fin = (await controller.getFinancial(RID, undefined, user)) as unknown as { args?: unknown[] };
      const overview = (await controller.getOverview(RID, user)) as unknown as { args: unknown[] };
      const goals = (await controller.listGoalsWithProgress(RID, undefined, user)) as unknown as { args: unknown[] };
      expect([user, fin.args ?? fin, goals.args]).toEqual([
        user,
        // Figures of record is answered before the service for a role without money.
        withSales ? [RID, 0, gate] : { withheldForRole: true, register: "financial" },
        [RID, "active", goalGate],
      ]);
      // ADR 0348 decision 3: the overview is also told the role's classes.
      expect(overview.args).toEqual([RID, gate, policyFor(user?.role).sees]);
    }
  });

  it("the goal list, one goal's progress and a new goal hand the caller's role gate on (ADR 0298, decision 9)", async () => {
    const cases: Array<[{ role?: string } | undefined, boolean]> = [
      [{ role: "owner" }, true],
      [{ role: "manager" }, true],
      [{ role: "staff" }, false],
      [undefined, false],
    ];
    for (const [user, withSales] of cases) {
      const { controller } = build();
      const gate = { withSales };
      const list = (await controller.listGoals(RID, undefined, user)) as unknown as { args: unknown[] };
      const one = (await controller.getGoalProgress(RID, "g1", user)) as unknown as { args: unknown[] };
      const made = (await controller.createGoal(RID, { metricKey: "days_of_inventory" }, user)) as unknown as { args: unknown[] };
      expect([user, list.args, one.args, made.args]).toEqual([
        user,
        [RID, "active", { ...gate, goalSees: readerSees(user) }],
        [RID, "g1", undefined, { ...gate, goalSees: readerSees(user) }],
        [RID, { metricKey: "days_of_inventory" }, gate],
      ]);
    }
  });

  it("risk, consult and recommendations hand the caller's role gate on too (ADR 0298, decision 9)", async () => {
    // A staff user's read goes out with the gate shut, so the service withholds
    // the till's figures; an owner's goes out with it open.
    const cases: Array<[{ userId?: string; role?: string }, boolean]> = [
      [{ userId: "u-owner", role: "owner" }, true],
      [{ userId: "u-manager", role: "manager" }, true],
      [{ userId: "u-staff", role: "staff" }, false],
      [{ userId: "u-none" }, false],
    ];
    for (const [user, withSales] of cases) {
      const { controller } = build();
      const risk = (await controller.getRisk(RID, user)) as unknown as { args: unknown[] };
      const consult = (await controller.consult(RID, { persona: "finance" }, user)) as unknown as { args: unknown[] };
      const recs = (await controller.getRecommendations(RID, undefined, user)) as unknown as { args: unknown[] };
      expect([user, risk.args, consult.args, recs.args]).toEqual([
        user,
        [RID, { withSales }],
        [RID, "finance", user.userId, { withSales }],
        // Margin per wine follows the menu ranking's door (r108, ADR 0348).
        // Money, spend and the role's own register list follow the same doors (r111, r112 reports).
        [RID, {
          includeHidden: false,
          withSales,
          withMargin: registerReadable("menu-engineering", readerSees(user)),
          withMoney: registerReadable("financial", readerSees(user)),
          withSpend: registerReadable("cashflow", readerSees(user)),
          sees: readerSees(user),
          viewerId: user.userId,
        }],
      ]);
    }
  });

  it("reading: on a cold start both compute once, live, and persist — the same call", async () => {
    const page = build([]);
    const exp = build([]);
    const fromPage = await page.controller.getInsights(RID, undefined, undefined, "40", undefined, HOLDER);
    const fromExport = await exp.reader.read(RID, "reading", null);
    expect(fromExport).toEqual(fromPage);
    expect(exp.insights.generate).toHaveBeenCalledWith(RID, { categories: undefined, persist: true });
  });

  it("reading: a cache whose every row is withheld is an answer — neither side recomputes", async () => {
    const page = build();
    const exp = build();
    const allWithheld = async () => ({
      rows: [],
      read: 3,
      withheld: { dismissed: 2, snoozed: 1, done: 0 },
      suppressionsReadable: true,
    });
    page.insights.readStored.mockImplementation(allWithheld);
    exp.insights.readStored.mockImplementation(allWithheld);
    const fromPage = (await page.controller.getInsights(RID, undefined, undefined, "40", undefined, HOLDER)) as Record<string, unknown>;
    const fromExport = await exp.reader.read(RID, "reading", null);
    const { hiddenForYou, personalSnoozesReadable, ...rest } = fromPage;
    expect(fromExport).toEqual(rest);
    expect(fromExport).toEqual({
      source: "stored",
      insights: [],
      suppressed: 2,
      withheld: { dismissed: 2, snoozed: 1, done: 0 },
      suppressionsReadable: true,
    });
    expect(page.insights.generate).not.toHaveBeenCalled();
    expect(exp.insights.generate).not.toHaveBeenCalled();
    expect(exp.insights.readStored).toHaveBeenCalledWith(RID, { categories: undefined, limit: 40 });
  });

  it("does not swallow a register that throws: the export service fails the export with it", async () => {
    const { reader } = build();
    const broken = new ReportCuttingReader(
      { getFinancialSummary: jest.fn(async () => { throw new Error("boom"); }) } as never,
      null as never,
      null as never,
      null as never,
      null as never,
    );
    await expect(broken.read(RID, "ledger", null)).rejects.toThrow("boom");
    await expect(reader.read(RID, "ledger", null)).resolves.toBeDefined();
  });
});
