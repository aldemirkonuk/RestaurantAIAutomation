/**
 * "What moved it" (reports-r114-g2), the pure half: the bridge's steps net to
 * the change "Against the prior window" states, to the cent, over whole days.
 * [REVERT-FAILS] marks the cases a named mutant of rp-bridge.ts fails.
 */
import { describe, expect, it } from 'vitest';
import { bridgeOf, unevenWords, type BridgeInput } from './rp-bridge';
import { daysBetween } from './rp-registers-trade';

const series = (from: string, to: string, at: (date: string, i: number) => number | null) =>
  daysBetween(from, to).map((date, i) => ({ date, revenue: at(date, i) }));

// 30 days Sep 2..Oct 1 2026 (a Wednesday to a Thursday) against Aug 3..Sep 1.
const W_FROM = '2026-09-02';
const W_TO = '2026-10-01';
const P_FROM = '2026-08-03';
const P_TO = '2026-09-01';

function input(over: Partial<BridgeInput> = {}): BridgeInput {
  return {
    from: W_FROM,
    to: W_TO,
    dailySeries: series(W_FROM, W_TO, (_, i) => 100.1 + i * 3.37),
    prior: { from: P_FROM, to: P_TO, dailySeries: series(P_FROM, P_TO, (_, i) => 90.05 + (i % 7) * 11.11), unpriced: 0 },
    ...over,
  };
}

const ok = (a: ReturnType<typeof bridgeOf>) => {
  if (!('bridge' in a)) throw new Error(`refused: ${a.refused}`);
  return a.bridge;
};

describe('the bridge nets to the change, whole days only', () => {
  it('[REVERT-FAILS] its steps sum to now - before, to the cent, with today and the prior last day left out', () => {
    const w = input();
    const b = ok(bridgeOf(w, 0));
    const steps = b.bars.filter((x) => x.kind !== 'end');
    const stepCents = steps.reduce((a, x) => a + Math.round(x.value * 100), 0);
    const sum = (s: BridgeInput['dailySeries'], skip: string) =>
      s.filter((d) => d.date !== skip).reduce((a, d) => a + Math.round((d.revenue ?? 0) * 100), 0);
    expect(stepCents).toBe(sum(w.dailySeries, W_TO) - sum(w.prior!.dailySeries, P_TO));
    expect(Math.round(b.before * 100)).toBe(sum(w.prior!.dailySeries, P_TO));
    expect(Math.round(b.now * 100)).toBe(sum(w.dailySeries, W_TO));
    expect(b.bars[0]).toMatchObject({ key: 'before', kind: 'end', base: 0 });
    expect(b.bars[8]).toMatchObject({ key: 'now', kind: 'end', base: 0 });
  });

  it('[REVERT-FAILS] a huge today moves nothing: it is part-rung', () => {
    const plain = ok(bridgeOf(input(), 0));
    const w = input();
    const loud = ok(
      bridgeOf({ ...w, dailySeries: w.dailySeries.map((d) => (d.date === W_TO ? { ...d, revenue: 99_999 } : d)) }, 0),
    );
    expect(loud.bars.map((x) => x.value)).toEqual(plain.bars.map((x) => x.value));
  });

  it('[REVERT-FAILS] the steps run Monday to Sunday whatever their size', () => {
    const w = input({
      dailySeries: series(W_FROM, W_TO, (d) => (new Date(`${d}T12:00:00Z`).getUTCDay() === 5 ? 900 : 100)),
    });
    const b = ok(bridgeOf(w, 0));
    expect(b.bars.map((x) => x.label)).toEqual(['Before', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Now']);
  });

  it('a loss stands on the level it falls to, a gain on the level it rises from', () => {
    const w = input({
      dailySeries: series(W_FROM, W_TO, () => 100),
      prior: { from: P_FROM, to: P_TO, dailySeries: series(P_FROM, P_TO, () => 100), unpriced: 0 },
    });
    const flat = ok(bridgeOf(w, 0));
    expect(flat.bars.slice(1, 8).every((x) => x.kind === 'flat' || x.kind === 'up' || x.kind === 'down')).toBe(true);
    const mondayDown = ok(
      bridgeOf(
        { ...w, dailySeries: w.dailySeries.map((d) => (new Date(`${d.date}T12:00:00Z`).getUTCDay() === 1 ? { ...d, revenue: 40 } : d)) },
        0,
      ),
    );
    const mon = mondayDown.bars[1];
    const level = mondayDown.bars[0].size;
    expect(mon.kind).toBe('down');
    expect(mon.value).toBeLessThan(0);
    expect(mon.base + mon.size).toBeCloseTo(level, 6);
  });

  it('[REVERT-FAILS] each step names how many of its weekday each window holds', () => {
    // Whole days Sep 2..Sep 30 hold 5 Wednesdays (2, 9, 16, 23, 30); Aug 3..Aug 31 hold 4 (5, 12, 19, 26).
    const b = ok(bridgeOf(input(), 0));
    expect(b.bars.find((x) => x.key === 'Wed')?.note).toBe('5 Wednesdays now, 4 before');
    expect(b.bars.find((x) => x.key === 'Fri')?.note).toBe('4 Fridays now, 4 before');
  });
});

describe('a weekday is counted by the calendar, not by the checks', () => {
  it('[REVERT-FAILS] a Wednesday the till rang nothing on is still one of the window’s Wednesdays', () => {
    const w = input();
    const sparse = { ...w, dailySeries: w.dailySeries.filter((d) => d.date !== '2026-09-09') };
    const b = ok(bridgeOf(sparse, 0));
    expect(b.bars.find((x) => x.key === 'Wed')?.note).toBe('5 Wednesdays now, 4 before');
  });
});

describe('refused in a sentence, never drawn', () => {
  it('[REVERT-FAILS] uneven coverage gives the till’s own sentence', () => {
    expect(bridgeOf(input(), 2)).toEqual({ refused: unevenWords(2, 0) });
    const w = input();
    expect(bridgeOf({ ...w, prior: { ...w.prior!, unpriced: 1 } }, 0)).toEqual({ refused: unevenWords(0, 1) });
  });

  it('[REVERT-FAILS] a compared window the till only partly covers', () => {
    const a = bridgeOf(input({ prior: null, priorBeganAt: '2026-08-20' }), 0);
    expect('refused' in a && a.refused).toMatch(/first check is on .*no whole window/);
  });

  it('no compared window', () => {
    expect('refused' in bridgeOf(input({ prior: null }), 0)).toBe(true);
  });
});
