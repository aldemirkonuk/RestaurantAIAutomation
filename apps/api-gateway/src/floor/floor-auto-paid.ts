/**
 * AUTO-PAID FROM THE TILL (ADR 0353; r113 invoices-r113-g7).
 *
 * After `PosHubService` stores a check, a closed till check marks its seating
 * Paid when all seven conditions hold. Paid never ends a seating; only a
 * person's Leave does. The undo is the waiter's existing
 * `POST /floor/me/seatings/:id/paid/undo`.
 *
 *  1. the STORED row's closed_at is set (ADR 0303's trigger may move table_id
 *     after the gateway's resolve, so the stored row is read, never the input);
 *  2. it is not voided;
 *  3. its channel is not booth_event (ADR 0302: booth checks are not tables);
 *  4. its source is not csv_import (nightly exports, backfills and the r112
 *     day import never mark);
 *  5. its table_id has an open seating, or sits in an active merge whose
 *     tables hold exactly one open seating;
 *  6. its opened_at and closed_at are both at or after that seated_at;
 *  7. the (seating, check) pair has not marked before: the pair is inserted
 *     ON CONFLICT DO NOTHING and the mark happens only when it inserted.
 *
 * The word "paid" goes to `restaurant:<id>`; the figure (when it was paid,
 * which the screen says as "Paid N min ago") goes to owners and managers only,
 * through `emitToHouseRoles`. Every failure is logged and returned as a
 * reason; nothing here throws, so the ingest is never failed or refused.
 */
import { Injectable, Logger, Optional } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { WebsocketGateway } from "../websocket/websocket.gateway";

export type AutoPaidOutcome =
  | { marked: true; seatingId: string; tableId: string }
  | { marked: false; reason: string };

/** The owner/manager-only event carrying the figure. Staff sockets never get it. */
export const PAID_FIGURE_EVENT = "floor:paid_figure";

type StoredCheck = {
  id: string;
  source: string;
  table_id: string | null;
  opened_at: string | null;
  closed_at: string | null;
  voided: boolean | null;
  channel: string | null;
};
type Seating = { id: string; table_id: string; seated_at: string };

const no = (reason: string): AutoPaidOutcome => ({ marked: false, reason });
const ms = (t: string | null) => (t ? Date.parse(t) : NaN);

@Injectable()
export class FloorAutoPaid {
  private readonly logger = new Logger(FloorAutoPaid.name);

  constructor(
    private readonly db: DatabaseService,
    @Optional() private readonly ws?: WebsocketGateway,
  ) {}

  private get sb() {
    return this.db.getClient();
  }

  /** Never throws: a failure is logged and the waiter's Paid tap still works. */
  async afterCheck(restaurantId: string, source: string, externalCheckId: string): Promise<AutoPaidOutcome> {
    try {
      return await this.mark(restaurantId, source, externalCheckId);
    } catch (e) {
      const why = (e as Error)?.message ?? String(e);
      this.logger.error(`auto-Paid for ${source}:${externalCheckId} r=${restaurantId} not done: ${why}`);
      return no(`failed: ${why}`);
    }
  }

