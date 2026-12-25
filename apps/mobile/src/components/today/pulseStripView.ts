import type { TodayPulse } from "@/api/types";

/**
 * What the sales strip may say (ADR 0020: an error must never render as
 * emptiness). It speaks only of sales: how many decisions wait is the feed's
 * answer, and this read's own copy of that count is up to five minutes old,
 * or null when the gateway could not build the whole feed.
 */

export const REVENUE_UNAVAILABLE_MESSAGE =
  "No sales figure right now. If this stays, check the till connection on the web.";
export const REVENUE_NO_TILL_MESSAGE =
  "No till is connected, so there are no sales to show. Connect one on the web.";
export const REVENUE_UNREADABLE_MESSAGE = "Today's sales could not be read.";
export const REVENUE_NOT_TODAY_MESSAGE = "Today's sales are not read yet.";

export type PulseRevenueView =
  | {
      status: "known";
      amount: number;
      checksLabel: string | null;
      deltaPct: number | null;
    }
  /** `retry`: asking again can change the answer. */
  | { status: "unavailable"; message: string; retry: boolean };

export function resolvePulseStripView(data: TodayPulse, now: Date): PulseRevenueView {
  // Not about a day: a house without a till has none today either.
  if (data.sales === "no_till")
    return { status: "unavailable", message: REVENUE_NO_TILL_MESSAGE, retry: false };
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // The last answer is kept on disk, so after midnight, or offline the next
  // morning, it is yesterday's takings.
  const windowStart = new Date(data.windowStart).getTime();
  if (Number.isFinite(windowStart) && windowStart < midnight.getTime())
    return { status: "unavailable", message: REVENUE_NOT_TODAY_MESSAGE, retry: true };
  if (data.revenueToday == null)
    return data.sales === "unreadable"
      ? { status: "unavailable", message: REVENUE_UNREADABLE_MESSAGE, retry: true }
      : // An older gateway, or an answer kept from before it said why.
        { status: "unavailable", message: REVENUE_UNAVAILABLE_MESSAGE, retry: false };
  return {
    status: "known",
    amount: data.revenueToday,
    checksLabel:
      data.checksToday == null
        ? null
        : `${data.checksToday} check${data.checksToday === 1 ? "" : "s"}`,
    deltaPct: data.deltaPct,
  };
}

export function deltaWords(deltaPct: number): string {
  if (deltaPct === 0) return "level with last week";
  return `${Math.abs(deltaPct)}% ${deltaPct > 0 ? "above" : "below"} last week`;
}
