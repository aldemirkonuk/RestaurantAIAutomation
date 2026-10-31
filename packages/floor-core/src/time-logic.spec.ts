/**
 * @wineops/floor-core — the checker's time logic.
 *
 * Every spec here imports the real code. The checker's own scripts copied the
 * logic into the test file (`scripts/test-attribution.mjs:8`), so they could
 * pass while the app drifted; that is not repeated.
 *
 * 1. Parity: every case from the checker's `scripts/test-attribution.mjs` and
 *    `scripts/test-meal-brief.mjs` (frozen at `5958689`), unchanged.
 * 2. Kept: checker behaviour the corrections must not disturb.
 * 3. Corrections: one test per ADR 0346 D4 decision and founder answer
 *    (2026-10-31). Each fails against the checker's original formula.
 * 4. Reassignment: new in the port (founder pick 4).
 * 5. Review fixes (PR2a review, 2026-10-31): the seat time as an anchor, and
 *    the inputs that used to fail open. The repair round adds the window cut
 *    for seatings without facts, the full tie-break, `seatingFreshness`, and
 *    one test for each cleaning step. Round 2 adds where a null actor sorts
 *    and a gap or house minute that is not a finite number (round 3: NaN,
 *    Infinity and -Infinity at every argument).
 */
import {
  assignmentOverlapMs,
  buildMealBrief,
  durationText,
  freshnessOf,
  honorCheckInCount,
  latenessSeverity,
  liveOnTimePct,
  MEAL_BODY_MAX,
  MEAL_LABEL_MAX,
  MEAL_NOTE_MAX,
  MEAL_TITLE_MAX,
  minutesSince,
  needsShortVisitConfirm,
  onTimePct,
  overdueGapCount,
  proposeReassignment,
  responseSamples,
  sanitizeMealNote,
  scoreBand,
  scoreBandLabel,
  seatingCoveredByWaiter,
  SEVERITY_CAP,
  seatingFreshness,
  sortByScore,
  visitScore,
  waiterPerformanceScore,
  type AssignmentInterval,
  type MealBriefInput,
  type ReassignCandidate,
  type ReassignTable,
  type SeatingFacts,
  type VisitEvent,
} from "./index";

const MIN = 60_000;
const T0 = Date.parse("2026-07-22T12:00:00Z");
const at = (m: number) => new Date(T0 + m * MIN).toISOString();

function ev(
  type: "seated" | "check_in",
  actorId: string | null,
  minute: number,
  over: Partial<VisitEvent> = {},
): VisitEvent {
  return { seatingId: "s1", tableId: "t1", type, actorId, createdAt: at(minute), ...over };
}

function facts(over: Partial<SeatingFacts> = {}): SeatingFacts {
  return {
    seatingId: "s1",
    tableId: "t1",
    seatedAt: at(0),
    seatedBy: "W",
    caretakerAtSeatId: "W",
    paidAt: null,
    leftAt: null,
    tableHidden: false,
    ...over,
  };
}

/** No lone surrogate: encodeURIComponent throws URIError on one. */
function wellFormed(text: string): boolean {
  try {
    encodeURIComponent(text);
    return true;
  } catch {
    return false;
  }
}

/** House settings the checker's scripts used: warn 10, late 15. */
const WARN = 10;
const LATE = 15;

// ---------------------------------------------------------------------------
// 1. Parity with the checker's scripts
// ---------------------------------------------------------------------------

describe("parity: handoff gap attribution (test-attribution.mjs)", () => {
  // The checker's script ran events with no seating facts, so these use none:
  // the port gives such seatings the checker's treatment and lists them.
  const opts = { seatings: [], warnAfterMin: WARN, now: T0 + 60 * MIN };

  it("credits prior waiter when B claims and taps after A's long wait", () => {
    const events = [ev("seated", "A", 0), ev("check_in", "A", 8), ev("check_in", "B", 23)];
    const { byWaiter, seatingsWithoutFacts } = responseSamples(events, opts);
    expect(byWaiter.get("A")?.length).toBe(2);
    expect(Math.abs((byWaiter.get("A") ?? [])[0] - 8)).toBeLessThan(0.01);
    expect(Math.abs((byWaiter.get("A") ?? [])[1] - 15)).toBeLessThan(0.01);
    expect(byWaiter.has("B")).toBe(false);
    expect(seatingsWithoutFacts).toEqual(["s1"]);
  });

  it("does not replace A's samples with only B's short follow-up gap", () => {
    const events = [
      ev("check_in", "A", 0),
      ev("check_in", "A", 15),
      ev("check_in", "B", 20),
      ev("check_in", "B", 25),
    ];
    const { byWaiter } = responseSamples(events, opts);
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    // A keeps 15m + the 5m handoff gap (started on A's last tap)
    expect(byWaiter.get("A")?.length).toBe(2);
    expect(Math.abs(avg(byWaiter.get("A") ?? []) - 10)).toBeLessThan(0.01);
    // B only gets the 5m gap between B's own taps
    expect(byWaiter.get("B")?.length).toBe(1);
    expect(Math.abs((byWaiter.get("B") ?? [])[0] - 5)).toBeLessThan(0.01);
  });
});

