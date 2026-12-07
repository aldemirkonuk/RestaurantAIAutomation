/**
 * r112 g4: bars inside a table's numeric cells. The domain always takes in 0,
 * so [-50, 100] puts zero at a third; a null, an all-zero column and a part of
 * a register draw no bar; only `bar` columns draw; the servers table carries
 * Taken with its bars.
 */
import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { barDomain, cellBar, tableBars } from './rp-table-bars';
import { DataTable } from './rp-plot';
import { CATALOGUE } from './rp-catalogue';
import type { TableSpec } from './rp-view';

afterEach(cleanup);

const table = (vals: Array<number | null>, whole = true, bar = true): TableSpec => ({
  cols: [
    { key: 'n', label: 'Name' },
    { key: 'v', label: 'Taken', numeric: true, ...(bar ? { bar: true as const } : {}) },
  ],
  rows: vals.map((v, i) => ({ key: `r${i}`, cells: [`R${i}`, String(v)], raw: [`R${i}`, v] })),
  whole,
});

describe('the scale', () => {
  it('[REVERT-FAILS] [-50, 100] puts zero at one third; -50 runs left from it, 100 right to the end', () => {
    const d = barDomain([-50, 100]);
    expect(d).toEqual({ lo: -50, hi: 100 });
    const neg = cellBar(-50, d)!;
    const pos = cellBar(100, d)!;
    expect(neg.left).toBeCloseTo(0, 9);
    expect(neg.width).toBeCloseTo(1 / 3, 9);
    expect(pos.left).toBeCloseTo(1 / 3, 9);
    expect(pos.width).toBeCloseTo(2 / 3, 9);
  });

  it('[REVERT-FAILS] an all-positive column runs from zero, never from its smallest value', () => {
    const d = barDomain([40, 90]);
    expect(d).toEqual({ lo: 0, hi: 90 });
    const small = cellBar(40, d)!;
    expect(small.left).toBe(0);
    expect(small.width).toBeCloseTo(40 / 90, 9);
  });

  it('[REVERT-FAILS] a null has no bar; an all-zero or all-null column has none', () => {
    expect(cellBar(null, barDomain([10, null]))).toBeNull();
    expect(tableBars(table([0, 0, 0])).size).toBe(0);
    expect(tableBars(table([null, null])).size).toBe(0);
    const some = tableBars(table([10, null, 20]));
    expect(some.has('r1')).toBe(false);
    expect(some.get('r2')?.get(1)?.width).toBeCloseTo(1, 9);
  });

  it('[REVERT-FAILS] a part of a register has no bars, and a column that did not ask has none', () => {
    expect(tableBars(table([10, 20], false)).size).toBe(0);
    expect(tableBars(table([10, 20], true, false)).size).toBe(0);
  });
});

describe('on the page', () => {
  it('[REVERT-FAILS] paints an aria-hidden bar behind the figure at its width, the figure still the text', () => {
    const { container } = render(createElement(DataTable, { table: table([-50, 100]) }));
    const cells = container.querySelectorAll('td[data-bar="true"]');
    expect(cells).toHaveLength(2);
    const bar = cells[1].querySelector('.rp-cell-bar') as HTMLElement;
    expect(bar.getAttribute('aria-hidden')).toBe('true');
    expect(bar.style.left).toBe('33.33%');
    expect(bar.style.width).toBe('66.67%');
    expect(cells[1].textContent).toBe('100');
  });

  it('[REVERT-FAILS] servers carry Taken with bars, and no bar on the average check', () => {
    const s = CATALOGUE.service;
    const waiters = Array.from({ length: 3 }, (_, i) => ({
      name: `Server ${i}`, checks: 10 + i, revenue: 500 * (i + 1), avgCheck: 50, wineAttachRate: null, tipPct: null, revenuePerCover: null,
    }));
    const t = s.view(s.select({ dataStatus: 'ok', adjusted: null, waiters, checksInWindow: 200, sinceDays: 30 }), { days: 30, currency: 'USD' }).table!;
    const taken = t.cols.findIndex((c) => c.label === 'Taken');
    expect(t.cols[taken].bar).toBe(true);
    expect(t.cols.find((c) => c.label === 'Avg check')?.bar).toBeUndefined();
    expect(tableBars(t).get('Server 2')?.get(taken)?.width).toBeCloseTo(1, 9);
  });

  it('[REVERT-FAILS] the room draws bars in Checks and Taken only', () => {
    const s = CATALOGUE.seats;
    const tables = Array.from({ length: 3 }, (_, i) => ({
      tableId: `t${i}`, label: `T${i}`, zone: null, seats: 4, checks: 5 + i, revenue: 300 * (i + 1), covers: 8, avgCheck: 60, revenuePerSeat: null, seatUtilization: null,
    }));
    const t = s.view(s.select({ sinceDays: 30, dataStatus: 'ok', tables }), { days: 30, currency: 'USD' }).table!;
    expect(t.cols.filter((c) => c.bar).map((c) => c.label)).toEqual(['Checks', 'Taken']);
  });

  it('[REVERT-FAILS] the reorder list draws no bar in Stockout risk: a probability is not scaled to its column\'s largest (r112 reports)', () => {
    const s = CATALOGUE.restock;
    const reorderList = [0.12, 0.08, 0.05].map((p, i) => ({
      id: `w${i}`, name: `Wine ${i}`, onHand: 2, daysOfCover: 5, reorderPoint: 6, stockoutProbability: p,
    }));
    const t = s.view(s.select({ dataStatus: 'ok', skuCount: 9, reorderCount: 3, reorderList }), { days: 30, currency: 'USD' }).table!;
    const risk = t.cols.findIndex((c) => c.label === 'Stockout risk');
    expect(risk).toBeGreaterThan(-1);
    expect(t.cols[risk].bar).toBeUndefined();
    expect(tableBars(t).get('w0')?.get(risk)).toBeUndefined();
  });
});

describe('where the bar sits (r113-6)', () => {
  const css = readFileSync(resolve(__dirname, 'reports-next.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = (sel: string) => css.match(new RegExp(`${sel.replace(/[.[\]']/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

  it('[REVERT-FAILS] the bar is a strip under the figure, never a backdrop the number runs over', () => {
    const bar = rule('.rp-cell-bar');
    expect(bar).toMatch(/bottom:\s*3px/);
    expect(bar).toMatch(/height:\s*4px/);
    expect(bar).not.toMatch(/top:/);
    // The strip lives in the cell's own bottom padding, taller than the strip and its inset.
    expect(rule(".rp-table td[data-bar='true']")).toMatch(/padding-bottom:\s*9px/);
  });

  it('[REVERT-FAILS] 264..303 stay a zero-based scale: the smallest is 87% of the largest, as the figures say', () => {
    const d = barDomain([264, 280, 303]);
    expect(cellBar(264, d)!.width).toBeCloseTo(264 / 303, 9);
    expect(cellBar(264, d)!.left).toBe(0);
  });
});
