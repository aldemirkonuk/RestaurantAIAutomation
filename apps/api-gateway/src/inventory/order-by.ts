/**
 * Order by (r113 inventory g2): when to order a good so it arrives before it
 * runs out, from the terms the house STATED for the good's usual vendor
 * (restaurant_vendor_terms, 20260903140000:88-137). Pure: every instant is cut
 * in the house's zone here, never on the client.
 *
 * - Run-out date = the house date the runway (the Days of cover figure; with
 *   what is on its way only when the card counts it, and then said) is walked
 *   down to by the good's weekday pattern (run-out.ts, the day the card names).
 * - Weekdays (0 = Sunday, as stored): each house date on a delivery weekday is
 *   a candidate; its cutoff is (date - offset days) at the cutoff time in the
 *   house zone and must be >= now. The plan is the LATEST candidate on or
 *   before the run-out date. If the earliest reachable one is after it, the
 *   good runs out before the next delivery and the sentence says so.
 * - Lead only: order by = run-out date - lead days.
 * - Nothing stated: said so. providers.lead_time_days (DEFAULT 7) and
 *   custom_lead_time_days are NEVER read as a stated term: a default is an
 *   absence stored as an answer.
 * No money field: staff read this too.
 */
import { zonedWallClockToUtc } from "../calendar/zoned-time";
import { houseClock, type DayBar } from "./item-activity-days";
import { addDays, runOutDateOf } from "./run-out";

export type StatedTerms = {
  deliveryWeekdays: number[] | null;
  cutoffTime: string | null;
  cutoffOffsetDays: number | null;
  leadTimeDays: number | null;
};

export type OrderByBasis = "weekdays" | "lead" | "none";

export type OrderBy = {
  readable: true;
  vendorName: string | null;
  /** The house date the good runs out on; null with no runway. */
  runOutDate: string | null;
  /** weekdays: the cutoff instant (ISO); lead: the house date to order by; else null. */
  orderBy: string | null;
  /** weekdays only: the house date of the delivery the order makes. */
  deliveryDate: string | null;
  basis: OrderByBasis;
  /** The card's sentence; null when there is nothing new to say (no runway). */
  said: string | null;
};

/** How far past the run-out date the next delivery is looked for. */
const HORIZON_DAYS = 28;

/** "Thu 11 Dec" for a house date. */
export function dayLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

const weekdayOf = (date: string): number => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday, as stored
};

const hhmm = (t: string): string | null => (/^\d{1,2}:\d{2}/.test(t) ? t.slice(0, t.indexOf(":") + 3).padStart(5, "0") : null);

export function orderByOf(args: {
  now: Date;
  timeZone: string;
  runwayDays: number | null;
  vendorName: string | null;
  terms: StatedTerms | null;
  arrivingCounted?: boolean;
  /** The last 30 house days, for the weekday pattern; absent = the flat walk. */
  days30?: ReadonlyArray<DayBar> | null;
}): OrderBy {
  const { now, timeZone, runwayDays, vendorName, terms } = args;
  const base = { readable: true as const, vendorName, runOutDate: null, orderBy: null, deliveryDate: null };
  if (!vendorName) return { ...base, basis: "none", said: "No usual vendor is set for this good." };
  if (runwayDays === null || !Number.isFinite(runwayDays) || runwayDays < 0) return { ...base, basis: "none", said: null };

  const date = houseClock(timeZone);
  const today = date(now).date;
  const runOutDate = runOutDateOf({ runwayDays, days30: args.days30, timeZone, now });
  const runsOut =
    (runOutDate === today ? "It runs out today" : `It runs out about ${dayLabel(runOutDate)}`) +
    (args.arrivingCounted ? ", counting what is on its way." : ".");

  const days = (terms?.deliveryWeekdays ?? []).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  const time = terms?.cutoffTime ? hhmm(String(terms.cutoffTime)) : null;
  const offset = terms?.cutoffOffsetDays;
  if (days.length > 0 && time && offset !== null && offset !== undefined && offset >= 0) {
    let plan: { delivery: string; cutoff: Date } | null = null;
    let next: string | null = null;
    for (let d = today; d <= addDays(runOutDate, HORIZON_DAYS); d = addDays(d, 1)) {
      if (!days.includes(weekdayOf(d))) continue;
      const cutoff = zonedWallClockToUtc(addDays(d, -offset), time, timeZone);
      if (cutoff.getTime() < now.getTime()) continue; // that delivery can no longer be made
      if (d <= runOutDate) plan = { delivery: d, cutoff };
      else {
        next = d;
        break;
      }
    }
    if (plan) {
      const at = date(plan.cutoff).date;
      return {
        ...base,
        runOutDate,
        orderBy: plan.cutoff.toISOString(),
        deliveryDate: plan.delivery,
        basis: "weekdays",
        said: `${runsOut} To have it before then, order from ${vendorName} by ${dayLabel(at)} ${time} for the ${dayLabel(plan.delivery)} delivery.`,
      };
    }
    return {
      ...base,
      runOutDate,
      basis: "weekdays",
      deliveryDate: next,
      said: `${runsOut} It runs out before ${vendorName}'s next delivery${next ? ` (${dayLabel(next)})` : ""}.`,
    };
  }

  const lead = terms?.leadTimeDays;
  if (lead !== null && lead !== undefined && Number.isInteger(lead) && lead >= 0) {
    const by = addDays(runOutDate, -lead);
    const taking = lead === 0 ? `${vendorName} delivers the day it is ordered` : `${vendorName} takes ${lead} day${lead === 1 ? "" : "s"}`;
    if (by < today)
      return {
        ...base,
        runOutDate,
        basis: "lead",
        said: `${runsOut} ${taking}, so an order today arrives after it runs out.`,
      };
    return {
      ...base,
      runOutDate,
      orderBy: by,
      basis: "lead",
      said: `${runsOut} ${taking}, so order by ${by === today ? "today" : dayLabel(by)}.`,
    };
  }

  return {
    ...base,
    runOutDate,
    basis: "none",
    said:
      days.length > 0
        ? `When to order is not said: ${vendorName}'s order cutoff and lead time are not recorded.`
        : `When to order is not said: ${vendorName}'s delivery days and lead time are not recorded.`,
  };
}
