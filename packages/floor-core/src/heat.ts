/**
 * Heat-Grid cell styling. Ported unchanged from the Floor Checker's
 * `lib/heat.ts` at `5958689`.
 *
 * A cell's fill is driven by minutes since the table's last check-in: light
 * green when just visited, warming through amber, to deep red when overdue.
 * Empty (idle) tables stay flat — never heat-coloured as overdue.
 *
 * The colours are CSS custom properties with the checker's token names
 * (`--color-fresh|warn|late|idle-soft|surface|border|muted|fg|primary-fg`).
 * The web page that draws the grid defines them in Mudavym's palette.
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

/** Blend `color` into `into` (default surface) by a clamped percentage. */
function mix(color: string, pct: number, into = "var(--color-surface)"): string {
  const p = Math.round(Math.max(0, Math.min(100, pct)));
  return `color-mix(in srgb, ${color} ${p}%, ${into})`;
}

/** Position of `v` within [lo, hi], clamped to 0..1. */
function ramp(v: number, lo: number, hi: number): number {
  if (hi <= lo) return 1;
  return Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
}

export function heatStyleFor(
  status: FreshnessStatus,
  sinceMin: number | null,
  warnAfter: number,
  lateAfter: number,
): HeatStyle {
  // Idle / empty → flat. Empty tables stay calm, not overdue.
  if (status === "idle" || sinceMin === null) {
    return {
      fill: "var(--color-idle-soft)",
      edge: "var(--color-border)",
      ink: "var(--color-muted)",
      glow: "none",
    };
  }

  // fresh → light green, deepening as it approaches the warn threshold.
  if (status === "fresh") {
    const pct = 20 + ramp(sinceMin, 0, warnAfter) * 22; // 20%..42%
    return {
      fill: mix("var(--color-fresh)", pct),
      edge: mix("var(--color-fresh)", pct + 14),
      ink: "var(--color-fg)",
      glow: "none",
    };
  }

  // warn → warming amber between the warn and late thresholds.
  if (status === "warn") {
    const pct = 46 + ramp(sinceMin, warnAfter, lateAfter) * 22; // 46%..68%
    return {
      fill: mix("var(--color-warn)", pct),
      edge: mix("var(--color-warn)", pct + 12),
      ink: "var(--color-fg)",
      glow: "none",
    };
  }

  // late → deep red, hottest cells pull the eye. Keeps deepening up to 2x SLA.
  const pct = 72 + ramp(sinceMin, lateAfter, lateAfter * 2) * 20; // 72%..92%
  return {
    fill: mix("var(--color-late)", pct),
    edge: mix("var(--color-late)", 100),
    ink: "var(--color-primary-fg)", // light ink on saturated red
    glow: `0 4px 14px ${mix("var(--color-late)", 40, "transparent")}`,
  };
}
