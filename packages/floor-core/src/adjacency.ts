/**
 * Which tables sit next to each other on the plan. Ported from the Floor
 * Checker's `lib/adjacency.ts` at `5958689`.
 *
 * Positions are plan units from 0 to 100 (ADR 0347 D6), never metres. Nothing
 * here derives a distance in metres: by the founder's F5 answer (2026-10-31,
 * "After a scale is set") that waits for the owner's scale, which this package
 * does not hold.
 *
 * Changes from the checker:
 * - A table may be unplaced (ADR 0347 D5: `x_pos` or `y_pos` NULL, waiting in
 *   the tray). An unplaced table is next to nothing: the executor's choice on
 *   top of D5, not ruled by it. The checker's positions are never NULL (it
 *   defaults them to 50,50), so its subtraction would read a NULL as 0 and
 *   seat a tray table in the corner.
 * - Fuse pairs with equal gaps are ordered by their member ids, so the
 *   pairing no longer follows the order the rows arrive in.
 */

/** Max center gap along the shared axis (0..100 plan units). */
export const ADJ_ALONG = 16;
/** Alignment tolerance on the perpendicular axis (0..100 plan units). */
export const ADJ_ACROSS = 9;

export type PlanPoint = { posX: number | null; posY: number | null };

export type AdjTable = PlanPoint & {
  id?: string;
  sectionId: string | null;
};

export type MergeOrientation = "horizontal" | "vertical" | "diagonal";

/** True when the table has both coordinates (ADR 0347 D5). */
export function isPlaced(
  p: PlanPoint,
): p is { posX: number; posY: number } {
  return p.posX !== null && p.posY !== null;
}

/** Straight-line gap in plan units, or null when either table is unplaced. */
export function planGap(a: PlanPoint, b: PlanPoint): number | null {
  if (!isPlaced(a) || !isPlaced(b)) return null;
  return Math.hypot(a.posX - b.posX, a.posY - b.posY);
}

/**
 * Two tables are adjacent when they share a section and their centers are
 * within Chebyshev range — cardinal **or** diagonal (8-neighbor). Used by
 * waiter merge eligibility. Managers may merge any same-section pair and do
 * not require adjacency.
 */
export function areAdjacent(a: AdjTable, b: AdjTable): boolean {
  if (a.id && b.id && a.id === b.id) return false;
  if (!a.sectionId || !b.sectionId || a.sectionId !== b.sectionId) return false;
  // An unplaced table has no neighbours (the executor's choice on top of
  // ADR 0347 D5, not ruled by it).
  if (!isPlaced(a) || !isPlaced(b)) return false;
  const dx = Math.abs(a.posX - b.posX);
  const dy = Math.abs(a.posY - b.posY);
  // Same cell / overlapping centers are not neighbors.
  if (dx === 0 && dy === 0) return false;
  // 8-neighbor: both axes within ADJ_ALONG (cardinal or diagonal).
  return dx <= ADJ_ALONG && dy <= ADJ_ALONG;
}

/**
 * Infer united-table orientation from the relative positions of two members.
 * Both axes significant → diagonal; else the dominant axis.
 *
 * Null when either member is unplaced (ADR 0347 D5's NULL position), so the
 * caller stores no orientation and every drawing falls back to its own
 * default. Returning null rather than a guess is the executor's choice, not
 * ruled by D5.
 */
export function inferMergeOrientation(
  a: PlanPoint,
  b: PlanPoint,
): MergeOrientation | null {
  if (!isPlaced(a) || !isPlaced(b)) return null;
  const dx = Math.abs(a.posX - b.posX);
  const dy = Math.abs(a.posY - b.posY);
  if (dx === 0 && dy === 0) return "horizontal";
  if (dx > ADJ_ACROSS && dy > ADJ_ACROSS) return "diagonal";
  return dx >= dy ? "horizontal" : "vertical";
}

/** Cycle orientation for the UI rotate control. */
export function nextMergeOrientation(
  current: MergeOrientation | null | undefined,
): MergeOrientation {
  if (current === "horizontal") return "vertical";
  if (current === "vertical") return "diagonal";
  return "horizontal";
}

/** All unique unordered adjacent pairs among the given tables. */
export function adjacentPairs<T extends AdjTable & { id: string }>(
  tables: T[],
): [T, T][] {
  const pairs: [T, T][] = [];
  for (let i = 0; i < tables.length; i++) {
    for (let j = i + 1; j < tables.length; j++) {
      if (areAdjacent(tables[i], tables[j])) {
        pairs.push([tables[i], tables[j]]);
      }
    }
  }
  return pairs;
}

/**
 * Presentation-only adjacent pairs among tables that are NOT seating-merged
 * (D-01 visual fuse). Does not invent mergeIds or collapse entities.
 * Greedy: each table appears in at most one pair (nearest unused neighbor).
 */
export function adjacencyFusePairs<
  T extends AdjTable & { id: string; mergeId?: string | null },
>(tables: T[]): [T, T][] {
  const singles = tables.filter((t) => !t.mergeId);
  const byId = new Map(singles.map((t) => [t.id, t]));
  const used = new Set<string>();
  const pairs: [T, T][] = [];

  // Prefer tighter pairs first. Adjacent pairs are always placed, so the gap
  // is never null here. Equal gaps are common on a grid-snapped plan, so they
  // are ordered by the pair's sorted ids (code-unit order, no locale): the
  // checker had no tie-break, so the fused pairs followed the row order,
  // which a query without ORDER BY can change between refreshes.
  const pairKey = ([a, b]: [T, T]) => [a.id, b.id].sort().join("\u0000");
  const ranked = adjacentPairs(singles).sort((a, b) => {
    const gap = (planGap(a[0], a[1]) ?? 0) - (planGap(b[0], b[1]) ?? 0);
    if (gap !== 0) return gap;
    const ka = pairKey(a);
    const kb = pairKey(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });

  for (const [a, b] of ranked) {
    if (used.has(a.id) || used.has(b.id)) continue;
    const left = byId.get(a.id);
    const right = byId.get(b.id);
    if (!left || !right) continue;
    used.add(a.id);
    used.add(b.id);
    pairs.push([left, right]);
  }
  return pairs;
}
