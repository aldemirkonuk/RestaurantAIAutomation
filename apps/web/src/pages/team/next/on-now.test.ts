import { describe, expect, it } from 'vitest';
import type { Shift } from '../../../services/api/team';
import { onNow, shiftSpan } from './on-now';

const shift = (id: string, date: string, from: string, to: string, over: Partial<Shift> = {}) =>
  ({ id, member_id: `m-${id}`, shift_date: date, start_time: `${from}:00`, end_time: `${to}:00`, state: 'published', ...over }) as unknown as Shift;
const ids = (list: Shift[]) => list.map((s) => s.id);

describe('onNow', () => {
  it('keeps a night shift on past midnight, from the day before', () => {
    const [from, to] = shiftSpan(shift('n', '2026-12-25', '18:00', '02:00'));
    expect((to - from) / 3_600_000).toBe(8);
    const night = [shift('n', '2026-12-25', '18:00', '02:00')];
    expect(ids(onNow(night, new Date(2026, 11, 26, 1, 59)).on)).toEqual(['n']);
    expect(ids(onNow(night, new Date(2026, 11, 26, 2, 0)).on)).toEqual([]);
  });

  it('never counts someone who called out, or a shift nobody holds, as on', () => {
    const out = onNow(
      [
        shift('a', '2026-12-25', '10:00', '18:00'),
        shift('b', '2026-12-25', '10:00', '18:00', { state: 'callout' } as Partial<Shift>),
        shift('c', '2026-12-25', '10:00', '18:00', { state: 'open', member_id: null } as unknown as Partial<Shift>),
      ],
      new Date(2026, 11, 25, 12, 0),
    );
    expect(ids(out.on)).toEqual(['a']);
    expect(ids(out.out)).toEqual(['b']);
  });

  it('names the next arrival today and how many come with it, not tomorrow', () => {
    const rows = [
      shift('a', '2026-12-25', '17:00', '23:00'),
      shift('b', '2026-12-25', '17:00', '23:00'),
      shift('c', '2026-12-25', '19:00', '23:00'),
      shift('d', '2026-12-26', '08:00', '16:00'),
    ];
    expect(onNow(rows, new Date(2026, 11, 25, 12, 0)).next).toEqual({ at: '17:00', count: 2 });
    expect(onNow(rows, new Date(2026, 11, 25, 20, 0)).next).toBeNull();
  });
});
