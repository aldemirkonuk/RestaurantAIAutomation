/**
 * "Only these weekdays" on the till (r115 reports-g1): the till's view draws
 * only the picked days on line, bars, area, bars-and-a-line, table and the
 * heat map's rows; running total and bridge are not offered; the 7-day trail is
 * hidden; the prior is drawn only against last year's same weeks; the chips
 * sit in the till controls and the link carries wd.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { till, daysBetween, type TillWindow } from './rp-registers-trade';
import Cutting, { TillWindowPicker } from './Cutting';
import { flatShareUrl } from './CuttingFlat';
import { cannotDraw } from './rp-strip';
import { weekdayIndex } from './rp-format';

// 90 house days to Fri 2026-11-27.
const span = daysBetween('2026-08-30', '2026-11-27');
const series = (dates: string[]) => dates.map((date, i) => ({ date, revenue: 100 + i, checks: 4, pricedChecks: 4 }));
const raw = (extra: object = {}) => ({
  posConnected: true,
  from: span[0],
  to: span[span.length - 1],
  days: 90,
  timezone: 'America/Detroit',
  zoneUnset: false,
  revenue: 1,
  checkCount: 1,
  pricedCheckCount: 1,
  dailySeries: series(span),
  ...extra,
});
const read = (r: unknown) => till.select(r) as TillWindow;
const FRI_SAT = [4, 5];

describe('the till draws only the picked weekdays', () => {
  it('[REVERT-FAILS] line, bars and area draw 25 of 90 days, each a Friday or Saturday', () => {
    const view = till.view(read(raw()), { days: 90, currency: 'EUR', weekdays: FRI_SAT });
    const data = view.cats!.data;
    expect(data).toHaveLength(25);
    const kept = span.filter((d) => FRI_SAT.includes(weekdayIndex(d)));
    expect(data.map((d) => d.value)).toEqual(kept.map((d) => 100 + span.indexOf(d)));
    expect(view.notes[0]).toMatch(/^Fridays and Saturdays: 25 of 90 days drawn, €[\d,.]+ taken on them\. The figures above cover every day\.$/);
  });

  it('[REVERT-FAILS] the caption figure sums exactly the drawn days', () => {
    const view = till.view(read(raw()), { days: 90, currency: 'EUR', weekdays: FRI_SAT });
    const sum = view.cats!.data.reduce((a, d) => a + (d.value ?? 0), 0);
    expect(view.notes[0]).toContain(`€${sum.toLocaleString('en-US')}`);
  });

  it('[REVERT-FAILS] hides the 7-day trail while filtering, keeps checks and average', () => {
    const on = till.view(read(raw()), { days: 90, currency: 'EUR', weekdays: FRI_SAT });
    expect(on.cats!.measures!.map((m) => m.key)).toEqual(['checks', 'avg']);
    expect(on.cats!.measures![0].values).toHaveLength(25);
    const off = till.view(read(raw()), { days: 90, currency: 'EUR' });
    expect(off.cats!.measures!.map((m) => m.key)).toContain('trail7');
  });

  it('[REVERT-FAILS] a stretch on the drawing reads those drawn days, mapped back to the window', () => {
    const view = till.view(read(raw()), { days: 90, currency: 'EUR', weekdays: [4] });
    const s = view.cats!.stretch!(0, 1)!;
    const fridays = span.filter((d) => weekdayIndex(d) === 4);
    const taken = 100 + span.indexOf(fridays[0]) + 100 + span.indexOf(fridays[1]);
    expect(JSON.stringify(s)).toContain(taken.toLocaleString('en-US'));
  });

  it('[REVERT-FAILS] the running total is not offered; the heat map and the table keep the picked days', () => {
    const view = till.view(read(raw()), { days: 90, currency: 'EUR', weekdays: FRI_SAT });
    expect(cannotDraw(view, 'running')).toBe(true);
    expect(view.matrix!.rows).toEqual(['Fri', 'Sat']);
    expect(view.matrix!.cells).toHaveLength(25);
    expect(view.table!.rows).toHaveLength(25);
    const off = till.view(read(raw()), { days: 90, currency: 'EUR' });
    expect(cannotDraw(off, 'running')).toBe(false);
    expect(off.matrix!.rows).toHaveLength(7);
  });

  it('[REVERT-FAILS] the window before is said, not drawn: its slot i is another weekday', () => {
    const doubled = daysBetween('2026-06-01', '2026-11-27');
    const view = till.view(read(raw({ from: doubled[0], days: 180, dailySeries: series(doubled) })), {
      days: 90,
      currency: 'EUR',
      compare: 'prior',
      weekdays: FRI_SAT,
    });
    expect(view.cats!.data.some((d) => d.prior != null)).toBe(false);
    expect(view.notes.join(' ')).toMatch(/The window before is not drawn while only some weekdays are/);
  });

  it('[REVERT-FAILS] last year\'s same weeks are drawn, slot for slot with the picked days', () => {
    const lastYear = daysBetween('2025-08-31', '2025-11-28');
    const view = till.view(
      read(
        raw({
          prior: { from: lastYear[0], to: lastYear[89], revenue: 1, checkCount: 1, pricedCheckCount: 1, dailySeries: series(lastYear).map((d, i) => ({ ...d, revenue: 5000 + i })) },
        }),
      ),
      { days: 90, currency: 'EUR', compare: 'year', weekdays: [4] },
    );
    const data = view.cats!.data;
    const keep = span.map((d, i) => [d, i] as const).filter(([d]) => weekdayIndex(d) === 4);
    expect(data.map((d) => d.prior)).toEqual(keep.map(([, i]) => 5000 + i));
    for (const [, i] of keep) expect(weekdayIndex(lastYear[i])).toBe(4);
  });

  it('[REVERT-FAILS] is not applied by week, nor at 7 days', () => {
    const week = till.view(read(raw()), { days: 90, currency: 'EUR', grain: 'week', weekdays: FRI_SAT });
    expect(week.notes.join(' ')).not.toMatch(/days drawn/);
    expect(week.cats!.data).toHaveLength(14);
  });
});

describe('the weekday chips in the till controls', () => {
  it('[REVERT-FAILS] seven 44px chips at Day by 30+ days, each toggling the pick', () => {
    const onWeekdays = vi.fn();
    render(<TillWindowPicker days={90} onChange={() => {}} grain="day" onGrain={() => {}} weekdays={[4]} onWeekdays={onWeekdays} />);
    const group = screen.getByRole('group', { name: 'Only these weekdays' });
    const chips = group.querySelectorAll('button');
    expect(chips).toHaveLength(7);
    for (const c of chips) expect(c.className).toContain('rp-chip'); // 44px on a phone: rp-hit-area.test.tsx
    expect(screen.getByRole('button', { name: 'Fri' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Sat' }));
    expect(onWeekdays).toHaveBeenCalledWith([4, 5]);
  });

  it('[REVERT-FAILS] no chips by week, nor at 7 days', () => {
    const { rerender } = render(
      <TillWindowPicker days={90} onChange={() => {}} grain="week" onGrain={() => {}} onWeekdays={() => {}} />,
    );
    expect(screen.queryByRole('group', { name: 'Only these weekdays' })).toBeNull();
    rerender(<TillWindowPicker days={7} onChange={() => {}} onWeekdays={() => {}} />);
    expect(screen.queryByRole('group', { name: 'Only these weekdays' })).toBeNull();
  });

  it('[REVERT-FAILS] the card keeps its chips on the filtered heat map, so the filter is undone where it is seen; the running total has none', () => {
    const card = (graph: 'heatmap' | 'running', weekdays: number[] | null) => (
      <MemoryRouter>
        <Cutting
          id="till"
          graph={graph}
          register={{ data: read(raw()), loading: false, failure: null, refetch: () => {} } as never}
          ctx={{ days: 90, currency: 'EUR', grain: 'day', weekdays }}
          arranging={false}
          swapOptions={[]}
          arrange={{ picked: null } as never}
          onGraph={() => {}}
          onSwap={() => {}}
          onRemove={() => {}}
          onDays={() => {}}
          onGrain={() => {}}
          onWeekdays={() => {}}
        />
      </MemoryRouter>
    );
    const chips = () => screen.queryByRole('group', { name: 'Only these weekdays' });
    const { rerender } = render(card('heatmap', [4]));
    expect(chips()).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Fri' })).toHaveAttribute('aria-pressed', 'true');
    rerender(card('running', null));
    expect(chips()).toBeNull();
    // A stored running total under a filtering link falls back to a drawing that carries the chips.
    rerender(card('running', [4]));
    expect(chips()).not.toBeNull();
  });

  it('[REVERT-FAILS] the shared link carries wd', () => {
    expect(flatShareUrl('https://x.test', '?flat=till&days=90&wd=fri,sat&house=1')).toBe(
      'https://x.test/reports?flat=till&days=90&wd=fri%2Csat',
    );
  });
});
