/**
 * Table freshness: how long since a table's last visit, against the house's
 * warn and late minutes.
 *
 * Ported from the Floor Checker's `lib/freshness.ts` (frozen at `5958689`,
 * p4-scratch/floor-checker-freeze-2026-10-31). No clock is read here: every
 * caller passes `now`, and the warn/late minutes are the house's settings.
 */

/** From the checker's `lib/types.ts:28`. */
export type FreshnessStatus = "fresh" | "warn" | "late" | "idle";

/** Whole minutes since `iso`, floored and never negative; null without a time. */
export function minutesSince(iso: string | null, now: number): number | null {
  if (!iso) return null;
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
}

/**
 * idle when there is no active seating, else fresh/warn/late by minutes since
 * the last check-in.
 *
 * ADR 0346 D4 (d), one boundary: on time means `sinceMin <= warnAfter`, the
 * score's full-marks rule (`visitScore` gives 100 at t <= T). The checker
 * returned "warn" at `sinceMin >= warnAfter`, so a table at exactly the warn
 * minute read "Due soon" while the same gap scored full marks. Here "Due soon"
 * starts one whole minute later. The late boundary is unchanged.
 */
export function freshnessOf(
  sinceMin: number | null,
  warnAfter: number,
  lateAfter: number,
): FreshnessStatus {
  if (sinceMin === null) return "idle";
  if (sinceMin >= lateAfter) return "late";
  if (sinceMin > warnAfter) return "warn";
  return "fresh";
}

export const STATUS_LABEL: Record<FreshnessStatus, string> = {
  fresh: "On time",
  warn: "Due soon",
  late: "Overdue",
  idle: "Empty",
};

export const STATUS_RANK: Record<FreshnessStatus, number> = {
  late: 0,
  warn: 1,
  fresh: 2,
  idle: 3,
};

/**
 * The live board's per-waiter "on time": the share (0-100, rounded) of the
 * waiter's seated tables that are fresh right now. Pass the statuses of that
 * waiter's seated tables only.
 *
 * ADR 0346 D4 (a): a waiter holding no seated table has no evidence, so this
 * returns null (printed "—"). The checker printed 100
 * (`components/ManagerBoard.tsx:1294`).
 */
export function liveOnTimePct(seatedStatuses: FreshnessStatus[]): number | null {
  if (seatedStatuses.length === 0) return null;
  const fresh = seatedStatuses.filter((s) => s === "fresh").length;
  return Math.round((fresh / seatedStatuses.length) * 100);
}
