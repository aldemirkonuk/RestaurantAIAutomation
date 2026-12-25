/** What is still open from the last seven days, and what the rest of this week holds. */
import { canonicalStatus } from '../../../lib/mudavym/status';
import { addDays, dayKey, parseDayKey, startOfWeek } from './cal-format';
import { isDelivery, orderStateWords, type CalEvent, type CalendarData } from './useCalendarNextData';

type Book = Pick<CalendarData, 'byDay' | 'isRuledOff' | 'ordersById' | 'start' | 'end'>;

export interface WeekAhead {
  /** Deliveries whose day has passed and that nothing says arrived, oldest first. */
  notArrived: CalEvent[];
  /** Today and the days after it that have something left on them. */
  days: Array<{ key: string; items: CalEvent[] }>;
  dueToday: number;
  arrivedToday: number;
}

const GONE = new Set(['cancelled', 'rejected']);
const NOT_SENT = new Set(['draft', 'negotiating', 'pending', 'pending_approval', 'approved']);

function orderOf(e: CalEvent, book: Pick<Book, 'ordersById'>) {
  return e.orderId ? (book.ordersById?.get(e.orderId) ?? null) : null;
}

/** Called off, by the entry itself or by its order: nothing to wait for. */
function calledOff(e: CalEvent, book: Book): boolean {
  if (e.status === 'cancelled') return true;
  const order = orderOf(e, book);
  return !!order && GONE.has(canonicalStatus(order.status));
}

/** The order's state in words, and whether the vendor still has to be sent it. */
export function orderNote(e: CalEvent, book: Pick<Book, 'ordersById'>): { words: string; act: boolean } | null {
  const order = orderOf(e, book);
  if (!order) return null;
  const words = orderStateWords(order.status);
  return { words, act: NOT_SENT.has(canonicalStatus(order.status)) && !words.startsWith('marked') };
}

/** Null when today is not in the days on screen. */
export function weekAhead(book: Book, now: Date): WeekAhead | null {
  const today = dayKey(now);
  if (today < book.start || today > book.end) return null;

  const from = dayKey(addDays(now, -7));
  const notArrived = Array.from(book.byDay.entries())
    .filter(([key]) => key < today && key >= from)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([, list]) => list)
    .filter((e) => isDelivery(e) && !e.continuesFrom && !book.isRuledOff(e) && !calledOff(e, book));

  // To Sunday, and never fewer than the next two days: on a Sunday, Monday is what matters.
  const sunday = dayKey(addDays(startOfWeek(now), 6));
  const soonest = dayKey(addDays(now, 2));
  const until = sunday > soonest ? sunday : soonest;
  const days: WeekAhead['days'] = [];
  for (let key = today; key <= until && key <= book.end; key = dayKey(addDays(parseDayKey(key), 1))) {
    const items = (book.byDay.get(key) ?? []).filter(
      (e) => !book.isRuledOff(e) && !calledOff(e, book) && (!e.continuesFrom || (key === today && e.continuesFrom < today)),
    );
    if (items.length > 0) days.push({ key, items });
  }

  const onToday = (book.byDay.get(today) ?? []).filter((e) => isDelivery(e) && !e.continuesFrom && !calledOff(e, book));
  const arrivedToday = onToday.filter(book.isRuledOff).length;
  return { notArrived, days, dueToday: onToday.length - arrivedToday, arrivedToday };
}
