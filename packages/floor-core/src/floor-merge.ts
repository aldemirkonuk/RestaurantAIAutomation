/**
 * The floor as drawn: lone tables, seating merges and presentation-only
 * fuses. Ported from the Floor Checker's `lib/floor-merge.ts` at `5958689`.
 *
 * Changes from the checker, each marked where it lands:
 * - ADR 0347 D4: seats may be unknown (NULL, shown "—"). A merge or fuse
 *   states its seats only when every member's seats are known; it never
 *   shows a partial sum. The checker sums (`floor-merge.ts:238`, `:387`).
 * - ADR 0347 D5: a table may be unplaced (`x_pos`/`y_pos` NULL). No position
 *   defaults to 50,50 (`midpoint`); unplaced members are left out of a
 *   midpoint; an unplaced table is never adjacent and ranks last by distance.
 * - ADR 0347 D6: `shape` may be NULL (draws a plain marker), never guessed.
 * - ADR 0347 D8: a hidden table is off the board. It is never drawn, never
 *   fused and never offered as a merge partner. Hiding a table with an active
 *   merge is refused (D6), so no merge loses a member this way.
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
import { freshnessOf, minutesSince, type FreshnessStatus } from "./freshness";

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
 * ADR 0347 D5: unplaced members are left out, and with no placed member the
 * centre is null. The checker returned 50,50 for an empty list, the default
 * D5 removes.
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
  return [...labels]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .join("·");
}

type MergeNeighborFields = PlanPoint & {
  id: string;
  label: string;
  sectionId: string | null;
  seatingId: string | null;
  mergeId: string | null;
  /** ADR 0347 D8: a hidden table is never a merge partner. */
  hidden: boolean;
};

/** Plan-unit gap for ranking; an unplaced table ranks last (ADR 0347 D5). */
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
 *   unplaced peer is listed after every placed one (ADR 0347 D5).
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
    return a.label.localeCompare(b.label, undefined, { numeric: true });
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
    const members = merge.tableIds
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

    const sinceMin = merge.lastCheckInAt
      ? minutesSince(merge.lastCheckInAt, now)
      : null;
    const status = freshnessOf(
      sinceMin,
      opts.warnAfterMin,
      opts.lateAfterMin,
    );

    // ADR 0347 D4: never a partial sum (the checker summed here, :238).
    const seats = unitedSeats(members.map((m) => m.seats));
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

const STATUS_WORST: Record<FreshnessStatus, number> = {
  late: 0,
  warn: 1,
  fresh: 2,
  idle: 3,
};

/**
 * Presentation-only visual fuse for Heat-Grid / Layout Builder (D-01 / D-05).
 * Pairs adjacent `kind==="table"` entities that are not seating-merged.
 * Does not create merge rows. Each table appears in at most one fuse.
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

    // Panel opens one member — prefer seated, then label order.
    const primary =
      a.seatingId && !b.seatingId
        ? a
        : b.seatingId && !a.seatingId
          ? b
          : a.label.localeCompare(b.label, undefined, { numeric: true }) <= 0
            ? a
            : b;
    const otherMem = primary.id === a.id ? b : a;
    const memberPositions = [
      { id: a.id, posX: a.posX, posY: a.posY },
      { id: b.id, posX: b.posX, posY: b.posY },
    ];
    const mid = midpoint(memberPositions);
    const sinceMin =
      (primary.sinceMin ?? -1) >= (otherMem.sinceMin ?? -1)
        ? primary.sinceMin
        : otherMem.sinceMin;
    const status =
      STATUS_WORST[a.status] <= STATUS_WORST[b.status] ? a.status : b.status;

    fuses.push({
      kind: "fuse",
      id: primary.id,
      primaryTableId: primary.id,
      label: fuseLabel([a.label, b.label]),
      posX: mid.posX,
      posY: mid.posY,
      sectionId: primary.sectionId ?? otherMem.sectionId,
      sectionName: primary.sectionName ?? otherMem.sectionName,
      seatingId: primary.seatingId ?? otherMem.seatingId,
      partySize: primary.partySize ?? otherMem.partySize,
      seatedAt: primary.seatedAt ?? otherMem.seatedAt,
      lastCheckInAt: primary.lastCheckInAt ?? otherMem.lastCheckInAt,
      waiterId: primary.waiterId ?? otherMem.waiterId,
      waiterName: primary.waiterName ?? otherMem.waiterName,
      waiterColor: primary.waiterColor ?? otherMem.waiterColor,
      assignmentSource: primary.assignmentSource ?? otherMem.assignmentSource,
      avgResponseMin: primary.avgResponseMin ?? otherMem.avgResponseMin,
      // ADR 0347 D4: never a partial sum (the checker summed here, :387).
      seats: unitedSeats([a.seats, b.seats]),
      shape: primary.shape,
      sinceMin,
      status,
      checkInCount: (primary.checkInCount ?? 0) + (otherMem.checkInCount ?? 0),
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
