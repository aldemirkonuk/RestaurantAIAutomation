/**
 * The heat map fills the full-screen slot (r113 g2): the cell is sized from the slot's own box, never
 * taller than twice its width, never under 15 px and never over 96.
 */
import { describe, expect, it } from 'vitest';
import { CELL_MAX, CELL_MIN, heatFit } from './rp-heat-fit';

describe('heatFit', () => {
  it('[REVERT-FAILS] 53 week columns in 1376 by 812 give cells 23 by 46', () => {
    const f = heatFit({ width: 1376, height: 812, cols: 53, rows: 7 });
    expect([f.w, f.h]).toEqual([23, 46]);
  });

  it('[REVERT-FAILS] 5 columns give 96 by 96, never slabs', () => {
    const f = heatFit({ width: 1376, height: 812, cols: 5, rows: 7 });
    expect([f.w, f.h]).toEqual([CELL_MAX, CELL_MAX]);
  });

  it('[REVERT-FAILS] a 375 portrait phone falls to the 15 px floor and the grid is wider than the slot', () => {
    const f = heatFit({ width: 343, height: 520, cols: 53, rows: 7 });
    expect(f.w).toBe(CELL_MIN);
    expect(f.h).toBeGreaterThanOrEqual(CELL_MIN);
    expect(f.tableWidth).toBeGreaterThan(343);
  });

  it('[REVERT-FAILS] a short slot limits the height below twice the width, and many rows floor at 15', () => {
    expect(heatFit({ width: 1376, height: 300, cols: 12, rows: 7 }).h).toBeLessThan(2 * heatFit({ width: 1376, height: 300, cols: 12, rows: 7 }).w);
    expect(heatFit({ width: 1376, height: 300, cols: 12, rows: 40 }).h).toBe(CELL_MIN);
  });

  it('[REVERT-FAILS] the height budget is the slot less the head, the caption and the key', () => {
    // (400 - 18 - 36 - 28) / 7 - 2 = 43.4
    expect(heatFit({ width: 1376, height: 400, cols: 5, rows: 7 }).h).toBe(43);
  });

  it('thins the column labels to what fits the pitch, and counts the whole grid', () => {
    const f = heatFit({ width: 1376, height: 812, cols: 53, rows: 7 });
    expect(f.every).toBe(2); // a 44 px label over a 25 px pitch
    expect(f.tableWidth).toBe(51 + 53 * 25 + 2);
    expect(heatFit({ width: 1376, height: 812, cols: 5, rows: 7 }).every).toBe(1);
  });

  it('never divides by nothing', () => {
    const f = heatFit({ width: 0, height: 0, cols: 0, rows: 0 });
    expect(f.w).toBe(CELL_MIN);
    expect(f.every).toBeGreaterThanOrEqual(1);
  });
});
