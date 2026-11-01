/**
 * The floor as drawn: lone tables, seating merges and presentation-only
 * fuses. Ported from the Floor Checker's `lib/floor-merge.ts` at `5958689`.
 *
 * Changes from the checker, each marked where it lands:
 * - ADR 0347 D4: seats may be unknown (NULL, shown "—"). A merge or fuse
 *   states its seats only when every member's seats are known; it never
 *   shows a partial sum. The checker sums (`floor-merge.ts:238`, `:387`).
 *   The executor's reading of D4, not its text (the executor's call under the
 *   founder's 2026-10-31T16:57:09Z delegation): a merge member that is
 *   hidden, or missing from the tables passed in, counts as a member whose
 *   seats are unknown, so that merge states no seats either.
 * - ADR 0347 D5: a table may be unplaced (`x_pos`/`y_pos` NULL), and no
 *   position defaults to 50,50 (`midpoint`). The executor's choices on top of
 *   D5, not ruled by it: unplaced members are left out of a midpoint, and an
 *   unplaced table is never adjacent and ranks last by distance.
 * - ADR 0347 D6: `shape` may be NULL (draws a plain marker), never guessed.
 * - ADR 0347 D8: a hidden table is off the board, so it is never drawn. The
 *   executor's choice on top of D8, not ruled by it: it is never fused and
 *   never offered as a merge partner.
 * - A dependency that is NOT yet enforced: ADR 0347 D6 refuses hiding a table
 *   that is in an active merge. Nothing refuses it today. The gateway's hide
 *   route (`PATCH /analytics/tables/:restaurantId/:tableId`,
 *   `renameOrHideTable` in `analytics.controller.ts`) has no merge check,
 *   and PR4's merge migration has no hidden check. Owner: PR12 (the builder)
 *   together with that gateway hide route; the plan does not name this owner
 *   yet, which is owed to the docs PR. The open claim
 *   FLOOR-D6-HIDE-REFUSES-AN-ACTIVE-MERGE fails the build, until it is
 *   struck, once a `supabase/migrations/*.sql` file contains both
 *   `hidden_at` and `floor_table_merge`, or `analytics.controller.ts` or
 *   `table-analytics.service.ts` (both in `apps/api-gateway/src/analytics/`)
 *   contains the text "merge" in any letter case. A refusal that leaves
 *   neither sign (one written in another file, say) leaves that claim open
 *   and passing, so it is struck by hand. Until the refusal lands, a hide
 *   can take a member out of a merge, and
 *   `collapseFloorEntities` then states no seats for that merge.
 * - A merge's status follows PR2a's rule for an open seating
 *   (`seatingFreshness`, ADR 0346 D4 (b)): minutes since the last visit,
 *   else since the seat time. A time that cannot be read is passed over: the
 *   merge is late with null minutes when it has a time but none can be read
 *   (or `now` is not a time), and idle when, and only when, it has neither
 *   time. The checker read only the last check-in, so an unvisited merge
 *   showed as Empty.
 * - Label order uses the "en" collation, as `reassignment.ts` does, so a
 *   tr-TR phone and an en-US desktop draw the same fuse label and pick the
 *   same primary. The checker used the host's locale.
 * - No clock: `collapseFloorEntities` takes `now`.
 */
import {
  adjacencyFusePairs,
  areAdjacent,
  isPlaced,
  planGap,
  type MergeOrientation,
  type PlanPoint,
} from "./adjacency";
import {
  minutesSince,
  seatingFreshness,
  STATUS_RANK,
  type FreshnessStatus,
} from "./freshness";

/**
 * Natural label order ("2" before "10"), in one fixed collation. With
 * `undefined` the host's locale decides, and tr-TR sorts "Çay" after "Cuma"
 * where en sorts it before. `reassignment.ts` passes "en" for the same reason.
 */
function compareLabels(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}

/**
 * A seating merge as the caller loads it — the fields of the checker's
 * `MergeGroup` (`lib/data.ts:57`) that the floor reads.
 */
export interface MergeGroup {
  id: string;
  tableIds: string[];
  groupLabel: string;
  /** Member table ids that were empty at merge time (joined_empty). */
  joinedEmptyTableIds: string[];
  waiterId: string | null;
  waiterName: string | null;
  waiterColor: string | null;
  seatedAt: string | null;
  lastCheckInAt: string | null;
  partySize: number | null;
  sectionId: string | null;
  /** How the united table is drawn on Layout / Heat / 3D. */
  mergeOrientation: MergeOrientation | null;
  /** Honor check-ins on the primary seating (party life, all actors). */
  checkInCount: number;
}

