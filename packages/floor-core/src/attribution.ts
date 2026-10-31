/**
 * Hybrid waiter attribution helpers.
 *
 * - Actions (check-ins, response gaps, score): event actors / handoff rules
 *   (see response-time.ts)
 * - Coverage (covered tonight): assignment intervals ∩ seating life
 * - seatings.waiter_id is live caretaker only — not historical credit
 *
 * Ported unchanged from the Floor Checker's `lib/attribution.ts` (frozen at
 * `5958689`), except that `nowMs` is required: no clock is read here.
 */

export type AssignmentInterval = {
  tableId: string;
  startAt: string;
  /** null = still open */
  endAt: string | null;
};

/** Milliseconds of overlap between a seating window and assignment intervals. */
export function assignmentOverlapMs(
  seatedAt: string,
  leftAt: string | null | undefined,
  intervals: AssignmentInterval[],
  tableId: string,
  nowMs: number,
): number {
  const s0 = new Date(seatedAt).getTime();
  const s1 = leftAt ? new Date(leftAt).getTime() : nowMs;
  if (!Number.isFinite(s0) || !Number.isFinite(s1) || s1 <= s0) return 0;

  let overlap = 0;
  for (const iv of intervals) {
    if (iv.tableId !== tableId) continue;
    const a0 = new Date(iv.startAt).getTime();
    const a1 = iv.endAt ? new Date(iv.endAt).getTime() : nowMs;
    if (!Number.isFinite(a0) || !Number.isFinite(a1)) continue;
    const lo = Math.max(s0, a0);
    const hi = Math.min(s1, a1);
    if (hi > lo) overlap += hi - lo;
  }
  return overlap;
}

/**
 * Covered credit: waiter owned ≥ 50% of the seated window on that table.
 * Ties / edge: any overlap ≥ 50% counts (plurality-or-equal), so at exactly
 * 50/50 both waiters get the party.
 */
export function seatingCoveredByWaiter(
  seatedAt: string,
  leftAt: string | null | undefined,
  tableId: string,
  intervals: AssignmentInterval[],
  nowMs: number,
): boolean {
  const s0 = new Date(seatedAt).getTime();
  const s1 = leftAt ? new Date(leftAt).getTime() : nowMs;
  const duration = s1 - s0;
  if (!Number.isFinite(duration) || duration <= 0) return false;
  const overlap = assignmentOverlapMs(
    seatedAt,
    leftAt,
    intervals,
    tableId,
    nowMs,
  );
  return overlap / duration >= 0.5;
}
