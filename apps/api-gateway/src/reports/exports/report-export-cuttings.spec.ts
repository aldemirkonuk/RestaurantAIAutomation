import { readFileSync } from "fs";
import { join } from "path";
import { CUTTING_CATALOGUE, CUTTING_IDS } from "../../analytics/report-cuttings";
import { isWithheld, type ExportDoc } from "./report-export-doc";
import {
  EXPORTABLE_CUTTINGS,
  EXPORT_CUTTINGS,
  countWithheld,
  isExportableCutting,
} from "./report-export-cuttings";
import { PAYLOADS } from "./__fixtures__/cutting-payloads";

/**
 * OD-81 — every cutting an export can write, pinned to the sheet it exports.
 *
 * Two drifts this file exists to fail:
 *  1. a cutting added to the /reports sheet and not here (or the reverse), so
 *     the page offers an export the gateway refuses;
 *  2. a figure the engine returned as null written as a number.
 */

const WEB_REGISTERS = join(
  __dirname,
  "../../../../web/src/pages/reports/next",
);
const webSource = [
  "rp-registers-trade.tsx",
  "rp-registers-house.tsx",
  "rp-registers-bench.tsx",
  "rp-registers-goals.tsx",
]
  .map((f) => readFileSync(join(WEB_REGISTERS, f), "utf8"))
  .join("\n");

function figure(doc: ExportDoc, label: string) {
  const f = doc.figures.find((x) => x.label === label);
  if (!f) throw new Error(`no figure "${label}" in ${JSON.stringify(doc.figures.map((x) => x.label))}`);
  return f.value;
}

/** The page's own id list, `rp-sheet.ts` ANALYSIS_IDS, read from its source. */
function webAnalysisIds(): string[] {
  const src = readFileSync(join(WEB_REGISTERS, "rp-sheet.ts"), "utf8");
  const block = /export const ANALYSIS_IDS = \[([^\]]*)\]/.exec(src);
  if (!block) throw new Error("rp-sheet.ts no longer declares ANALYSIS_IDS as a literal list");
  return Array.from(block[1].matchAll(/'([a-z_]+)'/g), (m) => m[1]);
}

describe("the exportable cuttings (OD-81)", () => {
  it("are exactly the sheet's analyses, less the writing desk that reads no register", () => {
    const web = webAnalysisIds();
    expect(web.length).toBeGreaterThan(10);
    expect([...EXPORTABLE_CUTTINGS].sort()).toEqual(web.filter((id) => id !== "writing").sort());
    expect(isExportableCutting("writing")).toBe(false);
    expect(isExportableCutting("ledger")).toBe(true);
    expect(isExportableCutting(null)).toBe(false);
  });

  it("agree with the gateway's cutting catalogue (every id it knows is exportable) and on which one takes a window", () => {
    for (const id of CUTTING_IDS) {
      expect([id, isExportableCutting(id)]).toEqual([id, true]);
      expect([id, EXPORT_CUTTINGS[id as keyof typeof EXPORT_CUTTINGS].takesWindow]).toEqual([
        id,
        CUTTING_CATALOGUE[id].takesWindow === true,
      ]);
    }
    // The page says the same: exactly one register takes a window.
    expect(webSource.match(/takesWindow: true/g)).toHaveLength(1);
    expect(EXPORTABLE_CUTTINGS.filter((id) => EXPORT_CUTTINGS[id].takesWindow)).toEqual(["till"]);
  });

  it("carry the page's own title and window line, verbatim", () => {
    for (const id of EXPORTABLE_CUTTINGS) {
      const spec = EXPORT_CUTTINGS[id];
      expect([id, webSource.includes(`title: '${spec.title}'`)]).toEqual([id, true]);
      if (!spec.takesWindow)
        expect([id, webSource.includes(`window: () => '${spec.window(null)}'`)]).toEqual([id, true]);
    }
    // The till's window is the one the reader picked.
    expect(webSource).toContain("window: (ctx) => `the last ${ctx.days} days of POS checks`");
    expect(EXPORT_CUTTINGS.till.window(7)).toBe("the last 7 days of POS checks");
  });

  it("write every fixture payload without throwing", () => {
    for (const id of EXPORTABLE_CUTTINGS) {
      const doc = EXPORT_CUTTINGS[id].write(PAYLOADS[id], { days: id === "till" ? 30 : null });
      expect(doc.figures.length + doc.tables.length + (doc.say ? 1 : 0)).toBeGreaterThan(0);
    }
  });
});