describe("parity: coverage overlap ≥50% (test-attribution.mjs)", () => {
  const seated = "2026-07-22T12:00:00Z";
  const left = "2026-07-22T13:00:00Z";
  const duration = Date.parse(left) - Date.parse(seated);

  it("counts covered when waiter owned most of the party", () => {
    const intervals: AssignmentInterval[] = [
      { tableId: "t1", startAt: "2026-07-22T12:00:00Z", endAt: "2026-07-22T12:40:00Z" },
    ];
    const o = assignmentOverlapMs(seated, left, intervals, "t1", Date.parse(left));
    expect(o / duration).toBeGreaterThanOrEqual(0.5);
    expect(seatingCoveredByWaiter(seated, left, "t1", intervals, Date.parse(left))).toBe(true);
  });

  it("does not count covered for a brief claim at the end", () => {
    const intervals: AssignmentInterval[] = [
      { tableId: "t1", startAt: "2026-07-22T12:55:00Z", endAt: "2026-07-22T13:00:00Z" },
    ];
    const o = assignmentOverlapMs(seated, left, intervals, "t1", Date.parse(left));
    expect(o / duration).toBeLessThan(0.5);
    expect(seatingCoveredByWaiter(seated, left, "t1", intervals, Date.parse(left))).toBe(false);
  });
});

describe("parity: buildMealBrief (test-meal-brief.mjs)", () => {
  const NOW = Date.parse("2026-08-24T20:00:00.000Z");
  const minsAgo = (m: number) => new Date(NOW - m * MIN).toISOString();
  const base = (over: Partial<MealBriefInput> = {}): MealBriefInput => ({
    tableLabel: "12",
    course: "mains",
    seats: 4,
    partySize: 3,
    seatedAt: minsAgo(38),
    lastCheckInAt: minsAgo(4),
    checkInCount: 2,
    warnAfterMin: WARN,
    lateAfterMin: LATE,
    now: NOW,
    ...over,
  });

  it("titles by table and names the course", () => {
    const b = buildMealBrief(base());
    expect(b.title).toBe("Food up · Table 12");
    expect(b.headline).toBe("Mains ready for Table 12");
  });

  it("leads with cover count, then dwell, then coverage", () => {
    const b = buildMealBrief(base());
    expect(b.insights).toEqual([
      "Party of 3 · 4-top",
      "Seated 38m ago",
      "Last visit 4m ago · on time",
      "2 check-ins this party",
    ]);
    expect(b.status).toBe("fresh");
    expect(b.priority).toBe("normal");
  });

  it("flags an overdue table as high priority", () => {
    const b = buildMealBrief(base({ lastCheckInAt: minsAgo(22) }));
    expect(b.status).toBe("late");
    expect(b.priority).toBe("high");
    expect(b.insights[b.insights.length - 2] ?? "").toMatch(/Last visit 22m ago · overdue/);
    expect(b.cue).toMatch(/log the visit/);
  });

  it("marks due-soon tables without escalating them", () => {
    const b = buildMealBrief(base({ lastCheckInAt: minsAgo(12) }));
    expect(b.status).toBe("warn");
    expect(b.priority).toBe("normal");
    expect(b.insights.join(" | ")).toMatch(/due soon/);
  });

  it("says so when the party has no visit yet", () => {
    const b = buildMealBrief(base({ lastCheckInAt: null, checkInCount: 0 }));
    // Departs from the checker (`scripts/test-meal-brief.mjs:174-178`, which
    // pinned "idle"): PR3 stores no last_check_in_at column and no seated
    // visit row, so an unvisited party is measured from its seat time. Seated
    // 38 minutes ago with late at 15 is overdue. ADR 0346 D4 (b): silence is
    // a gap, not health.
    expect(b.status).toBe("late");
    expect(b.priority).toBe("high");
    expect(b.insights).toContain("No visit logged yet this party");
    expect(b.insights.some((i) => i.includes("check-in"))).toBe(false);
  });

  it("names the merge group on both title and insights", () => {
    const b = buildMealBrief(base({ groupLabel: "12+13" }));
    expect(b.title).toBe("Food up · Table 12+13");
    expect(b.insights.some((i) => i === "Merged party — 12+13 share one ticket")).toBe(true);
  });

  it("does not call a table merged with itself", () => {
    const b = buildMealBrief(base({ groupLabel: "12" }));
    expect(b.insights.some((i) => i.startsWith("Merged party"))).toBe(false);
  });

  it("quotes the pass note first in the push body", () => {
    const b = buildMealBrief(base({ note: "Nut allergy — seat 3" }));
    expect(b.note).toBe("Nut allergy — seat 3");
    expect(b.body.startsWith("“Nut allergy — seat 3” · Party of 3")).toBe(true);
  });

  it("keeps the body inside the notification budget", () => {
    const b = buildMealBrief(base({ note: "x".repeat(MEAL_NOTE_MAX) }));
    expect(b.body.length).toBeLessThanOrEqual(MEAL_BODY_MAX);
    expect(b.body.endsWith("…")).toBe(true);
  });

  it("singularises a lone check-in", () => {
    const b = buildMealBrief(base({ checkInCount: 1 }));
    expect(b.insights).toContain("1 check-in this party");
  });

  it("drops the party line when size is unknown but keeps the top size", () => {
    const b = buildMealBrief(base({ partySize: null }));
    expect(b.insights[0]).toBe("4-top");
  });
});

