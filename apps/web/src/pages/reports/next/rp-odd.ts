/**
 * Days out of the ordinary (r115 reports-g2): each day of the till judged
 * against the house's own same weekday in the window, so a Saturday is never
 * "high" for being a Saturday.
 *
 * THE TEST: leave-one-out, robust. For a day d, its peers are the window's
 * OTHER trading days on d's weekday. With their median m and their median
 * absolute deviation MAD, the modified z-score (Iglewicz and Hoaglin) is
 * 0.6745 * (v - m) / MAD, and d is out of the ordinary when |z| > 3.5.
 *
 * Why median/MAD and not mean/sd: one booth-sized night inflates the sd and
 * hides itself (engine/comparisons.ts notes the same), and two such nights in
 * a window hide each other. Leave-one-out, because a day counted in its own
 * baseline pulls the baseline toward itself.
 *
 * WHAT IS NEVER JUDGED, and is never a peer:
 *  - today (the window's last day): still trading, so it would read low;
 *  - a day with no check: a closed day is not a $0 trading day;
 *  - a day whose checks did not all carry a total (`pricedChecks < checks`):
 *    its takings are a floor, not a figure (ADR 0020).
 * A day is judged only with at least ODD_MIN_PEERS such peers, so a 30-day
 * window (4 or 5 of each weekday) judges nothing, and MAD = 0 (the peers all
 * took the same) judges nothing: no spread means no scale to be far on.
 */

import { weekdayIndex } from './rp-format';

export const ODD_Z = 3.5;
export const ODD_MIN_PEERS = 6;
const K = 0.6745;

export interface Odd {
  dir: 'high' | 'low';
  /** The peers' median takings: "a usual Tuesday here". */
  usual: number;
  /** How many peers it was judged against. */
  n: number;
}

export interface OddDay {
  date: string;
  revenue: number | null;
  checks: number | null;
  pricedChecks?: number | null;
}

function median(xs: number[]): number {
  const s = xs.slice().sort((a, b) => a - b);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

/** A trading day whose takings are wholly stated. */
function whole(d: OddDay | undefined): d is OddDay & { revenue: number } {
  return (
    d != null &&
    d.revenue != null &&
    Number.isFinite(d.revenue) &&
    d.checks != null &&
    d.checks > 0 &&
    d.pricedChecks != null &&
    d.pricedChecks === d.checks
  );
}

/**
 * One verdict per day of `shown` (same index): an `Odd`, or null when the day
 * is ordinary or is not judged. `today` is the window's last house day.
 */
export function oddDays(series: readonly OddDay[], shown: readonly string[], today: string | null): Array<Odd | null> {
  const byDate = new Map(series.map((d) => [d.date, d]));
  const peers: Array<Array<{ date: string; v: number }>> = Array.from({ length: 7 }, () => []);
  for (const date of shown) {
    const d = byDate.get(date);
    if (date === today || !whole(d)) continue;
    peers[weekdayIndex(date)].push({ date, v: d.revenue });
  }
  return shown.map((date) => {
    const d = byDate.get(date);
    if (date === today || !whole(d)) return null;
    const others = peers[weekdayIndex(date)].filter((p) => p.date !== date).map((p) => p.v);
    if (others.length < ODD_MIN_PEERS) return null;
    const m = median(others);
    const mad = median(others.map((v) => Math.abs(v - m)));
    if (!(mad > 0)) return null;
    const z = (K * (d.revenue - m)) / mad;
    if (Math.abs(z) <= ODD_Z) return null;
    return { dir: z > 0 ? 'high' : 'low', usual: m, n: others.length };
  });
}

const LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

/** The tip's sentence: "Tue Nov 12 took $3.1K; a usual Tuesday here is $1.4K (12 Tuesdays)." */
export function oddTip(head: string, date: string, took: string, odd: Odd, money: (v: number) => string): string {
  const wd = LONG[weekdayIndex(date)];
  return `${head} took ${took}; a usual ${wd} here is ${money(odd.usual)} (${odd.n} ${wd}s).`;
}