describe("a figure the engine did not compute is written as withheld, never as 0 (OD-81)", () => {
  it("figures of record: no delivered order and an incomplete cost basis withhold COGS and every cost-derived figure", () => {
    const doc = EXPORT_CUTTINGS.ledger.write(PAYLOADS.ledger, { days: null });
    for (const label of [
      "Cellar at cost",
      "Cost of goods (365d)",
      "Gross margin",
      "COGS ratio",
      "Inventory turns",
      "Days of inventory",
      "GMROI",
      "Capital sitting still",
    ])
      expect([label, isWithheld(figure(doc, label))]).toEqual([label, true]);
    expect(figure(doc, "Sell-price valuation")).toBe(5400);
    expect(doc.notes.join(" ")).toContain("1 of 2 on-hand wines carry a recorded cost");
    expect(countWithheld(doc)).toBe(8);
  });

  it("what's coming: an unfitted model projects nothing and claims no total", () => {
    const doc = EXPORT_CUTTINGS.ahead.write(PAYLOADS.ahead, { days: null });
    expect(isWithheld(figure(doc, "Next 14 days"))).toBe(true);
    expect(isWithheld(figure(doc, "Model"))).toBe(true);
    expect(doc.tables).toEqual([]);
    expect(doc.say).toContain("no model fitted this history");
  });

  it("through the till: a house with no POS feed has no takings, not takings of zero", () => {
    const doc = EXPORT_CUTTINGS.till.write({ posConnected: false, revenue: null, checkCount: null, from: "2026-08-19", to: "2026-09-17" }, { days: 30 });
    for (const label of ["Taken", "Checks", "Average check"])
      expect([label, isWithheld(figure(doc, label))]).toEqual([label, true]);
  });

  it("through the till: a connected till that took nothing is a measured zero, and the average of no checks is withheld", () => {
    const doc = EXPORT_CUTTINGS.till.write({ posConnected: true, revenue: 0, checkCount: 0, from: "2026-09-10", to: "2026-09-17", days: 7, dailySeries: [] }, { days: 7 });
    expect(figure(doc, "Taken")).toBe(0);
    expect(figure(doc, "Checks")).toBe(0);
    expect(isWithheld(figure(doc, "Average check"))).toBe(true);
  });

  it("through the till: the average is the page's own revenue ÷ checks", () => {
    const doc = EXPORT_CUTTINGS.till.write(PAYLOADS.till, { days: 30 });
    expect(figure(doc, "Average check")).toBeCloseTo(4210.5 / 96, 10);
    expect(doc.tables[0].note).toBe("2 of the 30 days in the window rang up a check; the rest are absent rather than zero.");
  });

  it("the week's shape: a tie names no busiest day, and an unseen weekday has no mean", () => {
    const doc = EXPORT_CUTTINGS.week.write(PAYLOADS.week, { days: null });
    expect(isWithheld(figure(doc, "Busiest day"))).toBe(true);
    expect(isWithheld(figure(doc, "Quietest day"))).toBe(true);
    const tuesday = doc.tables[0].rows.find((r) => r[0] === "Tuesday")!;
    expect(isWithheld(tuesday[1])).toBe(true);
    expect(tuesday[3]).toBe(0);
  });

  it("margin against movement: an uncosted wine is unknown, not a dog", () => {
    const doc = EXPORT_CUTTINGS.quadrants.write(PAYLOADS.quadrants, { days: null });
    const uncosted = doc.tables[0].rows[1];
    expect(isWithheld(uncosted[2])).toBe(true);
    expect(isWithheld(uncosted[4])).toBe(true);
    // A count the register did not return for a quadrant it did return counts
    // for is a zero, stated by the register's own `counts` object.
    expect(figure(doc, "Dogs")).toBe(0);
  });

  it("margin against movement: a register with no counts object withholds the counts rather than printing zeros", () => {
    const doc = EXPORT_CUTTINGS.quadrants.write({ ...(PAYLOADS.quadrants as object), counts: null }, { days: null });
    for (const label of ["Stars", "Plowhorses", "Puzzles", "Dogs"])
      expect([label, isWithheld(figure(doc, label))]).toEqual([label, true]);
  });

  it("goals: a goal that could not be read is withheld with its reason", () => {
    const doc = EXPORT_CUTTINGS.goals.write(PAYLOADS.goals, { days: null });
    const broken = doc.tables[0].rows[1];
    expect(isWithheld(broken[2])).toBe(true);
    expect((broken[2] as { why: string }).why).toBe("this goal could not be read: metric query failed");
    expect(figure(doc, "Could not be scored")).toBe(1);
  });

  it("against ourselves: a lens that did not answer inside the overview is withheld by name", () => {
    const doc = EXPORT_CUTTINGS.bench.write(PAYLOADS.bench, { days: null });
    const week = figure(doc, "Trend per day, last 28 days");
    expect(isWithheld(week)).toBe(true);
    expect((week as { why: string }).why).toBe("the weekday lens did not answer inside the overview call");
    expect(figure(doc, "Bought, the last 30 days")).toBe(1200);
  });

  it("the room and who served it: a table with no attributed check has no average, and a missing tip is not 0%", () => {
    const seats = EXPORT_CUTTINGS.seats.write(PAYLOADS.seats, { days: null });
    expect(isWithheld(seats.tables[0].rows[1][5])).toBe(true);
    const service = EXPORT_CUTTINGS.service.write(PAYLOADS.service, { days: null });
    expect(isWithheld(service.tables[0].rows[0][5])).toBe(true);
    expect(isWithheld(figure(service, "Table-adjusted fit (R²)"))).toBe(true);
  });

  it("what to buy back: a wine with no measured demand has no cover and no risk", () => {
    const doc = EXPORT_CUTTINGS.restock.write(PAYLOADS.restock, { days: null });
    const chablis = doc.tables[0].rows[1];
    expect(chablis[0]).toBe("Chablis");
    for (const i of [2, 3, 4, 5]) expect([i, isWithheld(chablis[i])]).toEqual([i, true]);
    expect(doc.tables[0].note).toContain("3 wines are below their reorder point");
  });

  it("an empty payload writes no invented money in any cutting", () => {
    for (const id of EXPORTABLE_CUTTINGS) {
      const doc = EXPORT_CUTTINGS[id].write({}, { days: id === "till" ? 30 : null });
      for (const f of doc.figures)
        if (f.unit === "money")
          expect([id, f.label, f.value]).toEqual([id, f.label, expect.objectContaining({ withheld: true })]);
    }
  });
});

