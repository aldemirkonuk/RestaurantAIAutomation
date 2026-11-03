/**
 * @wineops/floor-core — the Floor Checker's pure logic, ported into Mudavym
 * (ADR 0345 E1; ADR 0346 D4; ADR 0347 D4/D5/D8 for the floor's geometry).
 * The `@wineops/` scope is the workspace's, as `packages/ui` and
 * `packages/database` use.
 *
 * No React, no database, no clock: every function that needs the time takes
 * `now`, and the warn/late minutes are the house's settings, passed in.
 *
 * The package lands in serial parts, each under the audit gate's size limit;
 * `.planning/decisions/claims.d/feat-floor-core-1-skeleton-and-freshness.jsonl`
 * records the order.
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
