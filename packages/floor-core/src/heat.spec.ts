/**
 * @wineops/floor-core — heat: how a table's fill, edge, ink and glow follow
 * its status and minutes.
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
  heatStyleFor,
} from "./index";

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

describe("corrections from the PR2b review", () => {
  const mixOf = (token: string, pct: number) =>
    `color-mix(in srgb, var(--color-${token}) ${pct}%, var(--color-surface))`;

  it("unknown minutes on a seated table draw its status, never flat and never NaN%", () => {
    expect(heatStyleFor("late", null, 10, 15).fill).toBe(mixOf("late", 72));
    expect(heatStyleFor("late", Number.NaN, 10, 15).fill).toBe(mixOf("late", 72));
    expect(heatStyleFor("warn", null, 10, 15).fill).toBe(mixOf("warn", 46));
    expect(heatStyleFor("fresh", Number.NaN, 10, 15).fill).toBe(mixOf("fresh", 20));
    expect(heatStyleFor("late", 30, Number.NaN, Number.NaN).fill).toBe(mixOf("late", 72));
  });
});
