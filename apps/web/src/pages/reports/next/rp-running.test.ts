/**
 * "Running total" on the till (r114 reports-g3). The last point is the
 * window's takings; the prior's last point is the prior's; a day with no check
 * adds 0; today is the dashed part point; ahead/behind is said at the last
 * whole day only; uneven coverage or a partly covered prior draws no prior.
 */
import { describe, expect, it } from 'vitest';
import { gapAtLastWholeDay, gapWords, runningOf } from './rp-running';
import { daysBetween, till } from './rp-registers-trade';

const FROM = '2026-09-02';
const TO = '2026-10-01';
const P_FROM = '2026-08-03';
const P_TO = '2026-09-01';

/** 60 house days in one read: the prior rings 100 and 2 checks a day (its day 5 rang nothing), the window 130 and 3. */
function payload(
  over: Record<string, unknown> = {},
  windowDay: (d: Record<string, unknown>, i: number) => Record<string, unknown> = (d) => d,
) {
  const priorSeries = daysBetween(P_FROM, P_TO)
    .filter((_, i) => i !== 4)
    .map((date) => ({ date, revenue: 100, checks: 2, pricedChecks: 2 }));
  const windowSeries = daysBetween(FROM, TO).map((date, i) =>
    windowDay({ date, revenue: 130, checks: 3, pricedChecks: 3 }, i),
  );
  const dailySeries = [...priorSeries, ...windowSeries] as Array<{
    revenue: number;
    checks: number;
  }>;
  return {
    posConnected: true,
    revenue: dailySeries.reduce((a, d) => a + d.revenue, 0),
    checkCount: dailySeries.reduce((a, d) => a + d.checks, 0),
    from: P_FROM,
    to: TO,
    days: 60,
    timezone: 'America/Los_Angeles',
    zoneUnset: false,
    dailySeries,
    ...over,
  };
}

const running = (raw: unknown, compare: boolean) =>
  till.view(till.select(raw), { days: 30, compare, currency: 'USD' }).running!;
const line = (raw: unknown, compare: boolean, key: 'takings' | 'checks') =>
  running(raw, compare).find((l) => l.key === key)!;
const last = <T>(xs: T[]) => xs[xs.length - 1];

describe('rp-running (pure)', () => {
  it('[REVERT-FAILS] sums day on day, a day with no check adds 0, and the prior lines up slot for slot', () => {
    const r = runningOf(
      ['a', 'b', 'c'],
      (d) => ({ a: 5, c: 2 })[d],
      ['x', 'y', 'z'],
      (d) => ({ x: 1, y: 1, z: 1 })[d],
    );
    expect(r.now).toEqual([5, 5, 7]);
    expect(r.prior).toEqual([1, 2, 3]);
    // A prior that does not line up with the window is not drawn at all.
    expect(
      runningOf(
        ['a', 'b'],
        () => 1,
        ['x'],
        () => 1,
      ).prior,
    ).toBeNull();
  });

  it('[REVERT-FAILS] the gap is read at the last whole day, never at today', () => {
    expect(gapAtLastWholeDay({ now: [10, 20, 90], prior: [5, 25, 30] })).toEqual({ day: 2, gap: -5 });
    expect(gapAtLastWholeDay({ now: [10], prior: [5] })).toBeNull();
    expect(gapAtLastWholeDay({ now: [10, 20], prior: null })).toBeNull();
    const f = (v: number) => `$${v}`;
    expect(gapWords({ day: 2, gap: -5 }, f)).toBe(
      'Behind the window before by $5 on day 2 (today is left out, still trading).',
    );
    expect(gapWords({ day: 4, gap: 0 }, f)).toMatch(/^Level with the window before on day 4/);
  });
});

