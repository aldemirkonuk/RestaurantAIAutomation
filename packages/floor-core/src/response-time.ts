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
 * ignored right now already counts against its waiter.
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
  /**
   * The waiter caring for the table when the party was seated (D4 c). The
   * checker's seated event carries whoever tapped Seat (`app/actions.ts:233`),
   * which may be a manager; the caretaker is the assigned waiter (`:222`).
   */
  caretakerAtSeatId: string | null;
  /** Paid, by tap or the till's auto-Paid (D4 e). */
  paidAt: string | null;
  leftAt: string | null;
  /** The table is hidden now (ADR 0303). See F7 above. */
  tableHidden?: boolean;
}

export interface ResponseSampleOptions {
  seatings: SeatingFacts[];
  /** The house's warn minutes; T = max(1, warnAfterMin). */
  warnAfterMin: number;
  now: number;
}

export interface ResponseSamples {
  byTable: Map<string, number[]>;
  byWaiter: Map<string, number[]>;
  /** Seatings with events but no `SeatingFacts`: D4 (b), (c), (e) not applied. */
  seatingsWithoutFacts: string[];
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
    const list = bySeating.get(e.seatingId) ?? [];
    list.push(e);
    bySeating.set(e.seatingId, list);
  }

  const byTable = new Map<string, number[]>();
  const byWaiter = new Map<string, number[]>();
  const seatingsWithoutFacts: string[] = [];

  for (const [seatingId, all] of bySeating) {
    all.sort((a, b) => timeOf(a.createdAt) - timeOf(b.createdAt));
    const facts = factsById.get(seatingId);
    if (!facts) seatingsWithoutFacts.push(seatingId);

    // D4 (e): the clock stops at Paid, else at leave, else (executor) at now.
    const stopMs = facts
      ? facts.paidAt
        ? timeOf(facts.paidAt)
        : facts.leftAt
          ? timeOf(facts.leftAt)
          : opts.now
      : null;
    const list =
      stopMs === null ? all : all.filter((e) => timeOf(e.createdAt) <= stopMs);

    const record = (tableId: string | null, creditId: string | null, minutes: number) => {
      // ADR 0346 D5 / ADR 0303 :60: a hidden table leaves per-table figures.
      if (tableId && !facts?.tableHidden) push(byTable, tableId, minutes);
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

  return { byTable, byWaiter, seatingsWithoutFacts };
}

export function avgResponseMin(
  samples: Map<string, number[]>,
  id: string,
): number | null {
  return avgOf(samples.get(id) ?? []);
}
