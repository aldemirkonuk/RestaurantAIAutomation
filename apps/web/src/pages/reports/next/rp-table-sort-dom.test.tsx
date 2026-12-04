/**
 * r112 g3 on the page: a whole table's headers are buttons carrying aria-sort;
 * a number column goes highest, lowest, then the register's order; a part of a
 * register offers no button and its headers say why; the servers and restock
 * registers declare whole by their own counts.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { DataTable } from './rp-plot';
import { CATALOGUE } from './rp-catalogue';
import type { TableSpec } from './rp-view';

afterEach(cleanup);

const spec = (whole: boolean): TableSpec => ({
  cols: [
    { key: 'day', label: 'Day' },
    { key: 'taken', label: 'Taken', numeric: true },
  ],
  rows: [
    { key: 'a', cells: ['Mon 1', '$950'], raw: ['2026-11-02', 950] },
    { key: 'b', cells: ['Tue 2', '—'], raw: ['2026-11-03', null] },
    { key: 'c', cells: ['Wed 3', '$1.2K'], raw: ['2026-11-04', 1200] },
  ],
  whole,
});
const firstColumn = () =>
  within(screen.getByRole('table'))
    .getAllByRole('row')
    .slice(1)
    .map((r) => within(r).getAllByRole('cell')[0].textContent);
const header = (name: string) => screen.getByRole('columnheader', { name: new RegExp(name) });

describe('a sortable table', () => {
  it('[REVERT-FAILS] Taken: highest first, then lowest, then the register order, with aria-sort', () => {
    render(<DataTable table={spec(true)} />);
    const taken = screen.getByRole('button', { name: /Taken/ });
    expect(header('Taken')).not.toHaveAttribute('aria-sort');
    fireEvent.click(taken);
    expect(header('Taken')).toHaveAttribute('aria-sort', 'descending');
    expect(firstColumn()).toEqual(['Wed 3', 'Mon 1', 'Tue 2']);
    fireEvent.click(taken);
    expect(header('Taken')).toHaveAttribute('aria-sort', 'ascending');
    expect(firstColumn()).toEqual(['Mon 1', 'Wed 3', 'Tue 2']);
    fireEvent.click(taken);
    expect(header('Taken')).not.toHaveAttribute('aria-sort');
    expect(firstColumn()).toEqual(['Mon 1', 'Tue 2', 'Wed 3']);
  });

  it('[REVERT-FAILS] a text column starts A to Z, and only one header carries aria-sort', () => {
    render(<DataTable table={spec(true)} />);
    fireEvent.click(screen.getByRole('button', { name: /Taken/ }));
    fireEvent.click(screen.getByRole('button', { name: /Day/ }));
    expect(header('Day')).toHaveAttribute('aria-sort', 'ascending');
    expect(header('Taken')).not.toHaveAttribute('aria-sort');
    expect(firstColumn()).toEqual(['Mon 1', 'Tue 2', 'Wed 3']);
  });

  it('[REVERT-FAILS] a part of a register offers no sort, and its headers say why', () => {
    render(<DataTable table={spec(false)} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(header('Taken').getAttribute('title')).toMatch(/part of the register/);
  });
});

describe('the registers say whether their table is whole', () => {
  const servers = (n: number) => {
    const s = CATALOGUE.service;
    const waiters = Array.from({ length: n }, (_, i) => ({
      name: `Server ${i}`, checks: 10 + i, revenue: 500 + i, avgCheck: 50, wineAttachRate: null, tipPct: null, revenuePerCover: null,
    }));
    return s.view(s.select({ dataStatus: 'ok', adjusted: null, waiters, checksInWindow: 200, sinceDays: 30 }), { days: 30, currency: 'USD' });
  };
  it('[REVERT-FAILS] servers: whole at 40, a part at 41, with a raw value in every column', () => {
    const t40 = servers(40).table!;
    expect(t40.whole).toBe(true);
    expect(t40.rows.every((r) => r.raw?.length === t40.cols.length)).toBe(true);
    expect(servers(41).table!.whole).toBe(false);
  });
  it('[REVERT-FAILS] restock listing the riskiest 20 of 25 is a part', () => {
    const s = CATALOGUE.restock;
    const reorderList = Array.from({ length: 20 }, (_, i) => ({
      id: `r${i}`, name: `Good ${i}`, onHand: 1, daysOfCover: i, reorderPoint: 4, safetyStock: 2, stockoutProbability: 0.9 - i * 0.01,
    }));
    const view = (count: number) =>
      s.view(s.select({ params: { serviceLevel: 0.95, leadTimeDays: 7, demandWindowDays: 90 }, skuCount: 60, reorderCount: count, reorderList }), { days: 30 });
    expect(view(25).table!.whole).toBe(false);
    expect(view(20).table!.whole).toBe(true);
  });
});
