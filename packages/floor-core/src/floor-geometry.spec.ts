/**
 * The floor's geometry: adjacency, merge drawing, heat and the collapsed
 * floor. Imports the real package code (plan `08-softwares/floor-checker.md`
 * §2 PR2).
 *
 * The checker has no tests for these modules, so "kept" cases pin the
 * checker's behaviour as read from `lib/*.ts` at `5958689`. Each
 * "correction" case names the ruling that changed the behaviour, or says
 * "executor's choice" where the rule is the executor's and no ADR states
 * it. The kept cases and the first 10 corrections, as 458c4deb9 wrote them,
 * were run against the checker's own files. The cases added or changed
 * after the PR2b review were proven by mutating this package, and were not
 * re-run against the checker.
 */
import {
  adjacencyFusePairs,
  areAdjacent,
  collapseFloorEntities,
  eligibleMergeNeighbors,
  fuseAdjacentEntities,
  freshnessOf,
  fuseLabel,
  heatStyleFor,
  inferMergeOrientation,
  managerMergePartners,
  mergeActionBlockReason,
  mergeActionInfo,
  mergeHeatLayout,
  mergeNodeSize,
  mergeThreeScale,
  midpoint,
  minutesSince,
  nextMergeOrientation,
  orientationLabel,
  seatingFreshness,
  type CollapseTable,
  type MergeGroup,
} from "./index";

const T0 = Date.parse("2026-07-22T12:00:00Z");
/** The time `m` minutes before T0. */
const ago = (m: number) => new Date(T0 - m * 60_000).toISOString();
const OPTS = { warnAfterMin: 10, lateAfterMin: 15, now: T0 };

function table(id: string, over: Partial<CollapseTable> = {}): CollapseTable {
  return {
    id,
    label: id,
    seats: 4,
    shape: "round",
    posX: 10,
    posY: 10,
    hidden: false,
    sectionId: "A",
    sectionName: "Patio",
    seatingId: null,
    partySize: null,
    seatedAt: null,
    lastCheckInAt: null,
    waiterId: null,
    waiterName: null,
    waiterColor: null,
    assignmentSource: null,
    mergeId: null,
    mergeGroupLabel: null,
    avgResponseMin: null,
    sinceMin: null,
    status: "idle",
    checkInCount: 0,
    ...over,
  };
}

function merge(over: Partial<MergeGroup> = {}): MergeGroup {
  return {
    id: "m1",
    tableIds: ["1", "2"],
    groupLabel: "1+2",
    joinedEmptyTableIds: [],
    waiterId: "W",
    waiterName: "Wanda",
    waiterColor: "#335",
    seatedAt: ago(30),
    lastCheckInAt: ago(5),
    partySize: 6,
    sectionId: "A",
    mergeOrientation: "horizontal",
    checkInCount: 3,
    ...over,
  };
}

const at = (id: string, posX: number | null, posY: number | null, sectionId: string | null = "A") => ({
  id,
  posX,
  posY,
  sectionId,
});