/**
 * A-020 (analytics walk, 2026-10-03). The engine returns pace and trend as 0–1
 * fractions — (current − previous) ÷ |previous|, and OLS slope ÷ |mean| — and
 * the export tagged them `percent` ("already in percent") as they came, so a
 * 33% rise was written 0.33 and printed "0.3%". The fixtures are fractions now
 * (1200 against 900 is 0.3333); each figure below is that fraction × 100.
 */
describe("a signed change is written in percent, from the engine's 0–1 fraction (A-020)", () => {
  it("spend pacing: 1200 against 900 is a pace of +33.33%", () => {
    const doc = EXPORT_CUTTINGS.pacing.write(PAYLOADS.pacing, { days: null });
    const pace = doc.figures.find((x) => x.label === "Pace")!;
    expect(pace.unit).toBe("percent");
    expect(pace.value).toBeCloseTo(33.33, 6);
  });

  it("the week's shape: a -0.004 trend is -0.4% a day", () => {
    const doc = EXPORT_CUTTINGS.week.write(PAYLOADS.week, { days: null });
    const trend = doc.figures.find((x) => x.label === "28-day trend, per day")!;
    expect(trend.unit).toBe("percent");
    expect(trend.value).toBeCloseTo(-0.4, 6);
  });

  it("against ourselves: the pace figure, the pace cell and the trend cell are all in percent", () => {
    const doc = EXPORT_CUTTINGS.bench.write(
      {
        ...(PAYLOADS.bench as object),
        seasonality: { tie: false, bestDay: "Friday", worstDay: "Monday", trendPerDayPct: 0.20689655, weekdayProfile: [] },
      },
      { days: null },
    );
    expect(figure(doc, "Pace against last month")).toBeCloseTo(33.33, 6);
    expect(figure(doc, "Trend per day, last 28 days")).toBeCloseTo(20.689655, 6);
    const [buying, week] = doc.tables[0].rows;
    expect(buying[3]).toEqual({ n: expect.closeTo(33.33, 6), unit: "percent" });
    expect(week[0]).toBe("The week's own extremes (busiest, quietest, trend per day)");
    expect(week[3]).toEqual({ n: expect.closeTo(20.689655, 6), unit: "percent" });
  });

  it("an unknown change stays withheld, never 0%", () => {
    const doc = EXPORT_CUTTINGS.pacing.write({ ...(PAYLOADS.pacing as object), paceDeltaPct: null }, { days: null });
    expect(isWithheld(figure(doc, "Pace"))).toBe(true);
  });
});

/**
 * A-040 (analytics walk, 2026-10-03). The room and who served it said "an
 * absent attribution" / "an absent field on the POS feed" whenever no check in
 * the 90-day window named a table or a server — including when the window held
 * no check at all because the feed stopped. The gateway now sends
 * `checksInWindow` and `latestCheckAt`; the export says which fact it is.
 */
