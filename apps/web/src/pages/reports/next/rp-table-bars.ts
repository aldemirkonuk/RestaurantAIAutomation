/**
 * Bars inside a table's numeric cells (r112 g4), so a table and its bars are
 * read together. Pure, so the scale is pinned without a page.
 *
 * - A column opts in with `bar: true`; never a ratio or an average column, where
 *   a bar from zero invites a sum.
 * - The scale is per column, over EVERY row of a whole table only: a part of a
 *   register would scale its shown rows as if they were all of them, so it
 *   draws no cell bars (the g3 rule, `sortable`).
 * - The domain always takes in zero, [min(0, lo), max(0, hi)], and a bar runs
 *   from zero: zero sits at -lo / (hi - lo) of the cell.
 * - A cell with no value (an em dash) draws no bar. A column whose values are
 *   all missing or all zero draws none: there is nothing to compare.
 */
import { sortable } from './rp-table-sort';
import type { TableSpec } from './rp-view';

/** Where a cell's bar sits, as fractions of the cell's width. */
export interface CellBar {
  left: number;
  width: number;
}

/** A column's domain, always taking in zero; null when nothing in it can be drawn. */
export function barDomain(values: ReadonlyArray<number | string | null | undefined>): { lo: number; hi: number } | null {
  const real = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (real.length === 0) return null;
  const lo = Math.min(0, ...real);
  const hi = Math.max(0, ...real);
  return hi > lo ? { lo, hi } : null;
}

/** One value's bar in its column's domain: from zero to the value, either side. */
export function cellBar(v: number | string | null | undefined, d: { lo: number; hi: number } | null): CellBar | null {
  if (!d || typeof v !== 'number' || !Number.isFinite(v)) return null;
  const span = d.hi - d.lo;
  const zero = d.lo < 0 ? -d.lo / span : 0;
  const at = (v - d.lo) / span;
  return { left: Math.min(zero, at), width: Math.abs(at - zero) };
}

/**
 * Every bar cell of a table, by row key and column index; empty when the table
 * is a part of its register or no column asks for bars.
 */
export function tableBars(t: TableSpec): Map<string, Map<number, CellBar>> {
  const out = new Map<string, Map<number, CellBar>>();
  if (!sortable(t)) return out;
  t.cols.forEach((c, i) => {
    if (!c.bar) return;
    const d = barDomain(t.rows.map((r) => r.raw?.[i]));
    for (const r of t.rows) {
      const b = cellBar(r.raw?.[i], d);
      if (!b) continue;
      if (!out.has(r.key)) out.set(r.key, new Map());
      out.get(r.key)!.set(i, b);
    }
  });
  return out;
}
