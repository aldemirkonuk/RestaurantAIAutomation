/**
 * Smoke: the gateway can import @wineops/floor-core (Floor Checker port,
 * plan `08-softwares/floor-checker.md` §2 PR2).
 *
 * Jest maps the name to the package source (package.json `moduleNameMapper`)
 * and `tsconfig.spec.json` `paths` lets the spec typecheck. Only specs can
 * import it so far: the gateway's Docker build copies apps/api-gateway alone,
 * so production code imports it in the PR that first serves floor data.
 *
 * That PR is PR7 (plan §2, the manager read model). Before any production
 * import, PR7 must change all of these; CI never builds the image, so a miss
 * shows as a failed Railway deploy, not a red check:
 * - `apps/api-gateway/Dockerfile`: copy `packages/floor-core` (manifest at
 *   `:15-16`, source at `:25`) and build it before the gateway (`:26`); the
 *   install filter (`:19`) then pulls it once it is a dependency;
 * - `apps/api-gateway/package.json`: `"@wineops/floor-core": "workspace:*"`
 *   (the package's `main`/`types` point at `./dist`, which needs that build);
 * - `.railway/railway.ts:98` `watchPatterns` and `.github/workflows/deploy.yml`
 *   `--paths` (`:321`, listed at `:286`): add `packages/floor-core`, or a
 *   floor-core-only commit neither triggers nor is watched by a redeploy.
 * Recorded here because this PR's 15-file cap leaves no room for the plan
 * entry; the docs PR owes the same lines on plan §2 PR7.
 */
import {
  buildMealBrief,
  freshnessOf,
  proposeReassignment,
  waiterPerformanceScore,
} from "@wineops/floor-core";

describe("@wineops/floor-core from the gateway", () => {
  it("runs the package source, not a stub", () => {
    expect(waiterPerformanceScore([], 10)).toBeNull();
    expect(waiterPerformanceScore([20], 10)).toBe(50);
    expect(freshnessOf(10, 10, 15)).toBe("fresh");
    expect(
      proposeReassignment({
        tables: [{ tableId: "t1", label: "1", sectionId: "A", seated: true }],
        candidates: [{ waiterId: "w2", sectionIds: ["A"], load: 0 }],
        fromWaiterId: "w1",
      }),
    ).toEqual([
      { tableId: "t1", toWaiterId: "w2", reason: "lightest_in_section" },
    ]);
    const now = Date.parse("2026-08-24T20:00:00.000Z");
    expect(
      buildMealBrief({
        tableLabel: "12",
        course: "mains",
        seats: 4,
        partySize: 3,
        seatedAt: new Date(now - 38 * 60_000).toISOString(),
        lastCheckInAt: new Date(now - 4 * 60_000).toISOString(),
        checkInCount: 2,
        warnAfterMin: 10,
        lateAfterMin: 15,
        now,
      }).title,
    ).toBe("Food up · Table 12");
  });
});