describe("an empty POS window is not an absent field (A-040)", () => {
  const latest = "2026-08-30T19:00:00.000Z";
  const service = (extra: Record<string, unknown>) =>
    EXPORT_CUTTINGS.service.write({ sinceDays: 90, dataStatus: "x", adjusted: null, waiters: [], ...extra }, { days: null });
  const seats = (extra: Record<string, unknown>) =>
    EXPORT_CUTTINGS.seats.write(
      {
        sinceDays: 90,
        dataStatus: "x",
        tables: [{ tableId: "t1", label: "T1", zone: null, seats: 4, checks: 0, revenue: 0, covers: 0, avgCheck: null, wineAttachRate: null }],
        ...extra,
      },
      { days: null },
    );

  it("who served it: no check in the window, older ones on record — names the window and the latest day, blames no field", () => {
    const say = service({ checksInWindow: 0, latestCheckAt: latest }).say!;
    expect(say).toBe(
      "No POS check was opened in the last 90 days — the latest this house has was opened 2026-08-30 (UTC). The window is empty; no field is missing.",
    );
  });

  it("who served it: no check ever — says none has reached Mudavym", () => {
    const say = service({ checksInWindow: 0, latestCheckAt: null }).say!;
    expect(say).toContain("No POS check has reached Mudavym for this house yet");
    expect(say).not.toContain("absent field");
  });

  it("who served it: checks in the window, none naming a server — the absent field, with the count", () => {
    expect(service({ checksInWindow: 7, latestCheckAt: latest }).say).toBe(
      "None of the 7 checks in the last 90 days carries a server name, so nothing can be attributed to anyone. That is an absent field on the POS feed, not a shift nobody worked.",
    );
    expect(service({ checksInWindow: 1, latestCheckAt: latest }).say).toMatch(
      /^The one check in the last 90 days carries no server name, .* absent field on the POS feed/,
    );
  });

  it("who served it: an older gateway that sends no count — asserts neither cause", () => {
    const say = service({}).say!;
    expect(say).toContain("does not say whether the window held any check");
    expect(say).not.toContain("absent field");
  });

  it("the room: the same three facts, and 'absent attribution' only when checks exist", () => {
    expect(seats({ checksInWindow: 0, latestCheckAt: latest }).say).toBe(
      "1 table is mapped. No POS check was opened in the last 90 days — the latest this house has was opened 2026-08-30 (UTC). The window is empty; no field is missing.",
    );
    expect(seats({ checksInWindow: 0, latestCheckAt: null }).say).toContain("No POS check has reached Mudavym");
    expect(seats({ checksInWindow: 5, latestCheckAt: latest }).say).toBe(
      "1 table is mapped, and not one of the 5 checks in the last 90 days was attributed to any of them — an absent attribution, not an empty room.",
    );
    const old = seats({}).say!;
    expect(old).toContain("does not say whether the window held any check");
    expect(old).not.toContain("absent attribution");
  });

  it("a live window with attributed checks says nothing instead of drawing", () => {
    expect(EXPORT_CUTTINGS.seats.write(PAYLOADS.seats, { days: null }).say).toBeNull();
    expect(EXPORT_CUTTINGS.service.write(PAYLOADS.service, { days: null }).say).toBeNull();
  });
});

/**
 * ADR 0302 (AW24). A check the POS rang up as a booth or event leaves every
 * server's and table's figures and is written once, as its own row, "Booth &
 * events", at the foot of the room and who served it. It still counts in
 * takings. A payload from a gateway that predates the row (no key) is written
 * exactly as before.
 */
