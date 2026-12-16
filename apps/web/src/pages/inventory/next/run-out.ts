/**
 * Which day a good runs out, by its weekday pattern (r114 inventory-g2).
 *
 * The Days of cover card says a flat runway: on hand divided by usage a day.
 * A bar that sells twice as much on Friday and Saturday runs dry sooner than
 * that when the weekend comes first. This shapes the card's own usage a day
 * over the good's last 28 complete house days (4 of each weekday) and walks
 * the stock down day by day in the house's zone.
 *
 * Invariants (the session's calls, r114 BUILD-inventory-gap):
 *   - The weights average back to the card's figure: sum of w_d = 7, so a
 *     week uses 7 x velocity, exactly what the flat runway assumes.
 *   - Weights come from `sold` only (sales less voids), as the Usage card
 *     counts sales; a weekday whose voids outweigh its sales is clamped to 0.
 *   - Stock = runway x velocity, the card's own basis, counted or not.
 *   - Days are house dates, not 24-hour spans, so a 23- or 25-hour DST day
 *     is one day; today counts only its remaining share of the house day.
 *   - The flat date is the same walk with every weight 1, so equal weeks
 *     give the flat date exactly and nothing is said.
 *
 * Pure: no React, no clock of its own (`now` is passed in).
 */
import type { ItemActivityDay } from '../../../services/api/inventory';

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export const NOT_ENOUGH_WEEKS = 'Not enough weeks of sales to see its days';

/** Fewer sale days than this in the 28 cannot show a weekday shape. */
const MIN_SALE_DAYS = 8;
const DAYS = 28;
/** A weekday seen fewer times than this in the days the good was carried has no shape yet. */
const MIN_WEEKDAY_DAYS = 3;

export type ShapedRunOut =
  /** Nothing to say: no runway, no pace, or no house zone. */
  | { kind: 'none' }
  /** Too few sale days, or the 28 days sold nothing net. */
  | { kind: 'thin'; line: string }
  /** The weekday shape lands on the flat date: nothing extra is said. */
  | { kind: 'same'; date: string; weights: number[] }
  | { kind: 'shaped'; date: string; flat: string; weights: number[]; line: string };

export interface ShapedRunOutInput {
  days30: ReadonlyArray<ItemActivityDay> | null | undefined;
  /** Usage a day, the card's own figure, in the good's unit. */
  velocity: number | null;
  /** Days of cover, the card's own figure. */
  runway: number | null;
  timeZone: string | null | undefined;
  now: Date;
}

/** Monday-first weekday (0 = Mon) of a YYYY-MM-DD house date. Date-only, so no zone can move it. */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** The wall clock in `tz` at `epoch`: the house date and its parts. */
function wall(epoch: number, tz: string): { date: string; y: number; m: number; d: number; h: number; mi: number; s: number } {
  const p: Record<string, string> = {};
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  for (const part of fmt.formatToParts(new Date(epoch))) p[part.type] = part.value;
  const y = Number(p.year);
  const m = Number(p.month);
  const d = Number(p.day);
  return { date: `${p.year}-${p.month}-${p.day}`, y, m, d, h: Number(p.hour) % 24, mi: Number(p.minute), s: Number(p.second) };
}

/** The instant house midnight begins `date` in `tz` (offset resolved twice, so a DST day lands right). */
function houseMidnight(date: string, tz: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const offsetAt = (t: number) => {
    const w = wall(t, tz);
    return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s) - t;
  };
  const first = guess - offsetAt(guess);
  return guess - offsetAt(first);
}

/**
 * Weekday weights from the last 28 complete house days before `today`
 * (oldest first in days30). Null when the days cannot show a shape.
 */
