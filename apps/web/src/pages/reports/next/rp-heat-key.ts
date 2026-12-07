/**
 * The heat map's shading and its key (r113 g3). Pure, so the rule a reader
 * sees in the key is the rule every cell is shaded by.
 *
 * The ramp is linear from 0 to the largest known cell: t = v / max, clamped to
 * [0, 1]. A cell at or below 0 sits at t = 0, the palest shade, and a cell
 * below 0 (a day of net refunds) is MARKED rather than given a hue of its own:
 * such days are rare, and a second hue would need a diverging key the reader
 * can misread as "good" and "bad". Before this, `0.1 + 0.9 * v / max` with a
 * negative v fell under 0.1 and drew a refund day fainter than an empty one.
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

/**
 * The key, or the sentence for why there is none. With nothing above 0 there
 * is no top for the shading to run to, so a "Less to More" key would promise a
 * difference the cells do not show.
 */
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
): string {
  if (v == null) return `${name}, nothing recorded`;
  return heatNetNegative(v) ? `${name}, ${format(v)} ${unit}, net refunds` : `${name}, ${format(v)} ${unit}`;
}

/**
 * Where a key moves the grid's one tab stop (APG grid): an arrow by one cell,
 * Home and End to the row's ends. Null when nothing moves, at an edge or for any
 * other key, so the caller leaves the key alone.
 */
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
