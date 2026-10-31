/**
 * Response time = the gap (minutes) between consecutive visit anchors on a
 * seating: seated → check_in → check_in → …
 *
 * Ported from the Floor Checker's `lib/response-time.ts` (frozen at
 * `5958689`). Each closed gap is one sample, as there. ADR 0346 D4 changes
 * which gaps count and whose they are; each change is marked below:
 *
 * - D4 (b) Silence is not rewarded. The open gap, from the last anchor to Paid
 *   (or to leave when nothing marked Paid), is one more sample when it exceeds
 *   T = max(1, warnAfterMin). The checker counted no gap for a party nobody
 *   visited, so its waiter scored 100. Gaps over 120 minutes are kept; the
 *   checker dropped them (`response-time.ts:72`).
 * - D4 (c) The greeting gap belongs to the table's waiter: seated → first visit
 *   is credited to the seating's caretaker at seat time, not to whoever tapped
 *   Seat. Later gaps keep the checker's handoff rule (`gapCreditActorId`).
 * - D4 (e) Paid stops the clock: no gap accrues after Paid, so a check-in after
 *   Paid closes nothing and the open gap ends at Paid.
 * - F7 (founder, 2026-10-31, "Keep them in"): a hidden table's seatings stay
 *   in the waiter's samples. ADR 0346 D5 / ADR 0303 `:60`: they leave the
 *   per-table samples.
 *
 * Executor's reading (not ruled in ADR 0346): a seating still open at `now`
 * (neither Paid nor left) has its open gap measured to `now`, so a table being
 * ignored right now already counts against its waiter. `now` is also the end
 * of the window: a Paid, leave or visit after it is not seen, so a report
 * re-run later returns the same figures. A seating never closed (ADR 0347 D7:
 * never auto-leave) is therefore capped at the window's end, not excluded;
 * the ADR 0346 D4 (b) line saying so is owed to the docs PR, and PR13 (the
 * reports) passes the window end.
 *
 * The seat time is an anchor (ADR 0346 D4 b). Mudavym stores it only as
 * `floor_seatings.seated_at`: `floor_visits` has no seated row (PR3). So a
 * seating's facts carry `seatedAt`, and when its events hold no "seated" event
 * the anchor is made from `seatedAt` / `seatedBy`. A seating with facts and no
 * events at all (seated, never visited) is still scored. At one millisecond, a
 * seated anchor sorts before a check-in, then actors sort by id, so the order
 * in which a caller lists same-millisecond events never changes a seating's
 * samples.
 *
 * Handoff rule (Hybrid attribution, kept): when the waiter who closes a gap is
 * different from the waiter on the previous anchor, credit the **previous**
 * actor — the open gap belonged to them. A mid-party claim + quick tap must
 * not dump a long late gap onto the new waiter or erase the prior waiter's
 * accountability.
 */

export interface VisitEvent {
  tableId: string | null;
  actorId: string | null;
  seatingId: string | null;
  type: string;
  createdAt: string;
}

/**
 * What a seating's events do not say. Without it a seating gets the checker's
 * treatment (closed gaps only, prior-actor credit) and is listed in
 * `seatingsWithoutFacts`, so a caller can see the corrections did not apply.
 */
export interface SeatingFacts {
  seatingId: string;
  tableId: string | null;
  /** `floor_seatings.seated_at`: the first anchor when no "seated" event is passed. */
  seatedAt: string;
  /** `floor_seatings.seated_by`: who tapped Seat (the made anchor's actor). */
  seatedBy: string | null;
  /**
   * The waiter caring for the table when the party was seated (D4 c). The
   * checker's seated event carries whoever tapped Seat (`app/actions.ts:233`),
   * which may be a manager; the caretaker is the assigned waiter (`:222`).
   */
  caretakerAtSeatId: string | null;
  /** Paid, by tap or the till's auto-Paid (D4 e). Unparseable = absent. */
  paidAt: string | null;
  /** Unparseable = absent. */
  leftAt: string | null;
  /**
   * The table is hidden now (ADR 0303). See F7 above. Required: a forgotten
   * flag must not put a hidden table back into the per-table figures. A JS
   * caller that omits it anyway gets the table left out of `byTable`.
   */
  tableHidden: boolean;
}

export interface ResponseSampleOptions {
  seatings: SeatingFacts[];
  /** The house's warn minutes; T = max(1, warnAfterMin). */
  warnAfterMin: number;
  /**
   * The end of the window, in ms. Live callers pass the clock; a report passes
   * its window's end. Nothing after it counts, and an open gap stops here.
   */
  now: number;
}

export interface ResponseSamples {
  byTable: Map<string, number[]>;
  byWaiter: Map<string, number[]>;
  /** Seatings with events but no `SeatingFacts`: D4 (b), (c), (e) not applied. */
  seatingsWithoutFacts: string[];
  /**
   * Seatings with facts, no "seated" event and an unreadable `seatedAt`: the
   * greeting gap (and, with no events, every gap) went unmeasured, which is
   * not the same as on time.
   */
  seatingsWithoutAnchor: string[];
}

export function avgOf(samples: number[]): number | null {
  if (samples.length === 0) return null;
  return Math.round(
    (samples.reduce((a, b) => a + b, 0) / samples.length) * 10,
  ) / 10;
}

/**
 * Who receives a response-gap sample for coaching / score.
 * Same actor → closer. Actor change mid-gap → prior actor (owner of the wait).
 */
