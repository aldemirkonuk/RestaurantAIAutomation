import { HttpException, HttpStatus } from "@nestjs/common";
import type { DatabaseService } from "../../database/database.service";

/** PostgREST answers at most max_rows = 1000 (supabase/config.toml) per read. */
const PAGE = 1000;

/**
 * The claims behind GET /procurement/credits/stats: every claim of the house,
 * page by page in id order (keyset, so a claim opened while this reads is
 * neither counted twice nor skipped). One `.limit(5000)` read got at most 1,000
 * back, so its `capped` (>= 5000) could never be true and a house past 1,000
 * claims read a figure that silently stopped.
 *
 * `capped` is true when the 50,000-claim budget was filled: every figure is
 * then a floor. The budget is written as a number where it is applied because
 * scripts/check_windowed_figures.py compares it with the one the pages print
 * (RECOVERY_STATS on /receiving and /receipts). This read has its own file so
 * that the budget does not also vouch for the 200 of the claims list.
 */
export async function readEveryClaim(
  db: Pick<DatabaseService, "getClient">,
  restaurantId: string,
): Promise<{ rows: Array<Record<string, any>>; capped: boolean }> {
  const rows: Array<Record<string, any>> = [];
  let after: string | null = null;
  for (;;) {
    const ask = Math.min(50000 - rows.length, PAGE);
    if (ask <= 0) return { rows, capped: true };
    let q = db
      .getClient()
      .from("procurement_credits")
      .select(
        "id, state, claimed_amount, credited_amount, credit_document_id, opened_at, self_evidenced, currency",
      )
      .eq("restaurant_id", restaurantId);
    if (after !== null) q = q.gt("id", after);
    const { data, error } = await q
      .order("id", { ascending: true })
      .limit(ask);
    if (error)
      throw new HttpException(error.message, HttpStatus.INTERNAL_SERVER_ERROR);
    const got: Array<Record<string, any>> = data ?? [];
    rows.push(...got);
    if (got.length < ask) return { rows, capped: false };
    after = got[got.length - 1].id;
  }
}
