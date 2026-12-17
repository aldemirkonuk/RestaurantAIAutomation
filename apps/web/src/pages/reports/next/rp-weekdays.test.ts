/** "Only these weekdays" (r115 reports-g1): the pure half, rp-weekdays.ts. */
import { describe, expect, it } from 'vitest';
import {
  filterSlots,
  filteredFigures,
  parseWeekdays,
  toggleWeekday,
  weekdaysOffered,
  weekdaysSaid,
  writeWeekdays,
} from './rp-weekdays';
import { daysBetween } from './rp-registers-trade';
import { weekdayIndex } from './rp-format';

// 90 days, Sun 2026-08-30 .. Fri 2026-11-27: 13 Fridays, 12 Saturdays.
const shown = daysBetween('2026-08-30', '2026-11-27');
const money = (v: number) => `$${v}`;

describe('the link and the chips', () => {
  it('reads and writes wd=fri,sat, sorted, and drops none or all seven', () => {
    expect(parseWeekdays('sat,fri')).toEqual([4, 5]);
    expect(parseWeekdays('FRI, x ,sat')).toEqual([4, 5]);
    expect(parseWeekdays('')).toBeNull();
    expect(parseWeekdays('mon,tue,wed,thu,fri,sat,sun')).toBeNull();
    expect(writeWeekdays([5, 4])).toBe('fri,sat');
    expect(writeWeekdays([])).toBeNull();
    expect(writeWeekdays([0, 1, 2, 3, 4, 5, 6])).toBeNull();
    expect(toggleWeekday(null, 4)).toEqual([4]);
    expect(toggleWeekday([4, 5], 4)).toEqual([5]);
  });

  it('[REVERT-FAILS] is offered by day at 30 days or more, never at 7 or by week', () => {
    expect(weekdaysOffered(30, 'day')).toBe(true);
    expect(weekdaysOffered(365, undefined)).toBe(true);
    expect(weekdaysOffered(7, 'day')).toBe(false);
    expect(weekdaysOffered(90, 'week')).toBe(false);
  });
});

describe('filterSlots and filteredFigures', () => {
  it('[REVERT-FAILS] keeps the picked weekdays and maps each slot back to shown', () => {
    const keep = filterSlots(shown, [4, 5]);
    expect(keep).toHaveLength(25);
    for (const i of keep) expect([4, 5]).toContain(weekdayIndex(shown[i]));
    expect(keep).toEqual([...keep].sort((a, b) => a - b));
  });

  it('[REVERT-FAILS] the caption figure is the drawn days\' known takings, an unpriced day named and never 0', () => {
    const keep = filterSlots(shown, [4, 5]);
    const fri = shown[keep[3]];
    const series = shown.map((date, i) => ({ date, revenue: date === fri ? null : 100 + i, checks: 5 }));
    const f = filteredFigures(series, shown, keep, [4, 5]);
    const expected = keep.filter((i) => shown[i] !== fri).reduce((a, i) => a + 100 + i, 0);
    expect(f.taken).toBe(expected);
    expect(f.unpriced).toEqual([fri]);
    expect(f).toMatchObject({ drawn: 25, of: 90, idle: [] });
    const said = weekdaysSaid([4, 5], f, money, false);
    expect(said[0]).toBe(`Fridays and Saturdays: 25 of 90 days drawn, $${expected} taken on them. The figures above cover every day.`);
    expect(said[1]).toMatch(/rang checks that carried no total, so it is left out of that figure, not counted as nothing\.$/);
  });

  it('[REVERT-FAILS] a picked weekday with no trading day gets a sentence', () => {
    // Closed every Monday.
    const series = shown.filter((d) => weekdayIndex(d) !== 0).map((date) => ({ date, revenue: 50, checks: 2 }));
    const keep = filterSlots(shown, [0, 4]);
    const f = filteredFigures(series, shown, keep, [0, 4]);
    expect(f.idle).toEqual([0]);
    expect(weekdaysSaid([0, 4], f, money, false)).toContain('Monday: no trading day in this window, so nothing is drawn for it.');
  });

  it('says why the window before is not drawn', () => {
    const f = filteredFigures([], shown, filterSlots(shown, [4]), [4]);
    expect(weekdaysSaid([4], f, money, true).pop()).toMatch(/^The window before is not drawn while only some weekdays are/);
    expect(weekdaysSaid([4], f, money, false).join(' ')).not.toMatch(/window before/);
  });
});