describe("kept: adjacency", () => {
  it("same section within 16 units on both axes is adjacent, cardinal or diagonal", () => {
    expect(areAdjacent(at("a", 10, 10), at("b", 26, 10))).toBe(true);
    expect(areAdjacent(at("a", 10, 10), at("b", 26, 26))).toBe(true);
    expect(areAdjacent(at("a", 10, 10), at("b", 27, 10))).toBe(false);
  });

  it("another section, no section, the same spot or the same id is not adjacent", () => {
    expect(areAdjacent(at("a", 10, 10), at("b", 20, 10, "B"))).toBe(false);
    expect(areAdjacent(at("a", 10, 10, null), at("b", 20, 10, null))).toBe(false);
    expect(areAdjacent(at("a", 10, 10), at("b", 10, 10))).toBe(false);
    expect(areAdjacent(at("a", 10, 10), at("a", 20, 10))).toBe(false);
  });

  it("infers the united table's orientation from the dominant axis", () => {
    expect(inferMergeOrientation({ posX: 0, posY: 0 }, { posX: 10, posY: 0 })).toBe("horizontal");
    expect(inferMergeOrientation({ posX: 0, posY: 0 }, { posX: 0, posY: 10 })).toBe("vertical");
    expect(inferMergeOrientation({ posX: 0, posY: 0 }, { posX: 10, posY: 10 })).toBe("diagonal");
    expect(inferMergeOrientation({ posX: 0, posY: 0 }, { posX: 9, posY: 9 })).toBe("horizontal");
    expect(inferMergeOrientation({ posX: 5, posY: 5 }, { posX: 5, posY: 5 })).toBe("horizontal");
  });

  it("the rotate control cycles horizontal, vertical, diagonal", () => {
    expect(nextMergeOrientation(null)).toBe("horizontal");
    expect(nextMergeOrientation("horizontal")).toBe("vertical");
    expect(nextMergeOrientation("vertical")).toBe("diagonal");
    expect(nextMergeOrientation("diagonal")).toBe("horizontal");
  });

  it("fuses the tightest pair first, each table once, never a merged one", () => {
    const pairs = adjacencyFusePairs([
      { ...at("A", 10, 10), mergeId: null },
      { ...at("B", 20, 10), mergeId: null },
      { ...at("C", 26, 10), mergeId: null },
      { ...at("D", 40, 10), mergeId: "m" },
    ]);
    expect(pairs.map(([a, b]) => [a.id, b.id])).toEqual([["B", "C"]]);
  });
});

describe("kept: merge drawing", () => {
  it("sizes a node from its members' span and its orientation", () => {
    expect(mergeNodeSize([{ posX: 10, posY: 10 }])).toEqual({
      minWidth: "5.5rem",
      minHeight: "3.25rem",
    });
    expect(
      mergeNodeSize([
        { posX: 10, posY: 10 },
        { posX: 30, posY: 10 },
      ]),
    ).toEqual({ minWidth: "146px", minHeight: "52px" });
    expect(
      mergeNodeSize(
        [
          { posX: 10, posY: 10 },
          { posX: 14, posY: 12 },
        ],
        "vertical",
      ),
    ).toEqual({ minWidth: "88px", minHeight: "103px" });
    expect(mergeNodeSize([{ posX: 10, posY: 10 }], "diagonal")).toEqual({
      minWidth: "110px",
      minHeight: "94px",
    });
  });

  it("heat tile, 3D scale and label follow the orientation, horizontal by default", () => {
    expect(mergeHeatLayout("vertical")).toEqual({ colSpan: 1, aspectRatio: "1 / 2" });
    expect(mergeHeatLayout("diagonal")).toEqual({ colSpan: 2, aspectRatio: "5 / 4" });
    expect(mergeHeatLayout(null)).toEqual({ colSpan: 2, aspectRatio: "2 / 1" });
    expect(mergeThreeScale("vertical")).toEqual({ x: 1.05, y: 1, z: 1.75 });
    expect(mergeThreeScale("diagonal")).toEqual({ x: 1.45, y: 1, z: 1.45 });
    expect(mergeThreeScale(undefined)).toEqual({ x: 1.75, y: 1, z: 1.05 });
    expect(orientationLabel("vertical")).toBe("Vertical");
    expect(orientationLabel("diagonal")).toBe("Diagonal");
    expect(orientationLabel(null)).toBe("Horizontal");
  });
});

