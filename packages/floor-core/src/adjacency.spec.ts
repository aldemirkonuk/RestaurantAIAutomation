/**
 * @wineops/floor-core — adjacency: which tables touch, the orientation a
 * united table is given, and the pairs a fuse joins.
 *
 * The checker has no tests for these modules, so "kept" cases pin the
 * checker's behaviour as read from `lib/*.ts` at `5958689`. Each
 * "correction" case names the ruling that changed the behaviour, or says
 * "executor's choice" where the rule is the executor's and no ADR states
 * it. The kept cases and the first 10 corrections, as 458c4deb9 wrote them,
 * were run against the checker's own files. The cases added or changed
 * after the PR2b review were proven by mutating this package, and were not
 * re-run against the checker.
 *
 * Split out of `floor-geometry.spec.ts` by module so each PR stays under
 * the CI audit gate's diff limit; every test moved unchanged, under the
 * name of the block it came from. Tests that need floor-merge stay in
 * `floor-geometry.spec.ts`.
 */
import {
  adjacencyFusePairs,
  areAdjacent,
  inferMergeOrientation,
  nextMergeOrientation,
} from "./index";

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

describe("corrections", () => {
  it("ADR 0347 D5, executor's choice: an unplaced table is next to nothing", () => {
    expect(areAdjacent(at("t", null, null), at("u", 5, 5))).toBe(false);
  });

  it("ADR 0347 D5, executor's choice: no orientation is inferred for an unplaced member", () => {
    expect(inferMergeOrientation({ posX: null, posY: null }, { posX: 10, posY: 0 })).toBeNull();
  });
});

describe("corrections from the PR2b review", () => {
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
});
