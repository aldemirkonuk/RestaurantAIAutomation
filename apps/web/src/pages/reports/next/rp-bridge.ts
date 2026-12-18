/**
 * "What moved it" (reports-r114-g2): the change in the till's takings against
 * the window it is compared with, broken down weekday by weekday, as a bridge
 * (a waterfall). Pure: the till register hands it the split window.
 *
 * THE INVARIANT. The bridge starts at the compared window's takings over its
 * whole days, takes seven steps in fixed Monday-to-Sunday order (each the
 * change in that weekday's takings), and lands on this window's takings over
 * its whole days. The steps sum to (now - before), the numerator of "Against
 * the prior window" exactly: today is part-rung, so it and its matching day
 * in the compared window are left out of both ends, as they are there.
 * Worked in whole cents, so the sum holds to the cent, not to a float.
 *
 * REFUSED, in a sentence, never drawn:
 * - uneven coverage (a check with no total in either window): the same
 *   sentence the till's figures give, so the two can never disagree;
 * - a compared window the till only partly covers (`priorBeganAt`);
 * - no compared window at all.
 *
 * Session's calls (r114): fixed weekday order, never sorted by size (a
 * sorted bridge reorders between windows, and the eye loses Friday); a
 * weekday's count is named in its tip ("5 Fridays now, 4 before") because a
 * 30- or 90-day window does not hold every weekday equally often.
 */
import { countOf, shortDay, WEEKDAY_SHORT, weekdayIndex } from './rp-format';
import type { AxisFormat } from './rp-view';

/** The till's window as the bridge reads it: the split window and its prior. */
export interface BridgeInput {
  from: string;
  to: string;
  dailySeries: ReadonlyArray<{ date: string; revenue: number | null }>;
  prior: {
    from: string;
    to: string;
    dailySeries: ReadonlyArray<{ date: string; revenue: number | null }>;
    unpriced?: number | null;
  } | null;
  priorBeganAt?: string | null;
}

export type BridgeKind = 'end' | 'up' | 'down' | 'flat';

export interface BridgeBar {
  key: string;
  /** The axis word: "Before", a weekday, "Now". */
  label: string;
  /** The tip's head. */
  full: string;
  kind: BridgeKind;
  /** Where the visible bar starts (the transparent stack under it). */
  base: number;
  /** The visible bar's height, never negative. */
  size: number;
  /** An end's takings, or a step's signed change. */
  value: number;
  /** A step's tip line: how many of that weekday each window holds. */
  note?: string;
}

export interface Bridge {
  bars: BridgeBar[];
  before: number;
  now: number;
  /** The till's money, for the axis, the tips and the drawing's words. */
  format: AxisFormat;
}

export type BridgeAnswer = { bridge: Bridge } | { refused: string };

const WEEKDAY_PLURAL = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'] as const;

const cents = (v: number | null | undefined): number => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) : 0);

/** Every YYYY-MM-DD from `from` to `to`, both inclusive, by the calendar. */
function calendarDays(from: string, to: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return [];
  const out: string[] = [];
  const d = new Date(`${from}T12:00:00Z`);
  for (let guard = 0; guard < 400; guard++) {
    const day = d.toISOString().slice(0, 10);
    out.push(day);
    if (day >= to) break;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** "5 Fridays", "1 Friday". */
const dayWord = (n: number, k: number): string => `${n} ${n === 1 ? WEEKDAY_PLURAL[k].slice(0, -1) : WEEKDAY_PLURAL[k]}`;

/** An end's tip head: its whole days, first to last. */
const spanWords = (head: string, days: string[]): string =>
  days.length === 0 ? `${head}: no whole day` : `${head}: ${shortDay(days[0])} to ${shortDay(days[days.length - 1])}`;

/**
 * The sentence the till's figures give when two windows' checks are not covered alike. One wording, both places.
 * `yearly`: the window is set against the same weeks last year (r114 reports-g2), not the window before it.
 */
export function unevenWords(unpriced: number, priorUnpriced: number, yearly = false): string {
  return `The change against ${yearly ? 'the same weeks last year' : 'the prior window'} is not stated: ${countOf(unpriced, 'check', 'checks')} in this window and ${countOf(priorUnpriced, 'check', 'checks')} in ${yearly ? 'last year’s' : 'the prior'} carried no total, so the two takings do not cover the same checks.`;
}

/** The weekday steps, or why there are none. `unpriced`: this window's checks with no total. */
export function bridgeOf(
  w: BridgeInput,
  unpriced: number,
  format: AxisFormat = (v) => v.toFixed(2),
  yearly = false,
): BridgeAnswer {
  if (w.priorBeganAt)
    return {
      refused: `The till's first check is on ${shortDay(w.priorBeganAt)}, inside the window it is set against, so there is no whole window to break the change down by.`,
    };
  if (!w.prior) return { refused: 'There is no window to set this one against, so there is no change to break down.' };
  const priorUnpriced = w.prior.unpriced ?? 0;
  if (unpriced > 0 || priorUnpriced > 0) return { refused: unevenWords(unpriced, priorUnpriced, yearly) };

  // Whole days only: today and the compared window's matching last day are left out.
  const nowSum = Array(7).fill(0) as number[];
  const beforeSum = Array(7).fill(0) as number[];
  for (const d of w.dailySeries) if (d.date >= w.from && d.date < w.to) nowSum[weekdayIndex(d.date)] += cents(d.revenue);
  for (const d of w.prior.dailySeries)
    if (d.date >= w.prior.from && d.date < w.prior.to) beforeSum[weekdayIndex(d.date)] += cents(d.revenue);
  const nowCount = Array(7).fill(0) as number[];
  const beforeCount = Array(7).fill(0) as number[];
  const nowDays = calendarDays(w.from, w.to).slice(0, -1);
  const beforeDays = calendarDays(w.prior.from, w.prior.to).slice(0, -1);
  for (const day of nowDays) nowCount[weekdayIndex(day)]++;
  for (const day of beforeDays) beforeCount[weekdayIndex(day)]++;

  const before = beforeSum.reduce((a, v) => a + v, 0);
  const now = nowSum.reduce((a, v) => a + v, 0);
  const bars: BridgeBar[] = [
    { key: 'before', label: yearly ? 'Last year' : 'Before', full: spanWords(yearly ? 'Same weeks last year' : 'Before', beforeDays), kind: 'end', base: 0, size: before / 100, value: before / 100 },
  ];
  let level = before;
  for (let k = 0; k < 7; k++) {
    const step = nowSum[k] - beforeSum[k];
    const next = level + step;
    bars.push({
      key: WEEKDAY_SHORT[k],
      label: WEEKDAY_SHORT[k],
      full: WEEKDAY_PLURAL[k],
      kind: step > 0 ? 'up' : step < 0 ? 'down' : 'flat',
      base: Math.min(level, next) / 100,
      size: Math.abs(step) / 100,
      value: step / 100,
      note: `${dayWord(nowCount[k], k)} now, ${beforeCount[k]} before`,
    });
    level = next;
  }
  bars.push({ key: 'now', label: 'Now', full: spanWords('Now', nowDays), kind: 'end', base: 0, size: now / 100, value: now / 100 });
  return { bridge: { bars, before: before / 100, now: now / 100, format } };
}