/** Table row with freshness already (or ready to pass through). */
export type CollapseTable = {
  id: string;
  label: string;
  /** ADR 0347 D4: null when nobody typed a seat count. */
  seats: number | null;
  /** ADR 0347 D6: null draws a plain marker. */
  shape: string | null;
  /** ADR 0347 D5: null while the table waits in the tray. */
  posX: number | null;
  posY: number | null;
  /** ADR 0347 D8: a hidden table is off the board. */
  hidden: boolean;
  sectionId: string | null;
  sectionName: string | null;
  seatingId: string | null;
  partySize: number | null;
  seatedAt: string | null;
  lastCheckInAt: string | null;
  waiterId: string | null;
  waiterName: string | null;
  waiterColor: string | null;
  assignmentSource: string | null;
  mergeId: string | null;
  mergeGroupLabel: string | null;
  avgResponseMin: number | null;
  sinceMin: number | null;
  status: FreshnessStatus;
  /** Honor check-ins on the active seating (all actors). */
  checkInCount: number;
};

export type MemberPosition = PlanPoint & { id: string };

/** One display entity: a lone table, seating merge, or presentation-only fuse. */
export type FloorEntity = {
  kind: "table" | "merge" | "fuse";
  /** Panel-open target: table id, or preferred member for merges/fuses. */
  id: string;
  primaryTableId: string;
  label: string;
  /** ADR 0347 D5: null when no member is placed. */
  posX: number | null;
  posY: number | null;
  sectionId: string | null;
  sectionName: string | null;
  seatingId: string | null;
  partySize: number | null;
  seatedAt: string | null;
  lastCheckInAt: string | null;
  waiterId: string | null;
  waiterName: string | null;
  waiterColor: string | null;
  assignmentSource: string | null;
  avgResponseMin: number | null;
  /** ADR 0347 D4: null when any member's seats are unknown. */
  seats: number | null;
  shape: string | null;
  sinceMin: number | null;
  status: FreshnessStatus;
  /** Honor check-ins on the active seating (party life, all actors). */
  checkInCount: number;
  mergeId: string | null;
  mergeGroupLabel: string | null;
  /** How the united table is drawn (seating merges only). */
  mergeOrientation: MergeOrientation | null;
  memberIds: string[];
  memberPositions: MemberPosition[];
};

/**
 * Centre of the placed positions.
 *
 * ADR 0347 D5: with no placed member the centre is null. The checker
 * returned 50,50 for an empty list, the default D5 removes. Leaving unplaced
 * members out of the centre is the executor's choice, not ruled by D5.
 */
export function midpoint(positions: PlanPoint[]): {
  posX: number | null;
  posY: number | null;
} {
  const placed = positions.filter(isPlaced);
  if (!placed.length) return { posX: null, posY: null };
  const sumX = placed.reduce((s, p) => s + p.posX, 0);
  const sumY = placed.reduce((s, p) => s + p.posY, 0);
  return {
    posX: sumX / placed.length,
    posY: sumY / placed.length,
  };
}

/**
 * ADR 0347 D4: the seats of tables shown as one — the sum only when every
 * member's seats are known, otherwise null ("—"). Never a partial sum.
 */
export function unitedSeats(seats: (number | null)[]): number | null {
  if (!seats.length || seats.some((s) => s === null)) return null;
  return (seats as number[]).reduce((s, n) => s + n, 0);
}

/** Sorted labels joined with middot — distinct from seating-merge `+`. */
export function fuseLabel(labels: string[]): string {
  return [...labels].sort(compareLabels).join("·");
}

type MergeNeighborFields = PlanPoint & {
  id: string;
  label: string;
  sectionId: string | null;
  seatingId: string | null;
  mergeId: string | null;
  /**
   * A hidden table is never a merge partner: the executor's choice on top of
   * ADR 0347 D8 (off the board), not ruled by it.
   */
  hidden: boolean;
};

/**
 * Plan-unit gap for ranking; an unplaced table ranks last. The executor's
 * choice on top of ADR 0347 D5, not ruled by it.
 */
function rankGap(a: PlanPoint, b: PlanPoint): number {
  return planGap(a, b) ?? Number.POSITIVE_INFINITY;
}

