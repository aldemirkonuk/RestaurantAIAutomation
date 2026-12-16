/**
 * Which day a good runs out, by its weekday pattern (inventory r114 g2).
 *
 * The cover card's figure is a flat runway: on hand divided by usage a day.
 * A good that sells twice as much on a Friday runs out sooner than that when
 * the weekend is ahead. This walks the same stock forward one house day at a
 * time, each weekday using its own share of the card's own usage a day, and
 * names the day the stock is gone. Pure: no read, no clock of its own.
 *
 * Invariants:
 *  - the seven weights sum to 7, so a whole week uses exactly 7 x velocity,
 *    the card's own basis (a flat good walks to the flat date);
 *  - the stock is runway x velocity whether or not the good was counted;
 *  - days are house days (calendar arithmetic on the house's date, never 24 h
 *    steps), so a DST change cannot skip or repeat a day.
 */
import type { ItemActivityDay } from '../../../services/api/inventory';

export const THIN_WEEKS = 'Not enough weeks of sales to see its days';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const DAY_MS = 86_400_000;
/** Days the walk may look ahead before it gives up (a near-zero pace). */
const WALK_CAP = 3660;
const MIN_SALE_DAYS = 8;

export type RunOut =
  /** No runway, no pace, or the days were not given: nothing is said. */
  | { kind: 'none' }
  /** Too few sale days in the last four weeks to read a weekday pattern. */
  | { kind: 'thin'; text: string }
  /** The weekday walk lands on the flat date, so nothing is added. */
  | { kind: 'flat'; date: string; flatDate: string }
  | { kind: 'shaped'; date: string; flatDate: string; weights: number[]; text: string };

/** Mon=0..Sun=6 of a house date "2026-12-13", by calendar arithmetic. */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** The instant's house date and its wall-clock offset from UTC (ms). */
function houseWall(timeZone: string, at: Date): { date: string; offset: number } {
  const p: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at))
    p[part.type] = part.value;
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return { date: `${p.year}-${p.month}-${p.day}`, offset: wall - Math.floor(at.getTime() / 1000) * 1000 };
}

/** The instant a house date starts (its midnight), found by settling the zone offset. */
function houseMidnight(timeZone: string, date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d);
  let t = wall;
  for (let i = 0; i < 3; i++) t = wall - houseWall(timeZone, new Date(t)).offset;
  return t;
}

/** How much of today's house day is still ahead of now, 0..1 (a 23 h or 25 h day counts as one day). */
export function todaysShare(timeZone: string, now: Date): { today: string; share: number } {
  const today = houseWall(timeZone, now).date;
  const start = houseMidnight(timeZone, today);
  const end = houseMidnight(timeZone, addDays(today, 1));
  const share = end > start ? (end - now.getTime()) / (end - start) : 0;
  return { today, share: Math.min(1, Math.max(0, share)) };
}

/**
 * The seven weekday weights (Mon..Sun) from the last 28 complete house days,
 * sold only, or null when the four weeks are too thin to read. A weekday whose
 * voids outran its sales is clamped to 0, then the weights are renormalised so
 * they sum to 7.
 */
export function weekdayWeights(days30: ReadonlyArray<ItemActivityDay>, today: string): number[] | null {
  const complete = days30.filter((d) => d.date < today).slice(-28);
  if (complete.length < 28) return null;
  const saleDays = complete.filter((d) => d.sold > 0).length;
  const total = complete.reduce((n, d) => n + d.sold, 0);
  if (saleDays < MIN_SALE_DAYS || !(total > 0)) return null;
  const sum = Array(7).fill(0) as number[];
  const n = Array(7).fill(0) as number[];
  for (const d of complete) {
    const w = weekdayOf(d.date);
    sum[w] += d.sold;
    n[w] += 1;
  }
  const meanAll = total / complete.length;
  const raw = sum.map((s, i) => Math.max(0, n[i] > 0 ? s / n[i] : 0) / meanAll);
  const rawSum = raw.reduce((a, b) => a + b, 0);
  if (!(rawSum > 0)) return null;
  return raw.map((w) => (w * 7) / rawSum);
}

/** The house date the stock is gone, walking day by day from now; today counts only its remaining share. */
function walk(stock: number, velocity: number, weights: ReadonlyArray<number>, today: string, share: number): string {
  let used = 0;
  let date = today;
  for (let i = 0; i < WALK_CAP; i++) {
    used += weights[weekdayOf(date)] * velocity * 1;
    if (used >= stock) return date;
    date = addDays(date, 1);
  }
  return date;
}

/** "Sat 13 Dec" for a house date. */
export function dayWords(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  return `${WEEKDAYS[weekdayOf(date)]} ${d} ${MONTHS[m - 1]}`;
}

function times(r: number): string {
  return r >= 3 ? `${Math.round(r)}x` : `${Math.round(r * 10) / 10}x`;
}

/** "(Fri and Sat use about 2x a Tue)": the heaviest days against the lightest day that sells. */
export function shapeWords(weights: ReadonlyArray<number>): string {
  const max = Math.max(...weights);
  const heavy = weights.map((w, i) => (w >= max * 0.85 ? i : -1)).filter((i) => i >= 0);
  const light = weights
    .map((w, i) => ({ w, i }))
    .filter((x) => x.w > 0 && !heavy.includes(x.i))
    .sort((a, b) => a.w - b.w || a.i - b.i)[0];
  const names = heavy.map((i) => WEEKDAYS[i]);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  if (!light) return heavy.length === 7 ? '' : ` (only ${list} sell${names.length === 1 ? 's' : ''})`;
  const heavyMean = heavy.reduce((n, i) => n + weights[i], 0) / heavy.length;
  const ratio = heavyMean / light.w;
  if (ratio < 1.2) return '';
  return ` (${list} use${names.length === 1 ? 's' : ''} about ${times(ratio)} a ${WEEKDAYS[light.i]})`;
}

export function shapedRunOut(args: {
  days30: ReadonlyArray<ItemActivityDay> | null | undefined;
  velocity: number | null;
  runway: number | null;
  timeZone: string | null | undefined;
  now: Date;
}): RunOut {
  const { days30, velocity, runway, timeZone, now } = args;
  if (runway === null || !Number.isFinite(runway) || runway < 0) return { kind: 'none' };
  if (velocity === null || !(velocity > 0) || !days30 || !timeZone) return { kind: 'none' };
  const { today, share } = todaysShare(timeZone, now);
  const weights = weekdayWeights(days30, today);
  if (!weights) return { kind: 'thin', text: THIN_WEEKS };
  const stock = runway * velocity;
  const date = walk(stock, velocity, weights, today, share);
  // The flat date is the same walk with every weekday alike: now + runway in house days.
  const flatDate = walk(stock, velocity, [1, 1, 1, 1, 1, 1, 1], today, share);
  const apart = Math.abs(Date.parse(date) - Date.parse(flatDate)) / DAY_MS;
  if (apart < 1) return { kind: 'flat', date, flatDate };
  return { kind: 'shaped', date, flatDate, weights, text: `Runs out about ${dayWords(date)}${shapeWords(weights)}` };
}
