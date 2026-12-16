import { describe, expect, it } from 'vitest';
import type { ItemActivityDay } from '../../../services/api/inventory';
import { shapedRunOut, THIN_WEEKS, todaysShare, weekdayOf, weekdayWeights } from './run-out';

const NY = 'America/New_York';

/** 30 house days ending `today` (today included, as the gateway sends them), sold by weekday Mon..Sun. */
function days30(today: string, soldByWeekday: (dow: number, i: number) => number): ItemActivityDay[] {
  const [y, m, d] = today.split('-').map(Number);
  return Array.from({ length: 30 }, (_, k) => {
    const date = new Date(Date.UTC(y, m - 1, d - 29 + k)).toISOString().slice(0, 10);
    return { date, sold: soldByWeekday(weekdayOf(date), k), wasted: 0, given: 0, short: 0, over: 0, other: 0 };
  });
}

// Thu 10 Dec 2026, 23:30 in New York (EST, UTC-5).
const DEC_NOW = new Date('2026-12-11T04:30:00Z');
const DEC_TODAY = '2026-12-10';

describe('shapedRunOut', () => {
  it('flat weeks walk to the flat date and say nothing', () => {
    const r = shapedRunOut({ days30: days30(DEC_TODAY, () => 2), velocity: 2, runway: 4, timeZone: NY, now: DEC_NOW });
    expect(r.kind).toBe('flat');
    if (r.kind === 'flat') expect(r.date).toBe(r.flatDate);
  });

  it('a Fri/Sat-heavy good runs out before the flat date and names its days', () => {
    expect(weekdayOf(DEC_TODAY)).toBe(3); // Thursday
    // Fri and Sat sell 3, every other day 1: the card's pace is 11/7 a day.
    const days = days30(DEC_TODAY, (dow) => (dow === 4 || dow === 5 ? 3 : 1));
    const r = shapedRunOut({ days30: days, velocity: 11 / 7, runway: 3, timeZone: NY, now: DEC_NOW });
    expect(r.kind).toBe('shaped');
    if (r.kind !== 'shaped') return;
    // Stock 33/7 = 4.71: Thu's last half hour, Fri 3 (3.0), Sat 3 (6.0) -> gone on Saturday.
    expect(r.date).toBe('2026-12-12');
    // Flat: 11/7 a day needs 3 whole days after tonight -> Sunday.
    expect(r.flatDate).toBe('2026-12-13');
    expect(r.date < r.flatDate).toBe(true);
    expect(r.text).toBe('Runs out about Sat 12 Dec (Fri and Sat use about 3x a Mon)');
  });

  it('clamps a weekday whose voids outran its sales to 0, and the weights still sum to 7', () => {
    // Tuesday nets -2 a day (voids), every other day sells 2.
    const w = weekdayWeights(days30(DEC_TODAY, (dow) => (dow === 1 ? -2 : 2)), DEC_TODAY)!;
    expect(w).not.toBeNull();
    expect(w[1]).toBe(0);
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(7, 10);
    for (const i of [0, 2, 3, 4, 5, 6]) expect(w[i]).toBeCloseTo(7 / 6, 10);
  });

  it('the weights of any readable four weeks sum to 7', () => {
    const w = weekdayWeights(days30(DEC_TODAY, (dow, i) => dow + (i % 3)), DEC_TODAY)!;
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(7, 10);
  });

  it('reads only the last 28 complete days: today is left out', () => {
    // Today alone sells 1000; the four complete weeks are flat.
    const days = days30(DEC_TODAY, (_dow, i) => (i === 29 ? 1000 : 2));
    const w = weekdayWeights(days, DEC_TODAY)!;
    for (const x of w) expect(x).toBeCloseTo(1, 10);
  });

  it('too few sale days, or no net sales, say the weeks are thin', () => {
    // 7 sale days in the 28 complete days.
    const seven = days30(DEC_TODAY, (_dow, i) => (i >= 1 && i <= 7 ? 3 : 0));
    expect(shapedRunOut({ days30: seven, velocity: 1, runway: 5, timeZone: NY, now: DEC_NOW })).toEqual({ kind: 'thin', text: THIN_WEEKS });
    const eight = days30(DEC_TODAY, (_dow, i) => (i >= 1 && i <= 8 ? 3 : 0));
    expect(shapedRunOut({ days30: eight, velocity: 1, runway: 5, timeZone: NY, now: DEC_NOW }).kind).not.toBe('thin');
    const voided = days30(DEC_TODAY, (_dow, i) => (i % 2 === 0 ? 1 : -1));
    expect(shapedRunOut({ days30: voided, velocity: 1, runway: 5, timeZone: NY, now: DEC_NOW }).kind).toBe('thin');
  });

  it('a null runway says nothing', () => {
    expect(shapedRunOut({ days30: days30(DEC_TODAY, () => 2), velocity: 2, runway: null, timeZone: NY, now: DEC_NOW })).toEqual({ kind: 'none' });
  });

  it('walks house days across the March DST change in New York', () => {
    // Sun 8 Mar 2026 is 23 h long in New York (clocks go 02:00 -> 03:00).
    // 23:30 EST on Sat 7 Mar = 04:30Z on the 8th: half an hour of a 24 h day is left.
    const sat = new Date('2026-03-08T04:30:00Z');
    expect(todaysShare(NY, sat)).toEqual({ today: '2026-03-07', share: 0.5 / 24 });
    // 23:30 EDT on Sun 8 Mar = 03:30Z on the 9th: half an hour of a 23 h day.
    const sun = new Date('2026-03-09T03:30:00Z');
    const s = todaysShare(NY, sun);
    expect(s.today).toBe('2026-03-08');
    expect(s.share).toBeCloseTo(0.5 / 23, 12);

    // Sat-heavy: Saturday sells 8, every other day 1 (pace 2 a day).
    const days = days30('2026-03-07', (dow) => (dow === 5 ? 8 : 1));
    const r = shapedRunOut({ days30: days, velocity: 2, runway: 4, timeZone: NY, now: sat });
    // Weights: Sat 4, every other day 0.5, so Sat uses 8 and the rest 1 a day. Stock 8:
    // Sat's last half hour 0.17, then Sun 8 (the 23 h day counts once) .. Fri 13 -> 6.17, Sat 14 -> gone.
    expect(r.kind).toBe('shaped');
    if (r.kind === 'shaped') {
      expect(r.date).toBe('2026-03-14');
      expect(r.flatDate).toBe('2026-03-11');
      expect(r.text).toBe('Runs out about Sat 14 Mar (Sat uses about 8x a Mon)');
    }
  });
});