describe("kept: heat", () => {
  const mixOf = (token: string, pct: number, into = "var(--color-surface)") =>
    `color-mix(in srgb, var(--color-${token}) ${pct}%, ${into})`;

  it("an empty table stays flat, whatever its minutes", () => {
    for (const style of [heatStyleFor("idle", 40, 10, 15), heatStyleFor("idle", null, 10, 15)]) {
      expect(style).toEqual({
        fill: "var(--color-idle-soft)",
        edge: "var(--color-border)",
        ink: "var(--color-muted)",
        glow: "none",
      });
    }
  });

  it("fresh deepens from 20% to 42% across the warn minutes", () => {
    expect(heatStyleFor("fresh", 0, 10, 15).fill).toBe(mixOf("fresh", 20));
    expect(heatStyleFor("fresh", 0, 10, 15).edge).toBe(mixOf("fresh", 34));
    expect(heatStyleFor("fresh", 10, 10, 15).fill).toBe(mixOf("fresh", 42));
    // A zero-width ramp reads as full.
    expect(heatStyleFor("fresh", 0, 0, 15).fill).toBe(mixOf("fresh", 42));
  });

  it("warn warms from 46% to 68% between warn and late", () => {
    expect(heatStyleFor("warn", 10, 10, 15).fill).toBe(mixOf("warn", 46));
    expect(heatStyleFor("warn", 12, 10, 15).fill).toBe(mixOf("warn", 55));
    expect(heatStyleFor("warn", 15, 10, 15).fill).toBe(mixOf("warn", 68));
  });

  it("late runs from 72% to 92% up to twice the late minutes, and glows", () => {
    expect(heatStyleFor("late", 15, 10, 15).fill).toBe(mixOf("late", 72));
    expect(heatStyleFor("late", 30, 10, 15)).toEqual({
      fill: mixOf("late", 92),
      edge: mixOf("late", 100),
      ink: "var(--color-primary-fg)",
      glow: `0 4px 14px ${mixOf("late", 40, "transparent")}`,
    });
  });
});

