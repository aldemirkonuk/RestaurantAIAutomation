import type { Shift } from '../../../services/api/team';

export interface OnNow {
  on: Shift[];
  /** People who should be here and called out. */
  out: Shift[];
  /** The next arrival today: when, and how many come. */
  next: { at: string; count: number } | null;
}

const at = (date: string, clock: string) => new Date(`${date}T${clock.slice(0, 5)}:00`).getTime();

/** A shift that ends at or before it starts runs past midnight. */
export function shiftSpan(s: Pick<Shift, 'shift_date' | 'start_time' | 'end_time'>): [number, number] {
  const from = at(s.shift_date, s.start_time);
  let to = at(s.shift_date, s.end_time);
  if (to <= from) {
    const d = new Date(to);
    d.setDate(d.getDate() + 1);
    to = d.getTime();
  }
  return [from, to];
}

export function onNow(shifts: Shift[], now: Date): OnNow {
  const t = now.getTime();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const held = shifts.filter((s) => s.member_id && s.state !== 'open');
  const here = held.filter((s) => {
    const [from, to] = shiftSpan(s);
    return from <= t && t < to;
  });
  const later = held
    .filter((s) => s.state !== 'callout')
    .map((s) => ({ s, from: shiftSpan(s)[0] }))
    .filter((x) => x.from > t && x.from < midnight)
    .sort((a, b) => a.from - b.from);
  return {
    on: here.filter((s) => s.state !== 'callout'),
    out: here.filter((s) => s.state === 'callout'),
    next: later.length
      ? { at: later[0].s.start_time.slice(0, 5), count: later.filter((x) => x.from === later[0].from).length }
      : null,
  };
}