/**
 * 8-neighbor (cardinal or diagonal) same-section peers that are not already
 * merged, with at least one of the pair seated. Waiter Merge surfaces only.
 */
export function eligibleMergeNeighbors<T extends MergeNeighborFields>(
  table: T,
  allTables: T[],
): T[] {
  if (table.mergeId || table.hidden) return [];
  const candidates = allTables.filter((other) => {
    if (other.id === table.id) return false;
    if (other.hidden) return false;
    if (other.mergeId) return false;
    if (!areAdjacent(table, other)) return false;
    return Boolean(table.seatingId || other.seatingId);
  });
  // Nearest first (euclidean in plan units).
  return candidates.sort((a, b) => rankGap(a, table) - rankGap(b, table));
}

/**
 * Manager merge partner list — any unmerged same-section peer (no adjacency).
 *
 * - Same section when the source has a section; otherwise any unmerged peer.
 * - Prefer 8-neighbor peers, then nearest (euclidean) — sort only. An
 *   unplaced peer is listed after every placed one (the executor's choice on
 *   top of ADR 0347 D5, not ruled by it).
 * - Does not require seating (D-04 seating is enforced when acting).
 */
export function managerMergePartners<T extends MergeNeighborFields>(
  table: T,
  allTables: T[],
): T[] {
  if (table.mergeId || table.hidden) return [];
  const candidates = allTables.filter((other) => {
    if (other.id === table.id) return false;
    if (other.hidden) return false;
    if (other.mergeId) return false;
    if (table.sectionId) return other.sectionId === table.sectionId;
    return true;
  });
  return candidates.sort((a, b) => {
    const aAdj = areAdjacent(table, a) ? 0 : 1;
    const bAdj = areAdjacent(table, b) ? 0 : 1;
    if (aAdj !== bAdj) return aAdj - bAdj;
    const da = rankGap(a, table);
    const db = rankGap(b, table);
    if (da === db) return 0;
    return da < db ? -1 : 1;
  });
}

/**
 * Why a manager merge click would be rejected by `mergeTables`.
 * Managers may merge any same-section unmerged pair — adjacency is never a
 * blocker. Only seating (D-04) can block.
 */
export function mergeActionBlockReason(
  table: Pick<MergeNeighborFields, "seatingId">,
  other: Pick<MergeNeighborFields, "seatingId">,
): string | null {
  if (!table.seatingId && !other.seatingId) {
    return "Seat at least one table first";
  }
  return null;
}

/** Informational copy under manager Merge with {partner}. */
export function mergeActionInfo(
  table: Pick<MergeNeighborFields, "label">,
  other: Pick<MergeNeighborFields, "label">,
): string {
  return `This action will merge ${table.label} and ${other.label} in layout.`;
}

function pickPrimaryMember(
  members: CollapseTable[],
  joinedEmptyIds: Set<string>,
): CollapseTable {
  // Prefer pre-seated (not joined_empty), then earliest seated_at, else label.
  const ranked = [...members].sort((a, b) => {
    const aEmpty = joinedEmptyIds.has(a.id) ? 1 : 0;
    const bEmpty = joinedEmptyIds.has(b.id) ? 1 : 0;
    if (aEmpty !== bEmpty) return aEmpty - bEmpty;
    const aT = a.seatedAt ? new Date(a.seatedAt).getTime() : Infinity;
    const bT = b.seatedAt ? new Date(b.seatedAt).getTime() : Infinity;
    if (aT !== bT) return aT - bT;
    return compareLabels(a.label, b.label);
  });
  return ranked[0];
}

/**
 * Collapse active merges into one FloorEntity each; pass non-merged tables
 * through. Members of a merge never appear as separate entities. Hidden
 * tables are left off the board (ADR 0347 D8).
 */
