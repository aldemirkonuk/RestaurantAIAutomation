/**
 * @wineops/floor-core — the Floor Checker's pure logic, ported into Mudavym
 * (ADR 0345 E1; ADR 0346 D4; both Proposed, built under OD-242). The `@wineops/` scope is the workspace's, as
 * `packages/ui` and `packages/database` use.
 *
 * No React, no database, no clock: every function that needs the time takes
 * `now`, and the warn/late minutes are the house's settings, passed in.
 *
 * The package lands in serial parts; `.planning/STATE.md` records what has
 * landed and what follows. This part exports table freshness and the
 * time logic the gateway's floor module computes with: visit gaps and their
 * credit, the waiter score, coverage attribution, the reassignment proposal,
 * the Food-up brief and the short-visit rules, and the adjacency a waiter's
 * merge needs. Merge drawing and heat land in their own part.
 */
export * from "./freshness";
export * from "./attribution";
export * from "./response-time";
export * from "./waiter-score";
export * from "./meal-alert";
export * from "./visit-leave";
export * from "./reassignment";
export * from "./adjacency";
