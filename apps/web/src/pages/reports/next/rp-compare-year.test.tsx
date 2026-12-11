/**
 * Compare against "Same weeks last year" (r114 reports-g4): one read,
 * `?days=N&compare=year`, never doubled; the gateway moves the window back 364
 * days so each weekday meets its own. Every rule of the window before applies:
 * today and its matching day are left out, uneven coverage states no change, a
 * year the till only partly covers is held back.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TillWindowPicker } from './Cutting';
import { daysBetween, till, tillAnswersCompare, yearOffered } from './rp-registers-trade';

const FROM = '2026-09-02';
const TO = '2026-10-01';
const Y_FROM = '2025-09-03';
const Y_TO = '2025-10-02';

/** The gateway's `compare=year` answer: 130 and 3 checks a day now, 100 and 2 a day the same weeks last year. */
function payload(over: Record<string, unknown> = {}, prior: Record<string, unknown> = {}) {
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
    ...over,
  };
}

const view = (raw: unknown, compare: 'year' | 'prior' | false = 'year') =>
  till.view(till.select(raw), { days: 30, compare, currency: 'USD' });
const fig = (raw: unknown, label: string) => view(raw).figures.find((f) => f.label === label);

describe('till: the same weeks last year', () => {
  it('[REVERT-FAILS] reads ?days=N&compare=year, never doubled; offered for 7, 30 and 90, not 365', () => {
    expect(till.path!('r1', { days: 30, compare: 'year' })).toBe('/analytics/pos-revenue/r1?days=30&compare=year');
    expect(till.shownPath!('r1', { days: 30, compare: 'year' })).toBeNull();
    // The window before reads as it always did, from `true` too (callers and links before r114).
    expect(till.path!('r1', { days: 30, compare: 'prior' })).toBe('/analytics/pos-revenue/r1?days=60');
    expect(till.path!('r1', { days: 30, compare: true })).toBe('/analytics/pos-revenue/r1?days=60');
    expect([7, 30, 90, 365].map(yearOffered)).toEqual([true, true, true, false]);
    expect(till.path!('r1', { days: 365, compare: 'year' })).toBe('/analytics/pos-revenue/r1?days=365');
  });

  it('[REVERT-FAILS] says last year’s takings and the change over whole days, today and its matching day left out', () => {
    expect(fig(payload(), 'Same 30 days last year')!.value).toBe('$3,000');
    // (3,900 - 130) against (3,000 - 100): +30.0%.
    expect(fig(payload(), 'Against the same weeks last year')!.value).toBe('+30.0%');
    expect(tillAnswersCompare(till.select(payload()), { days: 30, compare: 'year' })).toBe(true);
    // The card's checks are this read's own: no doubled read to cut them from.
    expect(fig(payload(), 'Checks')!.value).toBe('90');
  });

  it('[REVERT-FAILS] names both spans and says holidays move; the dashed line is last year’s, day for day', () => {
    const v = view(payload());
    expect(v.notes.join(' ')).toMatch(/Set against Sep 3 to Oct 2 last year: 364 days back.*Holidays move/);
    expect(v.cats!.priorLabel).toBe('the same 30 days last year');
    expect(v.cats!.data.every((d) => d.prior === 100)).toBe(true);
  });

  it('[REVERT-FAILS] a check with no total last year leaves the change unsaid', () => {
    const uneven = payload({}, { pricedCheckCount: 59 });
    expect(fig(uneven, 'Against the same weeks last year')!.value).toBe('—');
    expect(view(uneven).notes.join(' ')).toMatch(/not stated: 0 checks in this window and 1 check in last year’s carried no total/);
  });

  it('[REVERT-FAILS] a year the till only partly covers is held back, never read as quiet days', () => {
    const young = payload({}, { since: '2025-09-20', revenue: null, checkCount: null, pricedCheckCount: null });
    expect(fig(young, 'Same 30 days last year')).toBeUndefined();
    const against = fig(young, 'Against the same weeks last year')!;
    expect(against.value).toBe('—');
    expect(against.note).toMatch(/first check is on .* inside the same weeks last year/);
    expect(view(young).cats!.data.every((d) => d.prior === undefined)).toBe(true);
  });

  it('a refusal or a gateway without last year is said; compare off draws none of it', () => {
    const refused = payload({ prior: undefined, priorRefused: 'Same weeks last year reads windows of up to 364 days.' });
    expect(view(refused).notes).toContain('Same weeks last year reads windows of up to 364 days.');
    expect(view(payload({ prior: undefined })).notes.join(' ')).toMatch(/answered without last year’s same weeks/);
    const off = view(payload(), false);
    expect(off.cats!.data.every((d) => d.prior === undefined)).toBe(true);
    expect(off.figures.some((f) => f.label.startsWith('Same') || f.label.startsWith('Against'))).toBe(false);
  });
});

describe('the compare chips: the window before, or the same weeks last year', () => {
  it('[REVERT-FAILS] offers both up to 90 days, one at a time; pressing the one held lets go', () => {
    const onCompare = vi.fn();
    const { rerender } = render(<TillWindowPicker days={30} onChange={() => {}} compare="year" onCompare={onCompare} />);
    const year = screen.getByRole('button', { name: 'Same weeks last year' });
    const prior = screen.getByRole('button', { name: 'Against the prior 30 days' });
    expect(year.getAttribute('aria-pressed')).toBe('true');
    expect(prior.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(year);
    expect(onCompare).toHaveBeenLastCalledWith(false);
    fireEvent.click(prior);
    expect(onCompare).toHaveBeenLastCalledWith(true);
    rerender(<TillWindowPicker days={30} onChange={() => {}} compare="prior" onCompare={onCompare} />);
    fireEvent.click(screen.getByRole('button', { name: 'Same weeks last year' }));
    expect(onCompare).toHaveBeenLastCalledWith('year');
  });

  it('[REVERT-FAILS] at 365 days neither is offered, and it says why', () => {
    render(<TillWindowPicker days={365} onChange={() => {}} onCompare={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Same weeks last year' })).toBeNull();
    expect(screen.getByRole('note').textContent).toMatch(/no compare is offered at 365 days/);
  });
});
