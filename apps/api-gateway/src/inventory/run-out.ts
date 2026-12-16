/**
 * Which house date a good runs out on, by its weekday pattern (r115 inventory-2).
 *
 * The gateway half of the web's pages/inventory/next/run-out.ts (r114 #3152,
 * with its 380deb393 rule): the Days of cover card names a day from that file
 * and Order by plans the delivery from this one, so the two must walk the same
 * way. Change one, change the other.
 *
 *   - Weights come from `sold` (sales less voids) over the last 28 complete
 *     house days and average back to the card's figure: a week uses exactly
 *     7 x velocity. A weekday whose voids outweigh its sales is clamped to 0.
 *   - Too few sale days (under 8), or a weekday seen fewer than 3 times since
 *     the good first moved, shows no pattern: the flat walk, every weight 1.
 *   - A day that closed with an empty shelf is not read at all, not even for
 *     what it sold first: it shows the stock running out, not the demand. A day
 *     whose closing is not known is read (r115 inventory-7).
 *   - A good drawn by the gram is booked in whole units, the rest carried, so a
 *     flat pace books 0, 1, 1, 0, 1. When one flat pace explains every unbroken
 *     run of days to within a unit, there is no pattern: every weight is 1.
 *   - Days are house dates, never 24-hour spans, so a 23- or 25-hour DST day is
 *     one day; today counts only the share of it still ahead.
 */
import { zonedWallClockToUtc } from "../calendar/zoned-time";
import { houseClock, type DayBar } from "./item-activity-days";

const MIN_SALE_DAYS = 8;
const DAYS = 28;
/** A weekday seen fewer times than this in the days the good was carried has no shape yet. */
const MIN_WEEKDAY_DAYS = 3;
const FLAT = [1, 1, 1, 1, 1, 1, 1];

/** A house date moved by n calendar days (DST cannot skip or repeat one). */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Monday-first weekday (0 = Mon) of a YYYY-MM-DD house date. */
const weekdayOf = (date: string): number => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

/**
 * Could one flat pace, booked in whole units with the rest carried, give these
 * days? Such a pace books within one unit of pace x n over any n days in a row, so
 * every such stretch bounds the pace, and the bounds must meet.
 */
function flatInWholeUnits(days: ReadonlyArray<DayBar>): boolean {
  let low = -Infinity;
  let high = Infinity;
  for (let i = 0; i < days.length; i++) {
    let sold = 0;
    for (let j = i; j < days.length && days[j].date === addDays(days[i].date, j - i); j++) {
      sold += days[j].sold;
      low = Math.max(low, (sold - 1) / (j - i + 1));
      high = Math.min(high, (sold + 1) / (j - i + 1));
    }
  }
  return low <= high + 1e-9;
}

/** Monday-first weights summing to 7, or null when the days cannot show a pattern. */
export function weekdayWeights(days30: ReadonlyArray<DayBar>, today: string): number[] | null {
  const complete = days30.filter((d) => d.date < today).slice(-DAYS);
  if (complete.length < DAYS) return null;
  // A day before the good was first carried is not a day it sold nothing.
  const first = complete.findIndex(
    (d) => d.sold !== 0 || d.wasted !== 0 || d.given !== 0 || d.short !== 0 || d.over !== 0 || d.other !== 0,
  );
  if (first < 0) return null;
  const observed = complete.slice(first).filter((d) => d.closing !== 0);
  if (observed.filter((d) => d.sold > 0).length < MIN_SALE_DAYS) return null;
  const sums = [0, 0, 0, 0, 0, 0, 0];
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const d of observed) {
    sums[weekdayOf(d.date)] += d.sold;
    counts[weekdayOf(d.date)] += 1;
  }
  if (counts.some((c) => c < MIN_WEEKDAY_DAYS)) return null;
  if (sums.reduce((a, b) => a + b, 0) <= 0) return null;
  if (flatInWholeUnits(observed)) return FLAT;
  // Net voids can leave a weekday below zero; a day cannot add stock back.
  const raw = sums.map((s, i) => Math.max(0, s / counts[i]));
  const sum = raw.reduce((a, b) => a + b, 0);
  return raw.map((w) => (w * 7) / sum);
}

/** The house date the walk crosses `stock`, using `velocity x w` a day and today's remaining share. */
function walk(stock: number, velocity: number, weights: number[], today: string, share: number): string {
  let used = weights[weekdayOf(today)] * velocity * share;
  if (used >= stock) return today;
  const week = 7 * velocity;
  // Whole weeks use exactly 7 x velocity; skip all but the last so a long runway stays O(1).
  const skip = Math.max(0, Math.floor((stock - used) / week) - 1);
  used += skip * week;
  let date = addDays(today, skip * 7);
  for (let guard = 0; guard < 21; guard++) {
    date = addDays(date, 1);
    used += weights[weekdayOf(date)] * velocity;
    if (used >= stock - 1e-9) break;
  }
  return date;
}

/**
 * The run-out house date for `runwayDays` of cover at the card's own pace:
 * shaped by weekday when days30 show a pattern, else the flat walk. `runwayDays`
 * may already count what is on its way; stock = runway x velocity either way.
 */
export function runOutDateOf(args: {
  runwayDays: number;
  days30?: ReadonlyArray<DayBar> | null;
  timeZone: string;
  now: Date;
}): string {
  const { runwayDays, days30, timeZone, now } = args;
  const today = houseClock(timeZone)(now).date;
  const start = zonedWallClockToUtc(today, "00:00", timeZone).getTime();
  const end = zonedWallClockToUtc(addDays(today, 1), "00:00", timeZone).getTime();
  const share = end > start ? Math.min(1, Math.max(0, (end - now.getTime()) / (end - start))) : 1;
  // Velocity cancels out (stock and use are both multiples of it), so the walk is in days of cover.
  return walk(runwayDays, 1, (days30 && weekdayWeights(days30, today)) || FLAT, today, share);
}
