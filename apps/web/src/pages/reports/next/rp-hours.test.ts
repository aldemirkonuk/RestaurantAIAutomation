/**
 * "When the till rings" (reports-r114-g1), web half: the means, the refusals,
 * and the one URL it shares with the till. [REVERT-FAILS] marks the cases a
 * named mutant of rp-hours.ts / rp-registers-hours.tsx fails.
 */
import { describe, expect, it } from 'vitest';
import { hoursShape, type HourCell } from './rp-hours';
import { OVERNIGHT_NOTE, hours } from './rp-registers-hours';
import { till } from './rp-registers-trade';
import { heatCellWords } from './rp-heat-key';

const cell = (weekday: number, hour: number, revenue: number, checks = 1, pricedChecks = checks): HourCell => ({
  weekday,
  hour,
  revenue,
  checks,
  pricedChecks,
});

describe('the means', () => {
  it('[REVERT-FAILS] a cell is its sum over the trading days of its weekday, and the means add back to the sums', () => {
    // 4 Fridays traded, 2 Mondays; the cell sums are the gateway's.
    const grid = [cell(4, 19, 400, 8), cell(4, 20, 200.5, 4), cell(0, 12, 90, 3)];
    const tradingDays = [2, 0, 0, 0, 4, 0, 0];
    const s = hoursShape({ hourGrid: grid, tradingDays });
    expect(s.cells.find((c) => c.weekday === 4 && c.hour === 19)).toMatchObject({ takings: 100, checks: 2 });
    expect(s.cells.find((c) => c.weekday === 0 && c.hour === 12)).toMatchObject({ takings: 45, checks: 1.5 });
    const back = s.cells.reduce((a, c) => a + (c.takings ?? 0) * tradingDays[c.weekday], 0);
    expect(back).toBeCloseTo(400 + 200.5 + 90, 9);
  });

  it('[REVERT-FAILS] a cell with a check that carried no total has takings not known, and its checks still count', () => {
    const s = hoursShape({ hourGrid: [cell(5, 21, 300, 3, 2)], tradingDays: [0, 0, 0, 0, 0, 3, 0] });
    expect(s.cells[0]).toMatchObject({ takings: null, checks: 1, unpriced: 1 });
    expect(s.byHour[0].takings).toBeNull();
    expect(s.unpriced).toBe(1);
  });

  it('[REVERT-FAILS] a weekday with no trading day is named, not drawn as zeros', () => {
    const s = hoursShape({ hourGrid: [cell(4, 19, 10)], tradingDays: [0, 0, 0, 0, 1, 1, 0] });
    expect(s.idle).toEqual([0, 1, 2, 3, 6]);
    expect(s.cells.some((c) => c.weekday === 0)).toBe(false);
  });

  it('[REVERT-FAILS] the columns run first to last hour with a check, gaps kept', () => {
    const s = hoursShape({ hourGrid: [cell(4, 11, 10), cell(4, 14, 10)], tradingDays: [0, 0, 0, 0, 1, 0, 0] });
    expect(s.hours).toEqual([11, 12, 13, 14]);
  });

  it('the usual day by hour is over every trading day', () => {
    const s = hoursShape({ hourGrid: [cell(4, 19, 400), cell(5, 19, 200)], tradingDays: [0, 0, 0, 0, 2, 2, 0] });
    expect(s.byHour).toEqual([{ hour: 19, takings: 150, checks: 0.5 }]);
  });
});

const ctx = { days: 30, currency: 'USD' as const };
const read = (over: Record<string, unknown> = {}) =>
  hours.select({
    posConnected: true,
    zoneUnset: false,
    from: '2026-09-02',
    to: '2026-10-01',
    days: 30,
    timezone: 'America/Los_Angeles',
    hourGrid: [
      { weekday: 4, hour: 19, revenue: 400, checks: 8, pricedChecks: 8 },
      { weekday: 4, hour: 0, revenue: 20, checks: 1, pricedChecks: 1 },
      { weekday: 5, hour: 21, revenue: 90, checks: 2, pricedChecks: 1 },
    ],
    tradingDays: [0, 0, 0, 0, 4, 4, 0],
    ...over,
  });

describe('the cutting', () => {
  it('[REVERT-FAILS] reads the till’s own URL for the window shown: one GET serves both', () => {
    expect(hours.path!('r1', { days: 30 })).toBe(till.path!('r1', { days: 30 }));
    expect(hours.path!('r1', { days: 30, compare: true })).toBe(till.shownPath!('r1', { days: 30, compare: true }));
    expect(hours.readers).toEqual(['owner', 'manager']);
    expect(hours.graphs).toEqual(['heatmap', 'bars', 'table']);
  });

  it('[REVERT-FAILS] draws Monday to Sunday, the hours trimmed, an unknown cell said as not known', () => {
    const v = hours.view(read(), ctx);
    const m = v.matrix!;
    expect(m.rows).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(m.cols[0]).toBe('00:00');
    expect(m.cols[m.cols.length - 1]).toBe('21:00');
    const sat = m.cells.find((c) => c.row === 'Sat')!;
    expect(sat.value).toBeNull();
    expect(heatCellWords(sat.title, sat.value, m.format, m.unit, sat.absent)).toMatch(/takings not known: 1 check carried no total/);
    expect(m.cells.find((c) => c.row === 'Fri' && c.col === '19:00')!.value).toBe(100);
    expect(v.notes).toContain(OVERNIGHT_NOTE);
    expect(v.notes.join(' ')).toMatch(/Mondays, Tuesdays, Wednesdays, Thursdays, Sundays have no trading day/);
  });

  it('[REVERT-FAILS] staff are told it is withheld; an unset zone and a one-day window are sentences', () => {
    expect(hours.view(hours.select({ salesWithheld: true }), ctx)).toMatchObject({ withheld: true, figures: [] });
    expect(hours.view(read({ zoneUnset: true }), ctx).say).toBeTruthy();
    const today = hours.view(read({ days: 1, hourGrid: [], tradingDays: [0, 0, 0, 0, 0, 0, 0] }), { days: 1 });
    expect(String(today.say)).toMatch(/still trading/);
    expect(hours.view(read({ hourGrid: undefined }), ctx).say).toMatch(/without its hours/);
  });
});

describe('the busiest hour', () => {
  it('[REVERT-FAILS] a blind 30-check hour is never beaten by a priced 1-check hour; its takings are said as not known', () => {
    // 7 Fridays; 19:00 and 22:00 hold 30 checks each (one with no total), 17:00 one $54 check.
    const grid = [cell(4, 17, 54, 1), cell(4, 19, 900, 30, 29), cell(4, 22, 800, 30, 29)];
    const v = hours.view(read({ hourGrid: grid, tradingDays: [0, 0, 0, 0, 7, 0, 0] }), ctx);
    const busiest = v.figures.find((f) => f.label === 'Busiest hour')!;
    expect(busiest.value).toBe('19:00');
    const taken = v.figures.find((f) => f.label.startsWith('Taken then'))!;
    expect(taken.value).toBe('\u2014');
    expect(taken.note).toMatch(/Not known/);
  });
});
