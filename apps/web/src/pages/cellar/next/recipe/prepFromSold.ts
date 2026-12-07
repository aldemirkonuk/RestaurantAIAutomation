/**
 * Plan prep fills itself from what sold (r113 drinks-g3), pure. For the plan's house day D, a drink's suggested
 * serves are the mean of what it poured (sold + given: a comped serve was still poured) on the last 4 complete house
 * days with D's weekday, rounded UP once and capped at SERVES_MAX. Restaurant365's "Prep Estimated Usage" falls back
 * to the same four-week average.
 *
 * Only days the till was open and synced count (`openDays`): the sales read holds a cell per drink per day WITH a
 * sale, so a day the till never synced, or the house was shut, looks like a day a drink sold nothing, and averaged in
 * as 0 it would pull the suggestion down. Such a day leaves the mean; with fewer than 2 days left, or when the open
 * days could not be read, the suggestion is withheld in words, never a number from a gap.
 *
 * A suggestion is withheld, in words, rather than guessed low: a drink with an unread till line on one of those days
 * ("a sale could not be read"); one added too recently to have 2 of them (days before it was added leave the mean);
 * one the sales read does not name. A drink that poured nothing on an open day is 0, which is honest. The prep maths
 * (prepPlan.ts) is untouched: this only types numbers into empty boxes.
 */
import type { ListSold } from '../../../../services/api/recipes';
import { SERVES_MAX } from './prepPlan';

type Read = Extract<ListSold, { readable: true }>;

export const SAME_DAYS = 4;
export const NOT_READ = 'not suggested: a sale could not be read';
export const DAYS_NOT_READ = 'not suggested: the days the till was open could not be read';

export type Suggestion = { serves: number; days: number } | { why: string };

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** "Saturday", for a yyyy-mm-dd house day (a date, so no zone). */
export const weekdayOf = (day: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

/** The last SAME_DAYS complete house days with D's weekday: before D, and before today (today is not over). */
export function sameDays(d: string, today: string): string[] {
  let at = addDays(d, -7);
  while (at >= today) at = addDays(at, -7);
  return Array.from({ length: SAME_DAYS }, (_, i) => addDays(at, -7 * i));
}

export function suggestServes(ids: string[], read: Read, d: string): Map<string, Suggestion> {
  const days = sameDays(d, read.to);
  const wd = weekdayOf(d);
  const out = new Map<string, Suggestion>();
  const open = read.openDays ? new Set(read.openDays) : null;
  for (const id of ids) {
    const s = read.drinks[id];
    if (!s) {
      out.set(id, { why: 'not suggested: its sales were not read' });
      continue;
    }
    const by = new Map(s.recent.map(([day, sold, given, unread]) => [day, { poured: sold + given, unread }]));
    const kept = days.filter((day) => day >= read.from && (s.added == null || day >= s.added));
    if (kept.some((day) => (by.get(day)?.unread ?? 0) > 0)) {
      out.set(id, { why: NOT_READ });
      continue;
    }
    if (kept.length < 2) {
      out.set(id, { why: `not suggested: fewer than 2 ${wd}s since it was added` });
      continue;
    }
    if (!open) {
      out.set(id, { why: DAYS_NOT_READ });
      continue;
    }
    // A day the till never synced is not a day this drink sold nothing.
    const counted = kept.filter((day) => open.has(day));
    if (counted.length < 2) {
      out.set(id, { why: `not suggested: fewer than 2 ${wd}s with till sales` });
      continue;
    }
    const mean = counted.reduce((a, day) => a + (by.get(day)?.poured ?? 0), 0) / counted.length;
    // Rounded up once; a refund that nets a day below 0 never makes a negative plan.
    out.set(id, { serves: Math.min(SERVES_MAX, Math.max(0, Math.ceil(mean - 1e-9))), days: counted.length });
  }
  return out;
}

/** "Filled 7 drinks from the last 4 Saturdays, counting those with till sales: the average, rounded up." */
export function filledSaid(n: number, d: string): string {
  return `Filled ${n} ${n === 1 ? 'drink' : 'drinks'} from the last ${SAME_DAYS} ${weekdayOf(d)}s, counting those with till sales: the average, rounded up.`;
}
