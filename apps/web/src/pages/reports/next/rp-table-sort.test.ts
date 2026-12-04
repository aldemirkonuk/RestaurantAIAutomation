/**
 * r112 g3: a whole table sorts by raw values, nulls last both ways, stable,
 * text under Turkish then English collation; a part of a register is not offered.
 */
import { describe, expect, it } from 'vitest';
import { nextSort, sortRows, sortable, unsortedWhy } from './rp-table-sort';
import type { TableSpec } from './rp-view';

const rows = (vals: Array<number | string | null>) =>
  vals.map((v, i) => ({ key: `r${i}`, cells: [String(v)], raw: [v] }));
const keys = (rs: Array<{ key: string }>) => rs.map((r) => r.key);
const values = (rs: Array<{ raw?: Array<number | string | null> }>) => rs.map((r) => r.raw?.[0] ?? null);

describe('sortRows', () => {
  it('[REVERT-FAILS] [950, null, 1200]: highest first gives 1200, 950, null; lowest first 950, 1200, null', () => {
    const rs = rows([950, null, 1200]);
    expect(values(sortRows(rs, { col: 0, dir: 'desc' }))).toEqual([1200, 950, null]);
    expect(values(sortRows(rs, { col: 0, dir: 'asc' }))).toEqual([950, 1200, null]);
  });

  it('[REVERT-FAILS] sorts by the value, never the printed string', () => {
    // Printed, "$1.2K" sorts before "$950".
    const rs = [
      { key: 'a', cells: ['$950'], raw: [950] },
      { key: 'b', cells: ['$1.2K'], raw: [1200] },
      { key: 'c', cells: ['$80'], raw: [80] },
    ];
    expect(keys(sortRows(rs, { col: 0, dir: 'desc' }))).toEqual(['b', 'a', 'c']);
  });

  it('[REVERT-FAILS] a tie keeps the register order, in both directions', () => {
    const rs = rows([5, 9, 5, 5]);
    expect(keys(sortRows(rs, { col: 0, dir: 'desc' }))).toEqual(['r1', 'r0', 'r2', 'r3']);
    expect(keys(sortRows(rs, { col: 0, dir: 'asc' }))).toEqual(['r0', 'r2', 'r3', 'r1']);
  });

  it('[REVERT-FAILS] "Şirin" sorts after "Selim" and "Sude" (Turkish), and nulls stay last', () => {
    const rs = rows(['Şirin', null, 'Sude', 'Selim', 'Ali']);
    expect(values(sortRows(rs, { col: 0, dir: 'asc' }))).toEqual(['Ali', 'Selim', 'Sude', 'Şirin', null]);
    expect(values(sortRows(rs, { col: 0, dir: 'desc' }))).toEqual(['Şirin', 'Sude', 'Selim', 'Ali', null]);
  });

  it('unsorted is the register order, the same array', () => {
    const rs = rows([3, 1, 2]);
    expect(sortRows(rs, null)).toBe(rs);
  });
});

describe('nextSort', () => {
  it('[REVERT-FAILS] a number column goes highest, lowest, then the register order; text goes A to Z first', () => {
    const a = nextSort(null, 1, true);
    expect(a).toEqual({ col: 1, dir: 'desc' });
    const b = nextSort(a, 1, true);
    expect(b).toEqual({ col: 1, dir: 'asc' });
    expect(nextSort(b, 1, true)).toBeNull();
    expect(nextSort(null, 0, false)).toEqual({ col: 0, dir: 'asc' });
    expect(nextSort({ col: 0, dir: 'asc' }, 0, false)).toEqual({ col: 0, dir: 'desc' });
    // Another column starts over.
    expect(nextSort(b, 2, true)).toEqual({ col: 2, dir: 'desc' });
  });
});

describe('only a whole table is offered', () => {
  const table = (whole: boolean | undefined): TableSpec => ({
    cols: [{ key: 'n', label: 'Wine' }, { key: 'm', label: 'Margin', numeric: true }],
    rows: [{ key: 'a', cells: ['A', '$1'], raw: ['A', 1] }],
    whole,
  });
  it('[REVERT-FAILS] a partial table offers no sort and says why; a register that never opted in says nothing', () => {
    expect(sortable(table(true))).toBe(true);
    expect(sortable(table(false))).toBe(false);
    expect(unsortedWhy(table(false))).toMatch(/part of the register/);
    expect(sortable(table(undefined))).toBe(false);
    expect(unsortedWhy(table(undefined))).toBeNull();
  });
  it('a row without a raw value for every column is not offered', () => {
    const t = table(true);
    t.rows.push({ key: 'b', cells: ['B', '$2'] });
    expect(sortable(t)).toBe(false);
  });
});