export function collapseFloorEntities(
  tables: CollapseTable[],
  merges: MergeGroup[],
  opts: { warnAfterMin: number; lateAfterMin: number; now: number },
): FloorEntity[] {
  const now = opts.now;
  const shown = tables.filter((t) => !t.hidden);
  const byId = new Map(shown.map((t) => [t.id, t]));
  const mergedMemberIds = new Set<string>();
  const entities: FloorEntity[] = [];

  for (const merge of merges) {
    // Each member once: a repeated id would otherwise count its seats twice.
    const distinctIds = [...new Set(merge.tableIds)];
    const members = distinctIds
      .map((id) => byId.get(id))
      .filter((t): t is CollapseTable => Boolean(t));
    if (!members.length) continue;

    for (const m of members) mergedMemberIds.add(m.id);

    const joinedEmptyIds = new Set(merge.joinedEmptyTableIds ?? []);
    const primary = pickPrimaryMember(members, joinedEmptyIds);

    const memberPositions = members.map((m) => ({
      id: m.id,
      posX: m.posX,
      posY: m.posY,
    }));
    const mid = midpoint(memberPositions);

    // PR2a's rule for an open seating (`seatingFreshness`): the last visit,
    // else the seat time, passing over a time that cannot be read. With a
    // time given but none readable (or `now` not a time), sinceMin is null
    // and the status "late"; with neither time given, "idle". The checker
    // read the last check-in only.
    const sinceMin =
      minutesSince(merge.lastCheckInAt, now) ??
      minutesSince(merge.seatedAt, now);
    const status = seatingFreshness(
      { seatedAt: merge.seatedAt, lastVisitAt: merge.lastCheckInAt },
      opts.warnAfterMin,
      opts.lateAfterMin,
      now,
    );

    // ADR 0347 D4: never a partial sum (the checker summed here, :238). A
    // member hidden or missing from `tables` counts as unknown seats (the
    // executor's reading of D4, header), so the merge states none rather
    // than the sum of the members left.
    const seats =
      members.length === distinctIds.length
        ? unitedSeats(members.map((m) => m.seats))
        : null;
    const sectionName =
      members.find((m) => m.sectionName)?.sectionName ?? null;

    entities.push({
      kind: "merge",
      id: primary.id,
      primaryTableId: primary.id,
      label: merge.groupLabel,
      posX: mid.posX,
      posY: mid.posY,
      sectionId: merge.sectionId ?? primary.sectionId,
      sectionName,
      seatingId: primary.seatingId,
      partySize: merge.partySize,
      seatedAt: merge.seatedAt,
      lastCheckInAt: merge.lastCheckInAt,
      waiterId: merge.waiterId,
      waiterName: merge.waiterName,
      waiterColor: merge.waiterColor,
      assignmentSource: primary.assignmentSource,
      avgResponseMin: primary.avgResponseMin,
      seats,
      shape: primary.shape,
      sinceMin,
      status,
      checkInCount: merge.checkInCount ?? primary.checkInCount ?? 0,
      mergeId: merge.id,
      mergeGroupLabel: merge.groupLabel,
      mergeOrientation: merge.mergeOrientation ?? null,
      memberIds: members.map((m) => m.id),
      memberPositions,
    });
  }

  for (const t of shown) {
    if (mergedMemberIds.has(t.id)) continue;
    entities.push({
      kind: "table",
      id: t.id,
      primaryTableId: t.id,
      label: t.label,
      posX: t.posX,
      posY: t.posY,
      sectionId: t.sectionId,
      sectionName: t.sectionName,
      seatingId: t.seatingId,
      partySize: t.partySize,
      seatedAt: t.seatedAt,
      lastCheckInAt: t.lastCheckInAt,
      waiterId: t.waiterId,
      waiterName: t.waiterName,
      waiterColor: t.waiterColor,
      assignmentSource: t.assignmentSource,
      avgResponseMin: t.avgResponseMin,
      seats: t.seats,
      shape: t.shape,
      sinceMin: t.sinceMin,
      status: t.status,
      checkInCount: t.checkInCount ?? 0,
      mergeId: t.mergeId,
      mergeGroupLabel: t.mergeGroupLabel,
      mergeOrientation: null,
      memberIds: [t.id],
      memberPositions: [{ id: t.id, posX: t.posX, posY: t.posY }],
    });
  }

  return entities;
}

/**
 * The one fuse member the tile shows and the panel opens: the worse status
 * (`STATUS_RANK`, late first), then the longer gap, then a seated member,
 * then label order, then id order (codepoints). The executor's call under the
 * founder's 2026-10-31T16:57:09Z delegation; see `fuseAdjacentEntities`.
 */