describe("kept: the collapsed floor", () => {
  it("centres placed members and sorts fuse labels by number", () => {
    expect(
      midpoint([
        { posX: 10, posY: 10 },
        { posX: 20, posY: 30 },
      ]),
    ).toEqual({ posX: 15, posY: 20 });
    expect(fuseLabel(["10", "2", "1"])).toBe("1·2·10");
  });

  it("a waiter merges only a seated, unmerged neighbour, nearest first", () => {
    const t = table("T", { posX: 10, posY: 10, seatingId: "s" });
    const n1 = table("N1", { posX: 20, posY: 10 });
    const n2 = table("N2", { posX: 14, posY: 10 });
    const merged = table("N3", { posX: 12, posY: 10, mergeId: "m" });
    const far = table("N4", { posX: 40, posY: 10 });
    const elsewhere = table("N5", { posX: 20, posY: 20, sectionId: "B" });
    const all = [t, n1, n2, merged, far, elsewhere];
    expect(eligibleMergeNeighbors(t, all).map((x) => x.id)).toEqual(["N2", "N1"]);
    const empty = table("E", { posX: 10, posY: 10 });
    expect(eligibleMergeNeighbors(empty, [empty, n1])).toEqual([]);
    expect(eligibleMergeNeighbors(merged, all)).toEqual([]);
  });

  it("a manager's partners are the same section, neighbours first, then nearest", () => {
    const t = table("T", { posX: 10, posY: 10 });
    const p1 = table("P1", { posX: 50, posY: 50 });
    const p2 = table("P2", { posX: 22, posY: 10 });
    const p3 = table("P3", { posX: 30, posY: 10 });
    const p4 = table("P4", { posX: 12, posY: 10, sectionId: "B" });
    expect(managerMergePartners(t, [t, p1, p2, p3, p4]).map((x) => x.id)).toEqual([
      "P2",
      "P3",
      "P1",
    ]);
    const loose = table("L", { posX: 10, posY: 10, sectionId: null });
    expect(managerMergePartners(loose, [loose, p1, p2, p3, p4]).map((x) => x.id)).toEqual([
      "P4",
      "P2",
      "P3",
      "P1",
    ]);
  });

  it("only seating blocks a manager merge, and the info line names both tables", () => {
    const a = table("4");
    const b = table("5");
    expect(mergeActionBlockReason(a, b)).toBe("Seat at least one table first");
    expect(mergeActionBlockReason({ ...a, seatingId: "s" }, b)).toBeNull();
    expect(mergeActionInfo(a, b)).toBe("This action will merge 4 and 5 in layout.");
  });

  it("collapses a merge into one entity led by its pre-seated member", () => {
    const one = table("1", { seats: 4, posX: 10, posY: 10, seatingId: "s1", seatedAt: ago(30) });
    const two = table("2", { seats: 2, posX: 20, posY: 10, seatingId: "s2", seatedAt: ago(40) });
    const three = table("3", { seats: 6, posX: 60, posY: 60, status: "warn", sinceMin: 11 });
    const out = collapseFloorEntities(
      [one, two, three],
      [merge({ tableIds: ["2", "1"], joinedEmptyTableIds: ["2"] })],
      OPTS,
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({
      kind: "merge",
      id: "1",
      primaryTableId: "1",
      label: "1+2",
      posX: 15,
      posY: 10,
      seats: 6,
      sinceMin: 5,
      status: "fresh",
      checkInCount: 3,
      mergeId: "m1",
      mergeOrientation: "horizontal",
      memberIds: ["2", "1"],
    });
    expect(out[1]).toMatchObject({
      kind: "table",
      id: "3",
      seats: 6,
      status: "warn",
      sinceMin: 11,
      memberIds: ["3"],
    });
    const quiet = collapseFloorEntities(
      [one, two],
      [merge({ lastCheckInAt: null, seatedAt: null })],
      OPTS,
    );
    expect(quiet[0]).toMatchObject({ sinceMin: null, status: "idle" });
    expect(collapseFloorEntities([one], [merge({ tableIds: ["9"] })], OPTS).map((e) => e.kind)).toEqual([
      "table",
    ]);
  });

  it("fuses adjacent lone tables: seated member leads, worst status shows", () => {
    const five = table("5", {
      seats: 2,
      posX: 10,
      posY: 10,
      seatingId: "s5",
      status: "warn",
      sinceMin: 12,
      checkInCount: 2,
    });
    const four = table("4", { seats: 4, posX: 20, posY: 10, checkInCount: 1 });
    const lone = table("9", { posX: 70, posY: 70 });
    const out = fuseAdjacentEntities(collapseFloorEntities([five, four, lone], [], OPTS));
    expect(out.map((e) => e.kind)).toEqual(["fuse", "table"]);
    // The checker's summed check-in count (3 here) is a correction below.
    expect(out[0]).toMatchObject({
      id: "5",
      label: "4·5",
      posX: 15,
      posY: 10,
      seats: 6,
      status: "warn",
      sinceMin: 12,
      memberIds: ["5", "4"],
    });
  });
});

describe("corrections", () => {
  it("ADR 0347 D4: a merge with a member of unknown seats states no seats, not a partial sum", () => {
    const out = collapseFloorEntities(
      [table("1", { seats: 4 }), table("2", { seats: null, posX: 20 })],
      [merge()],
      OPTS,
    );
    expect(out[0].seats).toBeNull();
  });

  it("ADR 0347 D4: a fuse with a member of unknown seats states no seats", () => {
    const out = fuseAdjacentEntities(
      collapseFloorEntities(
        [table("1", { seats: 4 }), table("2", { seats: null, posX: 20 })],
        [],
        OPTS,
      ),
    );
    expect(out[0]).toMatchObject({ kind: "fuse", seats: null });
  });

  it("ADR 0347 D5, executor's choice: an unplaced table is next to nothing", () => {
    expect(areAdjacent(at("t", null, null), at("u", 5, 5))).toBe(false);
  });

  it("ADR 0347 D5: no position defaults to 50,50", () => {
    expect(midpoint([])).toEqual({ posX: null, posY: null });
  });

  it("ADR 0347 D5, executor's choice: a merge is centred on its placed members only", () => {
    const out = collapseFloorEntities(
      [table("1", { posX: 40, posY: 40 }), table("2", { posX: null, posY: null })],
      [merge()],
      OPTS,
    );
    expect(out[0]).toMatchObject({ posX: 40, posY: 40 });
  });

  it("ADR 0347 D5, executor's choice: an unplaced member neither stretches nor sizes a node", () => {
    expect(
      mergeNodeSize([
        { posX: 10, posY: 10 },
        { posX: null, posY: null },
      ]),
    ).toEqual({ minWidth: "5.5rem", minHeight: "3.25rem" });
  });

  it("ADR 0347 D5, executor's choice: no orientation is inferred for an unplaced member", () => {
    expect(inferMergeOrientation({ posX: null, posY: null }, { posX: 10, posY: 0 })).toBeNull();
  });

  it("ADR 0347 D5, executor's choice: an unplaced partner is listed after every placed one", () => {
    const t = table("T", { posX: 5, posY: 5 });
    const placed = table("P", { posX: 50, posY: 50 });
    const tray = table("Q", { posX: null, posY: null });
    expect(managerMergePartners(t, [t, tray, placed]).map((x) => x.id)).toEqual(["P", "Q"]);
  });

  it("ADR 0347 D8: a hidden table is off the board", () => {
    const out = collapseFloorEntities(
      [table("1"), table("2", { hidden: true, posX: 60 })],
      [],
      OPTS,
    );
    expect(out.map((e) => e.id)).toEqual(["1"]);
  });

  it("ADR 0347 D8, executor's choice: a hidden table is never offered as a merge partner", () => {
    const t = table("T", { posX: 10, posY: 10, seatingId: "s" });
    const hidden = table("H", { posX: 14, posY: 10, hidden: true });
    const shown = table("P", { posX: 20, posY: 10 });
    expect(managerMergePartners(t, [t, hidden, shown]).map((x) => x.id)).toEqual(["P"]);
    expect(eligibleMergeNeighbors(t, [t, hidden, shown]).map((x) => x.id)).toEqual(["P"]);
  });
});

describe("corrections from the PR2b review", () => {
  const mixOf = (token: string, pct: number) =>
    `color-mix(in srgb, var(--color-${token}) ${pct}%, var(--color-surface))`;

  it("ADR 0347 D4, executor's reading: a merge with a hidden member states no seats, not the sum of the rest", () => {
    const out = collapseFloorEntities(
      [table("1", { seats: 4 }), table("2", { seats: 6, posX: 20, hidden: true })],
      [merge()],
      OPTS,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "merge", label: "1+2", seats: null, memberIds: ["1"] });
  });

  it("ADR 0347 D4, executor's reading: a merge with a member missing from the tables states no seats", () => {
    const out = collapseFloorEntities([table("1", { seats: 4 })], [merge()], OPTS);
    expect(out[0]).toMatchObject({ kind: "merge", label: "1+2", seats: null, memberIds: ["1"] });
  });

  it("ADR 0347 D4, executor's reading: a member id given twice counts its seats once", () => {
    const out = collapseFloorEntities(
      [table("1", { seats: 4 }), table("2", { seats: 2, posX: 20 })],
      [merge({ tableIds: ["1", "1", "2"] })],
      OPTS,
    );
    expect(out[0]).toMatchObject({ seats: 6, memberIds: ["1", "2"] });
  });

  it("ADR 0347 D5: a lone unplaced table keeps null coordinates, never 50,50", () => {
    const [lone] = collapseFloorEntities([table("7", { posX: null, posY: null })], [], OPTS);
    expect(lone).toMatchObject({
      kind: "table",
      posX: null,
      posY: null,
      memberPositions: [{ id: "7", posX: null, posY: null }],
    });
  });

  it("PR2a's seatingFreshness: a merge nobody has visited counts from its seat time, not idle", () => {
    const out = collapseFloorEntities(
      [table("1"), table("2", { posX: 20 })],
      [merge({ lastCheckInAt: null, seatedAt: ago(30) })],
      OPTS,
    );
    expect(out[0]).toMatchObject({ sinceMin: 30, status: "late" });
  });

  it("an unreadable last visit falls back to the seat time (warn at 12); with neither time readable the merge is late with null minutes, not idle and not NaN", () => {
    const tables = [table("1"), table("2", { posX: 20 })];
    const unread = collapseFloorEntities(
      tables,
      [merge({ lastCheckInAt: "not a time", seatedAt: "not a time" })],
      OPTS,
    );
    expect(unread[0]).toMatchObject({ sinceMin: null, status: "late" });
    const seatOnly = collapseFloorEntities(
      tables,
      [merge({ lastCheckInAt: "not a time", seatedAt: ago(12) })],
      OPTS,
    );
    expect(seatOnly[0]).toMatchObject({ sinceMin: 12, status: "warn" });
  });

  it("a merge's status equals seatingFreshness of its seat time and last visit in eight cases; freshnessOf on the last visit alone differs in seven, on the fallback minutes in four", () => {
    // The checker gave a merge freshnessOf(minutes since the last check-in),
    // so a merge nobody had visited read idle ("Empty"). freshnessOf on the
    // fallback minutes (last visit, else seat time) still reads idle when no
    // time can be read. Every row but the last differs from at least one of
    // those two; the last, a merge with neither time, is the one idle case.
    const tables = [table("1"), table("2", { posX: 20 })];
    const rows: ReadonlyArray<readonly [string | null, string | null, number, string]> = [
      // seatedAt, lastCheckInAt, now, the status wanted
      [ago(3), null, T0, "fresh"],
      [ago(12), null, T0, "warn"],
      [ago(30), null, T0, "late"],
      ["not a time", null, T0, "late"],
      [null, "not a time", T0, "late"],
      ["not a time", "not a time", T0, "late"],
      [ago(30), ago(5), Number.NaN, "late"],
      [null, null, T0, "idle"],
    ];
    // Per row: [freshnessOf on the last visit alone differs, on the fallback minutes differs].
    const differs: Array<readonly [boolean, boolean]> = [];
    for (const [seatedAt, lastCheckInAt, now, want] of rows) {
      const [m] = collapseFloorEntities(tables, [merge({ seatedAt, lastCheckInAt })], { ...OPTS, now });
      expect([seatedAt, lastCheckInAt, now, m.status]).toEqual([seatedAt, lastCheckInAt, now, want]);
      expect(m.status).toBe(
        seatingFreshness({ seatedAt, lastVisitAt: lastCheckInAt }, OPTS.warnAfterMin, OPTS.lateAfterMin, now),
      );
      const lastVisitAlone = freshnessOf(minutesSince(lastCheckInAt, now), OPTS.warnAfterMin, OPTS.lateAfterMin);
      const fallbackMinutes = freshnessOf(
        minutesSince(lastCheckInAt, now) ?? minutesSince(seatedAt, now),
        OPTS.warnAfterMin,
        OPTS.lateAfterMin,
      );
      differs.push([lastVisitAlone !== want, fallbackMinutes !== want]);
    }
    // The counts the title states, and the comment's "every row but the last".
    expect(rows).toHaveLength(8);
    expect({
      lastVisitAloneDiffers: differs.filter(([a]) => a).length,
      fallbackMinutesDiffers: differs.filter(([, b]) => b).length,
    }).toEqual({ lastVisitAloneDiffers: 7, fallbackMinutesDiffers: 4 });
    expect(differs.map(([a, b]) => a || b)).toEqual([true, true, true, true, true, true, true, false]);
  });

  it("unknown minutes on a seated table draw its status, never flat and never NaN%", () => {
    expect(heatStyleFor("late", null, 10, 15).fill).toBe(mixOf("late", 72));
    expect(heatStyleFor("late", Number.NaN, 10, 15).fill).toBe(mixOf("late", 72));
    expect(heatStyleFor("warn", null, 10, 15).fill).toBe(mixOf("warn", 46));
    expect(heatStyleFor("fresh", Number.NaN, 10, 15).fill).toBe(mixOf("fresh", 20));
    expect(heatStyleFor("late", 30, Number.NaN, Number.NaN).fill).toBe(mixOf("late", 72));
  });

  it("label order is the same on a tr-TR host as on an en-US one", () => {
    const real = String.prototype.localeCompare;
    // Stands in for a tr-TR host: a call that leaves the locale to the host
    // gets "tr", where "Çay" sorts after "Cuma" (en sorts it before).
    const spy = jest.spyOn(String.prototype, "localeCompare").mockImplementation(function (
      this: string,
      that: string,
      locales?: string | string[],
      options?: Intl.CollatorOptions,
    ) {
      return real.call(this, that, locales ?? "tr", options);
    });
    try {
      expect(fuseLabel(["Cuma 1", "Çay 2"])).toBe("Çay 2·Cuma 1");
      const cuma = table("cuma", { label: "Cuma 1", seatedAt: ago(20) });
      const cay = table("cay", { label: "Çay 2", posX: 20, seatedAt: ago(20) });
      const [merged] = collapseFloorEntities(
        [cuma, cay],
        [merge({ tableIds: ["cuma", "cay"], groupLabel: "Cuma 1+Çay 2" })],
        OPTS,
      );
      expect(merged.primaryTableId).toBe("cay");
      const [fused] = fuseAdjacentEntities(
        collapseFloorEntities([{ ...cuma, seatedAt: null }, { ...cay, seatedAt: null }], [], OPTS),
      );
      expect(fused).toMatchObject({ kind: "fuse", label: "Çay 2·Cuma 1", primaryTableId: "cay" });
    } finally {
      spy.mockRestore();
    }
  });

  it("equal fuse gaps pair by member ids, whatever order the rows arrive in", () => {
    const rows = [
      { ...at("A", 10, 10), mergeId: null },
      { ...at("B", 20, 10), mergeId: null },
      { ...at("C", 30, 10), mergeId: null },
    ];
    const orders = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    for (const order of orders) {
      const pairs = adjacencyFusePairs(order.map((i) => rows[i]));
      expect(pairs.map(([a, b]) => [a.id, b.id].sort())).toEqual([["A", "B"]]);
    }
  });

  it("executor's call: a fuse shows the worse member's state with that member's waiter", () => {
    const seat = (id: string, posX: number, who: string, minutes: number, status: "fresh" | "warn" | "late") =>
      table(id, {
        posX,
        seatingId: `s${id}`,
        waiterId: who,
        waiterName: who.toUpperCase(),
        waiterColor: `#${who}`,
        lastCheckInAt: ago(minutes),
        sinceMin: minutes,
        status,
      });
    const [late] = fuseAdjacentEntities(
      collapseFloorEntities([seat("4", 10, "ann", 2, "fresh"), seat("5", 20, "bob", 20, "late")], [], OPTS),
    );
    expect(late).toMatchObject({
      kind: "fuse",
      primaryTableId: "5",
      seatingId: "s5",
      status: "late",
      sinceMin: 20,
      lastCheckInAt: ago(20),
      waiterId: "bob",
      waiterName: "BOB",
      waiterColor: "#bob",
    });
    // Same status: the longer gap is the worse member.
    const [warn] = fuseAdjacentEntities(
      collapseFloorEntities([seat("4", 10, "ann", 11, "warn"), seat("5", 20, "bob", 13, "warn")], [], OPTS),
    );
    expect(warn).toMatchObject({ primaryTableId: "5", sinceMin: 13, lastCheckInAt: ago(13), waiterId: "bob" });
  });

  /**
   * A lone seated table as a caller builds it from its open seating: minutes
   * and status come from PR2a's rule, so a fuse that blends two members
   * shows minutes its own anchors do not give.
   */
  const seatedTable = (
    id: string,
    posX: number,
    who: string,
    seatedMin: number,
    visitMin: number | null,
    checkIns: number,
  ) => {
    const seatedAt = ago(seatedMin);
    const lastCheckInAt = visitMin === null ? null : ago(visitMin);
    return table(id, {
      label: `T${id}`,
      posX,
      shape: `shape-${id}`,
      seatingId: `s${id}`,
      partySize: Number(id) + 1,
      seatedAt,
      lastCheckInAt,
      waiterId: who,
      waiterName: who.toUpperCase(),
      waiterColor: `#${who}`,
      assignmentSource: `source-${who}`,
      avgResponseMin: Number(id) * 1.5,
      checkInCount: checkIns,
      sinceMin: minutesSince(lastCheckInAt, T0) ?? minutesSince(seatedAt, T0),
      status: seatingFreshness({ seatedAt, lastVisitAt: lastCheckInAt }, OPTS.warnAfterMin, OPTS.lateAfterMin, T0),
    });
  };

  /** Every FloorEntity field that describes one member, not the pair. */
  const ONE_MEMBER_FIELDS = [
    "seatingId",
    "partySize",
    "seatedAt",
    "lastCheckInAt",
    "waiterId",
    "waiterName",
    "waiterColor",
    "assignmentSource",
    "avgResponseMin",
    "shape",
    "sinceMin",
    "status",
    "checkInCount",
    "sectionId",
    "sectionName",
  ] as const;

  it("executor's call: a fresh table fused with a late unvisited one is that late table, seat time included", () => {
    // Ann at 4: seated 2 minutes ago, visited 1 minute ago. Bob at 5: seated
    // 30 minutes ago, never visited, so late from his seat time.
    const ann = seatedTable("4", 10, "ann", 2, 1, 2);
    const bob = seatedTable("5", 20, "bob", 30, null, 0);
    expect([ann.status, bob.status]).toEqual(["fresh", "late"]);
    const [fused] = fuseAdjacentEntities(collapseFloorEntities([ann, bob], [], OPTS));
    expect(fused).toMatchObject({
      kind: "fuse",
      id: "5",
      primaryTableId: "5",
      seatingId: "s5",
      seatedAt: ago(30),
      lastCheckInAt: null,
      sinceMin: 30,
      status: "late",
      waiterId: "bob",
      assignmentSource: "source-bob",
      checkInCount: 0,
      seats: 8,
      memberIds: ["4", "5"],
    });
    // Its own anchors give its own minutes and status.
    expect(minutesSince(fused.lastCheckInAt, T0) ?? minutesSince(fused.seatedAt, T0)).toBe(fused.sinceMin);
    expect(
      seatingFreshness(
        { seatedAt: fused.seatedAt, lastVisitAt: fused.lastCheckInAt },
        OPTS.warnAfterMin,
        OPTS.lateAfterMin,
        T0,
      ),
    ).toBe(fused.status);
  });

  it("executor's call: every one-member field of a fuse is the opened member's, never a blend", () => {
    const cases: [CollapseTable, CollapseTable][] = [
      [seatedTable("4", 10, "ann", 2, 1, 2), seatedTable("5", 20, "bob", 30, null, 0)],
      [seatedTable("5", 10, "bob", 30, null, 0), seatedTable("4", 20, "ann", 2, 1, 2)],
      [seatedTable("6", 10, "cem", 40, 12, 3), seatedTable("7", 20, "dua", 13, null, 0)],
      [seatedTable("2", 10, "eda", 9, 3, 1), table("3", { posX: 20, label: "T3", checkInCount: 0 })],
      [table("8", { posX: 10, label: "T8" }), table("9", { posX: 20, label: "T9", shape: "square" })],
    ];
    for (const [a, b] of cases) {
      const [fused] = fuseAdjacentEntities(collapseFloorEntities([a, b], [], OPTS));
      expect(fused.kind).toBe("fuse");
      const opened = [a, b].find((m) => m.id === fused.id)!;
      expect(fused.primaryTableId).toBe(opened.id);
      for (const field of ONE_MEMBER_FIELDS) {
        expect([field, fused[field]]).toEqual([field, opened[field]]);
      }
    }
  });

  it("executor's call: between equal members a seated one opens, then label order, then id order, in any row order", () => {
    // Both read idle with no minutes, so only the seating tells them apart
    // (a caller that broke PR2a's rule; seatingFreshness never gives this).
    const empty = table("8", { label: "T8" });
    const seatedIdle = table("9", { label: "T9", posX: 20, seatingId: "s9" });
    const twinA = table("x", { label: "Bar" });
    const twinB = table("y", { label: "Bar", posX: 20 });
    // Label order disagrees with id order here: "2" before "10", "b" after "a".
    const two = table("b", { label: "2" });
    const ten = table("a", { label: "10", posX: 20 });
    for (const rows of [
      [empty, seatedIdle],
      [seatedIdle, empty],
    ]) {
      expect(fuseAdjacentEntities(collapseFloorEntities(rows, [], OPTS))[0]).toMatchObject({ kind: "fuse", id: "9" });
    }
    for (const rows of [
      [two, ten],
      [ten, two],
    ]) {
      expect(fuseAdjacentEntities(collapseFloorEntities(rows, [], OPTS))[0]).toMatchObject({ kind: "fuse", id: "b" });
    }
    for (const rows of [
      [twinA, twinB],
      [twinB, twinA],
    ]) {
      expect(fuseAdjacentEntities(collapseFloorEntities(rows, [], OPTS))[0]).toMatchObject({ kind: "fuse", id: "x" });
    }
  });
});
