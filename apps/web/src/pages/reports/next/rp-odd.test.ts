/**
 * Days out of the ordinary (r115 reports-g2): rp-odd.ts judges each day
 * against its own weekday in the window, leave-one-out, by median and MAD.
 */
import { describe, expect, it } from 'vitest';
import { ODD_MIN_PEERS, oddDays, oddTip, type OddDay } from './rp-odd';
import { daysBetween } from './rp-registers-trade';
import { weekdayIndex } from './rp-format';

// 91 days, Mon 2026-08-31 .. Sun 2026-11-29: 13 of each weekday.
const shown = daysBetween('2026-08-31', '2026-11-29');
const today = shown[shown.length - 1];
const day = (date: string, revenue: number | null, checks = 10, pricedChecks: number | null = checks): OddDay => ({
  date,
  revenue,
  checks,
  pricedChecks,
});
// A spread on every weekday (MAD > 0): 1000 .. 1090 by day.
const usual = (i: number) => 1000 + ((i * 37) % 10) * 10;
const series = (patch: (date: string, i: number) => OddDay | null = () => null) =>
  shown.map((date, i) => patch(date, i) ?? day(date, usual(i)));
const flagged = (verdicts: ReturnType<typeof oddDays>) =>
  verdicts.flatMap((v, i) => (v ? [{ date: shown[i], ...v }] : []));

describe('oddDays', () => {
  it('[REVERT-FAILS] rings a big Tuesday and a dead Saturday, each against its own weekday', () => {
    const tue = shown.find((d) => weekdayIndex(d) === 1 && d > '2026-10-01')!;
    const sat = shown.find((d) => weekdayIndex(d) === 5 && d > '2026-10-15')!;
    const out = flagged(
      oddDays(series((date) => (date === tue ? day(date, 3100) : date === sat ? day(date, 120) : null)), shown, today),
    );
    expect(out.map((o) => [o.date, o.dir])).toEqual([
      [tue, 'high'],
      [sat, 'low'],
    ]);
    expect(out[0].n).toBe(12);
    expect(out[0].usual).toBeGreaterThanOrEqual(1000);
    expect(out[0].usual).toBeLessThanOrEqual(1090);
  });

  it('[REVERT-FAILS] two big nights on one weekday do not hide each other (median, not mean)', () => {
    const fridays = shown.filter((d) => weekdayIndex(d) === 4);
    const big = new Set([fridays[3], fridays[8]]);
    const out = flagged(oddDays(series((date) => (big.has(date) ? day(date, 9000) : null)), shown, today));
    expect(out.map((o) => o.date).sort()).toEqual([...big].sort());
  });

  it('[REVERT-FAILS] never judges today, however low it reads', () => {
    const out = oddDays(series((date) => (date === today ? day(date, 5) : null)), shown, today);
    expect(out[shown.length - 1]).toBeNull();
  });

  it('[REVERT-FAILS] never judges a day whose checks did not all carry a total, nor counts it a peer', () => {
    const tue = shown.find((d) => weekdayIndex(d) === 1 && d > '2026-10-01')!;
    // 3 of 10 checks priced: $310 is a floor, not a dead Tuesday.
    const out = oddDays(series((date) => (date === tue ? day(date, 310, 10, 3) : null)), shown, today);
    expect(out[shown.indexOf(tue)]).toBeNull();
    // Another Tuesday has 11 peers, not 12: the floor day is no peer.
    const other = shown.find((d) => weekdayIndex(d) === 1 && d < '2026-10-01')!;
    const spiked = oddDays(
      series((date) => (date === tue ? day(date, 310, 10, 3) : date === other ? day(date, 9000) : null)),
      shown,
      today,
    );
    expect(spiked[shown.indexOf(other)]?.n).toBe(11);
  });

  it('a closed day (no check) is neither judged nor a peer, never a $0 day', () => {
    const mondays = shown.filter((d) => weekdayIndex(d) === 0);
    const closed = new Set(mondays.slice(0, 3));
    const s = series().filter((d) => !closed.has(d.date));
    const out = oddDays(s, shown, today);
    for (const c of closed) expect(out[shown.indexOf(c)]).toBeNull();
    const spike = mondays[8];
    const out2 = oddDays(
      s.map((d) => (d.date === spike ? day(spike, 9000) : d)),
      shown,
      today,
    );
    expect(out2[shown.indexOf(spike)]?.n).toBe(9);
  });

  it(`[REVERT-FAILS] refuses with fewer than ${ODD_MIN_PEERS} peers (a 30-day window judges nothing)`, () => {
    const thirty = shown.slice(0, 30);
    const s = thirty.map((date, i) => (i === 8 ? day(date, 99999) : day(date, usual(i))));
    expect(oddDays(s, thirty, thirty[29]).every((v) => v === null)).toBe(true);
    // Six peers is enough: 7 Tuesdays in 49 days.
    const seven = shown.slice(0, 49);
    const s7 = seven.map((date, i) => (i === 8 ? day(date, 99999) : day(date, usual(i))));
    expect(oddDays(s7, seven, seven[48])[8]).toMatchObject({ dir: 'high', n: 6 });
  });

  it('[REVERT-FAILS] judges nothing when the peers all took the same (MAD 0)', () => {
    const flat = shown.map((date, i) => (i === 15 ? day(date, 4000) : day(date, 1000)));
    expect(oddDays(flat, shown, today).every((v) => v === null)).toBe(true);
  });

  it('a day near its usual is left alone', () => {
    expect(oddDays(series(), shown, today).every((v) => v === null)).toBe(true);
  });

  it('says the tip in the house words', () => {
    expect(oddTip('Tue Nov 10', '2026-11-10', '$3.1K', { dir: 'high', usual: 1400, n: 12 }, (v) => `$${v / 1000}K`)).toBe(
      'Tue Nov 10 took $3.1K; a usual Tuesday here is $1.4K (12 Tuesdays).',
    );
  });
});