describe("booth and event checks keep their own row (ADR 0302)", () => {
  // The street-fair booth on Tuzlu Rüzgar: two checks, no wine, a zero tip.
  const booth = {
    label: "Booth & events",
    checks: 2,
    revenue: 7709.52,
    covers: 0,
    avgCheck: 3854.76,
    wineAttachRate: 0,
    tipPct: 0,
    revenuePerCover: null,
  };
  const BASIS = "Booth and event checks count in takings, and in no server or table figure.";
  const write = (id: "seats" | "service", extra: Record<string, unknown>) =>
    EXPORT_CUTTINGS[id].write({ ...(PAYLOADS[id] as Record<string, unknown>), ...extra }, { days: null });
  const lastRow = (d: ExportDoc) => d.tables[0].rows[d.tables[0].rows.length - 1];

  it("a payload without the key is written as before: no row, no sentence", () => {
    for (const id of ["seats", "service"] as const) {
      const d = EXPORT_CUTTINGS[id].write(PAYLOADS[id], { days: null });
      expect(JSON.stringify(d)).not.toMatch(/[Bb]ooth/);
    }
  });

  it("who served it: the row sits under the servers, on the servers' columns", () => {
    const d = write("service", { boothAndEvents: booth });
    expect(d.say).toBeNull();
    expect(d.tables[0].rows).toHaveLength(2);
    expect(d.tables[0].rows[0][0]).toBe("Ayşe");
    expect(lastRow(d)).toEqual(["Booth & events", 2, 7709.52, 3854.76, 0, 0]);
    expect(d.notes).toContain(
      '2 booth and event checks have their own row, "Booth & events", at the foot of the table. They count in takings but in no server figure.',
    );
    expect(d.basis).toContain(BASIS);
    // Not a server: the count of servers is unchanged.
    expect(d.figures.find((x) => x.label === "Servers with a check")!.value).toBe(1);
  });

  it("the room: the row sits under the tables, zone and seats blank, not withheld", () => {
    const d = write("seats", { boothAndEvents: { ...booth, checks: 1, avgCheck: 7709.52 } });
    expect(d.say).toBeNull();
    expect(lastRow(d)).toEqual(["Booth & events", null, null, 1, 7709.52, 7709.52, 0]);
    expect(d.notes).toContain(
      '1 booth or event check has its own row, "Booth & events", at the foot of the table. It counts in takings but in no table figure.',
    );
    expect(d.basis).toContain(BASIS);
    expect(d.figures.find((x) => x.label === "Tables in the room")!.value).toBe(2);
    expect(countWithheld(d)).toBe(countWithheld(EXPORT_CUTTINGS.seats.write(PAYLOADS.seats, { days: null })));
  });

  it("a figure the register did not return is withheld on the row, not written as 0", () => {
    const d = write("service", { boothAndEvents: { ...booth, tipPct: null } });
    const row = lastRow(d);
    expect(row[0]).toBe("Booth & events");
    expect(isWithheld(row[5])).toBe(true);
    expect(row[2]).toBe(7709.52);
  });

  it("a window holding only booth checks draws the row, and says why no server has one", () => {
    const d = write("service", { waiters: [], checksInWindow: 2, boothAndEvents: booth });
    expect(d.say).toBeNull();
    expect(d.tables[0].rows).toEqual([["Booth & events", 2, 7709.52, 3854.76, 0, 0]]);
    expect(d.notes).toContain("The window's only checks are booth and event checks, which no server row takes.");
    const room = write("seats", {
      tables: [{ tableId: "t1", label: "T1", zone: null, seats: 4, checks: 0, revenue: 0, covers: 0, avgCheck: null, wineAttachRate: null }],
      checksInWindow: 2,
      boothAndEvents: booth,
    });
    expect(room.say).toBeNull();
    expect(room.notes).toContain(
      "1 table is mapped, and the window's only checks are booth and event checks, which no table takes.",
    );
  });

  it("the other checks are counted without the booth's", () => {
    const d = write("service", { waiters: [], checksInWindow: 9, boothAndEvents: booth });
    expect(d.notes[0]).toBe(
      "None of the 7 other checks in the last 90 days carries a server name, so nothing can be attributed to anyone. That is an absent field on the POS feed, not a shift nobody worked.",
    );
    const room = write("seats", {
      tables: [{ tableId: "t1", label: "T1", zone: null, seats: 4, checks: 0, revenue: 0, covers: 0, avgCheck: null, wineAttachRate: null }],
      checksInWindow: 3,
      boothAndEvents: booth,
    });
    expect(room.notes[0]).toBe(
      "1 table is mapped, and the one other check in the last 90 days was not attributed to any of them — an absent attribution, not an empty room.",
    );
  });

  it("no table mapped: the room still says so, and names the booth checks it cannot seat", () => {
    const d = write("seats", { tables: [], boothAndEvents: booth });
    expect(d.say).toContain("No table is mapped for this restaurant yet");
    expect(d.notes).toEqual(["2 booth and event checks in the window count in takings but in no table figure."]);
  });

  it("a new gateway with no booth check in the window: the basis says the rule, no row", () => {
    for (const id of ["seats", "service"] as const) {
      const d = write(id, { boothAndEvents: null });
      expect(d.basis).toContain(BASIS);
      expect(JSON.stringify(d.tables)).not.toContain("Booth & events");
      expect(d.notes.join(" ")).not.toMatch(/booth/i);
    }
  });
});
