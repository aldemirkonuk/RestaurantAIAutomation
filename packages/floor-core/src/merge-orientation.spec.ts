/**
 * @wineops/floor-core — merge drawing: a united table's node size, heat
 * tile, 3D scale and orientation label.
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
  mergeHeatLayout,
  mergeNodeSize,
  mergeThreeScale,
  orientationLabel,
} from "./index";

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

describe("corrections", () => {
  it("ADR 0347 D5, executor's choice: an unplaced member neither stretches nor sizes a node", () => {
    expect(
      mergeNodeSize([
        { posX: 10, posY: 10 },
        { posX: null, posY: null },
      ]),
    ).toEqual({ minWidth: "5.5rem", minHeight: "3.25rem" });
  });
});
