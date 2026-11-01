/**
 * Heat-Grid cell styling. Ported from the Floor Checker's `lib/heat.ts` at
 * `5958689`.
 *
 * A cell's fill is driven by minutes since the table's last check-in: light
 * green when just visited, warming through amber, to deep red when overdue.
 * Empty (idle) tables stay flat — never heat-coloured as overdue.
 *
 * Change from the checker: unknown minutes (null, or NaN) no longer draw a
 * cell flat. Only "idle" is flat. A table that has a seat or visit time but
 * no minute count (no time readable, or `now` not a time) is "late" under
 * PR2a's `seatingFreshness`, and drawing it flat would show an overdue table
 * as an empty one. Unknown minutes sit at the start of their
 * status's band, and never reach the CSS as "NaN%", which is invalid and
 * drops the fill.
 *
 * The colours are CSS custom properties with the checker's token names
 * (`--color-fresh|warn|late|idle-soft|surface|border|muted|fg|primary-fg`).
 * The page that draws the grid (plan PR10) must define them in Mudavym's
 * palette. No file under apps/web or packages/ui defines any of them yet
 * (by grep, 2026-10-31), and adding that mapping to PR10's scope in the
 * plan is owed to the docs PR.
 */
import type { FreshnessStatus } from "./freshness";

export interface HeatStyle {
  /** CSS background color for the cell. */
  fill: string;
  /** Border color. */
  edge: string;
  /** Text color (ink) — flips to a light ink on deep-red cells for contrast. */
  ink: string;
  /** box-shadow, or "none". */
  glow: string;
}

/**
 * Blend `color` into `into` (default surface) by a clamped percentage.
 *
 * Every `pct` here is a constant or a constant plus `ramp()`'s result, and
 * `ramp()` never returns NaN, so no NaN guard sits here: it could not be
 * reached, and 0% (the bare surface) would be no honest value for it.
 */
function mix(color: string, pct: number, into = "var(--color-surface)"): string {
  const p = Math.round(Math.max(0, Math.min(100, pct)));
  return `color-mix(in srgb, ${color} ${p}%, ${into})`;
}

/**
 * Position of `v` within [lo, hi], clamped to 0..1. An unknown position
 * (NaN `v`, or a NaN threshold) is 0, the start of the band.
 */
function ramp(v: number, lo: number, hi: number): number {
  if (hi <= lo) return 1;
  const at = (v - lo) / (hi - lo);
  if (Number.isNaN(at)) return 0;
  return Math.max(0, Math.min(1, at));
}

export function heatStyleFor(
  status: FreshnessStatus,
  sinceMin: number | null,
  warnAfter: number,
  lateAfter: number,
): HeatStyle {
  // Idle / empty → flat. Empty tables stay calm, not overdue.
  if (status === "idle") {
    return {
      fill: "var(--color-idle-soft)",
      edge: "var(--color-border)",
      ink: "var(--color-muted)",
      glow: "none",
    };
  }
  // Unknown minutes on a seated table: drawn as its status, at the start of
  // the band (ramp reads NaN as 0). The checker drew it flat, as if empty.
  const since = sinceMin ?? Number.NaN;

  // fresh → light green, deepening as it approaches the warn threshold.
  if (status === "fresh") {
    const pct = 20 + ramp(since, 0, warnAfter) * 22; // 20%..42%
    return {
      fill: mix("var(--color-fresh)", pct),
      edge: mix("var(--color-fresh)", pct + 14),
      ink: "var(--color-fg)",
      glow: "none",
    };
  }

  // warn → warming amber between the warn and late thresholds.
  if (status === "warn") {
    const pct = 46 + ramp(since, warnAfter, lateAfter) * 22; // 46%..68%
    return {
      fill: mix("var(--color-warn)", pct),
      edge: mix("var(--color-warn)", pct + 12),
      ink: "var(--color-fg)",
      glow: "none",
    };
  }

  // late → deep red, hottest cells pull the eye. Keeps deepening up to 2x SLA.
  const pct = 72 + ramp(since, lateAfter, lateAfter * 2) * 20; // 72%..92%
  return {
    fill: mix("var(--color-late)", pct),
    edge: mix("var(--color-late)", 100),
    ink: "var(--color-primary-fg)", // light ink on saturated red
    glow: `0 4px 14px ${mix("var(--color-late)", 40, "transparent")}`,
  };
}
