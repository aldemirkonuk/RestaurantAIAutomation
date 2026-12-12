/**
 * The heat map's shading and its key (r113 g3), pure so the key states the rule
 * every cell is shaded by: t = v / max, clamped to [0, 1]. A day below 0 (net
 * refunds) sits at t = 0 and is marked, not given a hue: such days are rare, and
 * `0.1 + 0.9 * v / max` used to draw one fainter than an empty-handed 0.
 */

/** Where the key's five swatches sit on the ramp. */
export const KEY_STOPS = [0, 0.25, 0.5, 0.75, 1] as const;

/** The largest known figure, or 0 when none is above 0. */
export function heatMax(values: readonly (number | null)[]): number {
  let max = 0;
  for (const v of values) if (v != null && Number.isFinite(v) && v > max) max = v;
  return max;
}

/** A cell's place on the ramp: 0 for unknown, for at-or-below 0, and whenever there is no top. */
export function heatT(v: number | null, max: number): number {
  if (v == null || !Number.isFinite(v) || !(max > 0)) return 0;
  return Math.min(1, Math.max(0, v / max));
}

/** Ink for a place on the ramp: never fully clear, so a 0 still reads as a recorded day. */
export function heatOpacity(t: number): number {
  return 0.1 + 0.9 * t;
}

/** A day whose refunds outran its takings: drawn at the palest shade with a dashed seal edge. */
export function heatNetNegative(v: number | null): boolean {
  return v != null && Number.isFinite(v) && v < 0;
}

export type HeatKey =
  | { shown: true; low: string; high: string; stops: readonly number[] }
  | { shown: false; why: string };

/** The key, or why there is none: with nothing above 0 the shading has no top to run to. */
export function heatKey(values: readonly (number | null)[], format: (n: number) => string, unit: string): HeatKey {
  const known = values.filter((v): v is number => v != null && Number.isFinite(v));
  const max = heatMax(known);
  if (max > 0) return { shown: true, low: format(0), high: format(max), stops: KEY_STOPS };
  if (known.length === 0) return { shown: false, why: 'No key: nothing was recorded in this window, so there is nothing to shade.' };
  return {
    shown: false,
    why: `No key: no recorded day came to more than ${format(0)} ${unit}, so every recorded day is drawn at the palest shade.`,
  };
}

/** One cell's words: its tooltip and its accessible name are this same string. */
export function heatCellWords(
  name: string,
  v: number | null,
  format: (n: number) => string,
  unit: string,
  absent?: string,
): string {
  if (v == null) return `${name}, ${absent ?? 'nothing recorded'}`;
  return heatNetNegative(v) ? `${name}, ${format(v)} ${unit}, net refunds` : `${name}, ${format(v)} ${unit}`;
}

/** Where a key moves the grid's tab stop (APG grid); null at an edge or for any other key. */
export function heatStep(
  at: { r: number; c: number },
  key: string,
  rows: number,
  cols: number,
): { r: number; c: number } | null {
  switch (key) {
    case 'ArrowLeft':
      return at.c > 0 ? { r: at.r, c: at.c - 1 } : null;
    case 'ArrowRight':
      return at.c < cols - 1 ? { r: at.r, c: at.c + 1 } : null;
    case 'ArrowUp':
      return at.r > 0 ? { r: at.r - 1, c: at.c } : null;
    case 'ArrowDown':
      return at.r < rows - 1 ? { r: at.r + 1, c: at.c } : null;
    case 'Home':
      return at.c > 0 ? { r: at.r, c: 0 } : null;
    case 'End':
      return at.c < cols - 1 ? { r: at.r, c: cols - 1 } : null;
    default:
      return null;
  }
}