describe("parity: sanitizeMealNote (test-meal-brief.mjs)", () => {
  it("collapses newlines and tabs into single spaces", () => {
    expect(sanitizeMealNote("  two\n\nlines\there ")).toBe("two lines here");
  });

  it("returns empty for blank input", () => {
    expect(sanitizeMealNote(null)).toBe("");
    expect(sanitizeMealNote("   ")).toBe("");
  });

  it("caps long notes with an ellipsis", () => {
    const out = sanitizeMealNote("a".repeat(200));
    expect(out.length).toBe(MEAL_NOTE_MAX);
    expect(out.endsWith("…")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. Kept: checker behaviour the corrections must not disturb
// ---------------------------------------------------------------------------

describe("kept from the checker", () => {
  it("keeps the score curve: full marks to T, halving every T after", () => {
    expect(visitScore(WARN, WARN)).toBe(100);
    expect(visitScore(2 * WARN, WARN)).toBeCloseTo(50, 10);
    expect(waiterPerformanceScore([5, 2 * WARN], WARN)).toBe(75);
  });

  it("keeps the late boundary at the late minute", () => {
    expect(freshnessOf(LATE, WARN, LATE)).toBe("late");
    expect(freshnessOf(LATE - 1, WARN, LATE)).toBe("warn");
    expect(freshnessOf(null, WARN, LATE)).toBe("idle");
    expect(overdueGapCount([LATE, LATE - 1, 20], LATE)).toBe(2);
  });

  it("does not count an open gap of T or less", () => {
    const events = [ev("seated", "W", 0), ev("check_in", "W", 5)];
    const { byWaiter } = responseSamples(events, {
      seatings: [facts({ leftAt: at(5 + WARN) })],
      warnAfterMin: WARN,
      now: T0 + 60 * MIN,
    });
    expect(byWaiter.get("W")).toEqual([5]);
  });

  it("keeps the short-visit confirm: under 12m and under 2 check-ins", () => {
    const now = T0 + 11 * MIN;
    expect(needsShortVisitConfirm({ seatedAt: at(0), lastCheckInAt: null, nowMs: now })).toBe(true);
    expect(
      needsShortVisitConfirm({ seatedAt: at(0), lastCheckInAt: at(5), checkInCount: 2, nowMs: now }),
    ).toBe(false);
    expect(needsShortVisitConfirm({ seatedAt: at(0), lastCheckInAt: null, nowMs: T0 + 12 * MIN })).toBe(
      false,
    );
    expect(honorCheckInCount(at(0), at(0))).toBe(0);
    expect(honorCheckInCount(at(0), at(3))).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 3. Corrections — each fails against the checker's original formula
// ---------------------------------------------------------------------------

describe("ADR 0346 D4 (a): no evidence is not a score", () => {
  it("a waiter with no gaps has no score, not 100", () => {
    expect(waiterPerformanceScore([], WARN)).toBeNull();
  });

  it("the live board's on-time is empty for a waiter with no seated table, not 100%", () => {
    expect(liveOnTimePct([])).toBeNull();
  });

  it("the report's on-time share is empty with no gaps, not 100%", () => {
    expect(onTimePct([], WARN)).toBeNull();
  });
});

describe("ADR 0346 D4 (b) / founder F1: silence counts as one long gap", () => {
  it("a party seated, never visited and gone after 90m scores 0, not 100", () => {
    const { byWaiter } = responseSamples([ev("seated", "W", 0)], {
      seatings: [facts({ leftAt: at(90) })],
      warnAfterMin: WARN,
      now: T0 + 120 * MIN,
    });
    expect(byWaiter.get("W")).toEqual([90]);
    expect(waiterPerformanceScore(byWaiter.get("W") ?? [], WARN)).toBe(0);
  });

  it("a gap over 120 minutes is kept", () => {
    const { byWaiter } = responseSamples([ev("seated", "W", 0), ev("check_in", "W", 130)], {
      seatings: [facts({ leftAt: at(131) })],
      warnAfterMin: WARN,
      now: T0 + 200 * MIN,
    });
    expect(byWaiter.get("W")).toEqual([130]);
  });

  it("a party still seated counts its silence up to now (executor's reading)", () => {
    const { byWaiter } = responseSamples([ev("seated", "W", 0)], {
      seatings: [facts()],
      warnAfterMin: WARN,
      now: T0 + 30 * MIN,
    });
    expect(byWaiter.get("W")).toEqual([30]);
  });
});

describe("ADR 0346 D4 (c) / founder F1: the greeting gap is the table's waiter's", () => {
  it("a manager seats, the waiter visits: both gaps are the waiter's", () => {
    const events = [ev("seated", "M", 0), ev("check_in", "W", 20), ev("check_in", "W", 26)];
    const { byWaiter } = responseSamples(events, {
      seatings: [facts({ caretakerAtSeatId: "W", leftAt: at(30) })],
      warnAfterMin: WARN,
      now: T0 + 60 * MIN,
    });
    expect(byWaiter.get("W")).toEqual([20, 6]);
    expect(byWaiter.has("M")).toBe(false);
  });
});

describe("ADR 0346 D4 (d): one on-time boundary, t ≤ T", () => {
  it("a gap of exactly T is on time in the report", () => {
    expect(onTimePct([WARN, WARN], WARN)).toBe(100);
  });

  it("a table at exactly the warn minute is on time on the board", () => {
    expect(freshnessOf(WARN, WARN, LATE)).toBe("fresh");
    expect(freshnessOf(WARN + 1, WARN, LATE)).toBe("warn");
  });
});

describe("ADR 0346 D4 (e): Paid stops the clock", () => {
  it("a check-in after Paid adds no gap", () => {
    const events = [ev("seated", "W", 0), ev("check_in", "W", 5), ev("check_in", "W", 30)];
    const { byWaiter } = responseSamples(events, {
      seatings: [facts({ paidAt: at(8), leftAt: at(40) })],
      warnAfterMin: WARN,
      now: T0 + 60 * MIN,
    });
    expect(byWaiter.get("W")).toEqual([5]);
  });

  it("the open gap ends at Paid, not at leave", () => {
    const events = [ev("seated", "W", 0), ev("check_in", "W", 5)];
    const { byWaiter } = responseSamples(events, {
      seatings: [facts({ paidAt: at(30), leftAt: at(90) })],
      warnAfterMin: WARN,
      now: T0 + 120 * MIN,
    });
    expect(byWaiter.get("W")).toEqual([5, 25]);
  });
});

describe("founder F2 (2026-10-31): the band describes the visits", () => {
  it("keeps the 90/80 cuts with the new words", () => {
    expect(scoreBandLabel(scoreBand(90))).toBe("Visits on time");
    expect(scoreBandLabel(scoreBand(89))).toBe("Some late");
    expect(scoreBandLabel(scoreBand(80))).toBe("Some late");
    expect(scoreBandLabel(scoreBand(79))).toBe("Many late");
  });
});

describe("founder F3 (2026-10-31): sort only, no rank", () => {
  it("a waiter with no evidence sorts last in either order, and rows carry no rank", () => {
    const rows = [
      { id: "ana", score: waiterPerformanceScore([12], WARN) },
      { id: "ben", score: waiterPerformanceScore([], WARN) },
      { id: "cem", score: waiterPerformanceScore([5], WARN) },
    ];
    const best = sortByScore(rows, "best_first");
    expect(best.map((r) => r.id)).toEqual(["cem", "ana", "ben"]);
    expect(sortByScore(rows, "worst_first").map((r) => r.id)).toEqual(["ana", "cem", "ben"]);
    expect(Object.keys(best[0]).sort()).toEqual(["id", "score"]);
    expect(rows.map((r) => r.id)).toEqual(["ana", "ben", "cem"]);
  });
});

describe("founder F7 (2026-10-31) / ADR 0346 D5: a hidden table's past seatings", () => {
  it("stay in the waiter's samples and leave the table's", () => {
    const events = [
      ev("seated", "W", 0, { tableId: "t9" }),
      ev("check_in", "W", 8, { tableId: "t9" }),
    ];
    const { byWaiter, byTable } = responseSamples(events, {
      seatings: [facts({ tableId: "t9", tableHidden: true, leftAt: at(12) })],
      warnAfterMin: WARN,
      now: T0 + 60 * MIN,
    });
    expect(byWaiter.get("W")).toEqual([8]);
    expect(byTable.has("t9")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 4. Reassignment proposal (founder pick 4) — new in the port
// ---------------------------------------------------------------------------

describe("proposeReassignment", () => {
  const table = (tableId: string, label: string, sectionId: string | null, seated = false): ReassignTable => ({
    tableId,
    label,
    sectionId,
    seated,
  });
  const waiter = (waiterId: string, sectionIds: string[], load: number): ReassignCandidate => ({
    waiterId,
    sectionIds,
    load,
  });

  it("gives a table to the lightest waiter in its section", () => {
    const out = proposeReassignment({
      tables: [table("t1", "1", "A", true)],
      candidates: [waiter("w2", ["A"], 3), waiter("w3", ["A"], 1), waiter("w4", ["B"], 0)],
      fromWaiterId: "w1",
    });
    expect(out).toEqual([{ tableId: "t1", toWaiterId: "w3", reason: "lightest_in_section" }]);
  });

  it("breaks ties on waiter id and counts each table it gives", () => {
    const out = proposeReassignment({
      tables: [table("t1", "1", "A"), table("t2", "2", "A")],
      candidates: [waiter("w3", ["A"], 1), waiter("w2", ["A"], 1)],
      fromWaiterId: "w1",
    });
    expect(out.map((p) => p.toWaiterId)).toEqual(["w2", "w3"]);
  });

  it("places seated tables first, then labels in numeric order", () => {
    const out = proposeReassignment({
      tables: [table("x10", "10", "A"), table("x2", "2", "A"), table("x9", "9", "A", true)],
      candidates: [waiter("w2", ["A"], 0)],
      fromWaiterId: "w1",
    });
    expect(out.map((p) => p.tableId)).toEqual(["x9", "x2", "x10"]);
  });

  it("never proposes the waiter leaving, and says when nobody works the section", () => {
    const out = proposeReassignment({
      tables: [table("t1", "1", "A")],
      candidates: [waiter("w1", ["A"], 0), waiter("w2", ["B"], 0)],
      fromWaiterId: "w1",
    });
    expect(out).toEqual([{ tableId: "t1", toWaiterId: null, reason: "no_one_in_section" }]);
  });

  it("offers a table with no section to the lightest waiter on the list", () => {
    const out = proposeReassignment({
      tables: [table("t1", "1", null)],
      candidates: [waiter("w2", ["A"], 2), waiter("w3", ["B"], 1)],
      fromWaiterId: "w1",
    });
    expect(out).toEqual([{ tableId: "t1", toWaiterId: "w3", reason: "lightest_on_shift" }]);
  });

  it("is deterministic: input order does not change the proposal, and inputs are not mutated", () => {
    const tables = [table("t2", "2", "A"), table("t1", "1", "A"), table("t3", "3", "A", true)];
    const candidates = [waiter("w2", ["A"], 0), waiter("w3", ["A"], 0), waiter("w4", ["A"], 1)];
    const a = proposeReassignment({ tables, candidates, fromWaiterId: "w1" });
    const b = proposeReassignment({
      tables: [...tables].reverse(),
      candidates: [...candidates].reverse(),
      fromWaiterId: "w1",
    });
    expect(b).toEqual(a);
    expect(a.map((p) => [p.tableId, p.toWaiterId])).toEqual([
      ["t3", "w2"],
      ["t1", "w3"],
      ["t2", "w2"],
    ]);
    expect(tables.map((t) => t.tableId)).toEqual(["t2", "t1", "t3"]);
    expect(candidates.map((c) => c.load)).toEqual([0, 0, 1]);
  });
});

// ---------------------------------------------------------------------------
// 5. Review fixes (PR2a review, 2026-10-31)
// ---------------------------------------------------------------------------

describe("the seat time is an anchor (PR3 stores it only as seated_at)", () => {
  it("a party seated, never visited and gone after 90m scores 0 with no events at all", () => {
    const { byWaiter, byTable, seatingsWithoutFacts } = responseSamples([], {
      seatings: [facts({ leftAt: at(90) })],
      warnAfterMin: WARN,
      now: T0 + 120 * MIN,
    });
    expect(byWaiter.get("W")).toEqual([90]);
    expect(byTable.get("t1")).toEqual([90]);
    expect(waiterPerformanceScore(byWaiter.get("W") ?? [], WARN)).toBe(0);
    expect(seatingsWithoutFacts).toEqual([]);
  });

  it("a manager seats (seated_by), the waiter visits: the greeting gap is the caretaker's", () => {
    const events = [ev("check_in", "W", 20), ev("check_in", "W", 26)];
    const { byWaiter } = responseSamples(events, {
      seatings: [facts({ seatedBy: "M", caretakerAtSeatId: "W", leftAt: at(30) })],
      warnAfterMin: WARN,
      now: T0 + 60 * MIN,
    });
    expect(byWaiter.get("W")).toEqual([20, 6]);
    expect(byWaiter.has("M")).toBe(false);
  });

  it("an anchor and a visit at the same millisecond give the same samples in either order", () => {
    const opts = { seatings: [facts({ leftAt: at(12) })], warnAfterMin: WARN, now: T0 + 60 * MIN };
    const seatedFirst = [ev("seated", "W", 0), ev("check_in", "W", 0), ev("check_in", "W", 5)];
    const visitFirst = [ev("check_in", "W", 0), ev("seated", "W", 0), ev("check_in", "W", 5)];
    expect(responseSamples(seatedFirst, opts).byWaiter.get("W")).toEqual([0, 5]);
    expect(responseSamples(visitFirst, opts).byWaiter.get("W")).toEqual([0, 5]);
  });

  it("the made seated anchor sorts before a visit at the seat millisecond", () => {
    const { byWaiter } = responseSamples([ev("check_in", "W", 0), ev("check_in", "W", 5)], {
      seatings: [facts({ leftAt: at(12) })],
      warnAfterMin: WARN,
      now: T0 + 60 * MIN,
    });
    expect(byWaiter.get("W")).toEqual([0, 5]);
  });

  it("two waiters' visits at one millisecond credit the same gaps in either order", () => {
    // Sorted A before B: the greeting gap is the caretaker's, A -> B is A's.
    const opts = { seatings: [facts({ leftAt: at(8) })], warnAfterMin: WARN, now: T0 + 60 * MIN };
    const ab = [ev("check_in", "A", 5), ev("check_in", "B", 5)];
    const want = [["W", [5]], ["A", [0]]];
    expect([...responseSamples(ab, opts).byWaiter]).toEqual(want);
    expect([...responseSamples([...ab].reverse(), opts).byWaiter]).toEqual(want);
    // With a caretaker, a visit with no actor credits the same gaps in either
    // order: the greeting gap is W's and the 0-minute gap is A's whichever of
    // the two comes first. So this does not show where a null actor sorts;
    // the next test, with no caretaker, does.
    const anon = [ev("check_in", null, 5), ev("check_in", "A", 5)];
    const anonWant = [["W", [5]], ["A", [0]]];
    expect([...responseSamples(anon, opts).byWaiter]).toEqual(anonWant);
    expect([...responseSamples([...anon].reverse(), opts).byWaiter]).toEqual(anonWant);
  });

  it("with no caretaker, a visit with no actor sorts first at its millisecond in all six input orders", () => {
    // No caretaker, so every gap goes by the handoff rule and the order of
    // the three visits decides who is credited. Sorted null, A, B: the
    // greeting gap is filed for the table and credited to no waiter, and
    // null -> A and A -> B are A's. Every other order of the three credits a
    // gap to B, so it fails here.
    const opts = {
      seatings: [facts({ seatedBy: null, caretakerAtSeatId: null, leftAt: at(8) })],
      warnAfterMin: WARN,
      now: T0 + 60 * MIN,
    };
    const visits = [ev("check_in", "B", 5), ev("check_in", null, 5), ev("check_in", "A", 5)];
    const orders = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    for (const order of orders) {
      const { byWaiter, byTable } = responseSamples(
        order.map((i) => visits[i]),
        opts,
      );
      expect([...byWaiter]).toEqual([["A", [0, 0]]]);
      expect([...byTable]).toEqual([["t1", [5, 0, 0]]]);
    }
  });

  it("one waiter's visits to two tables at one millisecond file the same gaps in either order", () => {
    const opts = { seatings: [facts({ leftAt: at(8) })], warnAfterMin: WARN, now: T0 + 60 * MIN };
    const pair = [ev("check_in", "W", 5, { tableId: "t1" }), ev("check_in", "W", 5, { tableId: "t2" })];
    const want = [["t1", [5]], ["t2", [0]]];
    expect([...responseSamples(pair, opts).byTable]).toEqual(want);
    expect([...responseSamples([...pair].reverse(), opts).byTable]).toEqual(want);
  });

  it("an unreadable seated row does not hide the seat time", () => {
    const events = [ev("seated", "W", 0, { createdAt: "not a time" }), ev("check_in", "W", 20)];
    const { byWaiter } = responseSamples(events, {
      seatings: [facts({ leftAt: at(25) })],
      warnAfterMin: WARN,
      now: T0 + 60 * MIN,
    });
    expect(byWaiter.get("W")).toEqual([20]);
  });

  it("a visit whose time cannot be read is left out, and the gaps around it still count", () => {
    const events = [ev("seated", "A", 0), ev("check_in", "A", 0, { createdAt: "not a time" }), ev("check_in", "A", 10)];
    const { byWaiter } = responseSamples(events, { seatings: [], warnAfterMin: WARN, now: T0 + 60 * MIN });
    expect(byWaiter.get("A")).toEqual([10]);
  });

  it("lists a seating whose seat time is unreadable instead of reading it as on time", () => {
    const { byWaiter, seatingsWithoutAnchor } = responseSamples([], {
      seatings: [facts({ seatedAt: "not a time", leftAt: at(90) })],
      warnAfterMin: WARN,
      now: T0 + 120 * MIN,
    });
    expect(byWaiter.size).toBe(0);
    expect(seatingsWithoutAnchor).toEqual(["s1"]);
  });
});

describe("the Food-up brief measures an unvisited party from its seat time", () => {
  const NOW = Date.parse("2026-08-24T20:00:00.000Z");
  const minsAgo = (m: number) => new Date(NOW - m * MIN).toISOString();
  const base = (over: Partial<MealBriefInput> = {}): MealBriefInput => ({
    tableLabel: "12",
    course: "mains",
    seats: 4,
    partySize: 3,
    seatedAt: minsAgo(4),
    lastCheckInAt: null,
    checkInCount: 0,
    warnAfterMin: WARN,
    lateAfterMin: LATE,
    now: NOW,
    ...over,
  });

  it("is on time when seated inside the warn minutes, and idle only with no seating", () => {
    expect(buildMealBrief(base()).status).toBe("fresh");
    expect(buildMealBrief(base({ seatedAt: minsAgo(12) })).status).toBe("warn");
    expect(buildMealBrief(base({ seatedAt: null })).status).toBe("idle");
  });

  it("an unreadable visit time falls back to the seat time and never prints NaN", () => {
    const b = buildMealBrief(base({ seatedAt: minsAgo(38), lastCheckInAt: "not a time" }));
    expect(b.status).toBe("late");
    expect(b.minsSinceCheckIn).toBeNull();
    expect(b.body).not.toMatch(/NaN/);
  });

  it("says a visit's time is unknown, not that there was no visit", () => {
    const b = buildMealBrief(base({ seatedAt: minsAgo(38), lastCheckInAt: "not a time", checkInCount: 3 }));
    expect(b.insights).toEqual(["Party of 3 · 4-top", "Seated 38m ago", "Last visit time unknown", "3 check-ins this party"]);
    const counted = buildMealBrief(base({ seatedAt: minsAgo(38), lastCheckInAt: null, checkInCount: 3 }));
    expect(counted.insights).toContain("Last visit time unknown");
    expect(counted.insights).not.toContain("No visit logged yet this party");
  });
});

describe("an unparseable time is no time, and is never read as on time or Empty", () => {
  it("minutesSince gives null, not NaN, and durationText prints a dash", () => {
    expect(minutesSince("not a time", T0)).toBeNull();
    expect(durationText(NaN)).toBe("—");
    expect(durationText(Infinity)).toBe("—");
  });

  it("freshnessOf reads null as no open seating; seatingFreshness reads an unknown gap as late", () => {
    expect(freshnessOf(null, WARN, LATE)).toBe("idle");
    expect(seatingFreshness({ seatedAt: null, lastVisitAt: null }, WARN, LATE, T0)).toBe("idle");
    expect(seatingFreshness({ seatedAt: "not a time", lastVisitAt: null }, WARN, LATE, T0)).toBe("late");
    expect(seatingFreshness({ seatedAt: at(0), lastVisitAt: null }, WARN, LATE, T0 + 4 * MIN)).toBe("fresh");
    expect(seatingFreshness({ seatedAt: at(0), lastVisitAt: null }, WARN, LATE, T0 + 20 * MIN)).toBe("late");
    expect(seatingFreshness({ seatedAt: at(0), lastVisitAt: at(18) }, WARN, LATE, T0 + 20 * MIN)).toBe("fresh");
    expect(seatingFreshness({ seatedAt: at(0), lastVisitAt: "not a time" }, WARN, LATE, T0 + 20 * MIN)).toBe("late");
  });

  it("a Food-up brief with an unreadable seat time is overdue, not Empty", () => {
    const b = buildMealBrief({
      tableLabel: "12",
      course: "mains",
      seats: 4,
      partySize: 3,
      seatedAt: "not a time",
      lastCheckInAt: null,
      checkInCount: 0,
      warnAfterMin: WARN,
      lateAfterMin: LATE,
      now: T0,
    });
    expect(b.status).toBe("late");
    expect(b.priority).toBe("high");
    expect(b.insights).toEqual(["Party of 3 · 4-top", "Seat time unknown", "No visit logged yet this party"]);
  });

  it("refuses a window end or warn minutes that are not numbers", () => {
    const opts = { seatings: [facts()], warnAfterMin: WARN, now: T0 + 60 * MIN };
    expect(() => responseSamples([], { ...opts, now: NaN })).toThrow(RangeError);
    expect(() => responseSamples([], { ...opts, now: Infinity })).toThrow(RangeError);
    expect(() => responseSamples([], { ...opts, warnAfterMin: NaN })).toThrow(RangeError);
  });

  it("an unreadable Paid is absent: the clock stops at leave", () => {
    const events = [ev("seated", "W", 0), ev("check_in", "W", 5)];
    const { byWaiter } = responseSamples(events, {
      seatings: [facts({ paidAt: "not a time", leftAt: at(30) })],
      warnAfterMin: WARN,
      now: T0 + 60 * MIN,
    });
    expect(byWaiter.get("W")).toEqual([5, 25]);
  });
});

/**
 * Every gap and house-minute argument of every guarded function gets all
 * three values (the severity cap is not a house minute and is not guarded).
 * For some pairs the unguarded formula already reads late (a +Infinity gap
 * scores 0), so those assertions pin the outcome, not the guard; the rest
 * fail when the guard for that argument is narrowed to skip that value.
 */
const NON_FINITE: ReadonlyArray<readonly [string, number]> = [
  ["NaN", NaN],
  ["Infinity", Infinity],
  ["-Infinity", -Infinity],
];

describe("a gap or house minute that is not a finite number reads late (executor's call)", () => {
  describe.each(NON_FINITE)("%s", (_label, x) => {
    it("visitScore gives 0, not full marks, and the waiter score follows", () => {
      expect(visitScore(x, WARN)).toBe(0);
      expect(visitScore(5, x)).toBe(0);
      expect(waiterPerformanceScore([5, x], WARN)).toBe(50);
      expect(waiterPerformanceScore([5, 5], x)).toBe(0);
    });

    it("latenessSeverity gives the cap, not 0", () => {
      expect(latenessSeverity(x, WARN)).toBe(SEVERITY_CAP);
      expect(latenessSeverity(5, x)).toBe(SEVERITY_CAP);
      expect(latenessSeverity(x, WARN, 7)).toBe(7);
      expect(latenessSeverity(5, x, 7)).toBe(7);
    });

    it("the report's on-time share counts none of them on time", () => {
      expect(onTimePct([5, x], WARN)).toBe(50);
      expect(onTimePct([1, 5], x)).toBe(0);
    });

    it("the overdue count counts every one of them", () => {
      expect(overdueGapCount([5, x], LATE)).toBe(1);
      expect(overdueGapCount([5, 20], x)).toBe(2);
    });

    it("freshnessOf reads late, not fresh; null is still no open seating", () => {
      expect(freshnessOf(x, WARN, LATE)).toBe("late");
      expect(freshnessOf(5, x, LATE)).toBe("late");
      expect(freshnessOf(5, WARN, x)).toBe("late");
      expect(freshnessOf(null, x, x)).toBe("idle");
      expect(seatingFreshness({ seatedAt: at(0), lastVisitAt: null }, x, LATE, T0 + 4 * MIN)).toBe("late");
      expect(seatingFreshness({ seatedAt: at(0), lastVisitAt: null }, WARN, x, T0 + 4 * MIN)).toBe("late");
    });
  });

  it("the guards leave finite values alone", () => {
    expect(visitScore(5, WARN)).toBe(100);
    expect(waiterPerformanceScore([5, 5], WARN)).toBe(100);
    expect(latenessSeverity(5, WARN)).toBe(0);
    expect(onTimePct([5, 5], WARN)).toBe(100);
    expect(overdueGapCount([5, 20], LATE)).toBe(1);
    expect(freshnessOf(5, WARN, LATE)).toBe("fresh");
  });
});

describe("now is the end of the window", () => {
  it("a leave or visit after now is not seen, and the open gap stops at now", () => {
    const events = [ev("seated", "W", 0), ev("check_in", "W", 5), ev("check_in", "W", 70)];
    const { byWaiter } = responseSamples(events, {
      seatings: [facts({ leftAt: at(300) })],
      warnAfterMin: WARN,
      now: T0 + 60 * MIN,
    });
    expect(byWaiter.get("W")).toEqual([5, 55]);
  });

  it("a Paid after now is not seen, so the clock stops at a leave before now", () => {
    const events = [ev("seated", "W", 0), ev("check_in", "W", 5)];
    const { byWaiter } = responseSamples(events, {
      seatings: [facts({ paidAt: at(300), leftAt: at(30) })],
      warnAfterMin: WARN,
      now: T0 + 60 * MIN,
    });
    expect(byWaiter.get("W")).toEqual([5, 25]);
  });

  it("a visit after now is not seen on a seating without facts either", () => {
    const events = [ev("seated", "A", 0), ev("check_in", "A", 5), ev("check_in", "A", 90)];
    const { byWaiter, seatingsWithoutFacts } = responseSamples(events, {
      seatings: [],
      warnAfterMin: WARN,
      now: T0 + 60 * MIN,
    });
    expect(byWaiter.get("A")).toEqual([5]);
    expect(seatingsWithoutFacts).toEqual(["s1"]);
  });
});

describe("a hidden-table flag cannot be forgotten", () => {
  it("is required by the type, and an omitted flag leaves the per-table figures", () => {
    // @ts-expect-error tableHidden is required (ADR 0303 :60, ADR 0346 D5).
    const missing: SeatingFacts = {
      seatingId: "s1",
      tableId: "t1",
      seatedAt: at(0),
      seatedBy: "W",
      caretakerAtSeatId: "W",
      paidAt: null,
      leftAt: at(12),
    };
    const { byTable, byWaiter } = responseSamples([ev("check_in", "W", 8)], {
      seatings: [missing],
      warnAfterMin: WARN,
      now: T0 + 60 * MIN,
    });
    expect(byTable.has("t1")).toBe(false);
    expect(byWaiter.get("W")).toEqual([8]);
  });
});

describe("coverage counts time covered twice once", () => {
  it("two identical 40-of-100-minute intervals are 40 minutes, not covered", () => {
    const seated = at(0);
    const left = at(100);
    const iv: AssignmentInterval = { tableId: "t1", startAt: at(0), endAt: at(40) };
    expect(assignmentOverlapMs(seated, left, [iv, { ...iv }], "t1", T0 + 100 * MIN)).toBe(40 * MIN);
    expect(seatingCoveredByWaiter(seated, left, "t1", [iv, { ...iv }], T0 + 100 * MIN)).toBe(false);
  });

  it("an interval reaching past both ends of the window counts only the window", () => {
    const intervals: AssignmentInterval[] = [
      { tableId: "t1", startAt: at(-50), endAt: at(150) },
      { tableId: "t1", startAt: at(20), endAt: at(200) },
    ];
    expect(assignmentOverlapMs(at(0), at(100), intervals, "t1", T0 + 300 * MIN)).toBe(100 * MIN);
  });

  it("overlapping intervals merge and disjoint ones add", () => {
    const intervals: AssignmentInterval[] = [
      { tableId: "t1", startAt: at(0), endAt: at(30) },
      { tableId: "t1", startAt: at(20), endAt: at(50) },
      { tableId: "t1", startAt: at(70), endAt: null },
    ];
    expect(assignmentOverlapMs(at(0), at(100), intervals, "t1", T0 + 100 * MIN)).toBe(80 * MIN);
  });
});

describe("Food-up text is cut on code points and cleaned", () => {
  const NOW = Date.parse("2026-08-24T20:00:00.000Z");
  const minsAgo = (m: number) => new Date(NOW - m * MIN).toISOString();
  const base = (over: Partial<MealBriefInput> = {}): MealBriefInput => ({
    tableLabel: "12",
    course: "mains",
    seats: 4,
    partySize: 3,
    seatedAt: minsAgo(38),
    lastCheckInAt: minsAgo(4),
    checkInCount: 2,
    warnAfterMin: WARN,
    lateAfterMin: LATE,
    now: NOW,
    ...over,
  });

  it("a note cut at an emoji drops it whole", () => {
    const out = sanitizeMealNote(`${"a".repeat(MEAL_NOTE_MAX - 2)}😀😀`);
    expect(wellFormed(out)).toBe(true);
    expect(out.length).toBeLessThanOrEqual(MEAL_NOTE_MAX);
    expect(out.endsWith("…")).toBe(true);
  });

  it("the body cut at an emoji drops it whole", () => {
    const b = buildMealBrief(base({ note: "x".repeat(107), groupLabel: "😀".repeat(16) }));
    expect(wellFormed(b.body)).toBe(true);
    expect(b.body.length).toBeLessThanOrEqual(MEAL_BODY_MAX);
  });

  it("drops bidi and zero-width characters from notes", () => {
    expect(sanitizeMealNote("Nut\u202Eallergy\u200B seat\u2066 3\u2069")).toBe("Nutallergy seat 3");
  });

  it("turns C1 controls into spaces", () => {
    expect(sanitizeMealNote("Nut\u0085allergy\u009B3")).toBe("Nut allergy 3");
  });

  it("drops every format character and default ignorable, tag characters included", () => {
    expect(sanitizeMealNote("a\u{E0041}\u{E0042}b\uFFF9c\u0600d\u034Fe\u3164f\u00ADg\uFE00h")).toBe("abcdefgh");
  });

  it("keeps ZWJ and the emoji presentation selector", () => {
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u2764\uFE0F";
    expect(sanitizeMealNote(family)).toBe(family);
  });

  it("replaces a lone surrogate with U+FFFD", () => {
    expect(sanitizeMealNote("a\uD800b\uDC00c")).toBe("a\uFFFDb\uFFFDc");
  });

  it("cleans and caps the labels in the title, headline and insights", () => {
    const b = buildMealBrief(base({ tableLabel: "12\u202E\n", groupLabel: `${"G".repeat(60)}\u200B` }));
    expect(b.title).toBe(`Food up · Table ${"G".repeat(MEAL_LABEL_MAX - 1)}…`);
    // The title is never cut: the longest label keeps it inside the budget.
    expect(b.title.length).toBeLessThanOrEqual(MEAL_TITLE_MAX);
    const wide = buildMealBrief(base({ tableLabel: "😀".repeat(40) }));
    expect(wellFormed(wide.title)).toBe(true);
    expect(wide.title.length).toBeLessThanOrEqual(MEAL_TITLE_MAX);
    expect(b.headline).not.toMatch(/[\u200B\u202E\n]/);
    expect(buildMealBrief(base({ tableLabel: "12\u202E\n" })).title).toBe("Food up · Table 12");
  });
});

describe("a waiter listed twice is one candidate", () => {
  it("works every section their rows name, whatever the order", () => {
    const tables: ReassignTable[] = [{ tableId: "t1", label: "1", sectionId: "B", seated: true }];
    const rows: ReassignCandidate[] = [
      { waiterId: "w2", sectionIds: ["A"], load: 0 },
      { waiterId: "w2", sectionIds: ["B"], load: 0 },
    ];
    const want = [{ tableId: "t1", toWaiterId: "w2", reason: "lightest_in_section" }];
    expect(proposeReassignment({ tables, candidates: rows, fromWaiterId: "w1" })).toEqual(want);
    expect(proposeReassignment({ tables, candidates: [...rows].reverse(), fromWaiterId: "w1" })).toEqual(want);
  });

  it("carries the largest load listed, so row order cannot change who is lightest", () => {
    const tables: ReassignTable[] = [{ tableId: "t1", label: "1", sectionId: "A", seated: true }];
    const rows: ReassignCandidate[] = [
      { waiterId: "w2", sectionIds: ["A"], load: 0 },
      { waiterId: "w2", sectionIds: ["B"], load: 5 },
      { waiterId: "w3", sectionIds: ["A"], load: 2 },
    ];
    const a = proposeReassignment({ tables, candidates: rows, fromWaiterId: "w1" });
    const b = proposeReassignment({ tables, candidates: [...rows].reverse(), fromWaiterId: "w1" });
    expect(a).toEqual(b);
    expect(a[0].toWaiterId).toBe("w3");
  });
});
