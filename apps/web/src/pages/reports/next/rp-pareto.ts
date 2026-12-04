/**
 * The running share of a ranking (r111 g1): a Pareto line over ranked bars.
 *
 * `share[i]` is the takings of row `i` and of every row ranked above it, over
 * the takings of EVERY row, in the order Highest draws them (`rp-rank.ts`:
 * largest first, a tie kept in the register's order). The denominator is the
 * whole ranking, never only the rows a card draws: a card that draws 14 of 37
 * tables must not reach 100% at its 14th bar.
 *
 * A share is only said when it can be true. A row with no known value (a
 * table whose checks carry no total, r111 g5) would make the whole unknown;
 * a negative row (refunds over sales) would push the line past 100% and back;
 * a whole of 0 has no share. Each is refused with its reason, never patched.
 * No 80% rule is drawn: that line would be an invented reference.
 */
import { same } from './rp-rank';

export type ShareRefusal =
  /** Some rows carry no known value. */
  | { ok: false; why: 'unknown'; count: number }
  /** Some rows are below zero. */
  | { ok: false; why: 'negative'; count: number }
  /** The whole is 0 (or there is no row). */
  | { ok: false; why: 'zero'; count: number };

export type ShareResult = { ok: true; values: number[]; total: number } | ShareRefusal;

/** Row indices in Highest order: largest first, a tie in the register's order (as `rankSlice`). */
export function highOrder(values: ReadonlyArray<number>): number[] {
  return values
    .map((_, i) => i)
    .sort((i, j) => (same(values[i], values[j]) ? i - j : values[j] - values[i]));
}

/**
 * The running share of every row, aligned with `values` (`out[i]` belongs to
 * `values[i]`), as a 0–1 fraction. The last row in Highest order reads 1.
 */
export function runningShare(values: ReadonlyArray<number | null | undefined>): ShareResult {
  const unknown = values.filter((v) => typeof v !== 'number' || !Number.isFinite(v)).length;
  if (unknown > 0) return { ok: false, why: 'unknown', count: unknown };
  const known = values as ReadonlyArray<number>;
  const negative = known.filter((v) => v < 0).length;
  if (negative > 0) return { ok: false, why: 'negative', count: negative };
  const order = highOrder(known);
  let total = 0;
  for (const i of order) total += known[i];
  if (!(total > 0)) return { ok: false, why: 'zero', count: known.length };
  const out = new Array<number>(known.length);
  let run = 0;
  for (const i of order) {
    run += known[i];
    out[i] = run / total;
  }
  return { ok: true, values: out, total };
}
