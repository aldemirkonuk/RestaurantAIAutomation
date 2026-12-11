/**
 * "When the till rings" (reports-r114-g1): the till's checks by weekday and
 * hour, as the mean of a trading day of that weekday. Pure: the register
 * (`rp-registers-hours.tsx`) hands it the till window's `hourGrid` and
 * `tradingDays` (gateway, house-day.ts `houseSlotOf`).
 *
 * The gateway files each check by the one instant its day is filed by (ADR
 * 0296: closed, else opened), over the window's WHOLE days (today is still
 * trading), so a check paid at 00:20 sits at hour 0 of the next day's row, as
 * the till files it, and on the night the clock goes back the repeated 01
 * hour holds both.
 *
 * - A cell's takings are its sum over the trading days of its weekday (dates
 *   of that weekday with at least one check). Never over calendar days: a
 *   Monday the house was shut is not a Monday it took nothing at 19:00.
 * - A cell with any check that carried no total has takings NOT KNOWN (null,
 *   said so), never the partial sum; its checks still count.
 * - A weekday with no trading day is said in a sentence, never drawn as zeros.
 * - The columns run from the first hour with any check to the last.
 */
import { WEEKDAY_SHORT } from './rp-format';

export interface HourCell {
  /** 0 = Monday .. 6 = Sunday. */
  weekday: number;
  /** 0-23 on the house's clock. */
  hour: number;
  revenue: number;
  checks: number;
  pricedChecks: number;
}

export interface HoursGrid {
  hourGrid: HourCell[];
  /** Per weekday (0 = Monday), the dates of it in the window's whole days that rang a check. */
  tradingDays: number[];
}

export interface HourMean {
  weekday: number;
  hour: number;
  /** Mean takings per trading day of this weekday in this hour; null when a check here carried no total. */
  takings: number | null;
  /** Mean checks per trading day of this weekday in this hour. */
  checks: number;
  /** Checks in this cell that carried no total (summed over the window). */
  unpriced: number;
}

export interface HoursShape {
  /** The hours drawn, first to last with any check; [] when nothing rang. */
  hours: number[];
  /** Every cell that rang, as means. */
  cells: HourMean[];
  /** Weekdays (0 = Monday) with no trading day in the window. */
  idle: number[];
  /** By hour across every trading day: the mean day. Same nulls as the cells. */
  byHour: Array<{ hour: number; takings: number | null; checks: number }>;
  /** All the grid's checks with no total. */
  unpriced: number;
}

/** "17:00". */
export const hourLabel = (h: number): string => `${String(h).padStart(2, '0')}:00`;

export const WEEKDAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

/** The grid as means per trading day of each weekday; the shape every drawing of it reads. */
export function hoursShape(g: HoursGrid): HoursShape {
  const days = (wd: number) => Math.max(0, Math.trunc(g.tradingDays[wd] ?? 0));
  const ringing = g.hourGrid.filter((c) => c.checks > 0 && days(c.weekday) > 0);
  const hoursSeen = ringing.map((c) => c.hour);
  const first = hoursSeen.length ? Math.min(...hoursSeen) : 0;
  const last = hoursSeen.length ? Math.max(...hoursSeen) : -1;
  const hours: number[] = [];
  for (let h = first; h <= last; h++) hours.push(h);
  const cells: HourMean[] = ringing.map((c) => {
    const n = days(c.weekday);
    const unpriced = c.checks - Math.min(c.pricedChecks, c.checks);
    return { weekday: c.weekday, hour: c.hour, takings: unpriced > 0 ? null : c.revenue / n, checks: c.checks / n, unpriced };
  });
  const idle = WEEKDAY_SHORT.map((_, wd) => wd).filter((wd) => days(wd) === 0);
  const allDays = g.tradingDays.reduce((a, _, wd) => a + days(wd), 0);
  const byHour = hours.map((hour) => {
    const at = ringing.filter((c) => c.hour === hour);
    const blind = at.some((c) => c.pricedChecks < c.checks);
    const revenue = at.reduce((a, c) => a + c.revenue, 0);
    const checks = at.reduce((a, c) => a + c.checks, 0);
    return { hour, takings: blind || allDays === 0 ? null : revenue / allDays, checks: allDays === 0 ? 0 : checks / allDays };
  });
  const unpriced = ringing.reduce((a, c) => a + (c.checks - Math.min(c.pricedChecks, c.checks)), 0);
  return { hours, cells, idle, byHour, unpriced };
}