export function gapCreditActorId(
  prevActorId: string | null | undefined,
  currActorId: string | null | undefined,
): string | null {
  if (prevActorId && currActorId && prevActorId !== currActorId) {
    return prevActorId;
  }
  return currActorId ?? prevActorId ?? null;
}

function push(map: Map<string, number[]>, key: string, value: number): void {
  const list = map.get(key) ?? [];
  list.push(value);
  map.set(key, list);
}

function timeOf(iso: string): number {
  return new Date(iso).getTime();
}

/** A parseable time in ms, else null: an unreadable Paid or leave is absent. */
function finiteTime(iso: string | null): number | null {
  if (!iso) return null;
  const ms = timeOf(iso);
  return Number.isFinite(ms) ? ms : null;
}

const TYPE_ORDER: Record<string, number> = { seated: 0, check_in: 1 };

/** Time, then seated before check_in, then actor id: never the input order. */
function byAnchorOrder(a: VisitEvent, b: VisitEvent): number {
  const dt = timeOf(a.createdAt) - timeOf(b.createdAt);
  if (dt !== 0) return dt;
  const dk = (TYPE_ORDER[a.type] ?? 2) - (TYPE_ORDER[b.type] ?? 2);
  if (dk !== 0) return dk;
  const ia = a.actorId ?? "";
  const ib = b.actorId ?? "";
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}

/** Collect response-time samples keyed by table and by credited waiter. */
export function responseSamples(
  events: VisitEvent[],
  opts: ResponseSampleOptions,
): ResponseSamples {
  const T = Math.max(1, opts.warnAfterMin);
  const factsById = new Map(opts.seatings.map((s) => [s.seatingId, s]));

  const bySeating = new Map<string, VisitEvent[]>();
  for (const e of events) {
    if (!e.seatingId) continue;
    if (e.type !== "seated" && e.type !== "check_in") continue;
    // An unreadable time cannot be placed in order; it is left out.
    if (!Number.isFinite(timeOf(e.createdAt))) continue;
    const list = bySeating.get(e.seatingId) ?? [];
    list.push(e);
    bySeating.set(e.seatingId, list);
  }

  const byTable = new Map<string, number[]>();
  const byWaiter = new Map<string, number[]>();
  const seatingsWithoutFacts: string[] = [];
  const seatingsWithoutAnchor: string[] = [];

  // Every seating with events, then every seating with facts and none.
  const seatingIds = new Set<string>(bySeating.keys());
  for (const s of opts.seatings) seatingIds.add(s.seatingId);

  for (const seatingId of seatingIds) {
    const all = [...(bySeating.get(seatingId) ?? [])];
    const facts = factsById.get(seatingId);
    if (!facts) seatingsWithoutFacts.push(seatingId);

    // D4 (b): the seat time is an anchor even when no seated row was passed.
    if (facts && !all.some((e) => e.type === "seated")) {
      if (finiteTime(facts.seatedAt) === null) {
        seatingsWithoutAnchor.push(seatingId);
      } else {
        all.push({
          seatingId,
          tableId: facts.tableId,
          actorId: facts.seatedBy,
          type: "seated",
          createdAt: facts.seatedAt,
        });
      }
    }
    if (all.length === 0) continue;
    all.sort(byAnchorOrder);

    // D4 (e): the clock stops at Paid, else at leave, else (executor) at now,
    // and never after now, the window's end.
    const closeMs = facts
      ? finiteTime(facts.paidAt) ?? finiteTime(facts.leftAt) ?? opts.now
      : null;
    const stopMs = closeMs === null ? null : Math.min(closeMs, opts.now);
    const list =
      stopMs === null ? all : all.filter((e) => timeOf(e.createdAt) <= stopMs);

    const record = (tableId: string | null, creditId: string | null, minutes: number) => {
      // ADR 0346 D5 / ADR 0303 :60: a hidden table leaves per-table figures.
      // A missing flag is read as hidden; a seating without facts keeps the
      // checker's treatment.
      const hidden = facts ? facts.tableHidden !== false : false;
      if (tableId && !hidden) push(byTable, tableId, minutes);
      // F7: but its gaps stay in the waiter's samples.
      if (creditId) push(byWaiter, creditId, minutes);
    };

    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1];
      const curr = list[i];
      if (curr.type !== "check_in") continue;
      const minutes = (timeOf(curr.createdAt) - timeOf(prev.createdAt)) / 60_000;
      if (minutes < 0 || !Number.isFinite(minutes)) continue;
      // D4 (b): no 120-minute cut; the checker skipped `minutes > 120` here.

      // D4 (c): the greeting gap goes to the caretaker at seat time.
      const creditId =
        prev.type === "seated" && facts?.caretakerAtSeatId
          ? facts.caretakerAtSeatId
          : gapCreditActorId(prev.actorId, curr.actorId);
      record(curr.tableId, creditId, minutes);
    }

    // D4 (b): the open gap after the last anchor counts when it exceeds T.
    const last = list[list.length - 1];
    if (facts && stopMs !== null && last) {
      const minutes = (stopMs - timeOf(last.createdAt)) / 60_000;
      if (Number.isFinite(minutes) && minutes > T) {
        const creditId =
          last.type === "seated"
            ? facts.caretakerAtSeatId ?? last.actorId
            : last.actorId;
        record(facts.tableId ?? last.tableId, creditId, minutes);
      }
    }
  }

  return { byTable, byWaiter, seatingsWithoutFacts, seatingsWithoutAnchor };
}

export function avgResponseMin(
  samples: Map<string, number[]>,
  id: string,
): number | null {
  return avgOf(samples.get(id) ?? []);
}