describe('till: the running total (r114 g3)', () => {
  it('[REVERT-FAILS] offers Takings and Checks only: an average check does not sum', () => {
    expect(running(payload(), true).map((l) => l.key)).toEqual(['takings', 'checks']);
    expect(till.graphs).toContain('running');
  });

  it('[REVERT-FAILS] the last point is the window’s takings, the prior’s last point the prior’s, a quiet prior day adds 0', () => {
    const t = line(payload(), true, 'takings').series.data;
    expect(last(t).value).toBe(30 * 130);
    expect(last(t).prior).toBe(29 * 100);
    // Prior day 5 rang nothing: the prior's line stays flat across it.
    expect(t[4].prior).toBe(t[3].prior);
    const c = line(payload(), true, 'checks').series.data;
    expect(last(c).value).toBe(90);
    expect(last(c).prior).toBe(58);
  });

  it('[REVERT-FAILS] today is the dashed part point, said as so far today', () => {
    const t = line(payload(), false, 'takings').series.data;
    expect(last(t).part).toBe(true);
    expect(last(t).full).toMatch(/so far today/);
    expect(t.slice(0, -1).some((d) => d.part)).toBe(false);
  });

  it('[REVERT-FAILS] ahead or behind is stated at the last whole day, today left out', () => {
    // Day 29: 29 x 130 = 3,770 against 28 x 100 = 2,800 (the prior’s day 5 rang nothing); checks 87 against 56.
    const said = line(payload(), true, 'takings').said;
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^Ahead of the window before by \$970 on day 29 /);
    expect(line(payload(), true, 'checks').said[0]).toMatch(/^Ahead of the window before by 31 on day 29 /);
  });

  it('[REVERT-FAILS] uneven coverage draws no prior takings line and says why; checks still compare', () => {
    const uneven = payload({}, (d, i) => (i === 3 ? { ...d, pricedChecks: 2 } : d));
    const t = line(uneven, true, 'takings');
    expect(t.series.data.every((d) => d.prior === undefined)).toBe(true);
    expect(t.series.priorLabel).toBeUndefined();
    expect(t.said).toEqual([
      expect.stringMatching(/not drawn: 1 check in this window and 0 checks in the prior carried no total/),
    ]);
    expect(last(line(uneven, true, 'checks').series.data).prior).toBe(58);
  });

  it('[REVERT-FAILS] a prior the till only partly covers is not drawn, and says so', () => {
    const wired = daysBetween(P_FROM, P_TO)[10];
    const base = payload();
    const young = payload({
      firstCheckDay: wired,
      dailySeries: base.dailySeries.filter((d) => (d as unknown as { date: string }).date >= wired),
    });
    for (const l of running(young, true)) {
      expect(l.series.data.every((d) => d.prior === undefined)).toBe(true);
      expect(l.said).toEqual([expect.stringMatching(/first check is on/)]);
    }
  });

  it('compare off: no prior and nothing said', () => {
    for (const l of running(payload(), false)) {
      expect(l.series.data.every((d) => d.prior === undefined)).toBe(true);
      expect(l.said).toEqual([]);
    }
  });
});

describe('a day whose takings are not known (r114 g3 walk)', () => {
  it('[REVERT-FAILS] the pure sum is not flat across an unknown day: null from it to the end, a quiet day still adds 0', () => {
    const r = runningOf(['d1', 'd2', 'd3'], (d) => ({ d1: 1000, d2: null, d3: 1200 })[d], null, null, true);
    expect(r.now).toEqual([1000, null, null]);
    const quiet = runningOf(['d1', 'd2', 'd3'], (d) => ({ d1: 1000, d3: 1200 })[d], null, null, true);
    expect(quiet.now).toEqual([1000, 1000, 2200]);
    expect(gapAtLastWholeDay({ now: [1, null, 3], prior: [1, 2, 3] })).toBeNull();
  });

  it('[REVERT-FAILS] the till’s takings line stops at a day whose checks carried no total, and says so; checks keep summing', () => {
    const raw = payload({}, (d, i) => (i === 10 ? { ...d, revenue: null, pricedChecks: 0 } : d));
    const t = line(raw, true, 'takings');
    const day = t.series.data;
    expect(day[9].value).not.toBeNull();
    expect(day[10].value).toBeNull();
    expect(last(day).value).toBeNull();
    expect(t.said.join(' ')).toMatch(/The line stops at .*: that day's checks carried no total/);
    expect(last(line(raw, true, 'checks').series.data).value).toBe(90);
  });
});