  private async mark(restaurantId: string, source: string, externalCheckId: string): Promise<AutoPaidOutcome> {
    const read = await this.sb
      .from("pos_checks")
      .select("id, source, table_id, opened_at, closed_at, voided, channel")
      .eq("restaurant_id", restaurantId)
      .eq("source", source)
      .eq("external_check_id", externalCheckId)
      .maybeSingle();
    if (read.error) throw new Error(`the stored check could not be read: ${read.error.message}`);
    const c = read.data as StoredCheck | null;
    if (!c) return no("no stored check");
    if (!c.closed_at) return no("1: not closed");
    if (c.voided === true) return no("2: voided");
    if (c.channel === "booth_event") return no("3: booth event");
    if (c.source === "csv_import") return no("4: an import");
    if (!c.table_id) return no("5: no table");

    const seating = await this.openSeatingOf(restaurantId, c.table_id);
    if (!seating) return no("5: no open seating at this table");

    const seated = ms(seating.seated_at);
    if (!(ms(c.opened_at) >= seated && ms(c.closed_at) >= seated))
      return no("6: opened or closed before the party sat");

    const pair = await this.sb
      .from("floor_seating_checks")
      .upsert(
        { seating_id: seating.id, check_id: c.id, restaurant_id: restaurantId },
        { onConflict: "seating_id,check_id", ignoreDuplicates: true },
      )
      .select("seating_id");
    if (pair.error) throw new Error(`the (seating, check) pair could not be written: ${pair.error.message}`);
    if (!(pair.data ?? []).length) return no("7: this pair marked before");

    const paidAt = new Date().toISOString();
    const upd = await this.sb
      .from("floor_seatings")
      .update({ paid_at: paidAt, paid_by: null, paid_source: "till" })
      .eq("id", seating.id)
      .eq("restaurant_id", restaurantId)
      .is("paid_at", null)
      .is("left_at", null)
      .select("id");
    if (upd.error) throw new Error(`Paid could not be written: ${upd.error.message}`);
    if (!(upd.data ?? []).length) return no("already Paid or left");

    const ev = await this.sb.from("floor_events").insert({
      restaurant_id: restaurantId,
      kind: "paid",
      table_id: seating.table_id,
      seating_id: seating.id,
      actor_id: null,
      meta: { source: "till", check_id: c.id },
    });
    if (ev.error) this.logger.error(`floor_events paid (till) not written: ${ev.error.message}`);

    try {
      this.ws?.emitFloorWord(restaurantId, { tableId: seating.table_id, word: "paid" });
      await this.ws?.emitToHouseRoles(restaurantId, ["owner", "manager"], PAID_FIGURE_EVENT, {
        seatingId: seating.id,
        tableId: seating.table_id,
        paidAt,
        paidSource: "till",
      });
    } catch (e) {
      this.logger.warn(`auto-Paid emit failed: ${(e as Error)?.message}`);
    }
    return { marked: true, seatingId: seating.id, tableId: seating.table_id };
  }

  /** Condition 5: the table's open seating, else the one open seating of its active merge. */
  private async openSeatingOf(restaurantId: string, tableId: string): Promise<Seating | null> {
    const own = await this.sb
      .from("floor_seatings")
      .select("id, table_id, seated_at")
      .eq("restaurant_id", restaurantId)
      .eq("table_id", tableId)
      .is("left_at", null)
      .limit(1);
    if (own.error) throw new Error(`the table's seating could not be read: ${own.error.message}`);
    const mine = ((own.data ?? []) as Seating[])[0];
    if (mine) return mine;

    const member = await this.sb
      .from("floor_table_merge_members")
      .select("merge_id")
      .eq("restaurant_id", restaurantId)
      .eq("table_id", tableId)
      .eq("active", true)
      .limit(1);
    if (member.error) throw new Error(`the table's merge could not be read: ${member.error.message}`);
    const mergeId = ((member.data ?? []) as Array<{ merge_id: string }>)[0]?.merge_id;
    if (!mergeId) return null;
    const merge = await this.sb
      .from("floor_table_merges")
      .select("id")
      .eq("restaurant_id", restaurantId)
      .eq("id", mergeId)
      .is("split_at", null)
      .limit(1);
    if (merge.error) throw new Error(`the merge could not be read: ${merge.error.message}`);
    if (!(merge.data ?? []).length) return null;
    const tables = await this.sb
      .from("floor_table_merge_members")
      .select("table_id")
      .eq("restaurant_id", restaurantId)
      .eq("merge_id", mergeId)
      .eq("active", true);
    if (tables.error) throw new Error(`the merge's tables could not be read: ${tables.error.message}`);
    const ids = ((tables.data ?? []) as Array<{ table_id: string }>).map((t) => t.table_id);
    if (!ids.length) return null;
    const open = await this.sb
      .from("floor_seatings")
      .select("id, table_id, seated_at")
      .eq("restaurant_id", restaurantId)
      .in("table_id", ids)
      .is("left_at", null)
      .limit(2);
    if (open.error) throw new Error(`the merge's seating could not be read: ${open.error.message}`);
    const rows = (open.data ?? []) as Seating[];
    // two open parties under one merge is not one table's bill: never guess
    return rows.length === 1 ? rows[0] : null;
  }
}