function shownMember(a: FloorEntity, b: FloorEntity): FloorEntity {
  const byStatus = STATUS_RANK[a.status] - STATUS_RANK[b.status];
  if (byStatus !== 0) return byStatus < 0 ? a : b;
  const aMin = a.sinceMin ?? -1;
  const bMin = b.sinceMin ?? -1;
  if (aMin !== bMin) return aMin > bMin ? a : b;
  if (Boolean(a.seatingId) !== Boolean(b.seatingId)) return a.seatingId ? a : b;
  const byLabel = compareLabels(a.label, b.label);
  if (byLabel !== 0) return byLabel < 0 ? a : b;
  return a.id <= b.id ? a : b;
}

/**
 * Presentation-only visual fuse for Heat-Grid / Layout Builder (D-01 / D-05).
 * Pairs adjacent `kind==="table"` entities that are not seating-merged.
 * Does not create merge rows. Each table appears in at most one fuse.
 *
 * Change from the checker (the executor's call under the founder's
 * 2026-10-31T16:57:09Z delegation): a fuse is two parties drawn side by side,
 * so it describes one of them, never a blend. Every field that describes a
 * seating or a table (id, seating, party, seat time, last check-in, minutes,
 * status, waiter, assignment source, response time, shape and check-in
 * count) comes from one member, `shownMember`: the worse one, which is also
 * the table the panel opens. So the fuse's minutes and status are what
 * `seatingFreshness` gives for its own seat time and last check-in, and the
 * panel opens the seating of the waiter it names. Only the label, the
 * midpoint, the seats (`unitedSeats`, ADR 0347 D4) and the member lists
 * describe both. Its section is the members' one (`areAdjacent` pairs only
 * tables of one section).
 *
 * The checker took the worst status and the longest gap, but the waiter,
 * last check-in, seat time and seating from the seated-then-label primary,
 * and summed the check-in counts. So a tile could show Bob's 30 minutes
 * beside Ann's name, seat time and seating, with Ann's visits counted on a
 * table nobody visited. The checker's panel opened the seated member, then
 * label order; here a seated member still beats an empty one (an open
 * seating is never idle under `seatingFreshness`), and between two seated
 * members the worse one opens.
 */
export function fuseAdjacentEntities(entities: FloorEntity[]): FloorEntity[] {
  const merges = entities.filter((e) => e.kind === "merge");
  const tables = entities.filter((e) => e.kind === "table");
  // Already-fused input is treated as opaque (idempotent for non-table kinds).
  const other = entities.filter(
    (e) => e.kind !== "merge" && e.kind !== "table",
  );

  const pairs = adjacencyFusePairs(
    tables.map((t) => ({
      id: t.id,
      posX: t.posX,
      posY: t.posY,
      sectionId: t.sectionId,
      mergeId: t.mergeId,
    })),
  );
  const paired = new Set<string>();
  const fuses: FloorEntity[] = [];

  for (const [aMeta, bMeta] of pairs) {
    const a = tables.find((t) => t.id === aMeta.id)!;
    const b = tables.find((t) => t.id === bMeta.id)!;
    paired.add(a.id);
    paired.add(b.id);

    // One member describes the fuse and opens the panel (header above).
    const shown = shownMember(a, b);
    const memberPositions = [
      { id: a.id, posX: a.posX, posY: a.posY },
      { id: b.id, posX: b.posX, posY: b.posY },
    ];
    const mid = midpoint(memberPositions);

    fuses.push({
      kind: "fuse",
      id: shown.id,
      primaryTableId: shown.id,
      label: fuseLabel([a.label, b.label]),
      posX: mid.posX,
      posY: mid.posY,
      sectionId: shown.sectionId,
      sectionName: shown.sectionName,
      seatingId: shown.seatingId,
      partySize: shown.partySize,
      seatedAt: shown.seatedAt,
      lastCheckInAt: shown.lastCheckInAt,
      waiterId: shown.waiterId,
      waiterName: shown.waiterName,
      waiterColor: shown.waiterColor,
      assignmentSource: shown.assignmentSource,
      avgResponseMin: shown.avgResponseMin,
      // ADR 0347 D4: never a partial sum (the checker summed here, :387).
      seats: unitedSeats([a.seats, b.seats]),
      shape: shown.shape,
      sinceMin: shown.sinceMin,
      status: shown.status,
      checkInCount: shown.checkInCount ?? 0,
      mergeId: null,
      mergeGroupLabel: null,
      mergeOrientation: null,
      memberIds: [a.id, b.id],
      memberPositions,
    });
  }

  const singles = tables.filter((t) => !paired.has(t.id));
  return [...merges, ...fuses, ...singles, ...other];
}
