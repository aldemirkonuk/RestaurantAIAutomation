/**
 * Goals drawn as bullet bars (r110 g3): each bar is the goal's share of its
 * own target, a 2 px tick marks where the schedule says it should be by now
 * (expectedByNow / target × 100), and a dashed rule at 100 is the target. A
 * target of 0 is not a share: no bar, counted as could not be scored. No
 * deadline, no tick, and the tip says why. A withheld reading gets no tick.
 */
import { cloneElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      cloneElement(children, { width: 800, height: 320 } as never),
  };
});

import { CatPlot } from './rp-plot';
import { goals } from './rp-registers-goals';

afterEach(cleanup);

/** One entry as the gateway sends it (goals.service.ts getGoalProgress). */
const entry = (id: string, over: Record<string, unknown> = {}, goal: Record<string, unknown> = {}) => ({
  goal: { id, name: `Goal ${id}`, metric_key: 'covers', direction: 'at_least', deadline: '2026-12-31', period: 'custom', ...goal },
  metricLabel: 'Covers',
  unit: 'count',
  current: 12,
  target: 30,
  progressPct: 0.4,
  expectedByNow: 15,
  onTrack: false,
  daysLeft: 34,
  ...over,
});
const view = (entries: unknown[]) => goals.view(goals.select({ goals: entries, total: entries.length }), { days: 30, currency: 'USD' });
const cat = (v: ReturnType<typeof view>, name: string) => v.cats!.data.find((d) => d.full === name)!;

