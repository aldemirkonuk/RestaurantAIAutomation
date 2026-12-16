import { describe, expect, it } from 'vitest';
import type { ItemActivityDay } from '../../../services/api/inventory';
import { NOT_ENOUGH_WEEKS, shapedRunOut, weekdayOf, weekdayWeights } from './run-out';

/** 30 house days ending `today`, oldest first, `sold` from a Mon-first weekday pattern. */
function days(today: string, soldBy: (weekday: number, i: number) => number): ItemActivityDay[] {
  const [y, m, d] = today.split('-').map(Number);
  const out: ItemActivityDay[] = [];
  for (let i = 29; i >= 0; i--) {
    const date = new Date(Date.UTC(y, m - 1, d - i)).toISOString().slice(0, 10);
    out.push({ date, sold: soldBy(weekdayOf(date), i), wasted: 0, given: 0, short: 0, over: 0, other: 0 });
  }
  return out;
}

const NY = 'America/New_York';
// Wed 10 Dec 2025, 12:00 in New York (17:00Z): half the house day is left.
const WED_NOON = new Date('2025-12-10T17:00:00Z');
const sum = (ws: number[]) => ws.reduce((a, b) => a + b, 0);

describe('shapedRunOut (r114 inventory-g2)', () => {
  it('flat weeks land on the flat date, so nothing is said', () => {
    const r = shapedRunOut({ days30: days('2025-12-10', () => 2), velocity: 2, runway: 4, timeZone: NY, now: WED_NOON });
    expect(r.kind).toBe('same');
    if (r.kind !== 'same') throw new Error(r.kind);
    expect(r.date).toBe('2025-12-14');
    for (const w of r.weights) expect(w).toBeCloseTo(1, 10);
  });

  it('a Friday and Saturday heavy good runs out earlier than the flat date', () => {
    // Fri and Sat sell 4, every other day 2: usage a day 18/7.
    const r = shapedRunOut({
      days30: days('2025-12-10', (wd) => (wd === 4 || wd === 5 ? 4 : 2)),
      velocity: 18 / 7,
      runway: 4,
      timeZone: NY,
      now: WED_NOON,
    });
    expect(r.kind).toBe('shaped');
    if (r.kind !== 'shaped') throw new Error(r.kind);
    expect(r.date).toBe('2025-12-13');
    expect(r.flat).toBe('2025-12-14');
    expect(r.date < r.flat).toBe(true);
    expect(r.line).toBe('Runs out about Sat 13 Dec (Fri and Sat use about 2x a Mon)');
  });

  it('clamps a weekday whose voids outweigh its sales to 0 and renormalises to 7', () => {
    // Every Tuesday nets -1 (voids), every other day sells 2.
    const ws = weekdayWeights(days('2025-12-10', (wd) => (wd === 1 ? -1 : 2)), '2025-12-10');
    expect(ws).not.toBeNull();
    expect(ws![1]).toBe(0);
    expect(sum(ws!)).toBeCloseTo(7, 10);
    for (const i of [0, 2, 3, 4, 5, 6]) expect(ws![i]).toBeCloseTo(7 / 6, 10);
  });

  it('the weights always sum to 7, so a week uses the card’s own 7 x usage', () => {
    const ws = weekdayWeights(days('2025-12-10', (wd, i) => ((wd * 3 + i) % 5) + (wd === 6 ? 9 : 0)), '2025-12-10');
    expect(ws).not.toBeNull();
    expect(sum(ws!)).toBeCloseTo(7, 10);
  });

  it('uses only the 28 complete days before today: today’s partial sales do not shape the week', () => {
    const base = days('2025-12-10', () => 2);
    const withToday = base.map((d) => (d.date === '2025-12-10' ? { ...d, sold: 500 } : d));
    expect(weekdayWeights(withToday, '2025-12-10')).toEqual(weekdayWeights(base, '2025-12-10'));
  });

  it('fewer than 8 sale days in the 28 reads not enough weeks', () => {
    // Only the last 7 complete days sold.
    const r = shapedRunOut({
      days30: days('2025-12-10', (_wd, i) => (i >= 1 && i <= 7 ? 3 : 0)),
      velocity: 1,
      runway: 5,
      timeZone: NY,
      now: WED_NOON,
    });
    expect(r).toEqual({ kind: 'thin', line: NOT_ENOUGH_WEEKS });
  });

  it('a 28-day sold of 0 or less reads not enough weeks', () => {
    const r = shapedRunOut({
      days30: days('2025-12-10', (wd) => (wd === 0 ? -20 : 2)),
      velocity: 1,
      runway: 5,
      timeZone: NY,
      now: WED_NOON,
    });
    expect(r).toEqual({ kind: 'thin', line: NOT_ENOUGH_WEEKS });
  });

  it('a flat seller carried only the last 10 days says nothing wrong: days before it was carried are not zero demand (r114 review)', () => {
    // Sold a flat 2 on each of the last 10 complete days (i = 1..10), nothing before it was carried.
    const d = days('2025-12-10', (_wd, i) => (i >= 1 && i <= 10 ? 2 : 0));
    expect(weekdayWeights(d, '2025-12-10')).toBeNull();
    for (const runway of [1, 2, 3, 4, 9, 10]) {
      const r = shapedRunOut({ days30: d, velocity: 2, runway, timeZone: NY, now: WED_NOON });
      expect(r.kind).toBe('thin');
    }
  });

  it('a good carried the whole 28 days with a real weekday pattern still shapes', () => {
    const d = days('2025-12-10', (wd) => (wd === 4 || wd === 5 ? 4 : 2));
    const ws = weekdayWeights(d, '2025-12-10');
    expect(ws).not.toBeNull();
  });

  it('a flat seller carried 24 of the 28 days (3+ of each weekday) reads flat, not a false shape', () => {
    // i = 1..24 complete days sold a flat 2; the 4 days before were not carried.
    const d = days('2025-12-10', (_wd, i) => (i >= 1 && i <= 24 ? 2 : 0));
    const ws = weekdayWeights(d, '2025-12-10');
    expect(ws).not.toBeNull();
    for (const w of ws as number[]) expect(w).toBeCloseTo(1, 10);
  });

  describe('a shelf that closed empty is not zero demand (r115 inventory-7)', () => {
    const TODAY = '2025-12-10';
    const weekend = days(TODAY, (wd) => (wd === 4 || wd === 5 ? 4 : 2));
    const dated = (...dates: string[]) => (d: ItemActivityDay) => dates.includes(d.date);
    /** The days in `out` closed at 0 having sold `left`; every other day closed on 6. */
    const emptied = (d30: ItemActivityDay[], out: (d: ItemActivityDay) => boolean, left = 0) =>
      d30.map((d) => (out(d) ? { ...d, sold: left, closing: 0 } : { ...d, closing: 6 }));
    const say = (d30: ItemActivityDay[], velocity: number, runway: number) =>
      shapedRunOut({ days30: d30, velocity, runway, timeZone: NY, now: WED_NOON });

    it('days closed at 0 are skipped, so the pattern is the one seen while it was in stock', () => {
      const full = weekdayWeights(weekend, TODAY)!;
      const out = dated('2025-11-21', '2025-11-22', '2025-11-23'); // one Fri, Sat and Sun
      const skipped = weekdayWeights(emptied(weekend, out), TODAY)!;
      full.forEach((w, i) => expect(skipped[i]).toBeCloseTo(w, 10));
      // Read as zero demand, the same Friday would weigh three quarters of itself.
      const read = weekdayWeights(emptied(weekend, out).map((d) => ({ ...d, closing: null })), TODAY)!;
      expect(read[4]).toBeLessThan(full[4] * 0.85);
    });

    it('a flat seller that ran out stays flat, the day it sold its last included', () => {
      const d30 = emptied(days(TODAY, () => 4), dated('2025-11-28', '2025-11-29'), 1);
      expect(weekdayWeights(d30, TODAY)).toEqual([1, 1, 1, 1, 1, 1, 1]);
      for (let runway = 0.25; runway <= 25; runway += 0.25) expect(say(d30, 4, runway).kind).toBe('same');
    });

    it('a weekday in stock fewer than 3 times, or under 8 sale days in stock, names no day', () => {
      const twoFridays = dated('2025-11-21', '2025-11-28');
      expect(say(emptied(weekend, twoFridays), 18 / 7, 4)).toEqual({ kind: 'thin', line: NOT_ENOUGH_WEEKS });
      // Sells Fri and Sat only, 8 sale days; one of them emptied the shelf.
      const eight = days(TODAY, (wd) => (wd === 4 || wd === 5 ? 4 : 0));
      expect(say(emptied(eight, () => false), 8 / 7, 4).kind).not.toBe('thin');
      expect(say(emptied(eight, dated('2025-11-21'), 4), 8 / 7, 4).kind).toBe('thin');
    });

    it('a closing that is not known is read as before', () => {
      const base = weekdayWeights(weekend, TODAY);
      expect(weekdayWeights(weekend.map((d) => ({ ...d, closing: null })), TODAY)).toEqual(base);
    });
  });

  describe('a flat pace booked in whole units names no weekday (r115 inventory-7)', () => {
    const booked = (pace: number, carry: number) =>
      days('2025-12-10', (_wd, i) => Math.floor(pace * (30 - i) + carry) - Math.floor(pace * (29 - i) + carry));

    it('600 g a day booked in whole kg is a flat week, though its weekdays do not add up the same', () => {
      const d30 = booked(0.6, 0);
      const fridays = d30.filter((d) => d.date < '2025-12-10' && weekdayOf(d.date) === 4).reduce((n, d) => n + d.sold, 0);
      const mondays = d30.filter((d) => d.date < '2025-12-10' && weekdayOf(d.date) === 0).reduce((n, d) => n + d.sold, 0);
      expect(new Set([fridays, mondays]).size).toBe(2);
      expect(weekdayWeights(d30, '2025-12-10')).toEqual([1, 1, 1, 1, 1, 1, 1]);
    });

    it('no flat pace, carry or runway ever prints a line, with or without days out of stock', () => {
      let walked = 0;
      for (let pace = 0.25; pace < 5; pace += 0.037)
        for (const carry of [0, 0.35, 0.9])
          for (const gap of [0, 3]) {
            const d30 = booked(pace, carry).map((d, i) => (i >= 12 && i < 12 + gap ? { ...d, sold: 0, closing: 0 } : { ...d, closing: 9 }));
            for (const runway of [0.4, 1.5, 3, 5, 6.2, 11, 25]) {
              const r = shapedRunOut({ days30: d30, velocity: pace, runway, timeZone: NY, now: WED_NOON });
              expect(r.kind === 'shaped' ? `${pace} ${carry} ${gap} ${runway}: ${r.line}` : '').toBe('');
              if (r.kind === 'same') walked += 1;
            }
          }
      expect(walked).toBeGreaterThan(2000);
    });

    it('one bottle every Friday and Saturday is still a pattern: no flat pace books two days running, then five of none', () => {
      const ws = weekdayWeights(days('2025-12-10', (wd) => (wd === 4 || wd === 5 ? 1 : 0)), '2025-12-10')!;
      expect(ws[4]).toBeCloseTo(3.5, 10);
      expect(ws[0]).toBe(0);
    });
  });

  it('a null runway, no pace or no house zone says nothing', () => {
    const d = days('2025-12-10', () => 2);
    expect(shapedRunOut({ days30: d, velocity: 2, runway: null, timeZone: NY, now: WED_NOON })).toEqual({ kind: 'none' });
    expect(shapedRunOut({ days30: d, velocity: 0, runway: 3, timeZone: NY, now: WED_NOON })).toEqual({ kind: 'none' });
    expect(shapedRunOut({ days30: d, velocity: 2, runway: 3, timeZone: undefined, now: WED_NOON })).toEqual({ kind: 'none' });
  });

  describe('the house zone across the March DST change (America/New_York)', () => {
    it('at 23:30 on Sat 7 Mar (EST) today is the house Saturday, with 0.5 of 24 hours left', () => {
      const now = new Date('2026-03-08T04:30:00Z'); // 23:30 EST, already Sunday in UTC
      const d = days('2026-03-07', () => 2);
      // 0.5/24 = 0.0208 of a day left: a runway of 0.0213 outlasts today.
      expect(shapedRunOut({ days30: d, velocity: 1, runway: 0.0213, timeZone: NY, now })).toMatchObject({
        kind: 'same',
        date: '2026-03-08',
      });
      expect(shapedRunOut({ days30: d, velocity: 1, runway: 1, timeZone: NY, now })).toMatchObject({ kind: 'same', date: '2026-03-08' });
    });

    it('at 23:30 on Sun 8 Mar (EDT, a 23-hour day) today is the house Sunday, with 0.5 of 23 hours left', () => {
      const now = new Date('2026-03-09T03:30:00Z'); // 23:30 EDT, already Monday in UTC
      const d = days('2026-03-08', () => 2);
      // 0.5/23 = 0.0217 of a day left: the same 0.0213 runs out today.
      expect(shapedRunOut({ days30: d, velocity: 1, runway: 0.0213, timeZone: NY, now })).toMatchObject({
        kind: 'same',
        date: '2026-03-08',
      });
      expect(shapedRunOut({ days30: d, velocity: 1, runway: 1, timeZone: NY, now })).toMatchObject({ kind: 'same', date: '2026-03-09' });
    });

    it('a Sunday-heavy good walked from the house Sunday at 23:30 runs out on the house dates, not the UTC ones', () => {
      const now = new Date('2026-03-09T03:30:00Z');
      // Sun sells 8, every other day 1: usage a day 2.
      const r = shapedRunOut({ days30: days('2026-03-08', (wd) => (wd === 6 ? 8 : 1)), velocity: 2, runway: 4, timeZone: NY, now });
      expect(r.kind).toBe('shaped');
      if (r.kind !== 'shaped') throw new Error(r.kind);
      // Stock 8 at 1/2 a weekday: Mon..Sat use 6, so the next Sunday (15 Mar) crosses; flat 4 days lands Thu 12 Mar.
      expect(r.date).toBe('2026-03-15');
      expect(r.flat).toBe('2026-03-12');
      expect(r.line).toBe('Runs out about Sun 15 Mar (Sun uses about 8x a Mon)');
    });
  });
});
