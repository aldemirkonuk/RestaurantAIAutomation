/** What one row of the glance says: failed, answered and empty are three different things. */
import { describe, expect, it } from 'vitest';
import { rowState } from './Overview';
import { CATALOGUE } from './rp-catalogue';
import type { AnalysisId } from './rp-sheet';
import type { ViewCtx } from './rp-spec';
import type { Register } from './useReportsNextData';

const ctx = { days: 30, currency: 'TRY' } as ViewCtx;
const of = (id: AnalysisId, raw: unknown) =>
  rowState(id, { data: CATALOGUE[id].select(raw), loading: false, failure: null, refetch: () => {} } as Register<unknown>, ctx);
const fig = (id: AnalysisId, raw: unknown) => {
  const s = of(id, raw);
  return s.kind === 'figure' ? `${s.fig?.label}: ${s.fig?.value}` : s.kind;
};

const NO_SPEND = { spendLast30d: 0, spendPrev30d: 0, committedOpenOrders: 0, openOrderCount: 0 };
const NO_WEEK = { weekdayProfile: [] };
const TILL = { posConnected: true, days: 30, from: '2026-09-23', to: '2026-10-22', timezone: 'Europe/Istanbul' };

describe('rowState', () => {
  it('against ourselves: all failed, part failed and nothing yet are told apart', () => {
    expect(of('bench', { cashflow: null, seasonality: null, goals: null }).kind).toBe('failed');
    expect(of('bench', { cashflow: null, seasonality: NO_WEEK, goals: null }).kind).toBe('failed');
    expect(of('bench', { cashflow: null, seasonality: NO_WEEK, goals: [{ name: 'g' }] })).toMatchObject({
      kind: 'figure',
      part: true,
      fig: { label: 'Goals running', value: '1' },
    });
    const none = of('bench', { cashflow: NO_SPEND, seasonality: NO_WEEK, goals: [] });
    expect(none.kind).toBe('silent');
    expect(none.kind === 'silent' && String(none.say)).toMatch(/No delivered purchase order/);
  });

  it('an answered zero and a thing to put right are rows', () => {
    expect(fig('restock', { skuCount: 231, reorderList: [] })).toBe('Below their reorder point: 0');
    expect(fig('pacing', { openOrderCount: 6, unread: { spendLast30d: 'An order has no recorded cost.' } })).toBe('Pace not known, open orders: 6');
    expect(fig('pacing', { ...NO_SPEND, openOrderCount: 2 })).toBe('Open orders: 2');
    expect(fig('quadrants', { counts: { unclassified: 40 }, items: [] })).toBe('Wines with no cost or menu price: 40');
    expect(fig('service', { sinceDays: 90, checksInWindow: 12, waiters: [] })).toBe('Checks with no server name: 12');
    expect(fig('seats', { sinceDays: 90, checksWithoutTable: 9, tables: [] })).toBe('Checks with no table: 9');
    expect(fig('week', { zoneUnset: true })).toBe('Needs the house time zone: —');
    expect(fig('week', { weekdayProfile: [], uncountedOnly: true })).toBe('Pours carry no bottle figure: —');
    expect(fig('sizes', { ...TILL, checkCount: 0, sizes: { bands: [], zero: { checks: 0 }, refunds: { checks: 0, revenueCents: 0 }, paidChecks: 0 } })).toBe('Checks: 0');
    expect(fig('ledger', { costCoverage: { total: 5, priced: 0, unpriced: 5, complete: false } })).toBe('Goods with no recorded cost: 5');
  });

  it('a register with nothing in it waits for data', () => {
    expect(of('restock', { skuCount: 0, reorderList: [], params: { serviceLevel: 0.95 } }).kind).toBe('silent');
    expect(of('pacing', NO_SPEND).kind).toBe('silent');
    expect(of('pacing', { spendLast30d: 0, committedOpenOrders: 0, openOrderCount: 0 }).kind).toBe('silent');
    expect(of('quadrants', { counts: {}, items: [] }).kind).toBe('silent');
    expect(of('service', { sinceDays: 90, checksInWindow: 0, waiters: [] }).kind).toBe('silent');
    expect(of('seats', { sinceDays: 90, tables: [] }).kind).toBe('silent');
    expect(of('week', NO_WEEK).kind).toBe('silent');
    expect(of('hours', { posConnected: false }).kind).toBe('silent');
  });

  it('a dash never leads while the register holds a figure', () => {
    expect(fig('ledger', { revenue: 14980250 })).toMatch(/^Sold, net \(365d\): /);
  });
});
