/**
 * The running share (r111 g1): over every ranked row, in Highest order, and
 * refused when the whole cannot be said.
 */
import { describe, expect, it } from 'vitest';
import { highOrder, runningShare } from './rp-pareto';
import { rankSlice } from './rp-rank';

describe('runningShare', () => {
  it('[REVERT-FAILS] the denominator is every row, not the rows a card draws', () => {
    // 20 rows; a card draws 14. The 14th row must not read 100%.
    const values = Array.from({ length: 20 }, (_, i) => 20 - i); // 20..1, total 210
    const r = runningShare(values);
    if (!r.ok) throw new Error('refused');
    expect(r.total).toBe(210);
    expect(r.values[0]).toBeCloseTo(20 / 210, 12);
    // The 14th largest: 20+19+...+7 = 189.
    expect(r.values[13]).toBeCloseTo(189 / 210, 12);
    expect(r.values[19]).toBe(1);
  });

  it('[REVERT-FAILS] runs largest first whatever order the rows arrive in, aligned with the input', () => {
    const r = runningShare([10, 50, 40]);
    if (!r.ok) throw new Error('refused');
    // 50 first (0.5), then 40 (0.9), then 10 (1).
    expect(r.values).toEqual([1, 0.5, 0.9]);
  });

  it('keeps a tie in the register order, as Highest draws it', () => {
    const values = [30, 50, 30, 10];
    expect(highOrder(values)).toEqual([1, 0, 2, 3]);
    const drawn = rankSlice(
      values.map((v, i) => ({ label: `r${i}`, value: v })),
      undefined,
      10,
      'high',
    ).data.map((c) => Number(c.label.slice(1)));
    expect(highOrder(values)).toEqual(drawn);
    const r = runningShare(values);
    if (!r.ok) throw new Error('refused');
    expect(r.values[0]).toBeCloseTo(80 / 120, 12);
    expect(r.values[2]).toBeCloseTo(110 / 120, 12);
  });

  it('[REVERT-FAILS] a negative row refuses the share, with the count', () => {
    expect(runningShare([100, -20, 50])).toEqual({ ok: false, why: 'negative', count: 1 });
  });

  it('a row with no known value refuses the share, with the count', () => {
    expect(runningShare([100, null, Number.NaN, 5])).toEqual({ ok: false, why: 'unknown', count: 2 });
  });

  it('a whole of nothing has no share; a $0 row inside a real whole is a real 0', () => {
    expect(runningShare([0, 0])).toEqual({ ok: false, why: 'zero', count: 2 });
    expect(runningShare([])).toEqual({ ok: false, why: 'zero', count: 0 });
    const r = runningShare([0, 40]);
    if (!r.ok) throw new Error('refused');
    expect(r.values).toEqual([1, 1]);
  });
});