describe('goals as bullet bars', () => {
  it('[REVERT-FAILS] the tick is where the schedule says: 15 of a target of 30 is 50, not the current 40', () => {
    const v = view([entry('a')]);
    expect(cat(v, 'Goal a').value).toBe(40);
    expect(cat(v, 'Goal a').mark).toBe(50);
    expect(v.cats!.refs).toEqual([{ y: 100, label: 'the target' }]);
    expect(cat(v, 'Goal a').note).toBe(
      '12 of a target of 30; the schedule says 15 by now. Behind the pace this goal needs, 34 days left. There is not enough history to project the deadline, so none is drawn.',
    );
  });

  it('[REVERT-FAILS] a target of 0 draws no bar and counts as could not be scored', () => {
    const v = view([entry('a'), entry('zero', { target: 0, progressPct: 0, expectedByNow: 0, current: 5 })]);
    expect(v.cats!.data.map((d) => d.full)).toEqual(['Goal a']);
    expect(v.figures.find((f) => f.label === 'Could not be scored')!.value).toBe('1');
  });

  it('[REVERT-FAILS] an average check that is not known draws no bar, no 0, and says why (r113 reports-2)', () => {
    // The gateway's refusal when every check in the window is unpriced (check-average.ts).
    const why =
      "The average check is not known: none of the 2 checks in this window carries a total, so an average would read 0 rather than true. It is read once the till sends a check's total.";
    const unknown = {
      goal: { id: 'avg', name: 'Average check', metric_key: 'avg_check', direction: 'at_least', deadline: '2026-12-31', period: 'custom', current_value: null },
      unreadable: true,
      reason: why,
      zoneUnset: false,
    };
    const v = view([entry('a'), unknown]);
    expect(v.cats!.data.map((d) => d.full)).toEqual(['Goal a']);
    expect(v.figures.find((f) => f.label === 'Could not be scored')!.value).toBe('1');
    const row = v.table!.rows.find((r) => r.key === 'avg')!;
    expect(row.cells[1]).toBe('—');
  });

  it('[REVERT-FAILS] no deadline gives no tick, and the tip says why', () => {
    const v = view([entry('n', { expectedByNow: null, onTrack: null, daysLeft: null }, { deadline: null })]);
    expect(cat(v, 'Goal n').mark).toBeNull();
    expect(cat(v, 'Goal n').note).toBe('12 of a target of 30. No deadline, so there is no schedule to be ahead or behind of.');
  });

  it('a deadline with no pace read gives no tick and the gateway’s own sentence', () => {
    const unread = 'The pace is not computed: set the house’s time zone.';
    const v = view([entry('z', { expectedByNow: null, onTrack: null, paceUnread: unread })]);
    expect(cat(v, 'Goal z').mark).toBeNull();
    expect(cat(v, 'Goal z').note).toContain(unread);
  });

  it('[REVERT-FAILS] a withheld reading gets no tick and no figure in the tip', () => {
    const v = view([entry('w', { current: null })]);
    const w = cat(v, 'Goal w');
    expect(w.mark).toBeNull();
    expect(w.note).not.toMatch(/\d+ of a target/);
    expect(w.note).not.toContain('15');
  });

  it('[REVERT-FAILS] a ceiling goal says used and allows, and says over in words', () => {
    const v = view([entry('c', { current: 49, target: 30, progressPct: 49 / 30, expectedByNow: 20, onTrack: false }, { direction: 'at_most' })]);
    const c = cat(v, 'Goal c');
    expect(c.mark).toBe(66.7);
    expect(c.note).toMatch(/^49 of a limit of 30 used; the schedule allows 20 by now\. That is more than the schedule allows by now\./);
  });

  it('[REVERT-FAILS] a level metric (average check) gets no tick and no schedule words, and is read against its target', () => {
    const v = view([entry('k', { unit: 'currency', current: 48, target: 60, progressPct: 0.8, expectedByNow: 30, onTrack: true }, { metric_key: 'avg_check' })]);
    const k = cat(v, 'Goal k');
    expect(k.mark).toBeNull();
    expect(k.note).not.toMatch(/schedule says|by now/);
    expect(k.note).toContain('read against its target, not a schedule. Short of the target.');
  });

  it('[REVERT-FAILS] a days-of-stock ceiling under its limit says inside the limit, never "more than the schedule allows"', () => {
    const v = view([entry('s', { unit: 'days', current: 25, target: 30, progressPct: 25 / 30, expectedByNow: 15, onTrack: false }, { metric_key: 'days_of_inventory', direction: 'at_most' })]);
    const s = cat(v, 'Goal s');
    expect(s.mark).toBeNull();
    expect(s.note).not.toMatch(/schedule allows|more than the schedule/);
    expect(s.note).toContain('Inside the limit.');
  });

  it('[REVERT-FAILS] a ceiling inside the 10% the pace allows (21 against 20) is not called over', () => {
    const v = view([entry('p', { current: 21, target: 30, progressPct: 0.7, expectedByNow: 20, onTrack: true }, { direction: 'at_most', metric_key: 'purchase_spend' })]);
    const p = cat(v, 'Goal p');
    expect(p.note).toContain('the schedule allows 20 by now.');
    expect(p.note).not.toContain('more than the schedule allows');
    // A ceiling's pace is said in its own words once #1594 is in ("Within the schedule this limit allows").
    expect(p.note).toMatch(/On the pace this goal needs|Within the schedule this limit allows/);
  });

  it('[REVERT-FAILS] the drawing puts one 2 px tick per scheduled goal on the value axis, and the target rule', () => {
    const v = view([entry('a'), entry('b', { current: 24, progressPct: 0.8, expectedByNow: 27 }), entry('n', { expectedByNow: null, onTrack: null }, { deadline: null })]);
    const { container } = render(<CatPlot series={v.cats!} kind="bars" />);
    const ticks = Array.from(container.querySelectorAll('line.rp-mark'));
    expect(ticks.map((t) => Number(t.getAttribute('data-mark')))).toEqual([50, 90]);
    expect(ticks[0].getAttribute('stroke-width')).toBe('2');
    // On the value axis: the 90 tick is higher on the page than the 50 tick, both inside the plot.
    const y = (t: Element) => Number(t.getAttribute('y1'));
    expect(y(ticks[1])).toBeLessThan(y(ticks[0]));
    for (const t of ticks) expect(y(t)).toBeGreaterThan(0);
    for (const t of ticks) expect(y(t)).toBeLessThan(320);
    expect(container.textContent).toContain('the target');
    expect(container.querySelector('.rp-plot-cap')!.textContent).toContain('the tick is where the schedule says it should be by now');
    fireEvent.focus(container.querySelector('.recharts-surface')!);
    expect(screen.getByTestId('rp-plot-live').textContent).toContain('the schedule says 15 by now');
  });
});

describe('an average check keeps its cents (r115)', () => {
  const avg = (current: number, target: number, direction = 'at_least') =>
    view([entry('avg', { metricLabel: 'Average check', unit: 'currency', current, target, progressPct: current / target }, { metric_key: 'avg_check', direction })]);

  it('[REVERT-FAILS] 24.6 against 25 never reads "$25 of a target of $25 ... Short of the target."', () => {
    const v = avg(24.6, 25);
    expect(cat(v, 'Goal avg').note).toMatch(/^\$24\.60 of a target of \$25\.00\. .*Short of the target\.$/);
    expect(v.table!.rows[0].cells.slice(1, 3)).toEqual(['$24.60', '$25.00']);
  });

  it('[REVERT-FAILS] 25.4 against a limit of 25 says both figures', () => {
    expect(cat(avg(25.4, 25, 'at_most'), 'Goal avg').note).toMatch(/^\$25\.40 of a limit of \$25\.00 used\. .*Over the limit\.$/);
  });

  it('a running total of money still reads in whole units', () => {
    const v = view([entry('r', { unit: 'currency', current: 902.2, target: 950 }, { metric_key: 'wine_revenue' })]);
    expect(cat(v, 'Goal r').note).toMatch(/^\$902 of a target of \$950/);
  });
});
