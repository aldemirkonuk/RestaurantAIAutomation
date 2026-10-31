/**
 * @wineops/floor-core — the Floor Checker's pure logic, ported into Mudavym
 * (plan `08-softwares/floor-checker.md` §2 PR2; ADR 0345, ADR 0346 D4, and
 * ADR 0347 D4/D5/D8 for the floor's geometry).
 *
 * No React, no database, no clock: every function that needs the time takes
 * `now`, and the warn/late minutes are the house's settings, passed in.
 *
 * The 15-file cap splits plan §2 PR2 in two. PR2a
 * (`feat/floor-core-carries-the-checkers-logic`) carries the time logic.
 * PR2b (`feat/floor-core-carries-the-floor-geometry`, stacked on PR2a) adds
 * floor-merge, merge-orientation, adjacency and heat. The plan's §2b entry
 * for the PR2a/PR2b split is owed to the docs PR (the docs-floor-checker
 * worktree): the plan is not on either branch, so neither can edit it.
 */
export * from "./freshness";
export * from "./attribution";
export * from "./response-time";
export * from "./waiter-score";
export * from "./meal-alert";
export * from "./visit-leave";
export * from "./reassignment";
export * from "./adjacency";
export * from "./merge-orientation";
export * from "./heat";
export * from "./floor-merge";
