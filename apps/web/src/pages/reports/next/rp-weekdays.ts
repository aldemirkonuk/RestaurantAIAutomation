/**
 * "Only these weekdays" on the till (r115 reports-g1): "are my Fridays
 * growing?" asked of the line, the bars, the area, bars and a line, and the
 * table, by drawing only the picked weekdays' days.
 *
 * Offered at Day grain for windows of 30 days or more: a week or month bar
 * already sums every weekday, and 7 days hold one of each. The heat map keeps
 * the picked weekdays' rows; a running total and "What moved it" sum every
 * weekday, so they are not offered while filtering.
 *
 * INVARIANTS (rp-weekdays.test.ts)
 *  - the caption's takings are the sum of the drawn days' known takings;
 *  - the caption says the card's figures (Taken, Checks, Average check) still
 *    cover every day, so no filtered drawing sits under an unmarked total;
 *  - a picked day whose checks carried no total is named, never a $0;
 *  - a picked weekday with no trading day in the window gets a sentence;
 *  - slot k of the filtered drawing is `shown[keep[k]]`, so a stretch read
 *    on the drawing reads those days and no other.
 *
 * THE PRIOR: "the window before" is offset by the window's own length, and
 * 30, 90 and 365 are not multiples of 7 (30 % 7 = 2), so its slot i is a
 * different weekday from slot i here. Only "same weeks last year" (364 days,
 * 52 whole weeks) lays a Friday on a Friday, so only it is drawn while
 * filtering; the window before is said, not drawn.
 */

import { shortDay, weekdayIndex } from './rp-format';
import type { Grain } from './rp-grain';

/** The page link's name: `/reports?wd=fri,sat`. */
export const WD_PARAM = 'wd';
export const WD_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const PLURAL = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'] as const;
const SINGLE = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

/** Day grain, 30 days or more. */
export function weekdaysOffered(days: number, grain: Grain | undefined): boolean {
  return days >= 30 && (grain ?? 'day') === 'day';
}

/** The picked weekdays (0 = Monday), sorted; null when the link names none, or all seven (no filter). */
export function parseWeekdays(raw: string | null | undefined): number[] | null {
  if (!raw) return null;
  const set = new Set<number>();
  for (const k of raw.toLowerCase().split(',')) {
    const i = (WD_KEYS as readonly string[]).indexOf(k.trim());
    if (i >= 0) set.add(i);
  }
  return set.size === 0 || set.size === 7 ? null : [...set].sort((a, b) => a - b);
}

/** The link's value for a pick, or null to drop the parameter. */
export function writeWeekdays(picked: readonly number[]): string | null {
  const p = [...new Set(picked)].filter((i) => i >= 0 && i < 7).sort((a, b) => a - b);
  return p.length === 0 || p.length === 7 ? null : p.map((i) => WD_KEYS[i]).join(',');
}

/** One chip pressed: on when off, off when on. Unpicking the last one clears the filter. */
export function toggleWeekday(picked: readonly number[] | null, i: number): number[] {
  const cur = picked ?? [];
  return cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].sort((a, b) => a - b);
}

/** The indices of `shown` that fall on a picked weekday, in order. */
export function filterSlots(shown: readonly string[], picked: readonly number[]): number[] {
  const on = new Set(picked);
  const keep: number[] = [];
  shown.forEach((d, i) => {
    if (on.has(weekdayIndex(d))) keep.push(i);
  });
  return keep;
}

export interface FilteredFigures {
  /** Slots drawn (picked weekdays' days in the window), and the window's slots. */
  drawn: number;
  of: number;
  /** Sum of the drawn days' known takings; null when no drawn day has a known figure. */
  taken: number | null;
  /** Drawn days that rang checks and carried no total: named, never summed as 0. */
  unpriced: string[];
  /** Picked weekdays with no trading day in the window. */
  idle: number[];
}

export function filteredFigures(
  series: ReadonlyArray<{ date: string; revenue: number | null; checks?: number | null }>,
  shown: readonly string[],
  keep: readonly number[],
  picked: readonly number[],
): FilteredFigures {
  const byDate = new Map(series.map((d) => [d.date, d]));
  let taken = 0;
  let known = 0;
  const unpriced: string[] = [];
  const traded = new Set<number>();
  for (const i of keep) {
    const d = byDate.get(shown[i]);
    if (!d) continue;
    traded.add(weekdayIndex(shown[i]));
    if (d.revenue == null) unpriced.push(shown[i]);
    else {
      taken += d.revenue;
      known += 1;
    }
  }
  return {
    drawn: keep.length,
    of: shown.length,
    taken: known > 0 ? taken : null,
    unpriced,
    idle: picked.filter((p) => !traded.has(p)),
  };
}

const listed = (xs: string[]) =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/** "Fridays and Saturdays" */
export const pickedWords = (picked: readonly number[]) => listed(picked.map((i) => PLURAL[i]));

/**
 * The sentences said under the filtered drawing: what is drawn and taken, the
 * unpriced days by name, the idle weekdays, and why a prior is not drawn.
 */
export function weekdaysSaid(
  picked: readonly number[],
  f: FilteredFigures,
  money: (v: number) => string,
  priorHeld: boolean,
): string[] {
  const out = [
    `${pickedWords(picked)}: ${f.drawn} of ${f.of} days drawn, ${f.taken == null ? 'nothing known' : money(f.taken)} taken on them. The figures above cover every day.`,
  ];
  if (f.unpriced.length > 0)
    out.push(
      `${listed(f.unpriced.map(shortDay))} rang checks that carried no total, so ${f.unpriced.length === 1 ? 'it is' : 'they are'} left out of that figure, not counted as nothing.`,
    );
  if (f.idle.length > 0)
    out.push(
      `${listed(f.idle.map((i) => SINGLE[i]))}: no trading day in this window, so nothing is drawn for ${f.idle.length === 1 ? 'it' : 'them'}.`,
    );
  if (priorHeld)
    out.push(
      'The window before is not drawn while only some weekdays are: it starts a window-length back, so each of its days falls on another weekday. Same weeks last year keeps every weekday on its own.',
    );
  return out;
}
