/**
 * Reassignment proposal (founder pick 4, 2026-10-30, "Reassignment proposal";
 * plan `08-softwares/floor-checker.md` §1 item 4): when a waiter leaves, calls
 * out or runs late, propose who takes which of their tables. It only proposes;
 * nothing moves until a manager taps Apply (PR10).
 *
 * New in the port; the checker has no such function. The rule the pick names:
 * same section, lightest load, deterministic tie-break, no randomness.
 *
 * - Tables are placed one at a time: seated tables first (a party is waiting),
 *   then by label in numeric order ("2" before "10"), then by id.
 * - Each table goes to the eligible waiter with the lightest load; ties break
 *   on waiter id. The chosen waiter's load then counts that table, so a run of
 *   tables spreads instead of piling onto one person.
 * - Eligible means: not the waiter being replaced, and working the table's
 *   section. Executor's choice: a table with no section may go to anyone on
 *   the list, as the checker's manager merge list treats a sectionless table
 *   (`lib/floor-merge.ts:144`).
 * - Load is the caller's count of tables each waiter holds now; this function
 *   does not decide what a load is.
 */

export interface ReassignTable {
  tableId: string;
  label: string;
  sectionId: string | null;
  /** The table has an open seating now. */
  seated: boolean;
}

export interface ReassignCandidate {
  waiterId: string;
  /** Sections this waiter is working. */
  sectionIds: string[];
  /** Tables the waiter holds now. */
  load: number;
}

export type ReassignReason =
  /** Lightest load among the waiters working the table's section. */
  | "lightest_in_section"
  /** The table has no section; lightest load among everyone listed. */
  | "lightest_on_shift"
  /** Nobody else works this section: the manager picks by hand. */
  | "no_one_in_section";

export interface ReassignProposal {
  tableId: string;
  toWaiterId: string | null;
  reason: ReassignReason;
}

function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function proposeReassignment(input: {
  tables: readonly ReassignTable[];
  candidates: readonly ReassignCandidate[];
  /** The waiter leaving, calling out or running late; never proposed. */
  fromWaiterId: string;
}): ReassignProposal[] {
  // A fixed locale keeps the label order the same on every machine.
  const tables = [...input.tables].sort((a, b) => {
    if (a.seated !== b.seated) return a.seated ? -1 : 1;
    const byLabel = a.label.localeCompare(b.label, "en", { numeric: true });
    if (byLabel !== 0) return byLabel;
    return byId(a.tableId, b.tableId);
  });

  const load = new Map<string, number>();
  const pool = input.candidates.filter((c) => {
    if (c.waiterId === input.fromWaiterId) return false;
    if (load.has(c.waiterId)) return false; // first listing of an id wins
    load.set(c.waiterId, c.load);
    return true;
  });

  return tables.map((table): ReassignProposal => {
    const eligible = pool.filter((c) =>
      table.sectionId === null ? true : c.sectionIds.includes(table.sectionId),
    );
    if (eligible.length === 0) {
      return { tableId: table.tableId, toWaiterId: null, reason: "no_one_in_section" };
    }
    const chosen = eligible.reduce((best, c) => {
      const lb = load.get(best.waiterId) ?? 0;
      const lc = load.get(c.waiterId) ?? 0;
      if (lc !== lb) return lc < lb ? c : best;
      return byId(c.waiterId, best.waiterId) < 0 ? c : best;
    });
    load.set(chosen.waiterId, (load.get(chosen.waiterId) ?? 0) + 1);
    return {
      tableId: table.tableId,
      toWaiterId: chosen.waiterId,
      reason: table.sectionId === null ? "lightest_on_shift" : "lightest_in_section",
    };
  });
}
