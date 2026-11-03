/**
 * @wineops/floor-core — coverage attribution (who covered a seating).
 *
 * Every spec here imports the real code. The checker's own scripts copied the
 * logic into the test file (`scripts/test-attribution.mjs:8`), so they could
 * pass while the app drifted; that is not repeated.
 *
 * Split out of `time-logic.spec.ts` by module so each PR stays under the CI
 * audit gate's diff limit; every test moved unchanged. Tests that span
 * modules stay in `time-logic.spec.ts`; shared fixtures live in
 * `test-fixtures.ts`.
 */
import {
  assignmentOverlapMs,
  seatingCoveredByWaiter,
  type AssignmentInterval,
} from "./index";
import { MIN, T0, at } from "./test-fixtures";

// ---------------------------------------------------------------------------
// 1. Parity with the checker's scripts
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// 5. Review fixes (PR2a review, 2026-10-31)
// ---------------------------------------------------------------------------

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
