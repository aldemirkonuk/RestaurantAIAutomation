/**
 * Compare = year across the running total and the bridge (r114 reports-g4 meets g3 and g2):
 * the same weeks last year are never called the window before or the prior N days.
 * [REVERT-FAILS] marks the cases a named mutant fails.
 */
import { describe, expect, it } from 'vitest';
import { daysBetween, till } from './rp-registers-trade';
import { bridgeOf } from './rp-bridge';
import { gapWords } from './rp-running';

const FROM = '2026-09-02';
const TO = '2026-10-01';
const Y_FROM = '2025-09-03';
const Y_TO = '2025-10-02';

function payload(prior: Record<string, unknown> = {}) {
  const dailySeries = daysBetween(FROM, TO).map((date) => ({ date, revenue: 130, checks: 3, pricedChecks: 3 }));
  const yearSeries = daysBetween(Y_FROM, Y_TO).map((date) => ({ date, revenue: 100, checks: 2, pricedChecks: 2 }));
  return {
    posConnected: true,
    revenue: 30 * 130,
    checkCount: 90,
    pricedCheckCount: 90,
    from: FROM,
    to: TO,
    days: 30,
    timezone: 'America/Los_Angeles',
    zoneUnset: false,
    dailySeries,
    prior: { from: Y_FROM, to: Y_TO, revenue: 3000, checkCount: 60, pricedCheckCount: 60, dailySeries: yearSeries, ...prior },
  };
}
const view = (raw: unknown, compare: 'year') => till.view(till.select(raw), { days: 30, compare, currency: 'USD' });
const WINDOW = /window before|the prior|prior window/i;

describe('last year is not called the window before', () => {
  it('[REVERT-FAILS] the running total names last year in its dashed line and in how far ahead it stands', () => {
    const r = view(payload(), 'year').running!.find((l) => l.key === 'takings')!;
    expect(r.series.priorLabel).toBe('the same 30 days last year, summed the same way');
    expect(r.said.join(' ')).toMatch(/Ahead of the same weeks last year by .* on day 29/);
    expect(r.said.join(' ')).not.toMatch(WINDOW);
  });

  it('[REVERT-FAILS] a running total that cannot draw last year says so in last year’s words', () => {
    const r = view(payload({ pricedCheckCount: 59 }), 'year').running!.find((l) => l.key === 'takings')!;
    expect(r.said.join(' ')).toMatch(/^The same weeks last year are not drawn/);
    expect(r.said.join(' ')).not.toMatch(WINDOW);
  });

  it('[REVERT-FAILS] the bridge starts at last year’s same weeks and refuses in the same words', () => {
    const b = view(payload(), 'year').bridge!;
    expect('bridge' in b && b.bridge.bars[0]).toMatchObject({ label: 'Last year', full: expect.stringMatching(/^Same weeks last year: /) });
    const uneven = view(payload({ pricedCheckCount: 59 }), 'year').bridge!;
    expect('refused' in uneven && uneven.refused).toMatch(/against the same weeks last year is not stated.*in last year’s carried/);
    expect(bridgeOf({ from: FROM, to: TO, dailySeries: [], prior: null }, 0, undefined, true)).toHaveProperty('refused');
    expect(gapWords({ day: 3, gap: 1 }, String, 'the same weeks last year')).toMatch(/^Ahead of the same weeks last year by 1/);
  });
});
