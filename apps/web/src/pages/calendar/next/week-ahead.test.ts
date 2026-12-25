import { describe, expect, it } from 'vitest';
import { addDays, dayKey, parseDayKey, short } from './cal-format';
import type { CalEvent, CalendarData } from './useCalendarNextData';
import { weekAhead } from './week-ahead';

const at = (day: string) => parseDayKey(day);
const ev = (id: string, date: string, over: Partial<CalEvent> = {}) =>
  ({ id, seriesId: id, title: id, date, type: 'delivery', status: 'pending', orderId: null, ...over }) as CalEvent;

function book(events: CalEvent[], orders: Record<string, string> = {}, start = '2026-08-31', end = '2026-10-04') {
  const byDay = new Map<string, CalEvent[]>();
  for (const e of events) byDay.set(e.date, [...(byDay.get(e.date) ?? []), e]);
  return {
    byDay,
    start,
    end,
    isRuledOff: (e: CalEvent) => e.status === 'completed',
    ordersById: new Map(Object.entries(orders).map(([id, status]) => [id, { id, orderNumber: null, status }])),
  } as unknown as Pick<CalendarData, 'byDay' | 'isRuledOff' | 'ordersById' | 'start' | 'end'>;
}

describe('weekAhead', () => {
  it('says nothing when today is not in the days on screen', () => {
    expect(weekAhead(book([]), at('2026-11-02'))).toBeNull();
  });

  it('lists a passed delivery nothing says arrived, for seven days, and never a passed meeting', () => {
    const out = weekAhead(
      book([
        ev('old', '2026-09-07'),
        ev('late', '2026-09-08'),
        ev('done', '2026-09-14', { status: 'completed' }),
        ev('talk', '2026-09-14', { type: 'meeting' }),
      ]),
      at('2026-09-15'),
    );
    expect(out?.notArrived.map((e) => e.id)).toEqual(['late']);
  });

  it('waits for nothing that was called off, by the entry or by its order', () => {
    const out = weekAhead(
      book([ev('a', '2026-09-15', { status: 'cancelled' }), ev('b', '2026-09-15', { orderId: 'o1' })], { o1: 'CANCELLED' }),
      at('2026-09-15'),
    );
    expect(out).toMatchObject({ days: [], dueToday: 0, arrivedToday: 0 });
  });

  it('runs to Sunday, and on a Sunday still shows the two days after it', () => {
    const all = Array.from({ length: 14 }, (_, i) => ev(`d${i}`, dayKey(addDays(at('2026-09-14'), i))));
    expect(weekAhead(book(all), at('2026-09-15'))?.days.at(-1)?.key).toBe('2026-09-20');
    expect(weekAhead(book(all), at('2026-09-20'))?.days.map((d) => d.key)).toEqual(['2026-09-20', '2026-09-21', '2026-09-22']);
  });

  it('counts a several-day entry once, on its first day or on today', () => {
    const out = weekAhead(
      book([
        ev('shut', '2026-09-15', { type: 'holiday', continuesFrom: '2026-09-13' }),
        ev('fair', '2026-09-16', { type: 'other' }),
        ev('fair', '2026-09-17', { type: 'other', continuesFrom: '2026-09-16' }),
      ]),
      at('2026-09-15'),
    );
    expect(out?.days.map((d) => d.items.map((e) => e.id))).toEqual([['shut'], ['fair']]);
  });
});

describe('short', () => {
  it('cuts at a word and leaves a title that fits alone', () => {
    expect(short('Balık teslimatı')).toBe('Balık teslimatı');
    expect(short('Kavaklıdere: Ankara’dan gelen kırmızılar')).toBe('Kavaklıdere: Ankara’dan…');
    expect(short('Yılbaşı şarapları: Urla Vourla ve Nexus')).toBe('Yılbaşı şarapları: Urla…');
    expect(short('Rindfleischetikettierungsüberwachung')).toBe('Rindfleischetikettierungs…'.slice(0, 24) + '…');
  });
});
