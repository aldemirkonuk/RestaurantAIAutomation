/**
 * r114 invoices-r114-2 (DD-r113-34 b): the same-stamp restate cycle is PINNED
 * as unreachable, not fixed. The session's call is recorded in
 * BUILD-invoices-fix-r114.md.
 *
 * The residual (r110 BUILD:186): rule 2 of restate_sale_cost finds a sale's
 * base as the head of its restatement chain, ordered by created_at (= now(), one
 * stamp per transaction, which #2248 groups on). If one row is restated A -> B
 * -> A and then again, all INSIDE ONE TRANSACTION, every event is "restated
 * into" and the id picks the base. This is not only rounding: an intermediate
 * unit of 0.01 against 10.00 moves a 1.2346 sale by cents.
 *
 * Why it is unreachable today: a transaction holds more than one restatement of
 * a row only if SQL calls the function more than once. The gateway calls it over
 * PostgREST `.rpc`, one transaction a call, and no migration body calls it.
 * This spec pins that last fact. A migration that calls restate_sale_cost makes
 * the cycle reachable: fix the chain head first (a per-event sequence ordered
 * after created_at), then lift this pin.
 *
 * Rejected: adding the sequence column now and re-creating the 211-line money
 * function for a state no caller can reach. 20290406101700's header records the
 * merge-order hazard such a re-create carries.
 */
import { readdirSync, readFileSync } from "fs";
import { join } from "path";

const MIGRATIONS = join(__dirname, "../../../../supabase/migrations");

/** SQL with comments and quoted strings removed, so a RAISE message is not a call. */
export function code(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/'(?:[^']|'')*'/g, "''");
}

/** Lines that call restate_sale_cost, as opposed to define, drop, grant or comment on it. */
export function callsOf(sql: string): string[] {
  return code(sql)
    .split("\n")
    .filter((l) => /\brestate_sale_cost\s*\(/i.test(l))
    .filter((l) => !/\b(CREATE|DROP|GRANT|REVOKE|COMMENT|ALTER)\b|\bFUNCTION\b/i.test(l));
}

describe("the same-stamp restate cycle stays unreachable (DD-r113-34 b)", () => {
  it("no migration body calls restate_sale_cost, so one transaction never restates a row twice", () => {
    const files = readdirSync(MIGRATIONS).filter((f) => /^\d{14}_.*\.sql$/.test(f));
    const calls = files.flatMap((f) => callsOf(readFileSync(join(MIGRATIONS, f), "utf8")).map((l) => `${f}: ${l.trim()}`));
    expect(calls).toEqual([]);
  });

  it("the scan sees a call, and does not see a definition, a drop or a message", () => {
    expect(callsOf("  PERFORM public.restate_sale_cost(h, inv, o, 9);")).toHaveLength(1);
    expect(callsOf("  v := restate_sale_cost(h, inv, o, 9);")).toHaveLength(1);
    expect(callsOf("CREATE OR REPLACE FUNCTION public.restate_sale_cost(")).toHaveLength(0);
    expect(callsOf("DROP FUNCTION IF EXISTS public.restate_sale_cost(uuid, uuid, uuid, numeric, uuid);")).toHaveLength(0);
    expect(callsOf("RAISE EXCEPTION 'restate_sale_cost(x) is wrong';")).toHaveLength(0);
    expect(callsOf("-- restate_sale_cost(a) in a comment")).toHaveLength(0);
  });
});
