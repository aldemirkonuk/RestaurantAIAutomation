/**
 * Table freshness: how long since a table's last visit, against the house's
 * warn and late minutes.
 *
 * Ported from the Floor Checker's `lib/freshness.ts` (frozen at `5958689`,
 * p4-scratch/floor-checker-freeze-2026-10-31). No clock is read here: every
 * caller passes `now`, and the warn/late minutes are the house's settings.
 */

/** From the checker's `lib/types.ts:26` (at `5958689`). */
export type FreshnessStatus = "fresh" | "warn" | "late" | "idle";

/**
 * Whole minutes since `iso`, floored and never negative; null without a time.
 *
 * An unparseable time is no time: null, never NaN. NaN would fall through
 * `freshnessOf` to "fresh" and print "NaNh" (a silent pass).
 *
 * The caller's anchor for a table's freshness is the latest of its last visit
 * (`floor_visits.visited_at`) and `paid_undone_at` (ADR 0347 D7: the late clock
 * restarts from an undo of Paid), else the seating's `seated_at`. Mudavym
 * stores no last-visit column and no seated visit row (PR3's `floor_seatings`
 * and `floor_visits`), so passing the last visit alone would read an unvisited
 * party as idle: ADR 0346 D4 (b), silence is a gap, not health.
 */
export function minutesSince(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms) || !Number.isFinite(now)) return null;
  return Math.max(0, Math.floor((now - ms) / 60000));
}

/**
 * idle when there is no active seating, else fresh/warn/late by minutes since
 * the seating's last anchor: the later of the last visit and `paid_undone_at`
 * (after an undo of Paid), else `seated_at` (see `minutesSince`). Pass null
 * only when the table has no open seating; a seated party never visited is
 * measured from its seat time, not read as idle.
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
  // ADR 0346 D4 (d)'s strict `>` leaves "Due soon" empty when
  // lateAfter = warnAfter + 1 (warn 9, late 10: minute 9 is on time, minute 10
  // overdue). PR3's CHECK `floor_settings_minutes_in_range` asks only
  // warn < late, so a house can store that pair. Kept as ruled, not patched
  // here: D4 (d) is one boundary for score and board; whether the settings
  // form or the CHECK should require late >= warn + 2 is owed to the ADR 0346
  // docs PR (PR3 owns the CHECK, PR7 the settings route).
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
 * (`components/ManagerBoard.tsx:1247` at `5958689`).
 */
export function liveOnTimePct(seatedStatuses: FreshnessStatus[]): number | null {
  if (seatedStatuses.length === 0) return null;
  const fresh = seatedStatuses.filter((s) => s === "fresh").length;
  return Math.round((fresh / seatedStatuses.length) * 100);
}