export function weekdayWeights(days30: ReadonlyArray<ItemActivityDay>, today: string): number[] | null {
  const complete = days30.filter((d) => d.date < today).slice(-DAYS);
  if (complete.length < DAYS) return null;
  const total = complete.reduce((n, d) => n + d.sold, 0);
  const saleDays = complete.filter((d) => d.sold > 0).length;
  if (total <= 0 || saleDays < MIN_SALE_DAYS) return null;
  // A day before the good was first carried is not a day it sold nothing: read each
  // weekday only over the days from its first movement in the window, and only when
  // every weekday has been seen enough times to speak for itself.
  const moved = (d: ItemActivityDay) => d.sold !== 0 || d.wasted !== 0 || d.given !== 0 || d.short !== 0 || d.over !== 0 || d.other !== 0;
  const first = complete.findIndex(moved);
  const observed = first < 0 ? [] : complete.slice(first);
  const sums = [0, 0, 0, 0, 0, 0, 0];
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const d of observed) {
    const wd = weekdayOf(d.date);
    sums[wd] += d.sold;
    counts[wd] += 1;
  }
  if (counts.some((c) => c < MIN_WEEKDAY_DAYS)) return null;
  const observedTotal = observed.reduce((n, d) => n + d.sold, 0);
  if (observedTotal <= 0) return null;
  const overall = observedTotal / observed.length;
  // Net voids can leave a weekday below zero; a day cannot add stock back.
  const raw = sums.map((s, i) => Math.max(0, counts[i] > 0 ? s / counts[i] / overall : 0));
  const sum = raw.reduce((a, b) => a + b, 0);
  if (sum <= 0) return null;
  // Clamping lifts the total above 7, so renormalise: a week still uses 7 x velocity.
  return raw.map((w) => (w * 7) / sum);
}

/** The house date the walk crosses `stock`, using `velocity x w` a day and today's remaining share. */
function walk(stock: number, velocity: number, weights: number[], today: string, share: number): string {
  let used = weights[weekdayOf(today)] * velocity * share;
  if (used >= stock) return today;
  let k = 0;
  const week = 7 * velocity;
  // Whole weeks use exactly 7 x velocity; skip all but the last so a long runway stays O(1).
  const skip = Math.max(0, Math.floor((stock - used) / week) - 1);
  used += skip * week;
  k += skip * 7;
  for (let guard = 0; guard < 21; guard++) {
    k += 1;
    const date = addDays(today, k);
    used += weights[weekdayOf(date)] * velocity;
    if (used >= stock - 1e-9) return date;
  }
  return addDays(today, k);
}

/** "Sat 13 Dec" from a house date. */
export function dayWords(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d, 12)),
  );
}

function times(r: number): string {
  const v = r >= 3 ? Math.round(r) : Math.round(r * 2) / 2;
  return `${v}x`;
}

/** "(Fri and Sat use about 2x a Tue)": the heaviest days against the lightest. */
export function shapeWords(weights: number[]): string {
  const max = Math.max(...weights);
  const heavy = weights.map((w, i) => ({ w, i })).filter((x) => x.w >= max * 0.85).slice(0, 3);
  const low = weights.reduce((lo, w, i) => (w < weights[lo] ? i : lo), 0);
  const names = heavy.map((x) => WEEKDAYS[x.i]);
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  if (weights[low] <= 0) return `${who} ${names.length === 1 ? 'uses' : 'use'} the most; ${WEEKDAYS[low]} sells none`;
  const mean = heavy.reduce((n, x) => n + x.w, 0) / heavy.length;
  return `${who} ${names.length === 1 ? 'uses' : 'use'} about ${times(mean / weights[low])} a ${WEEKDAYS[low]}`;
}

export function shapedRunOut({ days30, velocity, runway, timeZone, now }: ShapedRunOutInput): ShapedRunOut {
  if (runway === null || !Number.isFinite(runway) || runway < 0) return { kind: 'none' };
  if (velocity === null || !Number.isFinite(velocity) || velocity <= 0) return { kind: 'none' };
  if (!timeZone || !days30) return { kind: 'none' };
  const nowMs = now.getTime();
  const today = wall(nowMs, timeZone).date;
  const weights = weekdayWeights(days30, today);
  if (!weights) return { kind: 'thin', line: NOT_ENOUGH_WEEKS };
  const start = houseMidnight(today, timeZone);
  const end = houseMidnight(addDays(today, 1), timeZone);
  const share = end > start ? Math.min(1, Math.max(0, (end - nowMs) / (end - start))) : 1;
  const stock = runway * velocity;
  const date = walk(stock, velocity, weights, today, share);
  const flat = walk(stock, velocity, [1, 1, 1, 1, 1, 1, 1], today, share);
  if (date === flat) return { kind: 'same', date, weights };
  return { kind: 'shaped', date, flat, weights, line: `Runs out about ${dayWords(date)} (${shapeWords(weights)})` };
}
