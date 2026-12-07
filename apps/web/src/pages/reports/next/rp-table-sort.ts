/**
 * The Table drawing sorts by any column (r112 g3). Pure, so the order is
 * pinned without a page.
 *
 * - A table sorts only when its register gives a raw value for every cell and
 *   declares the table whole. A table that shows part of a longer register
 *   (40 of N, the riskiest few) is not offered: a sorted subset would rank the
 *   shown rows as if they were all of them.
 * - It sorts by raw values, never by the printed strings ("$1.2K" against
 *   "$950" would sort the wrong way).
 * - A number column starts highest first, a text column A to Z; the third
 *   press goes back to the register's own order.
 * - A row with no value (an em dash) is last in both directions, and the sort
 *   is stable: ties keep the register's order.
 */
import type { TableSpec } from './rp-view';

export type SortDir = 'asc' | 'desc';
export interface TableSort {
  col: number;
  dir: SortDir;
}

/** Turkish first, so "Şirin" sorts after every "S" name; English for the rest. */
const COLLATOR = new Intl.Collator(['tr', 'en'], { sensitivity: 'base', numeric: true });

/** The next state after a press on column `col`: first direction, the other, then the register's order. */
export function nextSort(cur: TableSort | null, col: number, numeric: boolean): TableSort | null {
  const first: SortDir = numeric ? 'desc' : 'asc';
  if (!cur || cur.col !== col) return { col, dir: first };
  if (cur.dir === first) return { col, dir: first === 'desc' ? 'asc' : 'desc' };
  return null;
}

type RawCell = number | string | null | undefined;
const known = (v: RawCell): v is number | string => v != null && !(typeof v === 'number' && !Number.isFinite(v));

/** `rows` in the order `s` asks for; the same array when unsorted. */
export function sortRows<R extends { raw?: ReadonlyArray<RawCell> }>(rows: readonly R[], s: TableSort | null): R[] {
  if (!s) return rows as R[];
  const sign = s.dir === 'asc' ? 1 : -1;
  return rows
    .map((r, i) => ({ r, i, v: r.raw?.[s.col] }))
    .sort((a, b) => {
      const x = known(a.v) ? a.v : null;
      const y = known(b.v) ? b.v : null;
      if (x == null || y == null) return x == null ? (y == null ? a.i - b.i : 1) : -1;
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : COLLATOR.compare(String(x), String(y));
      return c !== 0 ? sign * c : a.i - b.i;
    })
    .map((o) => o.r);
}

/** Offered: the register said the table is whole and gave a raw value for every column of every row. */
export function sortable(t: TableSpec): boolean {
  return t.whole === true && t.rows.every((r) => r.raw != null && r.raw.length === t.cols.length);
}

/** Why a table the register opted in is not offered, for its header's title; null when nothing is said. */
export function unsortedWhy(t: TableSpec): string | null {
  if (t.whole !== false) return null;
  return 'Not sortable: this table shows part of the register, and a sorted part would rank only the rows shown.';
}
